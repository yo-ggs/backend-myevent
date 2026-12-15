// Assistant vocal : modules/eventAssistant.js (client MCP + LLM via OpenRouter)
// OpenRouter (fetch) et le serveur MCP sont remplacés par des faux : on vérifie la boucle d'outils
// sans réseau et sans clé API.
jest.mock('@modelcontextprotocol/client', () => ({
  Client: jest.fn(),
  StreamableHTTPClientTransport: jest.fn(),
}));
// La recherche d'adresse (IGN) : testée à part dans findAddress.module.test.js
jest.mock('../modules/findAddress', () => ({ findAddress: jest.fn() }));

const { Client, StreamableHTTPClientTransport } = require('@modelcontextprotocol/client');
const { runEventAssistant, resetMcpCache } = require('../modules/eventAssistant');
const { findAddress } = require('../modules/findAddress');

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
  resetMcpCache(); // chaque test redemande les outils et le prompt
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
        inputSchema: { type: 'object' },
      },
      { name: 'preview_event', description: 'Récap', inputSchema: { type: 'object' } },
      { name: 'create_event', description: 'Crée', inputSchema: { type: 'object' } },
      {
        name: 'update_draft',
        description: 'Brouillon',
        // $schema est retiré avant d'envoyer l'outil au LLM
        inputSchema: { $schema: 'https://json-schema.org/draft/2020-12/schema', type: 'object' },
      },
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
    // Le lieu : une ville seule suffit, sinon l'app montre la liste de toutes les adresses
    expect(body.messages[0].content).toContain('Ne mets jamais address toi-même');
    expect(body.messages[0].content).toContain('« Choisis ton adresse dans la liste ? »');
    expect(body.messages.slice(1)).toEqual(messages);
    // search_address non plus : le backend cherche l'adresse lui-même.
    // En plus : generate_cover, l'outil de l'app pour la photo (pas sur le serveur MCP).
    expect(body.tools.map((t) => t.function.name)).toEqual(['update_draft', 'generate_cover']);
    expect(body.tools[0]).toEqual({
      type: 'function',
      function: { name: 'update_draft', description: 'Brouillon', parameters: { type: 'object' } },
    });
    expect(result).toEqual({ heard: null, reply: 'Quel nom ?', draft: null, missing: null });
    // Pas de réflexion avant de répondre : plus rapide
    expect(body.reasoning).toEqual({ enabled: false });
  });

  it('garde les outils et le prompt du serveur MCP en mémoire (pas redemandés au message suivant)', async () => {
    fetch.mockResolvedValue(textAnswer('Quel nom ?'));

    await runEventAssistant({ token: 'token-ai', messages });
    await runEventAssistant({ token: 'token-ai', messages });

    expect(mcp.connect).toHaveBeenCalledTimes(2); // une connexion par message (token de l'utilisateur)
    expect(mcp.listTools).toHaveBeenCalledTimes(1);
    expect(mcp.getPrompt).toHaveBeenCalledTimes(1);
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

    // « Chez moi » déjà choisi dans le formulaire : pas de liste à montrer
    const result = await runEventAssistant({
      token: 'token-ai',
      messages,
      form: { place: 'Chez moi' },
    });

    expect(mcp.callTool).toHaveBeenCalledWith({ name: 'update_draft', arguments: draft });
    expect(result).toEqual({
      heard: null,
      reply: 'Quel type d’événement ?',
      draft,
      missing: ['type', 'date'],
    });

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

  it('lieu à choisir → la réponse demande toujours de choisir dans la liste', async () => {
    fetch
      .mockResolvedValueOnce(toolCall('update_draft', draft))
      .mockResolvedValueOnce(textAnswer('C’est prêt !'));
    mcp.callTool.mockResolvedValue(draftResult(draft));

    const result = await runEventAssistant({ token: 'token-ai', messages });

    // Le LLM a oublié : le backend impose la question, et le dit au LLM dans le résultat de l'outil
    expect(result.reply).toBe('Choisis ton adresse dans la liste ?');
    expect(sentBody(1).messages[3].content).toBe(
      'Brouillon mis à jour\nLieu à choisir dans la liste de l’app : ' +
        'réponds « Choisis ton adresse dans la liste ? ».',
    );
  });

  it('lieu trouvé sans doute (« Lyon ») → mis dans address à la place de place', async () => {
    const said = { title: 'Apéro', format: 'inPerson', place: 'Lyon' };
    const found = { title: 'Apéro', format: 'inPerson', address: 'Lyon' };
    findAddress.mockResolvedValue('Lyon');
    fetch
      .mockResolvedValueOnce(toolCall('update_draft', said))
      .mockResolvedValueOnce(textAnswer('Quel jour ?'));
    mcp.callTool.mockResolvedValue(draftResult(found, ['date']));

    const result = await runEventAssistant({ token: 'token-ai', messages });

    expect(findAddress).toHaveBeenCalledWith('Lyon');
    expect(mcp.callTool).toHaveBeenCalledWith({ name: 'update_draft', arguments: found });
    expect(result.draft).toEqual(found);
    expect(sentBody(1).messages[3].content).toBe(
      'Brouillon mis à jour\nLieu trouvé et rempli : le lieu est choisi, n’en parle pas.',
    );
  });

  it('lieu déjà choisi dans le formulaire, adresse donnée ou en ligne → pas de recherche', async () => {
    const calls = [
      { args: draft, form: { place: 'Chez moi' } }, // « Je garde Chez moi » : déjà choisi
      { args: { format: 'inPerson', address: 'Lyon' }, form: {} },
      { args: { format: 'virtual', place: 'Zoom' }, form: {} },
    ];
    for (const { args, form } of calls) {
      fetch
        .mockResolvedValueOnce(toolCall('update_draft', args))
        .mockResolvedValueOnce(textAnswer('C’est prêt !'));
      mcp.callTool.mockResolvedValueOnce(draftResult(args));
      await runEventAssistant({ token: 'token-ai', messages, form });
      expect(mcp.callTool).toHaveBeenLastCalledWith({ name: 'update_draft', arguments: args });
    }
    expect(findAddress).not.toHaveBeenCalled();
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

  it('appelle les outils même quand OpenRouter répond finish_reason « stop »', async () => {
    fetch
      .mockResolvedValueOnce(
        llmReply({
          finish_reason: 'stop',
          message: {
            role: 'assistant',
            content: null,
            tool_calls: [
              { id: 'c1', function: { name: 'update_draft', arguments: JSON.stringify(draft) } },
            ],
          },
        }),
      )
      .mockResolvedValueOnce(textAnswer('Quel jour ?'));
    mcp.callTool.mockResolvedValue(draftResult(draft, ['date']));

    const form = { place: 'Chez moi' }; // lieu déjà choisi
    const result = await runEventAssistant({ token: 'token-ai', messages, form });

    expect(mcp.callTool).toHaveBeenCalled();
    expect(result).toMatchObject({ reply: 'Quel jour ?', draft });
  });

  it('accepte des arguments déjà en objet', async () => {
    fetch
      .mockResolvedValueOnce(
        llmReply({
          finish_reason: 'tool_calls',
          message: {
            role: 'assistant',
            tool_calls: [
              { id: 'c1', function: { name: 'update_draft', arguments: { title: 'Apéro' } } },
            ],
          },
        }),
      )
      .mockResolvedValueOnce(textAnswer('Quel jour ?'));
    mcp.callTool.mockResolvedValue(draftResult({ title: 'Apéro' }));

    await runEventAssistant({ token: 'token-ai', messages });

    expect(mcp.callTool).toHaveBeenCalledWith({
      name: 'update_draft',
      arguments: { title: 'Apéro' },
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

  // ---------- Photo de couverture (outil generate_cover de l'app) ----------

  it('generate_cover → pas d’appel au serveur MCP ; cover = la description, réponse « Je dessine… »', async () => {
    const description = 'Une table de raclette dans un chalet';
    fetch
      .mockResolvedValueOnce(toolCall('generate_cover', { description }))
      .mockResolvedValueOnce(textAnswer('Super idée, je lance le dessin !'));

    const result = await runEventAssistant({
      token: 'token-ai',
      messages,
      form: { title: 'Raclette', hasPhoto: false },
    });

    expect(mcp.callTool).not.toHaveBeenCalled();
    expect(result).toEqual({
      heard: null,
      reply: 'Je dessine ta photo…',
      draft: null,
      missing: null,
      cover: description,
    });
    expect(sentBody(0).messages[0].content).toContain(
      'Formulaire actuel : {"title":"Raclette","hasPhoto":false}',
    );
    expect(sentBody(0).messages[0].content).toContain('Tu veux que je génère une photo');
    expect(sentBody(1).messages[3].content).toContain("l'app la dessine");
  });

  it('generate_cover sans description → erreur rendue au LLM, pas d’image', async () => {
    fetch
      .mockResolvedValueOnce(toolCall('generate_cover', { description: '' }))
      .mockResolvedValueOnce(textAnswer('Décris-moi l’image ?'));

    const result = await runEventAssistant({ token: 'token-ai', messages });

    expect(sentBody(1).messages[3].content).toContain('Erreur : décris l');
    expect(result).toEqual({
      heard: null,
      reply: 'Décris-moi l’image ?',
      draft: null,
      missing: null,
    });
  });

  it.each(['create_event', 'preview_event', 'search_address'])(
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
    fetch.mockImplementation(async () => toolCall('update_draft', { title: 'Apéro' }));
    mcp.callTool.mockResolvedValue(draftResult({ title: 'Apéro' }));

    const result = await runEventAssistant({ token: 'token-ai', messages });

    expect(fetch).toHaveBeenCalledTimes(6);
    expect(result.reply).toContain('redire');
  });

  // ---------- Message à la voix (audio) ----------

  const audio = { name: 'voix.m4a', mimetype: 'audio/mp4', data: Buffer.from('faux audio') };
  // fetch : la transcription (/audio/transcriptions) renvoie heard, le LLM renvoie answer
  const mockVoice = (heard, answer) =>
    fetch.mockImplementation(async (url) =>
      url.endsWith('/audio/transcriptions')
        ? { ok: true, json: async () => ({ text: heard }) }
        : answer,
    );

  it('audio → transcrit, ajouté à la conversation, et renvoyé dans heard', async () => {
    mockVoice(' Un apéro samedi ', textAnswer('Quel nom ?'));
    const before = [
      { role: 'user', content: 'Bonjour' },
      { role: 'assistant', content: 'Décris ton event' },
    ];

    const result = await runEventAssistant({ token: 'token-ai', messages: before, audio });

    expect(result).toEqual({
      heard: 'Un apéro samedi',
      reply: 'Quel nom ?',
      draft: null,
      missing: null,
    });
    const llmCall = fetch.mock.calls.find(([url]) => url.endsWith('/chat/completions'));
    expect(JSON.parse(llmCall[1].body).messages.slice(1)).toEqual([
      ...before,
      { role: 'user', content: 'Un apéro samedi' },
    ]);
    expect(mcp.close).toHaveBeenCalled();
  });

  it('audio sans paroles → heard vide, le LLM n’est pas appelé, la connexion MCP est fermée', async () => {
    mockVoice('  ', textAnswer('jamais'));

    const result = await runEventAssistant({ token: 'token-ai', messages: [], audio });

    expect(result).toEqual({ heard: '', reply: null, draft: null, missing: null });
    expect(fetch).toHaveBeenCalledTimes(1); // la transcription seulement
    await new Promise((resolve) => setImmediate(resolve)); // fermeture en arrière-plan
    expect(mcp.close).toHaveBeenCalled();
  });

  it('transcription en panne → son erreur, et la connexion MCP est fermée', async () => {
    fetch.mockResolvedValue({
      ok: false,
      status: 402,
      json: async () => ({ error: { message: 'x' } }),
    });

    await expect(
      runEventAssistant({ token: 'token-ai', messages: [], audio }),
    ).rejects.toMatchObject({
      reason: 'llmCredit',
    });
    await new Promise((resolve) => setImmediate(resolve));
    expect(mcp.close).toHaveBeenCalled();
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
