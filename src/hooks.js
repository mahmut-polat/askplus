import { api, ensureServer, formatItem, reminderContext } from './client.js';
import { detectContext } from './context.js';
import { accountName, artifactFromHook } from './links.js';
import { localize, writingLanguageRule } from './setup.js';

const BLOCK = 2;
// Read on every hook run, so a language picked on the page reaches open chats at once.
const RULE = localize(
  [
    'Ask in plain chat text first. For a real decision only, schedule one delayed reminder with `~/.askplus/bin/askplus ask|approve|task "Title"` or askplus_ask. Show choices in chat immediately. Resolve the same ID with askplus_resolve or `~/.askplus/bin/askplus resolve ID "Chat outcome"` on a chat reply or cancellation. Check the existing outcome before acting. Never re-ask settled questions.',
    writingLanguageRule(),
  ]
    .filter(Boolean)
    .join(' '),
);

function readInput() {
  return new Promise((resolve) => {
    let raw = '';
    process.stdin.setEncoding('utf8');
    process.stdin.on('data', (chunk) => {
      raw += chunk;
    });
    process.stdin.on('error', () => resolve(null));
    process.stdin.on('end', () => {
      try {
        resolve(JSON.parse(raw));
      } catch {
        resolve(null);
      }
    });
  });
}

function refuse(message) {
  process.stderr.write(`${message}\n`);
  return BLOCK;
}

function context(text) {
  return JSON.stringify({ hookSpecificOutput: { hookEventName: text.event, additionalContext: text.body } });
}

async function sessionContext(input) {
  const project = detectContext(input.cwd || process.cwd()).project;
  const { items } = await api('GET', `/api/pickup?project=${encodeURIComponent(project)}`);
  if (!items.length) return RULE;
  return `${RULE}\n\nAnswers no chat has collected yet. Act on the ones that are yours and ack them:\n\n${items.map(formatItem).join('\n\n')}`;
}

async function followUps(input, includeReminders = false) {
  if (!input.session_id) return '';
  const here = detectContext(input.cwd || process.cwd());
  const query = new URLSearchParams({ session: input.session_id, project: here.project });
  if (here.chat) query.set('chat', here.chat);
  if (here.chatTitle) query.set('chatTitle', here.chatTitle);
  if (here.chatLink) query.set('chatLink', here.chatLink);
  if (here.agent) query.set('agent', here.agent);
  const { uncollected, unreported, orphans, reminders = [] } = await api('GET', `/api/followups?${query}`);
  const parts = [];
  if (includeReminders && reminders.length) parts.push(reminderContext(reminders));
  if (uncollected.length) parts.push(`The user answered. Act on these and ack them:\n\n${uncollected.map(formatItem).join('\n\n')}`);
  if (unreported.length) {
    parts.push(
      localize(`You received these answers and the user cannot see what you did about them. Run \`~/.askplus/bin/askplus progress ID "what you are doing"\` now and \`~/.askplus/bin/askplus done ID "what you did"\` when finished:\n\n${unreported.map(formatItem).join('\n\n')}`),
    );
  }
  if (orphans.length) {
    parts.push(
      localize(`No chat is following these answers in this project, so the work is stuck. Take over each one you can act on with \`~/.askplus/bin/askplus claim ID\`, then report with \`progress\` and \`done\`:\n\n${orphans.map(formatItem).join('\n\n')}`),
    );
  }
  return parts.join('\n\n');
}

export async function runHook(name) {
  const input = await readInput();
  if (!input) return 0;
  try {
    await ensureServer();
  } catch {
    // Enforcement only applies while askplus can actually take the question.
    return 0;
  }

  switch (name) {
    case 'block-question': {
      const asksUser = input.tool_name === 'AskUserQuestion' || (input.tool_name === 'mcp__ccd_turn__wrap_up' && input.tool_input?.ask);
      return asksUser ? refuse(RULE) : 0;
    }
    case 'stop':
    {
      if (input.stop_hook_active) return 0;
      const owed = await followUps(input);
      return owed ? refuse(owed) : 0;
    }
    case 'artifact': {
      // Every published artifact lands in the Links tab, so none gets lost.
      const link = artifactFromHook(input);
      if (!link) return 0;
      const here = detectContext(input.cwd || process.cwd());
      try {
        await api('POST', '/api/links', { ...link, project: here.project, chat: here.chat, account: accountName(), sessionId: input.session_id });
      } catch {
        return 0;
      }
      process.stdout.write(context({ event: 'PostToolUse', body: `askplus: "${link.title}" is in the Links tab of the inbox.` }));
      return 0;
    }
    case 'session':
      process.stdout.write(context({ event: 'SessionStart', body: [await sessionContext(input), await followUps(input, true)].filter(Boolean).join('\n\n') }));
      return 0;
    case 'reminder': {
      // The rule came with SessionStart (startup, resume, clear, compact) and the
      // ask and stop hooks enforce it, so each prompt carries only what is new.
      const news = await followUps(input, true);
      if (news) process.stdout.write(context({ event: 'UserPromptSubmit', body: news }));
      return 0;
    }
    default:
      return 0;
  }
}
