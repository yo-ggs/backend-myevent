// Assistant vocal de création d'événement (route POST /ai/event-assistant).
// Ici le backend joue le rôle de CLIENT MCP + LLM :
// 1. il se connecte au serveur MCP (dépôt mcp-myevent) avec le token de l'utilisateur ;
// 2. il récupère les outils et le prompt du serveur, et les donne au LLM (via OpenRouter) ;
// 3. il boucle : le LLM demande un outil → on l'appelle sur le serveur MCP → on lui rend le résultat.
// À chaque update_draft réussi, les champs valides partent au front, qui remplit son formulaire.
// Changer de modèle : la variable OPEN_ROUTER_MODEL. Le serveur MCP ne change pas.
// Vitesse : la transcription de la voix et la connexion au serveur MCP partent en même temps,
// les outils et le prompt du serveur sont gardés 10 minutes, et le LLM ne « réfléchit » pas
// avant de répondre (reasoning désactivé : 2 à 3 fois plus rapide pour remplir un formulaire).
const { Client, StreamableHTTPClientTransport } = require('@modelcontextprotocol/client');
const { assistantError, callOpenRouter, transcribe } = require('./openRouter');
const { findAddress } = require('./findAddress');

const DEFAULT_MODEL = 'anthropic/claude-haiku-5.5';

// Garde-fou : au plus 5 allers-retours d'outils par message de l'utilisateur
const MAX_TOOL_ROUNDS = 5;

// Dans l'app, l'IA remplit le formulaire avec update_draft et ne crée rien : l'utilisateur appuie
// sur « Créer un événement ». create_event et preview_event ne sont donc pas donnés au LLM.
// search_address non plus : le backend cherche lui-même l'adresse du lieu (withAddress),
// et l'app montre la liste des adresses quand il y a un doute.
const HIDDEN_TOOLS = ['create_event', 'preview_event', 'search_address'];

// Les champs du formulaire que l'IA peut lire et remplir
const FORM_FIELDS = [
  'title',
  'description',
  'type',
  'date',
  'format',
  'address',
  'place',
  'onlineUrl',
  'visibility',
  'showGuestList',
  'hasPhoto', // une photo de couverture est déjà choisie (dans le formulaire seulement)
];

// Un outil de l'app, pas du serveur MCP : il ne touche pas aux données de MyEvent, il demande
// à l'app de dessiner la photo de couverture (route POST /ai/cover-image, appelée par le front)
const COVER_TOOL = {
  type: 'function',
  function: {
    name: 'generate_cover',
    description:
      "Demande à l'app de dessiner la photo de couverture de l'événement avec une IA d'images. " +
      "Rien n'est créé : l'image remplace la photo du formulaire.",
    parameters: {
      type: 'object',
      properties: {
        description: {
          type: 'string',
          description:
            "L'image à dessiner, en français (ex. « Une table de raclette dans un chalet »)",
        },
      },
      required: ['description'],
    },
  },
};

// La réponse quand l'image est demandée : l'app affiche « Je dessine… » pendant le dessin
const DRAWING = 'Je dessine ta photo…';

// Ajouté au prompt du serveur MCP : ce qui change quand l'assistant tourne dans l'app
const APP_RULES = [
  "Ici tu es l'assistant vocal du formulaire de création de l'app MyEvent.",
  'Ces règles priment sur le scénario ci-dessus : pas de preview_event, pas de récapitulatif,',
  "pas de demande de confirmation. L'utilisateur voit le formulaire se remplir sous ses yeux.",
  "Les messages de l'utilisateur sont des transcriptions de sa voix : il peut y avoir des fautes.",
  "À l'ouverture, l'app a déjà demandé : « Hello ! Donne-moi le nom, la date, l'heure et le lieu de ton event ! »",
  '',
  'Ordre des questions, une seule chose par question :',
  '1. D’abord ce qui manque parmi ce que l’app a demandé, un élément à la fois : date et heure,',
  '   puis lieu. Le nom ne se demande pas : invente-le s’il manque (voir plus bas).',
  '2. Seulement quand la date, l’heure et le lieu sont connus : si description est vide dans le',
  '   formulaire, demande une seule fois « Tu veux ajouter une description ? ».',
  '3. Puis le type, seulement si tu ne peux pas le deviner.',
  '4. Puis la photo de couverture (voir plus bas).',
  'Ne demande jamais public ou privé : le formulaire est privé par défaut et l’utilisateur',
  'change lui-même s’il le veut. Dans update_draft, renvoie la visibility du formulaire telle quelle.',
  'La description : s’il dicte un texte (« mets : … »), mets-le tel quel en corrigeant seulement',
  'la ponctuation. S’il dit oui ou donne des idées, écris-la toi-même d’après ce que tu sais',
  '(2 phrases courtes et chaleureuses, tutoiement). S’il refuse, n’en parle plus.',
  'Elle va dans le champ description de update_draft. Elle est facultative.',
  '',
  "Dès que l'utilisateur donne une info, appelle update_draft avec TOUS les champs connus,",
  "y compris ceux déjà remplis dans le formulaire : l'app remplit son formulaire avec les champs valides.",
  'Pour type : anniv, mariage, apero, concert, ou sinon un type court et parlant',
  '(ex. « Soirée indienne », « Baptême »), jamais « autre ». Déduis-le du nom ou de ce qu’il dit',
  '(« raclette entre potes » → apero) : ne demande le type que si tu ne peux pas le deviner.',
  'Un lieu donné (même « chez Léa », « chez moi ») → format inPerson, un lien → virtual.',
  'Ne demande jamais « sur place ou en ligne » : sans lieu ni lien, demande « Où ça se passe ? ».',
  "S'il ne donne pas de nom, invente un titre court et accrocheur qui correspond à l'événement",
  '(32 caractères maximum, ex. « Apéro de Noël chez Léa ») et mets-le dans title sans le demander.',
  "Pour un lieu sur place, mets dans place ce que l'utilisateur a dit, tel quel, sans « à » devant",
  '(ex. « Lyon », « 10 rue de la Paix Paris », « Le Perchoir Paris », « Chez moi »).',
  "Ne mets jamais address toi-même : l'app cherche l'adresse et le résultat de update_draft dit",
  'si le lieu est trouvé, ou s’il est à choisir dans la liste. À choisir : ta réponse est seulement',
  '« Choisis ton adresse dans la liste ? ». Ne cite jamais d’adresse.',
  'Quand il a choisi (« J’ai choisi l’adresse … », « Je garde … comme lieu »), ou si address ou place',
  'est déjà rempli dans le formulaire, le lieu est choisi : renvoie-le tel quel (même champ, même texte)',
  'et ne repose plus de question dessus.',
  '',
  'Va droit au but. Tu ne répètes jamais ce qui est rempli, tu ne résumes pas, tu ne confirmes pas,',
  'tu ne commentes pas (jamais « Super », « Parfait », « Génial », « Très bien »).',
  "Ne parle jamais de la carte ni des avertissements des outils : l'app les montre déjà.",
  'Ta réponse est une seule phrase de 10 mots au plus : la question sur UN élément qui manque',
  '(ex. « Quel jour et à quelle heure ? », « Où ça se passe ? »).',
  "Une question se termine toujours par « ? » : l'app réécoute l'utilisateur après chaque question.",
  '',
  'La photo de couverture : quand il ne manque plus rien, que le lieu est choisi et que hasPhoto',
  'est false dans le formulaire, demande une seule fois :',
  '« Tu veux que je génère une photo de couverture ? Décris-moi l’image. »',
  "S'il décrit une image ou dit oui, appelle generate_cover avec la description de l'image",
  "(s'il dit juste oui, invente-la d'après l'événement). L'app demande ensuite « Tu en veux une autre ? » :",
  "s'il en veut une autre, rappelle generate_cover avec la nouvelle description.",
  "S'il refuse, ou si hasPhoto est true (photo choisie à la main), ne propose plus de photo.",
  '',
  'Quand il ne manque plus rien, que le lieu est choisi et que la photo est réglée, réponds seulement :',
  '« C’est prêt ! Appuie sur Créer un événement pour envoyer tes invitations. »',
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
    // Pas de réflexion avant de répondre : remplir un formulaire n'en a pas besoin, et c'est plus rapide
    reasoning: { enabled: false },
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

// Pareil, mais {} si les arguments sont illisibles
function safeArguments(call) {
  try {
    return toolArguments(call) ?? {};
  } catch {
    return {};
  }
}

// Le lieu dit par l'utilisateur (place) devient une adresse quand l'IGN la trouve sans doute possible
// (« Lyon », « 10 rue de la paix Paris »). Sinon il reste dans place, et l'app montre la liste des
// adresses (toChoose). Un lieu déjà choisi dans le formulaire ne change pas.
async function withAddress(args, form) {
  const place = typeof args.place === 'string' ? args.place.trim() : '';
  if (!place || args.address || args.format === 'virtual' || place === form.place) {
    return { args, found: false, toChoose: false };
  }
  const address = await findAddress(place);
  if (!address) return { args, found: false, toChoose: true };
  const { place: _said, ...rest } = args;
  return { args: { ...rest, address }, found: true, toChoose: false };
}

// Lieu à choisir dans la liste de l'app : la réponse est toujours celle-ci (le LLM l'oublie parfois)
const CHOOSE_PLACE = 'Choisis ton adresse dans la liste ?';

// Les outils et le prompt du serveur MCP changent rarement : on les garde 10 minutes
// (le prompt contient la date du jour) au lieu de les redemander à chaque message
const CACHE_MS = 10 * 60 * 1000;
let mcpCache = null; // { tools, prompt, until }

// Pour les tests : repartir sans rien en mémoire
function resetMcpCache() {
  mcpCache = null;
}

// Connexion au serveur MCP, puis ses outils et son prompt (en mémoire si possible).
// Toute panne ici (adresse fausse, serveur éteint ou en veille) devient une erreur « mcp ».
async function openMcp(token) {
  let mcp;
  try {
    mcp = await connectMcp(token);
    if (!mcpCache || Date.now() > mcpCache.until) {
      const { tools } = await mcp.listTools();
      const prompt = await mcp.getPrompt({ name: 'creer-evenement', arguments: {} });
      mcpCache = { tools, prompt, until: Date.now() + CACHE_MS };
    }
    return { mcp, tools: mcpCache.tools, prompt: mcpCache.prompt };
  } catch (error) {
    await mcp?.close().catch(() => {});
    throw assistantError('mcp', `Serveur MCP (${process.env.MCP_URL}) : ${error.message}`);
  }
}

// Ferme une connexion MCP qui ne servira pas (ou qui a échoué : rien à fermer)
function closeLater(mcpPromise) {
  mcpPromise.then(({ mcp }) => mcp.close()).catch(() => {});
}

// messages : la conversation en texte, [{ role: 'user' | 'assistant', content: '...' }]
// form : le formulaire tel qu'il est dans l'app (champs déjà remplis, à la main ou par l'IA)
// audio (facultatif) : le nouveau message de l'utilisateur, en enregistrement vocal (transcrit ici)
// Renvoie { heard, reply, draft, missing } : heard = le texte entendu (ou null sans audio),
// draft = le brouillon complet du formulaire (ou null), missing = les champs obligatoires qui
// manquent encore (ou null si update_draft n'a pas été appelé).
// Rien entendu dans l'audio : heard vaut '' et l'IA n'est pas appelée (reply null).
async function runEventAssistant({ token, messages, form, audio }) {
  if (!process.env.OPEN_ROUTER_API_KEY || !process.env.MCP_URL) {
    throw assistantError('config', 'OPEN_ROUTER_API_KEY ou MCP_URL manquant dans le .env');
  }

  // Connexion au serveur MCP pendant la transcription (les deux en même temps)
  const mcpPromise = openMcp(token);
  mcpPromise.catch(() => {}); // une panne MCP est lue plus bas (await), pas ici
  let heard = null;
  if (audio) {
    try {
      heard = await transcribe(audio);
    } catch (error) {
      closeLater(mcpPromise);
      throw error;
    }
    if (!heard) {
      closeLater(mcpPromise);
      return { heard, reply: null, draft: null, missing: null };
    }
    messages = [...messages, { role: 'user', content: heard.slice(0, 2000) }];
  }
  const { mcp, tools, prompt } = await mcpPromise;

  try {
    // 1. Les outils du serveur MCP, sauf ceux cachés dans l'app
    // (plus generate_cover, l'outil de l'app pour la photo)
    const llmTools = [
      ...tools.filter((t) => !HIDDEN_TOOLS.includes(t.name)).map(toLlmTool),
      COVER_TOOL,
    ];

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
    let placeToChoose = false;
    let cover = null; // la description de la photo à dessiner, si l'IA l'a demandée // le dernier update_draft a laissé un lieu à choisir dans la liste

    for (let round = 0; round <= MAX_TOOL_ROUNDS; round++) {
      const { message } = await askLlm(history, llmTools);
      // La réponse du LLM est ajoutée telle quelle (avec ses demandes d'outils)
      history.push(message);

      // Plus d'outil demandé : la réponse est le texte du LLM
      // (on regarde tool_calls, pas finish_reason : OpenRouter met parfois « stop » avec des outils)
      if (!message.tool_calls?.length) {
        const reply = withoutMarkdown(messageText(message.content));
        if (placeToChoose && draft?.place) return { heard, reply: CHOOSE_PLACE, draft, missing };
        // Image demandée : le front la dessine avec cover (la description), en affichant DRAWING
        if (cover) return { heard, reply: DRAWING, draft, missing, cover };
        return { heard, reply: reply || LOST_REPLY, draft, missing };
      }

      // Le LLM demande un ou plusieurs outils : on les appelle sur le serveur MCP,
      // et chaque résultat devient un message « tool » lié à sa demande (tool_call_id)
      for (const call of message.tool_calls) {
        const name = call.function.name;
        let content;

        if (name === 'generate_cover') {
          // Pas d'appel au serveur MCP : on garde la description, l'app dessine l'image
          const description = String(safeArguments(call).description ?? '').trim();
          if (description.length >= 3) {
            cover = description.slice(0, 500);
            content = `Image demandée, l'app la dessine. Réponds seulement « ${DRAWING} ».`;
          } else {
            content = "Erreur : décris l'image (3 caractères au moins).";
          }
        } else if (HIDDEN_TOOLS.includes(name)) {
          content = "Erreur : outil indisponible dans l'app, utilise update_draft.";
        } else {
          try {
            let args = toolArguments(call);
            let found = false;
            let toChoose = false;
            if (name === 'update_draft')
              ({ args, found, toChoose } = await withAddress(args, cleanForm(form)));
            const result = await mcp.callTool({ name, arguments: args });
            // Le dernier brouillon fait foi : le LLM y met TOUS les champs connus, donc un champ
            // absent a été retiré (ex. « Chez moi » remplacé par une adresse à choisir)
            if (name === 'update_draft' && !result.isError) {
              draft = result.structuredContent.draft;
              missing = result.structuredContent.missing;
              placeToChoose = toChoose;
            }
            content = toolText(result);
            if (found) content += '\nLieu trouvé et rempli : le lieu est choisi, n’en parle pas.';
            if (toChoose)
              content += `\nLieu à choisir dans la liste de l’app : réponds « ${CHOOSE_PLACE} ».`;
          } catch (error) {
            // Arguments illisibles ou outil inconnu : le LLM lit l'erreur et réessaie
            content = `Erreur : ${error.message}`;
          }
        }

        history.push({ role: 'tool', tool_call_id: call.id, name, content });
      }
    }

    // Trop d'allers-retours : on s'arrête proprement plutôt que de boucler
    return { heard, reply: LOST_REPLY, draft, missing };
  } finally {
    await mcp.close();
  }
}

module.exports = { runEventAssistant, resetMcpCache, HIDDEN_TOOLS };
