import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { api, stopServer } from './client.js';
import { homeDir, PACKAGE_ROOT, readConfig, writeConfig } from './paths.js';
import { FIRST_RUN_KEY } from './store.js';

const MD_START = '<!-- askplus:start -->';
const MD_END = '<!-- askplus:end -->';
const TOML_START = '# askplus:start';
const TOML_END = '# askplus:end';
const APP_PARTS = ['bin', 'src', 'web', 'skill', 'plugins', 'extensions', '.claude-plugin', '.agents/plugins/marketplace.json', 'package.json'];
const isWindows = process.platform === 'win32';

// The app was called askito before. Setup moves its data and takes the old
// name out of every tool it was connected to.
const OLD_NAME = 'askito';
const oldHome = () => path.join(path.dirname(homeDir()), `.${OLD_NAME}`);

const home = () => process.env.HOME || process.env.USERPROFILE || os.homedir();
const inHome = (...parts) => path.join(home(), ...parts);
const appDir = () => path.join(homeDir(), 'app');
const shimPath = () => path.join(homeDir(), 'bin', isWindows ? 'askplus.cmd' : 'askplus');

function vscodeUserDir(product = 'Code') {
  if (process.platform === 'darwin') return inHome('Library', 'Application Support', product, 'User');
  if (isWindows) return path.join(process.env.APPDATA ?? inHome('AppData', 'Roaming'), product, 'User');
  return inHome('.config', product, 'User');
}

function onPath(binary) {
  return (process.env.PATH ?? '').split(path.delimiter).some((dir) => dir && (fs.existsSync(path.join(dir, binary)) || fs.existsSync(path.join(dir, `${binary}.cmd`))));
}

const exists = (...candidates) => candidates.some((p) => fs.existsSync(p));

// Only paths confirmed against each vendor's current docs belong here. A tool
// without a confirmed path gets the plain command line rules through
// `askplus instructions`, because writing a guessed file helps nobody.
function adapters() {
  const code = vscodeUserDir();
  const ext = (id) => path.join(code, 'globalStorage', id, 'settings');
  return [
    {
      id: 'claude',
      name: 'Claude Code',
      detect: () => onPath('claude') || exists(inHome('.claude')),
      mcp: { file: inHome('.claude.json'), key: 'mcpServers', cli: 'claude' },
      skills: [inHome('.claude', 'skills')],
      rules: inHome('.claude', 'CLAUDE.md'),
      settings: inHome('.claude', 'settings.json'),
      panel: true,
    },
    {
      id: 'codex',
      name: 'OpenAI Codex / ChatGPT desktop',
      chatgpt: true,
      detect: () => onPath('codex') || exists(inHome('.codex')),
      toml: inHome('.codex', 'config.toml'),
      skills: [inHome('.codex', 'skills')],
      rules: inHome('.codex', 'AGENTS.md'),
    },
    {
      id: 'gemini',
      name: 'Gemini CLI',
      detect: () => onPath('gemini') || exists(inHome('.gemini')),
      mcp: { file: inHome('.gemini', 'settings.json'), key: 'mcpServers' },
      skills: [inHome('.gemini', 'skills')],
      rules: inHome('.gemini', 'GEMINI.md'),
    },
    {
      id: 'cursor',
      name: 'Cursor',
      detect: () => onPath('cursor') || exists(inHome('.cursor')),
      mcp: { file: inHome('.cursor', 'mcp.json'), key: 'mcpServers', entry: { type: 'stdio' } },
      skills: [inHome('.cursor', 'skills')],
    },
    {
      id: 'windsurf',
      name: 'Windsurf',
      detect: () => exists(inHome('.config', 'devin')),
      mcp: { file: inHome('.config', 'devin', 'mcp_config.json'), key: 'mcpServers' },
      skills: [inHome('.config', 'devin', 'skills')],
      rules: inHome('.devin', 'global_rules.md'),
    },
    {
      id: 'vscode',
      name: 'VS Code Copilot',
      detect: () => onPath('code') || exists(code),
      mcp: { file: path.join(code, 'mcp.json'), key: 'servers', entry: { type: 'stdio' } },
    },
    {
      id: 'copilot',
      name: 'GitHub Copilot CLI',
      detect: () => exists(inHome('.copilot')),
      mcp: { file: inHome('.copilot', 'mcp-config.json'), key: 'mcpServers' },
    },
    {
      id: 'cline',
      name: 'Cline',
      detect: () => exists(ext('saoudrizwan.claude-dev')),
      mcp: { file: path.join(ext('saoudrizwan.claude-dev'), 'cline_mcp_settings.json'), key: 'mcpServers' },
    },
    {
      id: 'roo',
      name: 'Roo Code',
      detect: () => exists(ext('rooveterinaryinc.roo-cline')),
      mcp: { file: path.join(ext('rooveterinaryinc.roo-cline'), 'mcp_settings.json'), key: 'mcpServers' },
    },
    {
      id: 'kiro',
      name: 'Kiro',
      detect: () => onPath('kiro') || exists(inHome('.kiro')),
      mcp: { file: inHome('.kiro', 'settings', 'mcp.json'), key: 'mcpServers' },
      rules: inHome('.kiro', 'steering', 'askplus.md'),
    },
    {
      id: 'zed',
      name: 'Zed',
      detect: () => onPath('zed') || exists(inHome('.config', 'zed')),
      mcp: { file: inHome('.config', 'zed', 'settings.json'), key: 'context_servers' },
    },
  ];
}

export function localize(text) {
  if (isWindows) return text.replaceAll('~/.askplus/bin/askplus', shimPath()).replaceAll('~/.askplus', homeDir());
  const defaultHome = path.join(os.homedir(), '.askplus');
  return homeDir() === defaultHome ? text : text.replaceAll('~/.askplus', homeDir());
}

// The language agents write questions and notes in. The user picks it on the
// inbox page or with `askplus language`; the page itself stays in its own language.
export const WRITING_LANGUAGES = { en: 'English', tr: 'Turkish', de: 'German', fr: 'French', es: 'Spanish', it: 'Italian', nl: 'Dutch', pt: 'Portuguese' };

export function writingLanguage() {
  const code = readConfig().language;
  return WRITING_LANGUAGES[code] ? code : 'en';
}

export function writingLanguageRule() {
  const code = writingLanguage();
  if (code === 'en') return '';
  return `Write titles, bodies, options and \`progress\`/\`done\` notes in ${WRITING_LANGUAGES[code]}, even when the project's other text is English. Only code, file paths, commands, ticket keys and quoted UI text stay as they are.`;
}

export function rulesBlock() {
  const rule = writingLanguageRule();
  const languageLine = rule ? `\n- ${rule}` : '';
  return localize(`## askplus inbox (mandatory)

Ask in ordinary chat text first. Only schedule a fallback for an actual unanswered decision, approval or human-only task. Skip routine conversation, rhetorical questions, progress updates and decisions you can make yourself. Do not use blocking question dialogs such as AskUserQuestion because they can stay open after the inbox is answered.
- Schedule once without --wait, immediately show the complete question and choices in chat, and keep the returned ID internally. The local reminder stays invisible for 120 seconds. If still open it appears automatically in askplus. Use --delay 0 only for explicit immediate delivery.
- When the user answers or cancels in chat, immediately run \`~/.askplus/bin/askplus resolve ID "Chat outcome"\` or askplus_resolve. Only resolve the matching request, never infer an answer from unrelated messages. If the inbox already answered, closed or removed it, use that result. Never require another response. A reminder closure is not authorization. For a new decision use a new ID.
- Command: \`~/.askplus/bin/askplus\`, or the \`askplus_*\` MCP tools.
- Post: \`~/.askplus/bin/askplus ask "Title" --body "Context" --option "A" --option "B" --recommend 1 --chat "short name"\`. Use \`approve\` for a go-ahead and \`task\` for something only the user can do. Give every \`approve\` its own button words that answer the title, in the language you write it in: \`--yes "Yes, delete the 40 lines" --no "No, keep them"\`.
- A command or script the user has to run on this computer always goes in the chat, as its own \`bash\` code block. Never put it in the body of an askplus item and never post a \`task\` for it. Post only \`~/.askplus/bin/askplus script "Title" --chat "short name" --cwd DIR --wait -- program args\` with the same command (or \`askplus_script\`). That item tells the user the script is waiting in this chat, and its Run button runs it and shows the output and exit code in the inbox. There is no shell, so name a script file rather than a pipeline. If the user runs it in the chat instead, close the item with \`askplus done ID "what came of it"\`.
- Keep reminder IDs out of the question. For an already published item you can share its printed reference and link. Scripts retain their Run button and go straight to the inbox.
- Write the title and body for someone who has not seen this chat.${languageLine}
- One item per question, approval or task. Never bundle several into one item: the user answers, sets aside and tracks each one on its own.
- Every page the user will want to open again (a published artifact, report, preview, shared document) goes to the Links tab: \`~/.askplus/bin/askplus link "Title" URL\` or \`askplus_link\`. In Claude Code, published artifacts are added by a hook; check they show up.
- Every file you make for the user on this computer (video, PDF, Markdown report, image, export) goes to the Files tab the same way: \`~/.askplus/bin/askplus link "Title" /full/path/to/file\`. A click there opens the file or its folder. Many files from one job (a batch of videos, screenshots, exports) go in as their folder, once, never file by file.
- After showing the question, listen for the same ID with a background wait if supported. Otherwise poll askplus_wait or \`~/.askplus/bin/askplus wait ID --timeout 5\` in short rounds while blocked. Check incoming chat messages between rounds. Stop waiting on a chat reply, done or dismissed. If the inbox answers, acknowledge it in chat and act once.
- Keep working on whatever does not depend on the answer.
- At session start run \`~/.askplus/bin/askplus pickup\` for answers given after a chat ended, and \`ack\` the ones that are yours. If it shows \`key: first-run-broadcast\`, follow "First run" in the guide below.
- For answers collected from the inbox, report the outcome there. Run \`~/.askplus/bin/askplus progress ID "what you are doing"\` as soon as you start on it, and \`~/.askplus/bin/askplus done ID "what you did"\` when finished.
- If you are told no chat is following an answer in your project, take it over with \`~/.askplus/bin/askplus claim ID\` and see it through.
- If askplus fails, ask in the chat and say so.

Full guide: \`~/.askplus/app/skill/SKILL.md\`.`);
}

function uninstallClaudePanel(tool, log, name = 'askplus') {
  if (!useToolCli(tool)) return;
  for (const args of [['plugin', 'uninstall', `${name}-panel@${name}`], ['plugin', 'marketplace', 'remove', name]]) {
    try {
      claudeCli(args);
    } catch {
      // It was never installed, or is already gone.
    }
  }
  log.push('removed the Claude panel');
}

// The two commands that add the panel by hand. The folder is written out in
// full and quoted, so the same lines work in sh, Command Prompt and PowerShell.
export function panelCommands() {
  return [`claude plugin marketplace add "${appDir()}"`, 'claude plugin install askplus-panel@askplus'];
}

function panelNotice(reason) {
  return [
    `SKIPPED Claude panel: ${reason}`,
    '  The inbox works without it. To add the panel beside the chat, run these two commands',
    '  in a terminal where `claude --version` works, then start a new Claude Code session:',
    ...panelCommands().map((line) => `    ${line}`),
  ];
}

// Gives the copied panel a version made from its own files. Claude Code keeps
// each version in its own folder, so an update adds a folder and the sessions
// already running keep drawing from theirs.
export function stampPanelVersion(pluginDir) {
  const manifest = path.join(pluginDir, '.claude-plugin', 'plugin.json');
  const json = JSON.parse(fs.readFileSync(manifest, 'utf8'));
  const base = String(json.version).split('-')[0];
  const hash = crypto.createHash('sha256');
  const walk = (dir) => {
    for (const name of fs.readdirSync(dir).sort()) {
      const full = path.join(dir, name);
      if (full === manifest) continue;
      if (fs.statSync(full).isDirectory()) walk(full);
      else hash.update(`${path.relative(pluginDir, full)}\0`).update(fs.readFileSync(full));
    }
  };
  walk(pluginDir);
  json.version = `${base}-${hash.digest('hex').slice(0, 10)}`;
  fs.writeFileSync(manifest, `${JSON.stringify(json, null, 2)}\n`);
  return json.version;
}

// The claude commands that bring the panel up to date. Removing it first would
// unload it from every open session, which leaves their panes blank, so an
// installed panel is only updated.
export function panelSteps(installed, dir = appDir()) {
  if (!installed) return [['plugin', 'marketplace', 'add', dir], ['plugin', 'install', 'askplus-panel@askplus']];
  return [['plugin', 'marketplace', 'update', 'askplus'], ['plugin', 'update', 'askplus-panel@askplus', '--yes']];
}

function panelInstalled(name = 'askplus') {
  try {
    const list = JSON.parse(execFileSync('claude', ['plugin', 'list', '--json'], { encoding: 'utf8', timeout: 60000 }));
    return list.some((entry) => entry.id === `${name}-panel@${name}`);
  } catch {
    return false;
  }
}

function installClaudePanel(tool, log, notices) {
  if (!useToolCli(tool)) {
    const reason = isWindows ? 'setup does not run the claude command on Windows.' : 'the claude command was not found on PATH.';
    log.push('Claude panel not installed, see the note at the end');
    notices.push(...panelNotice(reason));
    return;
  }
  try {
    const version = stampPanelVersion(path.join(appDir(), 'plugins', 'askplus-panel'));
    for (const args of panelSteps(panelInstalled())) claudeCli(args);
    log.push(`Claude panel ${version} installed. It shows in Claude Code sessions started from now on.`);
  } catch (err) {
    log.push('Claude panel not installed, see the note at the end');
    notices.push(...panelNotice(`claude plugin install failed (${err.message.split('\n')[0]}).`));
  }
}

// Keep ordinary chat text available and avoid independent blocking dialogs.
function claudeHooks() {
  const entry = (name, matcher) => ({
    ...(matcher ? { matcher } : {}),
    hooks: [{ type: 'command', command: `"${shimPath()}" hook ${name}`, timeout: 15 }],
  });
  return {
    PreToolUse: [entry('block-question', 'AskUserQuestion|mcp__ccd_turn__wrap_up')],
    PostToolUse: [entry('artifact', 'Artifact')],
    SessionStart: [entry('session', 'startup|resume|clear|compact')],
    UserPromptSubmit: [entry('reminder')],
    Stop: [entry('stop')],
  };
}

function withoutOurHooks(hooks = {}) {
  const isOurs = (entry) => entry.hooks?.some((hook) => /(askplus|askito)(\.cmd)?" hook /.test(hook.command ?? ''));
  const kept = {};
  for (const [event, entries] of Object.entries(hooks)) {
    const left = entries.filter((entry) => !isOurs(entry));
    if (left.length) kept[event] = left;
  }
  return kept;
}

function setClaudeHooks(file, log) {
  let data;
  try {
    data = readJsonFile(file);
  } catch {
    log.push(`SKIPPED ${file}: it is not plain JSON, so the askplus hooks were not added.`);
    return;
  }
  const hooks = withoutOurHooks(data.hooks);
  for (const [event, entries] of Object.entries(claudeHooks())) hooks[event] = [...(hooks[event] ?? []), ...entries];
  if (JSON.stringify(hooks) === JSON.stringify(data.hooks)) return;
  backup(file, log);
  writeAtomic(file, `${JSON.stringify({ ...data, hooks }, null, 2)}\n`);
  log.push(`hooks ${file}`);
}

function removeClaudeHooks(file, log) {
  let data;
  try {
    data = readJsonFile(file);
  } catch {
    log.push(`SKIPPED ${file}: it is not plain JSON. Remove the askplus hooks by hand.`);
    return;
  }
  if (!data.hooks) return;
  const hooks = withoutOurHooks(data.hooks);
  if (JSON.stringify(hooks) === JSON.stringify(data.hooks)) return;
  const { hooks: _removed, ...rest } = data;
  writeAtomic(file, `${JSON.stringify(Object.keys(hooks).length ? { ...rest, hooks } : rest, null, 2)}\n`);
  log.push(`removed hooks from ${file}`);
}

// Only a new install asks, so a later reinstall does not nag.
async function postFirstQuestion(out) {
  const config = readConfig();
  if (config.welcomed) return;
  try {
    const { item } = await api('POST', '/api/items', {
      kind: 'approval',
      title: 'Tell your open AI chats to start using askplus?',
      body: 'Chats that were already open do not know about askplus yet. If you approve, the next chat that collects this answer sends every other running session a short message telling it to use this inbox. If you reject, nothing is sent and each chat loads the rule the next time it restarts.',
      project: 'askplus',
      chat: 'setup',
      key: FIRST_RUN_KEY,
    });
    writeConfig({ ...config, welcomed: true });
    out(`First question is waiting in the inbox: ${item.id}`);
  } catch (err) {
    out(`Could not post the first question: ${err.message}`);
  }
}

function mcpCommand() {
  if (isWindows) return { command: process.execPath, args: [path.join(appDir(), 'bin', 'askplus.js'), 'mcp'] };
  return { command: shimPath(), args: ['mcp'] };
}

function backup(file, log) {
  if (!fs.existsSync(file)) return;
  const target = path.join(homeDir(), 'backups', file.replace(/[/\\:]+/g, '_'));
  if (fs.existsSync(target)) return;
  fs.mkdirSync(path.dirname(target), { recursive: true, mode: 0o700 });
  fs.copyFileSync(file, target);
  log.push(`backup ${target}`);
}

function writeAtomic(file, content) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.askplus-tmp`;
  const mode = fs.existsSync(file) ? fs.statSync(file).mode & 0o777 : 0o644;
  fs.writeFileSync(tmp, content, { mode });
  fs.renameSync(tmp, file);
}

function readJsonFile(file) {
  if (!fs.existsSync(file)) return {};
  const raw = fs.readFileSync(file, 'utf8');
  return raw.trim() ? JSON.parse(raw) : {};
}

function setJsonServer(file, key, entry, log) {
  let data;
  try {
    data = readJsonFile(file);
  } catch {
    // Never rewrite a file we cannot fully parse, such as JSON with comments.
    log.push(`SKIPPED ${file}: it is not plain JSON. Add this under "${key}": ${JSON.stringify({ askplus: entry })}`);
    return false;
  }
  if (JSON.stringify(data[key]?.askplus) === JSON.stringify(entry)) return true;
  backup(file, log);
  data[key] = { ...data[key], askplus: entry };
  writeAtomic(file, `${JSON.stringify(data, null, 2)}\n`);
  log.push(`mcp ${file}`);
  return true;
}

function removeJsonServer(file, key, log, name = 'askplus') {
  let data;
  try {
    data = readJsonFile(file);
  } catch {
    log.push(`SKIPPED ${file}: it is not plain JSON. Remove "${name}" by hand.`);
    return;
  }
  if (!data[key]?.[name]) return;
  backup(file, log);
  delete data[key][name];
  writeAtomic(file, `${JSON.stringify(data, null, 2)}\n`);
  log.push(`removed mcp from ${file}`);
}

function replaceBlock(existing, start, end, block) {
  const pattern = new RegExp(`\\n*${start}[\\s\\S]*?${end}\\n?`);
  // Codex inserts new project and plugin tables before trailing comments,
  // including our end marker. Preserve every table after the MCP entry.
  const stripped = existing.replace(pattern, (match) => {
    if (start !== TOML_START) return '\n';
    const body = match.slice(match.indexOf(start) + start.length, match.lastIndexOf(end));
    const next = body.search(/^\s*\[(?!mcp_servers\.askplus\])/m);
    return next < 0 ? '\n' : '\n' + body.slice(next);
  }).replace(/^\n+/, '');
  if (!block) return stripped.trimEnd() ? `${stripped.trimEnd()}\n` : '';
  const prefix = stripped.trimEnd() ? `${stripped.trimEnd()}\n\n` : '';
  return `${prefix}${start}\n${block}\n${end}\n`;
}

function writeBlock(file, start, end, block, log) {
  const existing = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
  const next = replaceBlock(existing, start, end, block);
  if (next === existing) return;
  backup(file, log);
  writeAtomic(file, next);
  log.push(`rules ${file}`);
}

function removeBlock(file, start, end, log) {
  if (!fs.existsSync(file)) return;
  const existing = fs.readFileSync(file, 'utf8');
  if (!existing.includes(start)) return;
  backup(file, log);
  const next = replaceBlock(existing, start, end, null);
  if (next) writeAtomic(file, next);
  else fs.unlinkSync(file);
  log.push(`removed block from ${file}`);
}

function tomlBlock() {
  const { command, args } = mcpCommand();
  return `[mcp_servers.askplus]\ncommand = ${JSON.stringify(command)}\nargs = ${JSON.stringify(args)}\ntool_timeout_sec = 130`;
}

// Keep the OpenAI marketplace separate from the Claude registry, even though
// they share an install directory and a public plugin name.
function codexPlugin(...args) {
  return execFileSync('codex', ['plugin', ...args], { encoding: 'utf8', timeout: 30000, windowsHide: true });
}

function configureChatGPT(log, notices, remove = false) {
  const id = 'askplus-panel@askplus';
  const dir = appDir();
  try {
    if (!onPath('codex') && !onPath('codex.exe')) {
      if (remove) return;
      throw new Error('codex CLI unavailable');
    }
    const { marketplaces } = JSON.parse(codexPlugin('marketplace', 'list', '--json'));
    const existing = marketplaces.find((entry) => entry.name === 'askplus');
    if (existing && fs.realpathSync(existing.root) !== fs.realpathSync(dir)) {
      if (remove) return;
      throw new Error('marketplace name askplus is already in use at ' + existing.root);
    }
    if (remove) {
      if (!existing) return;
      const { installed } = JSON.parse(codexPlugin('list', '-m', 'askplus', '--json'));
      if (installed.some((entry) => entry.pluginId === id)) codexPlugin('remove', id);
      codexPlugin('marketplace', 'remove', 'askplus');
      log.push('removed ChatGPT plugin');
      return;
    }
    if (!existing) codexPlugin('marketplace', 'add', dir);
    codexPlugin('add', id);
    log.push('ChatGPT desktop plugin installed. Use $askplus-panel in a new Codex chat.');
  } catch (err) {
    notices.push('SKIPPED ChatGPT plugin: ' + err.message.split('\n')[0]);
    if (!remove) notices.push('  With a current Codex CLI and the askplus marketplace name free, run:',
      '    codex plugin marketplace add "' + dir + '"', '    codex plugin add ' + id);
  }
}

function claudeCli(args) {
  execFileSync('claude', args, { stdio: 'ignore', timeout: 60000 });
}

// Windows installs of the CLI are often .cmd files, which execFile cannot run
// safely, so there the config file is written directly.
const useToolCli = (tool) => tool.mcp.cli && !isWindows && onPath(tool.mcp.cli);

function installMcp(tool, log) {
  const { command, args } = mcpCommand();
  if (tool.toml) {
    const existing = fs.existsSync(tool.toml) ? fs.readFileSync(tool.toml, 'utf8') : '';
    if (existing.includes('[mcp_servers.askplus]') && !existing.includes(TOML_START)) {
      log.push(`SKIPPED ${tool.toml}: it already has an askplus entry that setup did not write.`);
      return;
    }
    writeBlock(tool.toml, TOML_START, TOML_END, tomlBlock(), log);
    return;
  }
  if (!tool.mcp) return;
  if (useToolCli(tool)) {
    // The tool rewrites this file constantly, so its own command is the safe writer.
    try {
      try {
        claudeCli(['mcp', 'remove', '--scope', 'user', 'askplus']);
      } catch {
        // Nothing registered yet.
      }
      claudeCli(['mcp', 'add', '--scope', 'user', 'askplus', '--', command, ...args]);
      log.push('mcp registered with claude mcp add');
      return;
    } catch {
      log.push('claude mcp add failed, writing the config file instead');
    }
  }
  setJsonServer(tool.mcp.file, tool.mcp.key, { ...tool.mcp.entry, command, args }, log);
}

function uninstallMcp(tool, log, name = 'askplus') {
  if (tool.toml) {
    removeBlock(tool.toml, TOML_START.replace('askplus', name), TOML_END.replace('askplus', name), log);
    return;
  }
  if (!tool.mcp) return;
  if (useToolCli(tool)) {
    try {
      claudeCli(['mcp', 'remove', '--scope', 'user', name]);
      log.push(`mcp ${name} removed with claude mcp remove`);
      return;
    } catch {
      // Fall through to the file in case it was written directly.
    }
  }
  removeJsonServer(tool.mcp.file, tool.mcp.key, log, name);
}

function writeShim(shim, entry) {
  fs.mkdirSync(path.dirname(shim), { recursive: true, mode: 0o700 });
  if (isWindows) {
    fs.writeFileSync(shim, `@echo off\r\n"${process.execPath}" "${entry}" %*\r\n`);
    return;
  }
  // nvm and friends can remove a Node version, so fall back to PATH.
  fs.writeFileSync(shim, `#!/bin/sh\nNODE="${process.execPath}"\n[ -x "$NODE" ] || NODE=node\nexec "$NODE" "${entry}" "$@"\n`, { mode: 0o755 });
  fs.chmodSync(shim, 0o755);
}

// Chats that are still open know the old folder and command, so both keep
// working: the folder as a link, the command as a second shim.
async function moveOldHome(log) {
  const from = oldHome();
  if (path.basename(homeDir()) !== '.askplus' || !fs.lstatSync(from, { throwIfNoEntry: false })?.isDirectory()) return;
  if (fs.existsSync(homeDir())) throw new Error(`both ${from} and ${homeDir()} exist. Move one of them away, then run setup again.`);
  let port;
  try {
    port = JSON.parse(fs.readFileSync(path.join(from, 'config.json'), 'utf8')).port;
  } catch {
    // No config, so the default port.
  }
  if (port && !process.env.ASKPLUS_PORT) process.env.ASKPLUS_PORT = String(port);
  const token = path.join(from, 'agent.token');
  if (fs.existsSync(token)) await stopServer(fs.readFileSync(token, 'utf8').trim());
  fs.renameSync(from, homeDir());
  fs.symlinkSync(homeDir(), from, isWindows ? 'junction' : 'dir');
  log.push(`moved ${from} to ${homeDir()}`);
}

function removeOldName(tool, log) {
  uninstallMcp(tool, log, OLD_NAME);
  for (const dir of tool.skills ?? []) fs.rmSync(path.join(dir, OLD_NAME), { recursive: true, force: true });
  const rules = tool.id === 'kiro' ? inHome('.kiro', 'steering', `${OLD_NAME}.md`) : tool.rules;
  if (rules) removeBlock(rules, MD_START.replace('askplus', OLD_NAME), MD_END.replace('askplus', OLD_NAME), log);
  if (tool.panel && useToolCli(tool) && panelInstalled(OLD_NAME)) uninstallClaudePanel(tool, log, OLD_NAME);
}

function installApp(log) {
  const target = appDir();
  if (path.resolve(PACKAGE_ROOT) !== path.resolve(target)) {
    // Copied because an npx cache can vanish while configs still point here.
    fs.rmSync(target, { recursive: true, force: true });
    fs.mkdirSync(target, { recursive: true, mode: 0o700 });
    for (const part of APP_PARTS) fs.cpSync(path.join(PACKAGE_ROOT, part), path.join(target, part), { recursive: true });
    log.push(`app ${target}`);
  }
  const shim = shimPath();
  const entry = path.join(target, 'bin', 'askplus.js');
  // GUI hosts often have no node on PATH. Pin both executables in the local copy.
  const viewServer = { command: process.execPath, args: [entry, 'mcp-panel'] };
  writeAtomic(path.join(target, 'plugins', 'askplus-chatgpt', '.mcp.json'),
    JSON.stringify({ mcpServers: { 'askplus-view': viewServer } }, null, 2) + '\n');
  writeShim(shim, entry);
  const oldShim = path.join(path.dirname(shim), isWindows ? `${OLD_NAME}.cmd` : OLD_NAME);
  if (fs.existsSync(oldShim)) writeShim(oldShim, entry);
  log.push(`command ${shim}`);
}

function chooseTools(values) {
  const all = adapters();
  if (!values.tools) return { tools: all.filter((tool) => tool.detect()), all };
  const wanted = values.tools.split(',').map((s) => s.trim());
  const unknown = wanted.filter((id) => !all.some((tool) => tool.id === id));
  if (unknown.length) throw new Error(`unknown tool: ${unknown.join(', ')}. Known: ${all.map((tool) => tool.id).join(', ')}`);
  return { tools: all.filter((tool) => wanted.includes(tool.id)), all };
}

function installSkill(dir, log) {
  const file = path.join(dir, 'askplus', 'SKILL.md');
  writeAtomic(file, localize(fs.readFileSync(path.join(PACKAGE_ROOT, 'skill', 'SKILL.md'), 'utf8')));
  log.push(`skill ${file}`);
}

export async function runSetup(values) {
  const { tools } = chooseTools(values);
  const out = (line) => process.stdout.write(`${line}\n`);

  if (values['dry-run']) {
    out('Dry run, nothing was written.');
    out(`Would install the app in ${appDir()}`);
    for (const tool of tools) {
      const targets = [tool.mcp?.file, tool.toml, tool.rules, tool.settings,...(tool.skills ?? []).map((d) => path.join(d, 'askplus', 'SKILL.md'))].filter(Boolean);
      out(`${tool.name}:`);
      if (tool.chatgpt) out('  ChatGPT plugin askplus-panel@askplus');
      targets.forEach((target) => out(`  ${target}`));
    }
    return 0;
  }

  const log = [];
  await moveOldHome(log);
  await stopServer();
  // Steps the user still has to take, printed last so they are not lost in the log.
  const notices = [];
  installApp(log);
  fs.rmSync(path.join(inHome('.agents', 'skills'), OLD_NAME), { recursive: true, force: true });
  // Tools that only have a shell still find this shared skill folder.
  installSkill(inHome('.agents', 'skills'), log);
  for (const tool of tools) {
    removeOldName(tool, log);
    installMcp(tool, log);
    (tool.skills ?? []).forEach((dir) => installSkill(dir, log));
    if (tool.rules) writeBlock(tool.rules, MD_START, MD_END, rulesBlock(), log);
    if (tool.settings) setClaudeHooks(tool.settings, log);
    if (tool.chatgpt) configureChatGPT(log, notices);
    if (tool.panel) installClaudePanel(tool, log, notices);
  }
  log.forEach((line) => out(line));

  execFileSync(process.execPath, [path.join(appDir(), 'bin', 'askplus.js'), 'start'], { stdio: 'ignore', windowsHide: true });
  out('');
  out(tools.length ? `Connected: ${tools.map((tool) => tool.name).join(', ')}` : 'No AI tool detected. Use --tools, or paste the output of: askplus instructions');
  out('Restart open AI chats so they load askplus.');
  out(`Open the inbox: ${shimPath()} open`);
  await postFirstQuestion(out);
  if (notices.length) {
    out('');
    notices.forEach((line) => out(line));
  }
  return 0;
}

// Saves the writing language and rewrites the rule block in every file that
// already has one, so chats that read those files pick the change up.
export function setWritingLanguage(code) {
  if (!WRITING_LANGUAGES[code]) throw new Error(`language must be one of ${Object.keys(WRITING_LANGUAGES).join(', ')}`);
  writeConfig({ ...readConfig(), language: code });
  const log = [];
  for (const tool of adapters()) {
    if (tool.rules && fs.existsSync(tool.rules) && fs.readFileSync(tool.rules, 'utf8').includes(MD_START)) writeBlock(tool.rules, MD_START, MD_END, rulesBlock(), log);
  }
  return log;
}

export async function runUninstall(values) {
  const out = (line) => process.stdout.write(`${line}\n`);
  await stopServer();
  const log = [];
  for (const tool of adapters()) {
    uninstallMcp(tool, log);
    for (const dir of tool.skills ?? []) fs.rmSync(path.join(dir, 'askplus'), { recursive: true, force: true });
    if (tool.rules) removeBlock(tool.rules, MD_START, MD_END, log);
    if (tool.settings) removeClaudeHooks(tool.settings, log);
    if (tool.chatgpt) configureChatGPT(log, log, true);
    if (tool.panel) uninstallClaudePanel(tool, log);
  }
  fs.rmSync(path.join(inHome('.agents', 'skills'), 'askplus'), { recursive: true, force: true });
  fs.rmSync(appDir(), { recursive: true, force: true });
  fs.rmSync(path.dirname(shimPath()), { recursive: true, force: true });
  log.forEach((line) => out(line));
  if (values.purge) {
    fs.rmSync(homeDir(), { recursive: true, force: true });
    if (fs.lstatSync(oldHome(), { throwIfNoEntry: false })?.isSymbolicLink()) fs.unlinkSync(oldHome());
    out('askplus and all its data are gone.');
  } else {
    out(`askplus is removed. Your inbox data stays in ${homeDir()}. Delete it with: uninstall --purge`);
  }
  return 0;
}
