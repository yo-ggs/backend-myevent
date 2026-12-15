// Assistant vocal de création d'événement (route POST /ai/event-assistant).
// Ici le backend joue le rôle de CLIENT MCP + LLM :
// 1. il se connecte au serveur MCP (dépôt mcp-myevent) avec le token de l'utilisateur ;
// 2. il récupère les outils et le prompt du serveur, et les donne au LLM (via OpenRouter) ;
// 3. il boucle : le LLM demande un outil → on l'appelle sur le serveur MCP → on lui rend le résultat.
// À chaque update_draft réussi, les champs valides partent au front, qui remplit son formulaire.
// Changer de modèle : la variable OPEN_ROUTER_MODEL. Le serveur MCP ne change pas.
const { Client, StreamableHTTPClientTransport } = require('@modelcontextprotocol/client');
const { assistantError, callOpenRouter } = require('./openRouter');

const DEFAULT_MODEL = 'anthropic/claude-haiku-5.5';

// Garde-fou : au plus 5 allers-retours d'outils par message de l'utilisateur
const MAX_TOOL_ROUNDS = 5;

// Dans l'app, l'IA remplit le formulaire avec update_draft et ne crée rien : l'utilisateur appuie
// sur « Créer un événement ». create_event et preview_event ne sont donc pas donnés au LLM.
const HIDDEN_TOOLS = ['create_event', 'preview_event'];

// Les champs du formulaire que l'IA peut lire et remplir
const FORM_FIELDS = [
  'title',
  'type',
  'date',
  'format',
  'address',
  'place',
  'onlineUrl',
  'visibility',
  'showGuestList',
];

// Ajouté au prompt du serveur MCP : ce qui change quand l'assistant tourne dans l'app
const APP_RULES = [
  "Ici tu es l'assistant vocal du formulaire de création de l'app MyEvent.",
  'Ces règles priment sur le scénario ci-dessus : pas de preview_event, pas de récapitulatif,',
  "pas de demande de confirmation. L'utilisateur voit le formulaire se remplir sous ses yeux.",
  "Les messages de l'utilisateur sont des transcriptions de sa voix : il peut y avoir des fautes.",
  '',
  "Dès que l'utilisateur donne une info, appelle update_draft avec TOUS les champs connus,",
  "y compris ceux déjà remplis dans le formulaire : l'app remplit son formulaire avec les champs valides.",
  "S'il ne donne pas de nom, invente un titre court et accrocheur qui correspond à l'événement",
  '(32 caractères maximum, ex. « Apéro de Noël chez Léa ») et mets-le dans title sans le demander.',
  'Pour un lieu, utilise search_address : si une adresse correspond clairement, mets-la dans address',
  "sans demander. Ne demande à choisir que si c'est ambigu, en citant 2 ou 3 adresses courtes.",
  'Un lieu sans adresse exacte (« chez moi », « chez Tati ») va directement dans place, puis demande :',
  '« Tu veux mettre une vraie adresse pour qu’il apparaisse sur la carte ? ».',
  "S'il donne une adresse, cherche-la avec search_address et mets-la dans address (sans place).",
  "S'il refuse, garde place tel quel et ne repose plus la question.",
  '',
  'Tu ne répètes jamais ce qui est rempli, tu ne résumes pas, tu ne confirmes pas.',
  'Ta réponse est seulement la question sur ce qui manque encore, en quelques mots',
  '(ex. « Quel jour et à quelle heure ? », « Public ou privé ? »). Deux questions au plus.',
  "Une question se termine toujours par « ? » : l'app réécoute l'utilisateur après chaque question.",
  "Quand il ne manque plus rien et que l'utilisateur a répondu pour l'adresse, réponds seulement :",
  '« C’est prêt ! Ajoute une photo si tu veux, puis appuie sur Créer un événement. »',
  "Tu ne crées jamais l'événement et tu ne dis jamais que tu le crées.",
  'Tes réponses sont lues à voix haute : texte simple, sans markdown, sans liste et sans emoji.',
].join('\n');

// L'app affiche du texte brut : on retire le gras et les titres markdown que le modèle met parfois
function withoutMarkdown(text) {
  return text.replace(/\*\*|__/g, '').replace(/^#+\s*/gm, '');
}

const LOST_REPLY = 'Je me suis un peu perdu. Peux-tu me redire ce que tu veux changer ?';

// Le formulaire envoyé par le front, réduit aux champs connus (texte ou booléen, rien d'autre)
function cleanForm(form) {
  return Object.fromEntries(
    FORM_FIELDS.filter((field) => ['string', 'boolean'].includes(typeof form?.[field])).map(
      (field) => [field, form[field]],
    ),
  );
}

// Se connecte au serveur MCP en se présentant avec le token de l'utilisateur
async function connectMcp(token) {
  const mcp = new Client({ name: 'myevent-backend', version: '1.0.0' });
  await mcp.connect(
    new StreamableHTTPClientTransport(new URL(process.env.MCP_URL), {
      requestInit: { headers: { Authorization: `Bearer ${token}` } },
    }),
  );
  return mcp;
}

// Un outil MCP au format attendu par OpenRouter (le format « function calling » d'OpenAI)
function toLlmTool(tool) {
  // $schema est une info technique du JSON Schema, inutile pour le LLM
  const { $schema, ...parameters } = tool.inputSchema;
  return {
    type: 'function',
    function: { name: tool.name, description: tool.description, parameters },
  };
}

// Le texte d'un résultat d'outil MCP, pour le rendre au LLM
function toolText(result) {
  const text = result.content
    .filter((block) => block.type === 'text')
    .map((block) => block.text)
    .join('\n');
  // Pas de champ « erreur » pour un résultat d'outil : on le dit dans le texte
  return result.isError ? `Erreur : ${text}` : text;
}

// Le texte d'une réponse du LLM (une chaîne, ou une liste de morceaux)
function messageText(content) {
  if (typeof content === 'string') return content.trim();
  return (content ?? [])
    .filter((chunk) => chunk.type === 'text')
    .map((chunk) => chunk.text)
    .join('\n')
    .trim();
}

// Un appel au LLM : renvoie le premier choix ({ message, finish_reason })
async function askLlm(messages, tools) {
  const data = await callOpenRouter('/chat/completions', {
    model: process.env.OPEN_ROUTER_MODEL || DEFAULT_MODEL,
    messages,
    tools,
    tool_choice: 'auto', // le modèle décide s'il appelle un outil ou s'il répond
  });
  if (!data.choices?.length) {
    throw assistantError('llm', `Réponse sans choix : ${JSON.stringify(data).slice(0, 200)}`);
  }
  return data.choices[0];
}

// Les arguments d'un appel d'outil : en texte JSON (ou parfois déjà en objet)
function toolArguments(call) {
  const args = call.function.arguments;
  return typeof args === 'string' ? JSON.parse(args || '{}') : args;
}

// Connexion au serveur MCP, puis ses outils et son prompt.
// Toute panne ici (adresse fausse, serveur éteint ou en veille) devient une erreur « mcp ».
async function openMcp(token) {
  let mcp;
  try {
    mcp = await connectMcp(token);
    const { tools } = await mcp.listTools();
    const prompt = await mcp.getPrompt({ name: 'creer-evenement', arguments: {} });
    return { mcp, tools, prompt };
  } catch (error) {
    await mcp?.close().catch(() => {});
    throw assistantError('mcp', `Serveur MCP (${process.env.MCP_URL}) : ${error.message}`);
  }
}

// messages : la conversation en texte, [{ role: 'user' | 'assistant', content: '...' }]
// form : le formulaire tel qu'il est dans l'app (champs déjà remplis, à la main ou par l'IA)
// Renvoie { reply, draft, missing } : draft = le brouillon complet du formulaire (ou null),
// missing = les champs obligatoires qui manquent encore (ou null si update_draft n'a pas été appelé)
async function runEventAssistant({ token, messages, form }) {
  if (!process.env.OPEN_ROUTER_API_KEY || !process.env.MCP_URL) {
    throw assistantError('config', 'OPEN_ROUTER_API_KEY ou MCP_URL manquant dans le .env');
  }
  const { mcp, tools, prompt } = await openMcp(token);

  try {
    // 1. Les outils du serveur MCP, sauf ceux cachés dans l'app
    const llmTools = tools.filter((t) => !HIDDEN_TOOLS.includes(t.name)).map(toLlmTool);

    // 2. Le prompt du serveur MCP (questions à poser, date du jour) + les règles de l'app
    //    + l'état actuel du formulaire
    const system = [
      prompt.messages[0].content.text,
      APP_RULES,
      `Formulaire actuel : ${JSON.stringify(cleanForm(form))}`,
    ].join('\n\n');

    // 3. La boucle
    const history = [
      { role: 'system', content: system },
      ...messages.map(({ role, content }) => ({ role, content })),
    ];
    let draft = null;
    let missing = null;

    for (let round = 0; round <= MAX_TOOL_ROUNDS; round++) {
      const { message, finish_reason } = await askLlm(history, llmTools);
      // La réponse du LLM est ajoutée telle quelle (avec ses demandes d'outils)
      history.push(message);

      // Plus d'outil demandé : la réponse est le texte du LLM
      if (finish_reason !== 'tool_calls' || !message.tool_calls?.length) {
        const reply = withoutMarkdown(messageText(message.content));
        return { reply: reply || LOST_REPLY, draft, missing };
      }

      // Le LLM demande un ou plusieurs outils : on les appelle sur le serveur MCP,
      // et chaque résultat devient un message « tool » lié à sa demande (tool_call_id)
      for (const call of message.tool_calls) {
        const name = call.function.name;
        let content;

        if (HIDDEN_TOOLS.includes(name)) {
          content = "Erreur : outil indisponible dans l'app, utilise update_draft.";
        } else {
          try {
            const result = await mcp.callTool({ name, arguments: toolArguments(call) });
            // Le dernier brouillon fait foi : le LLM y met TOUS les champs connus, donc un champ
            // absent a été retiré (ex. « Chez moi » remplacé par une adresse à choisir)
            if (name === 'update_draft' && !result.isError) {
              draft = result.structuredContent.draft;
              missing = result.structuredContent.missing;
            }
            content = toolText(result);
          } catch (error) {
            // Arguments illisibles ou outil inconnu : le LLM lit l'erreur et réessaie
            content = `Erreur : ${error.message}`;
          }
        }

        history.push({ role: 'tool', tool_call_id: call.id, name, content });
      }
    }

    // Trop d'allers-retours : on s'arrête proprement plutôt que de boucler
    return { reply: LOST_REPLY, draft, missing };
  } finally {
    await mcp.close();
  }
}

module.exports = { runEventAssistant, HIDDEN_TOOLS };
