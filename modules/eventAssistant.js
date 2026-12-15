// Assistant IA de création d'événement (route POST /ai/event-assistant).
// Ici le backend joue le rôle de CLIENT MCP + LLM :
// 1. il se connecte au serveur MCP (dépôt mcp-myevent) avec le token de l'utilisateur ;
// 2. il récupère les outils et le prompt du serveur, et les donne au LLM (Mistral) ;
// 3. il boucle : Mistral demande un outil → on l'appelle sur le serveur MCP → on lui rend le résultat.
// Changer de modèle Mistral : la variable MISTRAL_MODEL. Changer de fournisseur : seule la fonction
// askMistral et le format des messages changent ; le serveur MCP reste le même.
const { Client, StreamableHTTPClientTransport } = require('@modelcontextprotocol/client');

const MISTRAL_URL = 'https://api.mistral.ai/v1/chat/completions';
// Avec l'offre gratuite (testé le 15/12/2026), mistral-small et mistral-medium sont à 0 requête
// par minute ; ministral-14b passe, à 2 requêtes par minute.
const DEFAULT_MODEL = 'ministral-14b-latest';

// Garde-fou : au plus 5 allers-retours d'outils par message de l'utilisateur
const MAX_TOOL_ROUNDS = 5;

// Dans l'app, l'IA ne crée pas l'événement : l'utilisateur appuie sur « Créer » sur la carte
// récapitulative, et le front appelle POST /events. create_event n'est donc pas donné au LLM.
const HIDDEN_TOOLS = ['create_event'];

// Ajouté au prompt du serveur MCP : ce qui change quand l'assistant tourne dans l'app
const APP_RULES = [
  "Ici tu es dans l'app MyEvent et tu ne peux pas créer l'événement toi-même.",
  "Après preview_event, l'app affiche une carte récapitulative avec un bouton « Créer » :",
  "dis à l'utilisateur de la vérifier et d'appuyer sur « Créer », ou de te dire ce qu'il veut changer.",
  'Ne propose jamais de créer l’événement toi-même et ne dis jamais que tu le crées.',
  "Si l'utilisateur te demande de le créer, rappelle-lui d'appuyer sur « Créer » sur la carte.",
  "Réponds en texte simple, sans markdown (l'app n'affiche ni gras ni titres).",
].join('\n');

// L'app affiche du texte brut : on retire le gras et les titres markdown que le modèle met parfois
function withoutMarkdown(text) {
  return text.replace(/\*\*|__/g, '').replace(/^#+\s*/gm, '');
}

const LOST_REPLY = 'Je me suis un peu perdu. Peux-tu me redire ce que tu veux changer ?';

// Une erreur avec sa cause (reason), pour que la route affiche un message clair :
// config, mcp, mistralLimit, mistralModel, mistralKey ou mistral (voir ERRORS dans routes/ai.js)
function assistantError(reason, message) {
  return Object.assign(new Error(message), { reason });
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

// Un outil MCP au format attendu par Mistral (le même que celui d'OpenAI)
function toMistralTool(tool) {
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
  // Mistral n'a pas de champ « erreur » pour un résultat d'outil : on le dit dans le texte
  return result.isError ? `Erreur : ${text}` : text;
}

// Le texte d'une réponse de Mistral (une chaîne, ou une liste de morceaux)
function messageText(content) {
  if (typeof content === 'string') return content.trim();
  return (content ?? [])
    .filter((chunk) => chunk.type === 'text')
    .map((chunk) => chunk.text)
    .join('\n')
    .trim();
}

// Un appel à l'API de Mistral : renvoie le premier choix ({ message, finish_reason })
async function askMistral(messages, tools) {
  const response = await fetch(MISTRAL_URL, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${process.env.MISTRAL_API_KEY}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      model: process.env.MISTRAL_MODEL || DEFAULT_MODEL,
      messages,
      tools,
      tool_choice: 'auto', // le modèle décide s'il appelle un outil ou s'il répond
    }),
    signal: AbortSignal.timeout(30000),
  }).catch((error) => {
    // Pas de réponse du tout (réseau, délai de 30 s dépassé)
    throw assistantError('mistral', `Mistral injoignable : ${error.message}`);
  });
  const data = await response.json().catch(() => null);
  if (!response.ok) {
    const detail = `Mistral HTTP ${response.status} : ${JSON.stringify(data)?.slice(0, 200)}`;
    if (response.status === 401) throw assistantError('mistralKey', detail);
    if (response.status === 429) {
      // Limite à 0 requête par minute : ce modèle n'est pas ouvert à cette clé (offre gratuite)
      const modelBlocked = response.headers.get('x-ratelimit-limit-req-minute') === '0';
      throw assistantError(modelBlocked ? 'mistralModel' : 'mistralLimit', detail);
    }
    throw assistantError('mistral', detail);
  }
  return data.choices[0];
}

// Les arguments d'un appel d'outil : Mistral les envoie en texte JSON (ou parfois en objet)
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
// Renvoie { reply, draft, onMap } : draft = dernier brouillon vérifié par preview_event (ou null)
async function runEventAssistant({ token, messages }) {
  if (!process.env.MISTRAL_API_KEY || !process.env.MCP_URL) {
    throw assistantError('config', 'MISTRAL_API_KEY ou MCP_URL manquant dans le .env');
  }
  const { mcp, tools, prompt } = await openMcp(token);

  try {
    // 1. Les outils du serveur MCP, sauf ceux cachés dans l'app
    const mistralTools = tools.filter((t) => !HIDDEN_TOOLS.includes(t.name)).map(toMistralTool);

    // 2. Le prompt du serveur MCP (questions à poser, date du jour) + les règles propres à l'app
    const system = `${prompt.messages[0].content.text}\n\n${APP_RULES}`;

    // 3. La boucle
    const history = [
      { role: 'system', content: system },
      ...messages.map(({ role, content }) => ({ role, content })),
    ];
    let draft = null;
    let onMap = null;

    for (let round = 0; round <= MAX_TOOL_ROUNDS; round++) {
      const { message, finish_reason } = await askMistral(history, mistralTools);
      // La réponse de Mistral est ajoutée telle quelle (avec ses demandes d'outils)
      history.push(message);

      // Plus d'outil demandé : la réponse est le texte de Mistral
      if (finish_reason !== 'tool_calls' || !message.tool_calls?.length) {
        const reply = withoutMarkdown(messageText(message.content));
        return { reply: reply || LOST_REPLY, draft, onMap };
      }

      // Mistral demande un ou plusieurs outils : on les appelle sur le serveur MCP,
      // et chaque résultat devient un message « tool » lié à sa demande (tool_call_id)
      for (const call of message.tool_calls) {
        const name = call.function.name;
        let content;

        if (HIDDEN_TOOLS.includes(name)) {
          content = "Erreur : outil indisponible dans l'app.";
        } else {
          try {
            const result = await mcp.callTool({ name, arguments: toolArguments(call) });
            // Le dernier brouillon validé part au front, qui affiche la carte récapitulative
            if (name === 'preview_event' && !result.isError) {
              draft = result.structuredContent.draft;
              onMap = result.structuredContent.onMap;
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
    return { reply: LOST_REPLY, draft, onMap };
  } finally {
    await mcp.close();
  }
}

module.exports = { runEventAssistant, HIDDEN_TOOLS };
