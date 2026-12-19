import { execFile } from 'node:child_process';
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { cloudLink, Sync } from './cloud.js';
import { isRunnable, openCommand } from './links.js';
import { notify } from './notify.js';
import { setWritingLanguage, WRITING_LANGUAGES, writingLanguage } from './setup.js';
import { agentToken, ensureHome, filePath, getPort, PACKAGE_ROOT, readConfig, uiToken, VERSION } from './paths.js';
import { startScript } from './run.js';
import { CHAT_DELAY_SECONDS, HttpError, isResolved, Store } from './store.js';
import { BEAT_FRESH_MS, startChat, WAKE_GRACE_MS } from './wake.js';

const MAX_BODY = 256 * 1024;
const MAX_WAIT_SECONDS = 120;
const WAITER_GRACE_MS = 90_000;
const COOKIE = 'askplus_ui';
// Panels and pages opened before the rename from askito still send the old name.
const COOKIES = [COOKIE, 'askito_ui'];

const STATIC_FILES = {
  '/': ['index.html', 'text/html; charset=utf-8'],
  '/panel': ['panel.html', 'text/html; charset=utf-8'],
  '/panel.js': ['panel.js', 'text/javascript; charset=utf-8'],
  '/panel.css': ['panel.css', 'text/css; charset=utf-8'],
  '/app.js': ['app.js', 'text/javascript; charset=utf-8'],
  '/style.css': ['style.css', 'text/css; charset=utf-8'],
  '/icon.svg': ['icon.svg', 'image/svg+xml'],
  '/i18n/en.json': ['i18n/en.json', 'application/json; charset=utf-8'],
  '/i18n/tr.json': ['i18n/tr.json', 'application/json; charset=utf-8'],
};

const SECURITY_HEADERS = {
  'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors chrome-extension:",
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Cache-Control': 'no-store',
};

function sameSecret(a, b) {
  const left = Buffer.from(a ?? '');
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

function readJson(req) {
  return new Promise((resolve, reject) => {
    if (!(req.headers['content-type'] ?? '').startsWith('application/json')) {
      reject(new HttpError(415, 'unsupported_media_type', 'send application/json'));
      return;
    }
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY) {
        reject(new HttpError(413, 'too_large', 'request body is too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      try {
        const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
        if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error();
        resolve(parsed);
      } catch {
        reject(new HttpError(400, 'invalid_json', 'body is not a JSON object'));
      }
    });
    req.on('error', reject);
  });
}

function sendJson(res, status, payload) {
  res.writeHead(status, { ...SECURITY_HEADERS, 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(payload));
}

// Paths under the home folder read better as ~/...
function shortPath(file) {
  const home = os.homedir();
  return file === home || file.startsWith(home + path.sep) ? `~${file.slice(home.length)}` : file;
}

function launchFile(file, reveal) {
  const [command, args] = openCommand(process.platform, file, reveal);
  execFile(command, args, () => {});
}

const PATH = /(?<![\w/:.~\\-])(?:~\/[^\s`"'<>|]+|\/(?:[\w.@+-]+\/)+[^\s`"'<>|]*|[A-Za-z]:\\[^\s`"'<>|]+)/g
const TRAILING = /[.,;:!?)\]}]+$/

function itemPaths(item) {
  const text = [item.title, item.body, ...(item.messages ?? []).map(m => m.text)].filter(Boolean).join('\n')
  const found = [...text.matchAll(PATH)].map(m => m[0].replace(TRAILING, '')).filter(p => p.length > 2)
  return [...new Set(found)];
}

// A path written in an item, as the reader clicked it: ~ expanded, absolute only.
export function itemPath(item, written) {
  if (typeof written !== 'string' || !written.trim()) throw new HttpError(400, 'invalid_request', 'path is required');
  const text = [item.title, item.body, ...(item.messages ?? []).map((m) => m.text)].filter(Boolean).join('\n');
  // Only what the item itself names opens, so the page cannot be used to open anything else.
  if (!text.includes(written)) throw new HttpError(400, 'not_in_item', 'this item does not name that path');
  const home = os.homedir();
  const full = written === '~' || written.startsWith('~/') ? path.join(home, written.slice(1)) : written;
  if (!path.isAbsolute(full)) throw new HttpError(400, 'invalid_request', 'path must be absolute');
  if (!fs.existsSync(full)) throw new HttpError(404, 'file_missing', 'the file is no longer there');
  return path.normalize(full);
}

function continueChat(item) {
  if (process.env.ASKPLUS_WAKE === 'off') return null;
  return startChat(item, { logDir: filePath('logs') });
}

export function createApp({
  store,
  port,
  tokens,
  onShutdown,
  sendNotification = notify,
  openFile = launchFile,
  runScript = startScript,
  wakeChat = continueChat,
  wakeGraceMs = WAKE_GRACE_MS,
  cloud = null,
}) {
  const allowedHosts = new Set([`askplus.localhost:${port}`, `askito.localhost:${port}`, `127.0.0.1:${port}`, `localhost:${port}`, `[::1]:${port}`]);
  const allowedOrigins = new Set([...allowedHosts].map((h) => `http://${h}`));
  const streams = new Set();
  const waiters = new Map();
  const running = new Map();
  // Agent-issued preview tickets never grant permission to act.
  const tickets = new Map();
  const panelKey = createHmac('sha256', tokens.agent).update('askplus-panel-v1').digest('hex');
  // When the askplus panel inside each open chat last checked in, by session id.
  const beats = new Map();
  const wakeTimers = new Set();
  // One continuation per answer, even if the answer event repeats.
  const woken = new Set();

  // Only the person at the inbox starts a script; a chat can post one but never run it.
  function run(id) {
    const item = store.startRun(id);
    let pending = '';
    let timer = null;
    // Output is saved a few times a second, not on every line the script prints.
    const save = () => {
      timer = null;
      if (pending) store.appendRun(id, pending);
      pending = '';
    };
    const handle = runScript(item.script, {
      onOutput: (chunk) => {
        pending += chunk;
        timer ??= setTimeout(save, 300);
      },
      onExit: (result) => {
        clearTimeout(timer);
        save();
        running.delete(id);
        store.finishRun(id, result);
      },
    });
    if (store.get(id).run?.state === 'running') running.set(id, handle);
    return store.get(id);
  }

  function stop(id) {
    const item = store.get(id);
    if (item.run?.state !== 'running') throw new HttpError(409, 'not_running', 'this script is not running');
    running.get(id)?.stop();
    return item;
  }

  const waiting = (id) => {
    const entry = waiters.get(id);
    return Boolean(entry && (entry.active > 0 || Date.now() - entry.last < WAITER_GRACE_MS));
  };
  const view = (item) => ({ ...item, agentWaiting: item.status === 'open' && waiting(item.id), orphaned: store.isOrphan(item, { isWaited: waiting }) });
  const broadcast = () => {
    for (const stream of streams) stream.write('event: change\ndata: {}\n\n');
  };

  const chatIsOpen = (sessionId) => Boolean(sessionId) && Date.now() - (beats.get(sessionId) ?? 0) < BEAT_FRESH_MS;

  // A chat that is waiting, or open with the panel in it, gets the answer by
  // itself. Any other chat is continued, or a new one is started, so the work
  // goes on as soon as the person answers.
  function wakeLater(id, answeredAt) {
    const timer = setTimeout(() => {
      wakeTimers.delete(timer);
      let item;
      try {
        item = store.get(id);
      } catch {
        return;
      }
      const key = `${id}@${answeredAt}`;
      if (woken.has(key) || item.status !== 'answered' || item.answer?.at !== answeredAt || item.deliveredAt) return;
      if (waiting(id) || chatIsOpen(item.sessionId)) return;
      woken.add(key);
      try {
        const started = wakeChat(item);
        if (started) store.handover(id, started.resumed ? 'askplus continued the chat with the answer.' : 'The chat was closed; askplus started a new chat with the answer.');
      } catch {
        // A chat that cannot be started leaves the item as it was; the next chat in the project picks it up.
      }
    }, wakeGraceMs);
    timer.unref?.();
    wakeTimers.add(timer);
  }

  // Recover deadlines after a restart. Only the publication event notifies
  // inbox subscribers. A local chat resolution still releases long polls.
  const scheduled = new Map();
  function schedule(item) {
    if (!item.publishAt || item.status !== 'open') return;
    const timer = setTimeout(() => {
      scheduled.delete(item.id);
      store.publish(item.id);
      if (item.publishAt) schedule(item);
    }, Math.max(0, item.publishAt - Date.now()));
    timer.unref();
    scheduled.set(item.id, timer);
  }
  for (const item of store.items.values()) schedule(item);
  store.on('change', ({ type, item }) => {
    if (type === 'scheduled') return schedule(item);
    if (item?.publishAt && item.status !== 'open') {
      clearTimeout(scheduled.get(item.id));
      scheduled.delete(item.id);
    }
    if (item?.publishAt) return;
    broadcast();
    if (type === 'created' || type === 'reply') sendNotification(`ask++: ${item.project}`, item.title);
    // Never launch a separate Claude session for a Codex reminder.
    if (type === 'answered' && item.agent !== 'codex') wakeLater(item.id, item.answer.at);
  });

  function caller(req) {
    const header = req.headers.authorization ?? '';
    if (header.startsWith('Bearer ') && sameSecret(header.slice(7), tokens.agent)) return 'agent';
    const cookies = (req.headers.cookie ?? '').split(';').map((c) => c.trim());
    if (COOKIES.some((name) => cookies.some((c) => c.startsWith(`${name}=`) && sameSecret(c.slice(name.length + 1), tokens.ui)))) return 'human';
    return null;
  }

  function require_(who, ...allowed) {
    if (!who) throw new HttpError(401, 'unauthorized', 'missing or wrong credentials');
    if (!allowed.includes(who)) throw new HttpError(403, 'forbidden', `only the ${allowed.join(' or ')} can do this`);
  }

  function waitFor(res, ids, seconds, all) {
    const items = () => ids.map((id) => store.get(id));
    const result = () => {
      const current = items();
      const ready = current.filter(isResolved);
      return { ready: ready.map(view), pending: current.filter((i) => !isResolved(i)).map((i) => i.id) };
    };
    const done = (r) => (all ? r.pending.length === 0 : r.ready.length > 0);

    const first = result();
    if (done(first) || seconds === 0) return Promise.resolve(first);

    let fresh = false;
    for (const id of ids) {
      const entry = waiters.get(id) ?? { active: 0, last: 0 };
      if (entry.active === 0 && Date.now() - entry.last >= WAITER_GRACE_MS) fresh = true;
      entry.active += 1;
      waiters.set(id, entry);
    }
    if (fresh) broadcast();

    return new Promise((resolve) => {
      let timer;
      const finish = () => {
        clearTimeout(timer);
        store.off('change', onChange);
        res.off('close', finish);
        for (const id of ids) {
          const entry = waiters.get(id);
          entry.active -= 1;
          entry.last = Date.now();
        }
        resolve(result());
      };
      const onChange = () => {
        if (done(result())) finish();
      };
      timer = setTimeout(finish, seconds * 1000);
      store.on('change', onChange);
      // A closed connection also ends the wait, so a killed agent is not held open.
      res.on('close', finish);
    });
  }

  async function api(req, res, url) {
    const who = caller(req);
    const { pathname, searchParams } = url;
    const route = `${req.method} ${pathname}`;

    if (req.method === 'POST' && who === 'human' && !allowedOrigins.has(req.headers.origin)) {
      throw new HttpError(403, 'bad_origin', 'browser requests must come from the inbox page');
    }

    // Chats opened before the rename check name, so it keeps the old value.
    if (route === 'GET /api/health') return sendJson(res, 200, { app: 'askplus', name: 'askito', version: VERSION, pid: process.pid });

    if (route === 'POST /api/panel-ticket') {
      require_(who, 'agent');
      const ticket = randomBytes(24).toString('hex');
      const { project } = await readJson(req);
      for (const [key, value] of tickets) if (value.expiry <= Date.now()) tickets.delete(key);
      tickets.set(ticket, { expiry: Date.now() + 60000, project });
      return sendJson(res, 200, { ticket });
    }
    if (route === 'GET /api/panel') {
      const cookie = (req.headers.cookie ?? '').split(';').map(s => s.trim()).find(s => s.startsWith('askplus_panel='));
      if (!who && !sameSecret(cookie?.slice('askplus_panel='.length), panelKey)) throw new HttpError(401, 'unauthorized', 'Open askplus-panel again');
      const project = searchParams.get('project');
      const here = store.projectMap[project] ?? project;
      const waiting = store.list({ status: 'open' }).filter(i => !i.laterAt);
      const done = store.list({ status: 'answered' }).concat(store.list({ status: 'done' })
        .sort((a, b) => (b.answer?.at ?? b.createdAt).localeCompare(a.answer?.at ?? a.createdAt)).slice(0, 50));
      const saved = store.listLinks();
      const groups = { waiting, later: store.list({ status: 'open' }).filter(i => i.laterAt), done, links: saved.filter(i => !i.path), files: saved.filter(i => i.path) };
      const counts = Object.fromEntries(Object.entries(groups).map(([key, group]) => [key, group.length]));
      const tab = searchParams.get('tab') || 'waiting';
      if (!Object.hasOwn(groups, tab)) throw new HttpError(400, 'invalid_tab', 'Unknown panel tab');
      const items = groups[tab].map(i => {
        const base = { id: i.id, revision: i.updatedAt, number: i.number, kind: i.kind, title: i.title, project: i.project,
          chat: i.chatTitle || i.chat, body: i.body, createdAt: i.createdAt, urgent: i.urgent };
        if (tab === 'links' || tab === 'files') return { ...base, id: i.id, kind: i.path ? 'file' : 'link',
          url: i.url, path: i.path, createdAt: i.updatedAt };
        Object.assign(base, {
          status: i.status, paths: itemPaths(i), options: i.options, multi: i.multi, yes: i.yes, no: i.no, hasChat: Boolean(i.chatLink),
          followUp: i.messages?.findLast(m => m.from === 'agent' && m.kind === 'question')?.text,
        });
        if (i.script) {
          base.script = i.script;
          base.rerunnable = i.answer?.decision === 'ran';
          if (i.run) base.run = { ...i.run, output: i.run.output.slice(-4000) };
        }
        if (tab === 'done') base.outcome = [i.answer?.decision, i.answer?.choices?.join(', '), i.answer?.comment,
          i.messages?.findLast(m => m.kind === 'result' || m.kind === 'progress')?.text].filter(Boolean).join(' · ').slice(0, 4000);
        return base;
      });
      return sendJson(res, 200, { here, tab, counts, items, interactive: who === 'human' });
    }

    if (route === 'GET /api/events') {
      require_(who, 'human');
      res.writeHead(200, { ...SECURITY_HEADERS, 'Content-Type': 'text/event-stream', Connection: 'keep-alive' });
      res.write('retry: 2000\n\n');
      streams.add(res);
      const beat = setInterval(() => res.write(': ping\n\n'), 25_000);
      res.on('close', () => {
        clearInterval(beat);
        streams.delete(res);
      });
      return undefined;
    }

    if (route === 'GET /api/items') {
      require_(who, 'agent', 'human');
      // A chat's panel names its session to learn its own project, which it shows
      // first. It still sees every project.
      const session = searchParams.get('session');
      const here = session ? (store.sessions.get(session)?.project ?? null) : undefined;
      const project = searchParams.get('project') ?? undefined;
      const status = searchParams.get('status')?.split(',').filter(Boolean);
      const filter = { status: status?.length ? status : undefined, project, chat: searchParams.get('chat') ?? undefined, since: searchParams.get('since') ?? undefined };
      // Taken before reading, so a change made while this answer is built comes in the next one.
      const at = new Date().toISOString();
      const items = store.list(filter).map(view);
      // ?limit=N keeps the N most recently answered or asked, so the panel never pulls the whole history.
      const limit = Number(searchParams.get('limit'));
      if (Number.isInteger(limit) && limit > 0) {
        const when = (item) => item.answer?.at ?? item.createdAt;
        items.sort((a, b) => when(b).localeCompare(when(a)));
        return sendJson(res, 200, { items: items.slice(0, limit), at, here });
      }
      return sendJson(res, 200, { items, at, here });
    }

    if (route === 'POST /api/items') {
      require_(who, 'agent');
      const input = await readJson(req);
      // Older MCP processes can stay alive across an app update.
      if (input.agent === 'codex' || input.agent === 'claude-code') input.delaySeconds ??= CHAT_DELAY_SECONDS;
      const item = store.create(input);
      return sendJson(res, item.deduped ? 200 : 201, { item: view(item) });
    }

    if (route === 'GET /api/pickup') {
      require_(who, 'agent');
      const filter = { project: searchParams.get('project') ?? undefined, chat: searchParams.get('chat') ?? undefined };
      const reminders = store.reminders(searchParams.get('session'));
      return sendJson(res, 200, { items: store.pickup(filter).map(view), reminders });
    }

    if (route === 'GET /api/followups') {
      require_(who, 'agent');
      const session = searchParams.get('session') ?? '';
      const project = searchParams.get('project') ?? undefined;
      store.touchSession({ id: session, project, chat: searchParams.get('chat') ?? undefined, agent: searchParams.get('agent') ?? undefined, chatTitle: searchParams.get('chatTitle') ?? undefined, chatLink: searchParams.get('chatLink') ?? undefined });
      const orphans = project ? store.orphans({ project, session, isWaited: waiting }).map(view) : [];
      const reminders = store.reminders(session);
      return sendJson(res, 200, { ...store.followups(session), orphans, reminders });
    }

    // The askplus panel inside an open chat says so every few seconds. That
    // chat is woken by its panel, so askplus does not start another one.
    if (route === 'POST /api/sessions/beat') {
      require_(who, 'human');
      const body = await readJson(req);
      if (typeof body.sessionId !== 'string' || !/^[\w-]{1,200}$/.test(body.sessionId)) throw new HttpError(400, 'invalid_request', 'sessionId is required');
      beats.set(body.sessionId, Date.now());
      return sendJson(res, 200, { ok: true });
    }

    if (route === 'GET /api/directory') {
      require_(who, 'human');
      return sendJson(res, 200, store.directory());
    }

    if (route === 'POST /api/projects/merge') {
      require_(who, 'human');
      const body = await readJson(req);
      store.mergeProject(body.from, body.to);
      return sendJson(res, 200, store.directory());
    }

    if (route === 'GET /api/settings') {
      require_(who, 'human');
      return sendJson(res, 200, { writingLanguage: writingLanguage(), writingLanguages: Object.keys(WRITING_LANGUAGES) });
    }

    if (route === 'POST /api/settings') {
      require_(who, 'human');
      const body = await readJson(req);
      if (!WRITING_LANGUAGES[body.writingLanguage]) throw new HttpError(400, 'invalid_request', 'unknown language');
      setWritingLanguage(body.writingLanguage);
      return sendJson(res, 200, { writingLanguage: writingLanguage() });
    }

    // Connecting this computer to an askito.net account. Only the browser may.
    if (route === 'GET /api/cloud' || route === 'POST /api/cloud/connect' || route === 'POST /api/cloud/cancel' || route === 'POST /api/cloud/disconnect') {
      require_(who, 'human');
      if (!cloud) throw new HttpError(404, 'not_found', 'online sync is not available here');
      if (req.method === 'POST') await readJson(req);
      if (route === 'GET /api/cloud') return sendJson(res, 200, cloud.view());
      if (route === 'POST /api/cloud/connect') return sendJson(res, 200, await cloud.connect());
      if (route === 'POST /api/cloud/cancel') return sendJson(res, 200, cloud.cancel());
      return sendJson(res, 200, await cloud.disconnect());
    }

    if (route === 'GET /api/links') {
      require_(who, 'agent', 'human');
      const filter = { project: searchParams.get('project') ?? undefined, removed: searchParams.get('removed') === '1' };
      // Files can move or be deleted after they were added, so say which are still there.
      const links = store.listLinks(filter).map((link) => (link.path ? { ...link, exists: fs.existsSync(link.path), shortPath: shortPath(link.path) } : { kind: 'web', ...link }));
      return sendJson(res, 200, { links });
    }

    if (route === 'POST /api/links') {
      require_(who, 'agent');
      const link = store.addLink(await readJson(req));
      return sendJson(res, link.updated ? 200 : 201, { link });
    }

    const linkMatch = pathname.match(/^\/api\/links\/([a-z0-9]+)\/(remove|restore|open|reveal)$/);
    if (req.method === 'POST' && linkMatch) {
      const [, linkId, linkAction] = linkMatch;
      if (linkAction === 'open' || linkAction === 'reveal') {
        // Only the person at the inbox opens files, and only files on the list.
        require_(who, 'human');
        const revision = req.headers['content-type']?.startsWith('application/json') ? (await readJson(req)).revision : undefined;
        const link = store.getLink(linkId);
        if (revision !== undefined && revision !== link.updatedAt) throw new HttpError(409, 'changed', 'File changed');
        if (!link.path) throw new HttpError(400, 'not_a_file', 'only file entries open on this computer');
        if (!fs.existsSync(link.path)) throw new HttpError(404, 'file_missing', 'the file is no longer there');
        const reveal = linkAction === 'reveal' || isRunnable(link.path);
        openFile(link.path, reveal);
        return sendJson(res, 200, { ok: true, revealed: reveal });
      }
      require_(who, 'agent', 'human');
      return sendJson(res, 200, { link: store.removeLink(linkId, linkAction === 'remove') });
    }

    if (route === 'GET /api/wait') {
      require_(who, 'agent');
      const ids = (searchParams.get('ids') ?? '').split(',').filter(Boolean).map((ref) => store.resolveId(ref));
      if (!ids.length) throw new HttpError(400, 'invalid_request', 'ids is required');
      const requested = Number(searchParams.get('timeout') ?? 50);
      const seconds = Number.isFinite(requested) ? Math.min(Math.max(requested, 0), MAX_WAIT_SECONDS) : 50;
      return sendJson(res, 200, await waitFor(res, ids, seconds, searchParams.get('mode') === 'all'));
    }

    if (route === 'POST /api/shutdown') {
      require_(who, 'agent');
      sendJson(res, 200, { ok: true });
      return onShutdown();
    }

    // An item is named by its id or its number, written 42 or #42.
    const match = pathname.match(/^\/api\/items\/(?:%23|#)?([a-z0-9]+)(?:\/([a-z]+))?$/);
    if (!match) throw new HttpError(404, 'not_found', 'unknown route');
    const [, ref, action] = match;
    const id = store.resolveId(ref);

    if (who === 'human' && store.get(id).publishAt) throw new HttpError(404, 'not_found', 'no inbox item');
    if (req.method === 'GET' && !action) {
      require_(who, 'agent', 'human');
      return sendJson(res, 200, { item: view(store.get(id)) });
    }
    if (req.method !== 'POST' || !action) throw new HttpError(404, 'not_found', 'unknown route');

    const body = await readJson(req);
    // Compare at mutation time. A poll, another panel or a chat reply may
    // have changed the item while the person was reading the question.
    if (who === 'human' && body.revision !== undefined) {
      const item = store.get(id);
      const stale = action === 'stop' ? item.run?.startedAt !== body.revision : item.updatedAt !== body.revision;
      if (stale || item.status !== body.status) throw new HttpError(409, 'changed', 'Item changed');
      if (item.run?.state === 'running' && !['stop', 'chat', 'open'].includes(action)) {
        throw new HttpError(409, 'running', 'Stop the running command first');
      }
    }
    if (action === 'resolve') {
      require_(who, 'agent');
      return sendJson(res, 200, store.resolveChat(id, body));
    }
    const handlers = {
      answer: ['human', () => store.answer(id, body)],
      dismiss: ['human', () => store.dismiss(id, body.note)],
      reopen: ['human', () => store.reopen(id)],
      later: ['human', () => store.later(id, body.later !== false)],
      assign: ['human', () => store.assign(id, body)],
      claim: [
        'agent',
        () => {
          store.touchSession({ id: body.sessionId, chat: body.chat, agent: body.agent });
          return store.claim(id, body.sessionId);
        },
      ],
      close: ['human', () => store.close(id, 'human', body.note)],
      run: ['human', () => run(id)],
      stop: ['human', () => stop(id)],
      ack: ['agent', () => store.ack(id)],
      reply: ['agent', () => store.reply(id, body)],
      progress: ['agent', () => store.progress(id, body)],
      done: ['agent', () => store.close(id, 'agent', body.note)],
      // The Claude panel cannot follow a claude:// link, so askplus opens the
      // chat for it. The store only keeps links of the app's own form.
      chat: [
        'human',
        () => {
          const item = store.get(id);
          if (!item.chatLink) throw new HttpError(400, 'no_chat_link', 'this item has no chat link');
          openFile(item.chatLink, false);
          return item;
        },
      ],
      // A file or folder path written in the item's text, opened with one click.
      open: [
        'human',
        () => {
          const item = store.get(id);
          const file = itemPath(item, body.path);
          openFile(file, isRunnable(file));
          return item;
        },
      ],
    };
    const handler = handlers[action];
    if (!handler) throw new HttpError(404, 'not_found', 'unknown route');
    require_(who, handler[0]);
    return sendJson(res, 200, { item: view(handler[1]()) });
  }

  function page(req, res, url) {
    if (url.pathname === '/panel/start' && req.method === 'GET') {
      const ticket = url.searchParams.get('ticket');
      const { expiry, project } = tickets.get(ticket) ?? {};
      tickets.delete(ticket);
      if (!expiry || expiry <= Date.now()) return sendJson(res, 401, { error: 'expired_ticket' });
      res.writeHead(303, { ...SECURITY_HEADERS, Location: project ? '/panel?project=' + encodeURIComponent(project) : '/panel',
        'Set-Cookie': `askplus_panel=${panelKey}; HttpOnly; SameSite=Strict; Path=/api/panel` });
      return res.end();
    }
    if (url.pathname === '/login') {
      if (!sameSecret(url.searchParams.get('t'), tokens.ui)) {
        res.writeHead(401, { ...SECURITY_HEADERS, 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('This link is out of date. Run: askplus open\n');
        return;
      }
      res.writeHead(302, {
        ...SECURITY_HEADERS,
        Location: '/',
        'Set-Cookie': `${COOKIE}=${tokens.ui}; HttpOnly; SameSite=Strict; Path=/; Max-Age=31536000`,
      });
      res.end();
      return;
    }
    const entry = STATIC_FILES[url.pathname];
    if (!entry || req.method !== 'GET') {
      res.writeHead(404, SECURITY_HEADERS);
      res.end();
      return;
    }
    if (url.pathname === '/' && caller(req) !== 'human') {
      res.writeHead(401, { ...SECURITY_HEADERS, 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Open the inbox from a terminal: askplus open\n');
      return;
    }
    res.writeHead(200, { ...SECURITY_HEADERS, 'Content-Type': entry[1] });
    res.end(fs.readFileSync(path.join(PACKAGE_ROOT, 'web', entry[0])));
  }

  const server = http.createServer((req, res) => {
    // Rejecting unknown Host headers blocks DNS rebinding from a website.
    if (!allowedHosts.has(req.headers.host)) {
      sendJson(res, 403, { error: 'bad_host', message: 'unknown host' });
      return;
    }
    const url = new URL(req.url, `http://127.0.0.1:${port}`);
    if (!url.pathname.startsWith('/api/')) {
      page(req, res, url);
      return;
    }
    api(req, res, url).catch((err) => {
      if (res.headersSent) {
        res.end();
      } else if (err instanceof HttpError) {
        sendJson(res, err.status, { error: err.code, message: err.message });
      } else {
        sendJson(res, 500, { error: 'internal', message: err.message });
      }
    });
  });

  server.once('close', () => {
    for (const timer of scheduled.values()) clearTimeout(timer);
  });
  return {
    server,
    closeStreams: () => streams.forEach((s) => s.end()),
    stopScripts: () => running.forEach((handle) => handle.stop()),
    stopWakes: () => wakeTimers.forEach((timer) => clearTimeout(timer)),
  };
}

export function serve() {
  ensureHome();
  const port = getPort();
  const store = new Store(filePath('items.json'));
  const config = readConfig();
  const quiet = config.notifications === false || process.env.ASKPLUS_NO_NOTIFY === '1';

  // Sync runs only after askplus login. Without cloud.json nothing leaves the machine.
  const sync = new Sync({ store });

  const stop = () => {
    stopScripts();
    sync.stop();
    store.flush();
    try {
      fs.unlinkSync(filePath('server.pid'));
    } catch {
      // Already gone.
    }
    process.exit(0);
  };

  const { server, stopScripts } = createApp({
    store,
    port,
    tokens: { agent: agentToken(), ui: uiToken() },
    onShutdown: stop,
    sendNotification: quiet ? () => {} : notify,
    cloud: cloudLink({ sync }),
  });

  server.on('error', (err) => {
    // Two chats can start the server at once; the loser exits quietly.
    process.stderr.write(`askplus: ${err.message}\n`);
    process.exit(err.code === 'EADDRINUSE' ? 3 : 1);
  });
  server.listen(port, '127.0.0.1', () => {
    fs.writeFileSync(filePath('server.pid'), String(process.pid), { mode: 0o600 });
    sync.start();
  });
  process.on('SIGTERM', stop);
  process.on('SIGINT', stop);
}
