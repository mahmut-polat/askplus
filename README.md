<img src="docs/logo.svg" width="240" alt="ask++" />

# ask++

One local inbox for every question your AI coding chats need to ask you.

Answer a question in the chat where it came up. If you switch away, ask++ brings it to a shared inbox after two minutes. Reply in either place and the same reminder closes. Claude Code and ChatGPT desktop (Codex) share the inbox on your computer.

![The ask++ inbox](docs/inbox.jpg)

## Install

```bash
npx -y github:mahmut-polat/askplus setup
```

Or paste this into any AI coding tool:

```text
Install askplus for my coding chats. Ask me in chat first and move unanswered questions into one inbox after two minutes. Read https://raw.githubusercontent.com/mahmut-polat/askplus/main/INSTALL.md and follow it.
```

Setup needs Node 20 or newer and git, and works the same on macOS, Linux and Windows. It copies askplus to `~/.askplus`, finds the AI tools on your machine and connects each one. Restart open chats afterwards, then open the inbox:

| System | Command |
|---|---|
| macOS, Linux | `~/.askplus/bin/askplus open` |
| Windows PowerShell | `& "$env:USERPROFILE\.askplus\bin\askplus.cmd" open` |
| Windows Command Prompt | `"%USERPROFILE%\.askplus\bin\askplus.cmd" open` |

The rest of this page writes the command as `askplus`. Use the full path from this table.

In Claude Code, typing `/askplus` opens it too. The page lives at `http://askplus.localhost:4517`, which needs no DNS change or admin rights. After the first `askplus open` you can type that address in your browser or bookmark it. The server starts by itself the first time a chat posts, or when you run `askplus open`.

If the setup output ends with lines that start with `SKIPPED Claude panel`, the panel beside the chat was not added. The inbox still works, and [Claude Code panel](#claude-code-panel) explains how to add the panel by hand on each system.

Add `--dry-run` to see which files setup would touch, or `--tools claude,cursor` to choose. Setup copies each config file to `~/.askplus/backups` before its first change, and it leaves alone any JSON file it cannot fully parse (it prints what to add by hand).

The first item in a new inbox asks whether to tell the chats you already have open. Approve it and the next chat that collects the answer messages every other running session, in tools that can reach other sessions such as Claude Code. Elsewhere, restart those chats.

## Chat first

The agent asks a question in chat and schedules a local reminder. It keeps the reminder number so you can answer without copying an ID.

| What happens | What you see |
|---|---|
| You answer or cancel in chat within two minutes | The reminder stays out of the inbox and cloud sync. |
| You leave the question unanswered | The same reminder appears in **Waiting** after 120 seconds. |
| You answer in chat after it appears | The agent closes the reminder and it leaves **Waiting**. |
| You answer, remove or close the item in ask++ | The waiting agent receives the outcome. A late chat reply cannot overwrite it. |

The agent needs to receive the chat message to mark a reminder resolved. Closing a chat window leaves the reminder scheduled. A chat that stopped listening can collect inbox answers when it resumes. The original chat text stays visible.

### Try it

Ask your agent to give you a choice between two colors. Leave it unanswered for two minutes, check **Waiting**, then reply in the original chat. The item should disappear from **Waiting**. The ChatGPT side panel refreshes every four seconds.

### Agent integration

Schedule once with `askplus ask`, `approve` or `task` without `--wait`, or use `askplus_ask`. Show the question and choices in chat immediately. On a matching reply or cancellation, call `askplus resolve ID "Outcome"` or `askplus_resolve`. A closure by itself grants no authorization.

Use `--delay SECONDS` or MCP `delay_seconds` to set a delay from 0 to 86400 seconds. Zero posts immediately. Scripts with a Run button and the initial setup prompt appear immediately.

## What you can do on the page

Chats post three kinds of item:

| Kind | Your controls |
|---|---|
| Question | Pick an option, or type your own answer |
| Approval | Approve, Reject, or send a comment |
| Your task | I did it, I can't do this, or send a comment |
| Script | Run, Stop, Run again, Later |

### Scripts

When a chat needs you to run a command on this computer, the command stays in that chat as a `bash` block, so the chat's own Run button works. The inbox gets a script item that says which chat is waiting, shows the same command and the folder it runs in, and has a Run button of its own. Click it and askplus starts the command, shows the output as it comes in and ends with the exit code. The panel in Claude Code has the same button. The chat reads the result and closes the item.

Only you can start a script: the Run button needs the browser's secret, which agents do not use. The command runs without a shell, so pipes and `&&` do not work and a chat names a script file instead. A run stops after 60 minutes, the inbox keeps the last 64,000 characters of output, and scripts are never sent to askito.net.

The Links tab keeps every page your chats published for you, such as artifacts, reports and previews. Click a title to open it in a new tab. In Claude Code a hook adds each published artifact by itself, and other tools add theirs with `askplus link`. The same address published again updates its row, so the list does not fill with copies. Files your chats make on this computer, such as videos, PDFs and reports, go to the Files tab the same way (`askplus link "Title" ~/path/to/file`). There, Open starts the file in its usual app and Show in folder opens Finder or Explorer at it. Scripts and apps are only ever shown in their folder, and only the inbox page can ask for a file to be opened.

Any item can be removed from the list, which also tells a waiting chat to drop the subject. Later takes an item off your Waiting list without closing it: the chat keeps waiting and the Later tab holds the item until you bring it back. Items move through four tabs: Waiting, Later, Done and Removed. Once you answer an item it goes to Done, where it keeps showing what the chat does with your answer. You can reopen anything. The sidebar splits everything by project and counts what is waiting in each, and every row carries its project as a colored badge.

Answered items show whether the chat received the answer, what it is doing and what came of it, with a timeline on each item. A chat that goes quiet for 30 minutes is flagged. In Claude Code, a hook keeps a chat from ending its turn while it owes a report on an answer. Every row shows the date and time it was asked, and the list is grouped by project and then by day, newest first unless you pick another sort. Nothing opens until you open it. If a chat has gone away, its answer is offered to any other chat working in that project, which can take it over, so work does not get stuck. You can also assign an item to a specific chat, move it to another project, and map one project name onto another under Map projects. Each row has its own icon and color for its kind, so a question and a job for you look different at a glance. Each open item says whether its chat is waiting right now or will collect your answer the next time it runs. New items update the tab title. With the page open, a browser notification appears after you turn it on in the sidebar. Linux and Windows also get a desktop notification from the server. The page opens in English and also comes in Turkish, in light and dark. It does not follow the browser's language; pick one under Page language. Separately, Chats write questions in sets the language your chats use for titles, explanations and notes. It is saved on this computer, reaches open Claude Code chats with their next message, and updates the rules file of every connected tool. The same setting is `askplus language tr` on the command line. To add a language, drop a file in `web/i18n` and add one line each in `web/app.js` and `src/server.js`.

Keyboard: `J` and `K` move, `1` to `9` pick an option, `Ctrl+Enter` or `Cmd+Enter` sends from the comment box.

### Finding an item a chat mentions

Published items have a number such as `#42`. A chat may also share a direct link after publication.

| Where | What to do |
|---|---|
| The chat | Click the link. The inbox opens on that item. |
| The inbox page | Type `42` or `#42` in the search box and press Enter. |
| ChatGPT desktop (Codex) | Type `$askplus-panel 42` to show an open item. |
| The Claude Code panel | Type `/askplus-panel 42` in the chat, or type `42` in the panel's search box and press Enter. |
| A terminal | Run `askplus open 42`. |

Items posted before numbers existed get theirs the first time the new version starts, in the order they were asked.

## How an answer reaches the chat

The agent listens for an inbox response while remaining available for chat replies.

| Tool can | Agent does |
|---|---|
| Run a background command and wake when it exits (Claude Code) | Runs `askplus wait ID` in the background and keeps working |
| Call MCP tools | Calls `askplus_ask`, then repeats `askplus_wait` in rounds short enough for the client's tool timeout |
| Only run foreground commands | Repeats `askplus wait 42 --timeout 5` |

If the chat has already ended, your answer stays in the inbox. The next session in that repository runs `askplus pickup`, finds it, and acts on it.

## Side panels

### ChatGPT desktop and Codex plugin

Setup registers the **ask++** MCP App with the [thread and global entrypoints](https://developers.openai.com/plugins/build/extensions). Open **ask++** from the thread's side panel menu to keep it beside your chat, or use the global sidebar for a larger view. Existing chats may need a restart after an upgrade. The old localhost preview remains separate.

The panel refreshes every four seconds. Waiting excludes items marked Later. Done combines answered items with the latest 50 completed items. Links and Files show saved pages and local file paths. Select a project to filter, sort by newest, oldest, urgency or project, or enter an item number like `#42`. The project detected from the working directory appears first when it has matches. Open a card to answer in your own words, choose options, approve or reject a request, mark a task done or blocked, or move it to Later. Use Done to review results or reopen a decision. File cards can open or reveal saved files.

A command card shows the stored program, arguments and working folder before you press Run. Follow the output, stop a running command, or review its exit status in Done. The panel refreshes every second while a command is running. Run again starts a new execution.

The app checks the item version before acting. If chat or another panel already handled it, the list refreshes and the stale action is rejected. The action tool is scoped to the app UI. A preview opened with an agent ticket stays read-only. If you see the old preview with an address bar, open **ask++** from the side panel menu in a new session.

Use `$askplus-panel` to request the app from chat with the working directory supplied explicitly. Use `$askplus-panel 42` for an open item.

If setup reports `SKIPPED ChatGPT plugin`, check that a current Codex CLI is on PATH and that the marketplace name `askplus` is free or points to the installed app. Retry setup with `--tools codex`. To verify, run `codex plugin list -m askplus --json` and look for `askplus-panel@askplus` with `enabled` set to true. The [local plugin marketplace](https://developers.openai.com/plugins/build/plugins) does not publish to the public directory or connect chatgpt.com to this machine.

### Claude Code panel

Claude Code can show askplus in a panel beside the chat, with the open items, a filter for each project and the answer controls. The inbox page works without it.

Setup adds the panel by itself on macOS and Linux when the `claude` command is on your PATH. A machine that has the Claude desktop app but not the Claude Code command line tool may not have that command. Setup never adds the panel on Windows. Whenever the panel is skipped, the last lines of the setup output start with `SKIPPED Claude panel` and give the two commands to run.

To add the panel by hand:

1. Check that the command line tool is there. `claude --version` should print a version. If it says the command is not found, install Claude Code's command line tool first.
2. Run the two commands for your system.

   macOS and Linux:

   ```bash
   claude plugin marketplace add ~/.askplus/app
   claude plugin install askplus-panel@askplus
   ```

   Windows Command Prompt:

   ```bat
   claude plugin marketplace add "%USERPROFILE%\.askplus\app"
   claude plugin install askplus-panel@askplus
   ```

   Windows PowerShell:

   ```powershell
   claude plugin marketplace add "$env:USERPROFILE\.askplus\app"
   claude plugin install askplus-panel@askplus
   ```

3. Start a new Claude Code session. Sessions that were already open do not load the panel.

The panel then opens by itself in each new session. If you close it, type `/askplus-panel` in the chat to open it again, or `/askplus-panel 42` to open it on item #42. The search box above the list takes a number or words from a title. There is no command that closes it; use the close button on the panel. `askplus uninstall` removes the panel too, on the same condition as setup. On Windows, or where `claude` is not on your PATH, run `claude plugin uninstall askplus-panel@askplus` yourself.

### Chrome side panel

For claude.ai, chatgpt.com or any other tab, there is a Chrome side panel. Chrome does not let a program install an extension, so this one takes a manual step: open `chrome://extensions`, turn on Developer mode, choose Load unpacked, and pick `~/.askplus/app/extensions/chrome`. Run `askplus open` once with Chrome as your browser so the panel is signed in, then click the askplus icon in the toolbar.

## Supported tools

| Tool | Setup writes |
|---|---|
| Claude Code | MCP server, skill, `~/.claude/CLAUDE.md` block, hooks, panel (see [Claude Code panel](#claude-code-panel)) |
| OpenAI Codex / ChatGPT desktop | MCP server, skill, `~/.codex/AGENTS.md` block, [local plugin](#chatgpt-desktop-and-codex-plugin) |
| Gemini CLI | MCP server, skill, `~/.gemini/GEMINI.md` block |
| Cursor | MCP server, skill |
| Windsurf | MCP server, skill, global rules block |
| VS Code Copilot | MCP server |
| GitHub Copilot CLI | MCP server |
| Cline | MCP server |
| Roo Code | MCP server |
| Kiro | MCP server, steering file |
| Zed | MCP server |

Any other tool with a shell works through the command line. Run `askplus instructions` and paste the output into that tool's rules file. A skill also lands in `~/.agents/skills` for tools that read that folder.

In Claude Code the rule is enforced as well as written. Setup adds hooks to `~/.claude/settings.json` that refuse the chat question tools, allow plain-text questions, remind the agent of pending decisions, and put the rule back into context at session start, after a compaction and on every prompt. They only act while askplus can run, so a broken install never blocks a chat. The app's own permission dialogs still appear in the chat window. Other tools get the written rule only.

To skip permission prompts in Claude Code, allow `mcp__askplus` and `Bash(~/.askplus/bin/askplus:*)` yourself. Setup never changes a tool's permission settings.

The test suite runs on macOS, Linux and Windows with Node 20, 22 and 24. Desktop notifications and opening the browser sit outside those tests and have only been tried by hand on macOS, so reports from Windows and Linux are welcome.

## Command line

```text
askplus ask "Title"       --body TEXT --option "Label::Description" --recommend 1
askplus approve "Title"   --body TEXT --yes "Yes, delete" --no "No, keep it"
askplus task "Title"      --body TEXT --chat "short name"
askplus script "Title"    --chat "short name" --cwd DIR --wait -- program args
askplus wait 42          --timeout 5
askplus resolve 42       "Answered in chat"
askplus pickup
askplus reply 42 "Follow-up, puts the item back in Waiting"
askplus progress 42 "What the chat is doing about the answer"
askplus done 42 "What happened"
askplus list --status open
askplus open 42           Open the inbox on item #42 (askplus open --url prints the link)
askplus link "Title" URL  Add a page to the Links tab (the same URL updates it)
askplus link "Title" FILE Add a file to the Files tab
askplus links             List them; askplus links import FILE reads a Markdown table
askplus unlink ID
askplus alias "Friendly name" /path/to/repo
askplus language tr       The language chats write questions in (en, tr, de, fr, es, it, nl, pt)
askplus login             Pair with askito.net to answer from other devices
askplus logout
```

`ask`, `approve` and `task` print the deadline on stderr while hidden and the item link for immediate delivery. Without `--wait` they print only the number on stdout, so `ID=$(askplus ask "Title")` works. Commands take the number without `#`, because the shell reads `#` as the start of a comment. `--wait` and `wait` exit with 0 when answered, 3 when you removed the item, and 4 on timeout. Projects come from the git repository, and every worktree of a repository lands in the same project. Run `askplus --help` for the rest.

## Online access

You can also answer from your phone or another computer through askito.net. This is optional and off until you turn it on:

```bash
askplus login
```

It prints a code and opens askito.net, where you sign in and approve this computer after checking that the code matches. The device token is saved in `~/.askplus/cloud.json`, readable only by your user. From then on the local server sends each new or changed item to askito.net and, every 15 seconds, collects the answers you gave there. An online answer releases the waiting chat the same way an answer in the local inbox does. If you already answered an item here, the local answer stands and the online one is dropped.

Only the item itself is sent: kind, title, body, options, project, chat name, status, answer and thread. Folder paths, session ids and keys stay on this machine. `askplus status` shows whether sync is on and when it last ran. `askplus logout` removes this computer and its items from your account and deletes the token. Use `--server URL` with `login` to pair with another instance of the service.

## Security and privacy

Everything stays on your machine, in `~/.askplus`. There is no telemetry. Without `askplus login` the app sends no request to any server.

The server listens on `127.0.0.1` only. It refuses unknown `Host` headers, which blocks DNS rebinding, and refuses browser posts from any other origin. Agents and the browser use separate secrets, and the answer routes accept only the browser's, so an agent calling the API cannot approve its own request. Everything an agent writes is rendered as text under a strict content security policy.

An agent running as your OS user can still read the browser secret from disk. These protections stop accidents and misuse from web pages. They do not sandbox a hostile program on your own account.

## Uninstall

```bash
~/.askplus/bin/askplus uninstall
```

This removes the MCP entries, skills and rule blocks, and keeps your inbox data. Add `--purge` to delete that too.

## Development

```bash
npm test
```

## License

MIT
