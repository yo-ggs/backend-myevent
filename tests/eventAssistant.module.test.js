// Assistant IA : modules/eventAssistant.js (client MCP + Mistral)
// Mistral (fetch) et le serveur MCP sont remplacés par des faux : on vérifie la boucle d'outils
// sans réseau et sans clé API.
jest.mock('@modelcontextprotocol/client', () => ({
  Client: jest.fn(),
  StreamableHTTPClientTransport: jest.fn(),
}));

const { Client, StreamableHTTPClientTransport } = require('@modelcontextprotocol/client');
const { runEventAssistant } = require('../modules/eventAssistant');

// Le faux serveur MCP
const mcp = {
  connect: jest.fn(),
  close: jest.fn(),
  listTools: jest.fn(),
  getPrompt: jest.fn(),
  callTool: jest.fn(),
};

const draft = { title: 'Apéro', format: 'inPerson', place: 'Chez moi', visibility: 'private' };
const messages = [{ role: 'user', content: 'Un apéro samedi chez moi' }];

beforeEach(() => {
  jest.resetAllMocks();
  process.env.MCP_URL = 'http://mcp.test/mcp';
  process.env.MISTRAL_API_KEY = 'cle-test';
  delete process.env.MISTRAL_MODEL;
  global.fetch = jest.fn();
  Client.mockImplementation(() => mcp);
  mcp.listTools.mockResolvedValue({
    tools: [
      {
        name: 'search_address',
        description: 'Adresses',
        inputSchema: { $schema: 'https://json-schema.org/draft/2020-12/schema', type: 'object' },
      },
      { name: 'preview_event', description: 'Récap', inputSchema: { type: 'object' } },
      { name: 'create_event', description: 'Crée', inputSchema: { type: 'object' } },
    ],
  });
  mcp.getPrompt.mockResolvedValue({
    messages: [{ role: 'user', content: { type: 'text', text: 'PROMPT DU SERVEUR MCP' } }],
  });
});

// Réponses types de Mistral (format de l'API /v1/chat/completions)
const mistralReply = (choice) => ({ ok: true, json: async () => ({ choices: [choice] }) });
const textAnswer = (text) =>
  mistralReply({ finish_reason: 'stop', message: { role: 'assistant', content: text } });
const toolCall = (name, args, id = 'call_1') =>
  mistralReply({
    finish_reason: 'tool_calls',
    message: {
      role: 'assistant',
      content: '',
      tool_calls: [{ id, type: 'function', function: { name, arguments: JSON.stringify(args) } }],
    },
  });

// Le corps JSON envoyé à Mistral au n-ième appel
const sentBody = (n) => JSON.parse(fetch.mock.calls[n][1].body);

describe('runEventAssistant', () => {
  it('se connecte au serveur MCP avec le token de l’utilisateur', async () => {
    fetch.mockResolvedValue(textAnswer('Quel nom ?'));

    await runEventAssistant({ token: 'token-ai', messages });

    expect(StreamableHTTPClientTransport).toHaveBeenCalledWith(new URL('http://mcp.test/mcp'), {
      requestInit: { headers: { Authorization: 'Bearer token-ai' } },
    });
    expect(mcp.close).toHaveBeenCalled();
  });

  it('envoie à Mistral la clé, le prompt du serveur MCP et ses outils (sauf create_event)', async () => {
    fetch.mockResolvedValue(textAnswer('Quel nom ?'));

    const result = await runEventAssistant({ token: 'token-ai', messages });

    const [url, options] = fetch.mock.calls[0];
    expect(url).toBe('https://api.mistral.ai/v1/chat/completions');
    expect(options.headers.Authorization).toBe('Bearer cle-test');

    const body = sentBody(0);
    expect(body.model).toBe('ministral-14b-latest');
    expect(body.messages[0].role).toBe('system');
    expect(body.messages[0].content).toContain('PROMPT DU SERVEUR MCP');
    expect(body.messages[0].content).toContain('bouton « Créer »');
    expect(body.messages.slice(1)).toEqual(messages);
    expect(body.tools.map((t) => t.function.name)).toEqual(['search_address', 'preview_event']);
    // $schema retiré
    expect(body.tools[0]).toEqual({
      type: 'function',
      function: { name: 'search_address', description: 'Adresses', parameters: { type: 'object' } },
    });
    expect(result).toEqual({ reply: 'Quel nom ?', draft: null, onMap: null });
  });

  it('utilise le modèle choisi dans MISTRAL_MODEL', async () => {
    process.env.MISTRAL_MODEL = 'mistral-large-latest';
    fetch.mockResolvedValue(textAnswer('Quel nom ?'));

    await runEventAssistant({ token: 'token-ai', messages });

    expect(sentBody(0).model).toBe('mistral-large-latest');
  });

  it('appelle preview_event sur le serveur MCP et renvoie le brouillon', async () => {
    fetch
      .mockResolvedValueOnce(toolCall('preview_event', draft))
      .mockResolvedValueOnce(textAnswer('Vérifie la carte et appuie sur Créer.'));
    mcp.callTool.mockResolvedValue({
      content: [{ type: 'text', text: 'Récapitulatif…' }],
      structuredContent: { draft, onMap: false },
    });

    const result = await runEventAssistant({ token: 'token-ai', messages });

    expect(mcp.callTool).toHaveBeenCalledWith({ name: 'preview_event', arguments: draft });
    expect(result).toEqual({
      reply: 'Vérifie la carte et appuie sur Créer.',
      draft,
      onMap: false,
    });

    // 2e appel à Mistral : sa demande d'outil telle quelle, puis le résultat lié par tool_call_id
    const history = sentBody(1).messages;
    expect(history[2].tool_calls[0].id).toBe('call_1');
    expect(history[3]).toEqual({
      role: 'tool',
      tool_call_id: 'call_1',
      name: 'preview_event',
      content: 'Récapitulatif…',
    });
  });

  it('accepte des arguments déjà en objet', async () => {
    fetch
      .mockResolvedValueOnce(
        mistralReply({
          finish_reason: 'tool_calls',
          message: {
            role: 'assistant',
            tool_calls: [
              { id: 'c1', function: { name: 'search_address', arguments: { query: 'paris' } } },
            ],
          },
        }),
      )
      .mockResolvedValueOnce(textAnswer('Laquelle ?'));
    mcp.callTool.mockResolvedValue({ content: [{ type: 'text', text: '1. Paris' }] });

    await runEventAssistant({ token: 'token-ai', messages });

    expect(mcp.callTool).toHaveBeenCalledWith({
      name: 'search_address',
      arguments: { query: 'paris' },
    });
  });

  it('transmet une erreur d’outil à Mistral sans garder de brouillon', async () => {
    fetch
      .mockResolvedValueOnce(toolCall('preview_event', { title: '' }))
      .mockResolvedValueOnce(textAnswer('Quel nom veux-tu ?'));
    mcp.callTool.mockResolvedValue({
      isError: true,
      content: [{ type: 'text', text: 'Input validation error: title' }],
    });

    const result = await runEventAssistant({ token: 'token-ai', messages });

    expect(sentBody(1).messages[3].content).toBe('Erreur : Input validation error: title');
    expect(result.draft).toBeNull();
  });

  it('refuse create_event même si Mistral le demande', async () => {
    fetch
      .mockResolvedValueOnce(toolCall('create_event', draft))
      .mockResolvedValueOnce(textAnswer('Appuie sur Créer.'));

    await runEventAssistant({ token: 'token-ai', messages });

    expect(mcp.callTool).not.toHaveBeenCalled();
    expect(sentBody(1).messages[3].content).toContain('indisponible');
  });

  it('retire le gras et les titres markdown de la réponse', async () => {
    fetch.mockResolvedValueOnce(textAnswer('## Récap\nAppuie sur **« Créer »** ou __modifie__.'));

    const result = await runEventAssistant({ token: 'token-ai', messages });

    expect(result.reply).toBe('Récap\nAppuie sur « Créer » ou modifie.');
  });

  it('s’arrête après 5 allers-retours d’outils', async () => {
    fetch.mockImplementation(async () => toolCall('search_address', { query: 'paris' }));
    mcp.callTool.mockResolvedValue({ content: [{ type: 'text', text: '1. Paris' }] });

    const result = await runEventAssistant({ token: 'token-ai', messages });

    expect(fetch).toHaveBeenCalledTimes(6);
    expect(result.reply).toContain('redire');
  });

  // ---------- Erreurs : chaque panne a sa cause (reason), pour un message clair dans l'app ----------

  // Fausse réponse d'erreur de Mistral (reqPerMinute : l'en-tête de limite de requêtes)
  const mistralError = (status, reqPerMinute) => ({
    ok: false,
    status,
    headers: new Headers(
      reqPerMinute === undefined ? {} : { 'x-ratelimit-limit-req-minute': reqPerMinute },
    ),
    json: async () => ({ message: 'erreur' }),
  });

  it('clé refusée par Mistral (401) → mistralKey, et ferme la connexion MCP', async () => {
    fetch.mockResolvedValue(mistralError(401));

    await expect(runEventAssistant({ token: 'token-ai', messages })).rejects.toMatchObject({
      reason: 'mistralKey',
      message: expect.stringContaining('Mistral HTTP 401'),
    });
    expect(mcp.close).toHaveBeenCalled();
  });

  it('trop de requêtes (429) → mistralLimit', async () => {
    fetch.mockResolvedValue(mistralError(429, '2'));

    await expect(runEventAssistant({ token: 'token-ai', messages })).rejects.toMatchObject({
      reason: 'mistralLimit',
    });
  });

  it('429 avec une limite à 0 requête par minute → mistralModel (modèle non autorisé)', async () => {
    fetch.mockResolvedValue(mistralError(429, '0'));

    await expect(runEventAssistant({ token: 'token-ai', messages })).rejects.toMatchObject({
      reason: 'mistralModel',
    });
  });

  it('autre erreur ou Mistral injoignable → mistral', async () => {
    fetch.mockResolvedValueOnce(mistralError(500));
    await expect(runEventAssistant({ token: 'token-ai', messages })).rejects.toMatchObject({
      reason: 'mistral',
    });

    fetch.mockRejectedValueOnce(new Error('fetch failed'));
    await expect(runEventAssistant({ token: 'token-ai', messages })).rejects.toMatchObject({
      reason: 'mistral',
      message: expect.stringContaining('Mistral injoignable'),
    });
  });

  it('serveur MCP injoignable → mcp, sans appeler Mistral', async () => {
    mcp.connect.mockRejectedValue(new Error('fetch failed'));

    await expect(runEventAssistant({ token: 'token-ai', messages })).rejects.toMatchObject({
      reason: 'mcp',
      message: expect.stringContaining('http://mcp.test/mcp'),
    });
    expect(fetch).not.toHaveBeenCalled();
  });

  it('MCP_URL ou MISTRAL_API_KEY manquant → config', async () => {
    delete process.env.MCP_URL;

    await expect(runEventAssistant({ token: 'token-ai', messages })).rejects.toMatchObject({
      reason: 'config',
    });
    expect(Client).not.toHaveBeenCalled();
  });
});
