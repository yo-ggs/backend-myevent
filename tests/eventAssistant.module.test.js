// Assistant vocal : modules/eventAssistant.js (client MCP + LLM via OpenRouter)
// OpenRouter (fetch) et le serveur MCP sont remplacés par des faux : on vérifie la boucle d'outils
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
  process.env.OPEN_ROUTER_API_KEY = 'cle-test';
  delete process.env.OPEN_ROUTER_MODEL;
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
      { name: 'update_draft', description: 'Brouillon', inputSchema: { type: 'object' } },
    ],
  });
  mcp.getPrompt.mockResolvedValue({
    messages: [{ role: 'user', content: { type: 'text', text: 'PROMPT DU SERVEUR MCP' } }],
  });
});

// Réponses types d'OpenRouter (format /chat/completions, le même qu'OpenAI)
const llmReply = (choice) => ({ ok: true, json: async () => ({ choices: [choice] }) });
const textAnswer = (text) =>
  llmReply({ finish_reason: 'stop', message: { role: 'assistant', content: text } });
const toolCall = (name, args, id = 'call_1') =>
  llmReply({
    finish_reason: 'tool_calls',
    message: {
      role: 'assistant',
      content: '',
      tool_calls: [{ id, type: 'function', function: { name, arguments: JSON.stringify(args) } }],
    },
  });

// Résultat de l'outil update_draft sur le serveur MCP
const draftResult = (value, missing = []) => ({
  content: [{ type: 'text', text: 'Brouillon mis à jour' }],
  structuredContent: { draft: value, errors: {}, missing },
});

// Le corps JSON envoyé à OpenRouter au n-ième appel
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

  it('envoie à OpenRouter la clé, le prompt du serveur MCP et ses outils (sauf création et récap)', async () => {
    fetch.mockResolvedValue(textAnswer('Quel nom ?'));

    const result = await runEventAssistant({ token: 'token-ai', messages });

    const [url, options] = fetch.mock.calls[0];
    expect(url).toBe('https://openrouter.ai/api/v1/chat/completions');
    expect(options.headers.Authorization).toBe('Bearer cle-test');

    const body = sentBody(0);
    expect(body.model).toBe('anthropic/claude-haiku-5.5');
    expect(body.messages[0].role).toBe('system');
    expect(body.messages[0].content).toContain('PROMPT DU SERVEUR MCP');
    expect(body.messages[0].content).toContain('appelle update_draft');
    expect(body.messages.slice(1)).toEqual(messages);
    expect(body.tools.map((t) => t.function.name)).toEqual(['search_address', 'update_draft']);
    // $schema retiré
    expect(body.tools[0]).toEqual({
      type: 'function',
      function: { name: 'search_address', description: 'Adresses', parameters: { type: 'object' } },
    });
    expect(result).toEqual({ reply: 'Quel nom ?', draft: null, missing: null });
  });

  it('utilise le modèle choisi dans OPEN_ROUTER_MODEL', async () => {
    process.env.OPEN_ROUTER_MODEL = 'google/gemma-4-31b-it:free';
    fetch.mockResolvedValue(textAnswer('Quel nom ?'));

    await runEventAssistant({ token: 'token-ai', messages });

    expect(sentBody(0).model).toBe('google/gemma-4-31b-it:free');
  });

  it('donne au LLM le formulaire actuel (champs connus seulement)', async () => {
    fetch.mockResolvedValue(textAnswer('Quel nom ?'));

    await runEventAssistant({
      token: 'token-ai',
      messages,
      form: { title: 'Apéro', showGuestList: true, coverImage: 'x', date: 12 },
    });

    expect(sentBody(0).messages[0].content).toContain(
      'Formulaire actuel : {"title":"Apéro","showGuestList":true}',
    );
  });

  it('appelle update_draft sur le serveur MCP et renvoie le brouillon et ce qui manque', async () => {
    fetch
      .mockResolvedValueOnce(toolCall('update_draft', draft))
      .mockResolvedValueOnce(textAnswer('Quel type d’événement ?'));
    mcp.callTool.mockResolvedValue(draftResult(draft, ['type', 'date']));

    const result = await runEventAssistant({ token: 'token-ai', messages });

    expect(mcp.callTool).toHaveBeenCalledWith({ name: 'update_draft', arguments: draft });
    expect(result).toEqual({ reply: 'Quel type d’événement ?', draft, missing: ['type', 'date'] });

    // 2e appel au LLM : sa demande d'outil telle quelle, puis le résultat lié par tool_call_id
    const history = sentBody(1).messages;
    expect(history[2].tool_calls[0].id).toBe('call_1');
    expect(history[3]).toEqual({
      role: 'tool',
      tool_call_id: 'call_1',
      name: 'update_draft',
      content: 'Brouillon mis à jour',
    });
  });

  it('le dernier brouillon fait foi : un champ retiré disparaît', async () => {
    const withoutPlace = { title: 'Apéro', format: 'inPerson' };
    fetch
      .mockResolvedValueOnce(toolCall('update_draft', draft, 'c1'))
      .mockResolvedValueOnce(toolCall('update_draft', withoutPlace, 'c2'))
      .mockResolvedValueOnce(textAnswer('Quelle adresse ?'));
    mcp.callTool
      .mockResolvedValueOnce(draftResult(draft))
      .mockResolvedValueOnce(draftResult(withoutPlace, ['address']));

    const result = await runEventAssistant({ token: 'token-ai', messages });

    expect(result.draft).toEqual(withoutPlace);
    expect(result.missing).toEqual(['address']);
  });

  it('accepte des arguments déjà en objet', async () => {
    fetch
      .mockResolvedValueOnce(
        llmReply({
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

  it('transmet une erreur d’outil au LLM sans garder de brouillon', async () => {
    fetch
      .mockResolvedValueOnce(toolCall('update_draft', { showGuestList: 'oui' }))
      .mockResolvedValueOnce(textAnswer('Quel nom veux-tu ?'));
    mcp.callTool.mockResolvedValue({
      isError: true,
      content: [{ type: 'text', text: 'Input validation error: showGuestList' }],
    });

    const result = await runEventAssistant({ token: 'token-ai', messages });

    expect(sentBody(1).messages[3].content).toBe('Erreur : Input validation error: showGuestList');
    expect(result.draft).toBeNull();
  });

  it.each(['create_event', 'preview_event'])(
    'refuse %s même si le LLM le demande',
    async (name) => {
      fetch
        .mockResolvedValueOnce(toolCall(name, draft))
        .mockResolvedValueOnce(textAnswer('Appuie sur Créer.'));

      await runEventAssistant({ token: 'token-ai', messages });

      expect(mcp.callTool).not.toHaveBeenCalled();
      expect(sentBody(1).messages[3].content).toContain('utilise update_draft');
    },
  );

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

  const llmError = (status) => ({
    ok: false,
    status,
    json: async () => ({ error: { code: status, message: 'erreur' } }),
  });

  it.each([
    [401, 'llmKey'],
    [402, 'llmCredit'],
    [429, 'llmLimit'],
    [500, 'llm'],
  ])('OpenRouter répond %i → %s, et la connexion MCP est fermée', async (status, reason) => {
    fetch.mockResolvedValue(llmError(status));

    await expect(runEventAssistant({ token: 'token-ai', messages })).rejects.toMatchObject({
      reason,
      message: expect.stringContaining(`OpenRouter HTTP ${status}`),
    });
    expect(mcp.close).toHaveBeenCalled();
  });

  it('OpenRouter injoignable, ou erreur dans une réponse 200 → llm', async () => {
    fetch.mockRejectedValueOnce(new Error('fetch failed'));
    await expect(runEventAssistant({ token: 'token-ai', messages })).rejects.toMatchObject({
      reason: 'llm',
      message: expect.stringContaining('OpenRouter injoignable'),
    });

    fetch.mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({ error: { message: 'Provider returned error' } }),
    });
    await expect(runEventAssistant({ token: 'token-ai', messages })).rejects.toMatchObject({
      reason: 'llm',
    });
  });

  it('serveur MCP injoignable → mcp, sans appeler OpenRouter', async () => {
    mcp.connect.mockRejectedValue(new Error('fetch failed'));

    await expect(runEventAssistant({ token: 'token-ai', messages })).rejects.toMatchObject({
      reason: 'mcp',
      message: expect.stringContaining('http://mcp.test/mcp'),
    });
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each(['MCP_URL', 'OPEN_ROUTER_API_KEY'])('%s manquant → config', async (variable) => {
    delete process.env[variable];

    await expect(runEventAssistant({ token: 'token-ai', messages })).rejects.toMatchObject({
      reason: 'config',
    });
    expect(Client).not.toHaveBeenCalled();
  });
});
