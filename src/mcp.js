import { readFileSync } from 'node:fs';
import readline from 'node:readline';
import { CHAT_DELAY_SECONDS } from './store.js';
import { api, resolveChat, reminderContext, formatItem, itemLink, itemRef, waitForItems } from './client.js';
import { detectContext } from './context.js';
import { randomBytes } from 'node:crypto';
import { getPort, uiToken, VERSION } from './paths.js';

const INBOX = { uri: 'ui://askplus/inbox-v2.html', name: 'ask++', mimeType: 'text/html;profile=mcp-app' };
const MAX_WAIT = 110;

const cwdField = { type: 'string', description: 'Absolute path of your working directory. It decides the project this lands under.' };

const TOOLS = [
  {
    name: 'askplus_ask',
    description:
      'For a real decision, schedule one fallback and immediately ask in ordinary chat text with the choices. Hidden for 120 seconds by default. On a chat answer or cancellation call askplus_resolve with the returned id. If the inbox answers or closes first, use its outcome once. Skip routine conversation.',
    inputSchema: {
      type: 'object',
      required: ['title'],
      properties: {
        title: { type: 'string', description: 'The question or action, in one line.' },
        body: { type: 'string', description: 'Context the human needs: what you found, what each choice means, your recommendation. Markdown.' },
        kind: { type: 'string', enum: ['question', 'approval', 'task'], description: 'question: pick or type an answer. approval: approve or reject. task: something only the human can do.' },
        options: {
          type: 'array',
          description: 'Choices for a question. The human can always type their own answer too.',
          items: { type: 'object', required: ['label'], properties: { label: { type: 'string' }, description: { type: 'string' }, recommended: { type: 'boolean' } } },
        },
        multi: { type: 'boolean', description: 'Allow more than one option.' },
        yes: { type: 'string', description: 'For an approval: the approve button, in words that answer the title, such as "Yes, delete the 40 lines". Up to 60 characters, in the language you write the title in.' },
        no: { type: 'string', description: 'For an approval: the reject button, such as "No, leave them". Up to 60 characters.' },
        delay_seconds: { type: 'integer', minimum: 0, maximum: 86400, description: 'Seconds before inbox delivery. Default 120. Use 0 only for an explicit immediate post.' },
        urgent: { type: 'boolean', description: 'Sort to the top. Use only when work is fully blocked.' },
        chat: { type: 'string', description: 'Short name of this chat or work stream.' },
        project: { type: 'string', description: 'Project name. Leave empty to detect it from cwd.' },
        key: { type: 'string', description: 'Stable id for this request, so a retry does not create a duplicate.' },
        cwd: cwdField,
      },
    },
  },
  {
    name: 'askplus_script',
    description:
      'Put a script the human has to run into their inbox, where one click runs it and shows its output. Always write the same command in your chat as well, in a bash code block. In the chat, say only that the script is waiting, with the askplus #N line; never copy the command into a task. The command runs with no shell, so no pipes, && or redirects: name a script file instead. askplus_wait returns the output and exit code once it has run.',
    inputSchema: {
      type: 'object',
      required: ['title', 'command', 'cwd'],
      properties: {
        title: { type: 'string', description: 'What the script does, in one line.' },
        command: { type: 'array', items: { type: 'string' }, description: 'The program and its arguments, one per entry, such as ["python3", "scripts/owner/price.py", "--apply"].' },
        cwd: { type: 'string', description: 'Absolute path of the folder the script runs in.' },
        body: { type: 'string', description: 'What it changes and why the human runs it. Markdown.' },
        chat: { type: 'string', description: 'Short name of this chat or work stream.' },
        project: { type: 'string', description: 'Project name. Leave empty to detect it from cwd.' },
        key: { type: 'string', description: 'Stable id for this request, so a retry does not create a duplicate.' },
      },
    },
  },
  {
    name: 'askplus_resolve',
    description: 'Retire the same scheduled or published reminder on an explicit chat answer or cancellation. Returns the existing outcome if already settled. Never grants approval or runs commands.',
    inputSchema: { type: 'object', required: ['id', 'note'], properties: { id: { type: 'string' }, note: { type: 'string' } } },
  },
  {
    name: 'askplus_wait',
    description: 'Wait for answers to inbox items. Returns PENDING if nothing arrived in timeout_seconds. On PENDING first check for a chat reply or cancellation and use askplus_resolve if received.',
    inputSchema: {
      type: 'object',
      required: ['ids'],
      properties: {
        ids: { type: 'array', items: { type: 'string' } },
        timeout_seconds: { type: 'number', description: `How long to hold this call. Default 5, maximum ${MAX_WAIT}. Keep it below your client's tool timeout.` },
      },
    },
  },
  {
    name: 'askplus_pickup',
    description: 'List answers from the human that no chat has collected yet in this project. Call at the start of a session. Then call askplus_ack on the ones that belong to your work.',
    inputSchema: { type: 'object', properties: { project: { type: 'string' }, chat: { type: 'string' }, cwd: cwdField } },
  },
  {
    name: 'askplus_ack',
    description: 'Mark an answered item as received by you, so other chats do not pick it up.',
    inputSchema: { type: 'object', required: ['id'], properties: { id: { type: 'string' } } },
  },
  {
    name: 'askplus_reply',
    description: 'Send a follow-up on an item. It goes back to waiting for the human.',
    inputSchema: {
      type: 'object',
      required: ['id', 'text'],
      properties: {
        id: { type: 'string' },
        text: { type: 'string' },
        options: { type: 'array', items: { type: 'object', required: ['label'], properties: { label: { type: 'string' }, description: { type: 'string' }, recommended: { type: 'boolean' } } } },
        multi: { type: 'boolean' },
      },
    },
  },
  {
    name: 'askplus_claim',
    description: 'Take over an answer no chat is following in this project, so the work does not get stuck. Then report with askplus_progress and askplus_done.',
    inputSchema: { type: 'object', required: ['id'], properties: { id: { type: 'string' }, cwd: cwdField } },
  },
  {
    name: 'askplus_progress',
    description: 'Tell the human what you are doing about their answer. Call it as soon as you start acting on an answer, and again on long work.',
    inputSchema: { type: 'object', required: ['id', 'text'], properties: { id: { type: 'string' }, text: { type: 'string', description: 'One line on what you are doing.' } } },
  },
  {
    name: 'askplus_done',
    description: 'Close an item after you have acted on the answer, or withdraw it if it is no longer needed.',
    inputSchema: { type: 'object', required: ['id', 'note'], properties: { id: { type: 'string' }, note: { type: 'string', description: 'One line on what you did. The human reads this as the result.' } } },
  },
  {
    name: 'askplus_link',
    description:
      'Add something the human will want to open again to their inbox: a web page (published artifact, report, preview, shared document) goes to the Links tab, a file on this computer (video, PDF, Markdown report, image) goes to the Files tab, where a click opens it or its folder. Call it every time you publish, update or produce one. The same address or path again updates its entry.',
    inputSchema: {
      type: 'object',
      required: ['title'],
      properties: {
        title: { type: 'string', description: 'What it is, in a few words.' },
        url: { type: 'string', description: 'The full web address. Give this or path.' },
        path: { type: 'string', description: 'The absolute path of a file on this computer. Give this or url.' },
        body: { type: 'string', description: 'Optional one line on what is in it.' },
        project: { type: 'string' },
        cwd: cwdField,
      },
    },
  },
  {
    name: 'askplus_inbox',
    description: 'Display the open ask++ inbox inside this conversation. Filter by project or item number.',
    _meta: { ui: { resourceUri: INBOX.uri }, 'openai/outputTemplate': INBOX.uri },
    inputSchema: { type: 'object', properties: { project: { type: 'string' }, number: { type: 'integer', minimum: 1 } }, additionalProperties: false },
    annotations: { readOnlyHint: true, openWorldHint: false },
  },
];

const handlers = {
  async askplus_inbox({ project, number }) {
    const query = new URLSearchParams({ status: 'open' });
    if (project) query.set('project', project);
    const result = await api('GET', `/api/items?${query}`);
    const items = result.items.filter(i => number === undefined ? !i.laterAt : number === i.number)
      .map(({ number, title, project, kind, urgent, laterAt, createdAt, chat, body }) =>
        ({ number, title, project, kind, urgent, laterAt, createdAt, chat, body: body?.slice(0, 4000) }));
    const text = items.map(i => `${i.project} · ${i.kind} · ${itemRef(i)}`).join('\n') || 'No open items.';
    return { content: [{ type: 'text', text }], _meta: { askplus: { items, filter: { project, number } } } };
  },
  async askplus_ask(args) {
    const context = detectContext(args.cwd || process.cwd());
    const { item } = await api('POST', '/api/items', {
      ...args,
      delaySeconds: args.delay_seconds ?? CHAT_DELAY_SECONDS,
      project: args.project || context.project,
      chat: args.chat || context.chat,
      chatTitle: context.chatTitle,
      chatLink: context.chatLink,
      account: context.account,
      agent: context.agent,
      cwd: context.cwd,
      sessionId: context.session,
    });
    const id = item.number ?? item.id;
    if (item.status !== 'open') return 'Already resolved, do not ask again.\n' + formatItem(item);
    const delivery = item.publishAt ? 'Hidden until ' + new Date(item.publishAt).toISOString() : 'Visible in the inbox';
    return `id: ${id}\n${delivery}. Ask in chat now with the choices. On an explicit chat reply or cancellation call askplus_resolve for ${id}. Otherwise check askplus_wait in short intervals. Never ask twice.`;
  },
  async askplus_resolve({ id, note }) {
    return resolveChat(id, note, detectContext().session);
  },
  async askplus_script(args) {
    const context = detectContext(args.cwd || process.cwd());
    const { item } = await api('POST', '/api/items', {
      kind: 'script',
      title: args.title,
      body: args.body,
      command: args.command,
      cwd: args.cwd,
      key: args.key,
      project: args.project || context.project,
      chat: args.chat || context.chat,
      chatTitle: context.chatTitle,
      chatLink: context.chatLink,
      account: context.account,
      agent: context.agent,
      sessionId: context.session,
    });
    const id = item.number ?? item.id;
    return `Posted to the inbox. id: ${id}\nTell the user in chat: the script is waiting, ${itemRef(item)} ${itemLink(item)}\nShow the same command in your chat as a bash code block too. Call askplus_wait with this id to get the output and exit code.`;
  },
  async askplus_wait({ ids, timeout_seconds: seconds = 5 }) {
    if (!Array.isArray(ids) || !ids.length) throw new Error('ids is required');
    const timeoutSeconds = Math.max(1, Math.min(Number(seconds) || 5, MAX_WAIT));
    const result = await waitForItems(ids, { timeoutSeconds });
    if (!result.ready.length) return `PENDING: the human has not answered ${ids.join(', ')}. Check chat before waiting again.`;
    return result.ready.map(formatItem).join('\n\n');
  },
  async askplus_pickup(args) {
    const context = detectContext(args.cwd || process.cwd());
    const query = new URLSearchParams({ project: args.project || context.project });
    if (args.chat) query.set('chat', args.chat);
    if (context.session) query.set('session', context.session);
    const { items, reminders } = await api('GET', `/api/pickup?${query}`);
    return [...items.map(formatItem), reminderContext(reminders)].filter(Boolean).join('\n\n') || 'No uncollected answers.';
  },
  async askplus_ack({ id }) {
    await api('POST', `/api/items/${encodeURIComponent(id)}/ack`, {});
    return `Received ${id}.`;
  },
  async askplus_reply({ id, ...body }) {
    await api('POST', `/api/items/${encodeURIComponent(id)}/reply`, body);
    return `Sent. ${id} is waiting for the human again. Call askplus_wait.`;
  },
  async askplus_claim({ id, cwd }) {
    const here = detectContext(cwd || process.cwd());
    const { item } = await api('POST', `/api/items/${encodeURIComponent(id)}/claim`, { sessionId: here.session ?? `mcp-${process.pid}`, chat: here.chat, agent: here.agent });
    return formatItem(item);
  },
  async askplus_progress({ id, text }) {
    await api('POST', `/api/items/${encodeURIComponent(id)}/progress`, { text });
    return `Reported on ${id}.`;
  },
  async askplus_link({ cwd, ...args }) {
    const here = detectContext(cwd || process.cwd());
    const { link } = await api('POST', '/api/links', { ...args, project: args.project || here.project, chat: here.chat, sessionId: here.session });
    return `${link.updated ? 'Updated' : 'Added'} in the ${link.path ? 'Files' : 'Links'} tab: ${link.title}`;
  },
  async askplus_done({ id, note }) {
    await api('POST', `/api/items/${encodeURIComponent(id)}/done`, { note });
    return `Closed ${id}.`;
  },
};

const PANEL = { uri: 'ui://askplus/side-panel-v2.html', name: 'ask++', mimeType: INBOX.mimeType };
// Only the app-only data tool issues this process-local binding. The model
// entrypoint never returns it or receives a tool for changing an item.
const panelBinding = randomBytes(24).toString('hex');
const panelActions = ['answer', 'dismiss', 'later', 'close', 'reopen', 'run', 'stop', 'chat', 'open', 'file', 'reveal'];
const panelTools = [
  {
    name: 'askplus_panel', title: 'ask++', description: 'Open the live ask++ project inbox.',
    inputSchema: { type: 'object', properties: { cwd: cwdField } },
    annotations: { readOnlyHint: true, openWorldHint: false },
    _meta: { ui: { resourceUri: PANEL.uri }, 'openai/ui': { entrypoints: [{ type: 'thread' }, { type: 'global' }] } },
  },
  {
    name: 'askplus_panel_data', description: 'Refresh a tab of the ask++ panel.',
    inputSchema: { type: 'object', properties: { tab: { type: 'string', enum: ['waiting', 'later', 'done', 'links', 'files'] }, project: { type: 'string' } } },
    annotations: { readOnlyHint: true, openWorldHint: false },
    _meta: { ui: { visibility: ['app'] } },
  },
  {
    name: 'askplus_panel_action', description: 'Apply a button press to an existing inbox item or saved file.',
    inputSchema: { type: 'object', required: ['binding', 'id', 'action', 'revision'], additionalProperties: false,
      properties: {
        binding: { type: 'string' }, id: { type: 'string' }, action: { type: 'string', enum: panelActions },
        revision: { type: 'string' }, status: { type: 'string' }, decision: { type: 'string' },
        comment: { type: 'string' }, choices: { type: 'array', items: { type: 'string' } },
        later: { type: 'boolean' }, path: { type: 'string' },
      } },
    annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: true },
    _meta: { ui: { visibility: ['app'] } },
  },
];

async function panelAction(args) {
  const { binding, action, id, revision, status, decision, comment, choices, later, path } = args;
  const file = action === 'file' || action === 'reveal';
  if (binding !== panelBinding || !panelActions.includes(action) || typeof id !== 'string' ||
      !/^[a-z0-9]+$/.test(id) || !revision || (!file && !status)) throw new Error('Invalid panel action');
  // The app can only run an existing script by ID. No executable or arguments
  // from the widget enter the command runner. Keep the UI cookie in this process.
  const route = file ? 'links/' + id + '/' + (action === 'file' ? 'open' : 'reveal') : 'items/' + id + '/' + action;
  const origin = 'http://127.0.0.1:' + getPort();
  const response = await fetch(origin + '/api/' + route, {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(10000),
    headers: { Origin: origin, Cookie: 'askplus_ui=' + uiToken(), 'Content-Type': 'application/json' },
    body: JSON.stringify({ revision, status, decision, comment, choices, later, path }),
  });
  const result = await response.json();
  return { content: [{ type: 'text', text: response.ok ? 'Updated' : 'Action failed' }],
    isError: !response.ok, _meta: { actionResult: { ok: response.ok, status: response.status, error: result.error } } };
}

function panelHtml() {
  const read = name => readFileSync(new URL('../web/panel.' + name, import.meta.url), 'utf8');
  return read('html').replace('<link rel="stylesheet" href="/panel.css">', () => '<style>' + read('css') + '</style>')
    .replace('<script defer src="/panel.js"></script>', '')
    .replace('</body>', () => '<script>' + read('js') + '</script></body>');
}

async function panelCall(name, args) {
  if (!panelTools.some(t => t.name === name)) throw new Error('Unknown panel tool');
  if (name === 'askplus_panel_action') return panelAction(args);
  const project = args.project || detectContext(args.cwd || process.cwd()).project;
  const query = new URLSearchParams({ project, tab: args.tab || 'waiting' });
  const panel = await api('GET', '/api/panel?' + query);
  if (name === 'askplus_panel_data') {
    panel.binding = panelBinding;
    panel.interactive = true;
  }
  return { content: [{ type: 'text', text: panel.counts.waiting + ' waiting' }], _meta: { panel } };
}

async function handle(message, panelOnly) {
  const resource = panelOnly ? PANEL : INBOX;
  const { method, params } = message;
  if (method === 'initialize') {
    return {
      protocolVersion: params?.protocolVersion ?? '2025-06-18',
      capabilities: { tools: {}, resources: {} },
      serverInfo: { name: panelOnly ? 'askplus-view' : 'askplus', version: VERSION },
      instructions: panelOnly ? 'Display the ask++ panel when requested.' : 'Ask in chat first. Schedule a delayed fallback for real decisions with askplus_ask. On chat reply or cancellation call askplus_resolve. Check askplus_wait for inbox outcomes and never ask again after either side settles. For a script the human must run, show the command in chat and post it with askplus_script, which gives them a Run button.',
    };
  }
  if (method === 'ping') return {};
  if (method === 'resources/list') return { resources: [resource] };
  if (method === 'resources/templates/list') return { resourceTemplates: [] };
  if (method === 'resources/read') {
    if (params?.uri !== resource.uri) throw Object.assign(new Error('Unknown resource'), { rpcCode: -32002 });
    const text = panelOnly ? panelHtml() : readFileSync(new URL('../web/inbox-mcp.html', import.meta.url), 'utf8');
    return { contents: [{ ...resource, text }] };
  }
  if (method === 'tools/list') return { tools: panelOnly ? panelTools : TOOLS };
  if (method === 'tools/call') {
    if (panelOnly) {
      try { return await panelCall(params?.name, params?.arguments ?? {}); }
      catch (err) { return { content: [{ type: 'text', text: err.message }], isError: true }; }
    }
    const handler = handlers[params?.name];
    if (!Object.hasOwn(handlers, params?.name)) return { content: [{ type: 'text', text: `Unknown tool ${params?.name}` }], isError: true };
    try {
      const result = await handler(params.arguments ?? {});
      return typeof result === 'string' ? { content: [{ type: 'text', text: result }] } : result;
    } catch (err) {
      return { content: [{ type: 'text', text: `askplus error: ${err.message}` }], isError: true };
    }
  }
  throw Object.assign(new Error(`Method not found: ${method}`), { rpcCode: -32601 });
}

export function runMcp(input = process.stdin, output = process.stdout, panelOnly = false) {
  const send = (payload) => output.write(`${JSON.stringify({ jsonrpc: '2.0', ...payload })}\n`);
  const lines = readline.createInterface({ input });
  const pending = new Set();

  lines.on('line', (line) => {
    if (!line.trim()) return;
    let message;
    try {
      message = JSON.parse(line);
    } catch {
      send({ id: null, error: { code: -32700, message: 'Parse error' } });
      return;
    }
    // Requests run concurrently, so a long wait does not block a ping.
    if (message.id === undefined) return;
    const task = handle(message, panelOnly)
      .then((result) => send({ id: message.id, result }))
      .catch((err) => send({ id: message.id, error: { code: err.rpcCode ?? -32603, message: err.message } }))
      .finally(() => pending.delete(task));
    pending.add(task);
  });

  return new Promise((resolve) => {
    lines.on('close', () => Promise.allSettled(pending).then(resolve));
  });
}
