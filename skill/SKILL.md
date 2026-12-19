---
name: askplus
description: Ask real decisions in chat first, deliver unanswered reminders to askplus, and synchronize answers or cancellations. Also shows the inbox when the user types /askplus.
---

# askplus

Ask naturally in chat and show the choices there. Skip routine conversation and decisions you can make yourself. For a genuine decision, approval or task, schedule one fallback without blocking, keep the ID internally and immediately show the full question in plain chat text. Avoid modal question tools that cannot be dismissed remotely. The reminder stays private for 120 seconds. Use `--delay 0` or MCP `delay_seconds: 0` only for explicitly requested immediate delivery.

When a chat message clearly answers or cancels that request, immediately call `askplus_resolve` or `~/.askplus/bin/askplus resolve ID "Chat outcome"`. Never infer a decision from unrelated messages. If askplus already has an outcome, use that first result. A closure alone grants no authorization. Do not ask again. When the inbox wins, acknowledge the answer in chat and report progress and completion in askplus.

The command on this machine is `~/.askplus/bin/askplus`. MCP clients also have the same actions as `askplus_ask`, `askplus_resolve`, `askplus_script`, `askplus_wait`, `askplus_pickup`, `askplus_ack`, `askplus_reply`, `askplus_progress`, `askplus_done` and `askplus_link`.

## When the user types `/askplus`

In ChatGPT and Codex use the askplus-panel plugin for a live side panel or call `askplus_inbox` for a summary. If the widget is unavailable, show the results in chat. Never launch a browser there.

In other clients, if the user runs this skill directly with no other task, or asks to open the inbox, run `~/.askplus/bin/askplus open`, say in one line that the inbox is open, and stop.

## Post

```bash
~/.askplus/bin/askplus ask "Which database should the reports use?" \
  --body "Reports take 40 s on the replica. Two ways to fix it are below." \
  --option "Materialized view::Fast, refreshes every 10 minutes" \
  --option "Read cache::Fresh, adds Redis" \
  --recommend 1 --chat "reports speedup"

~/.askplus/bin/askplus approve "Run the production migration?" --body "Adds one column. Takes about 2 s." \
  --yes "Yes, run it now" --no "No, wait"

~/.askplus/bin/askplus task "Accept the Apple agreement" --body "App Store Connect, Business page. Uploads fail until this is done."
```

Write for someone who has not seen this chat. The title is the decision or the action. The body says what you found, what each choice costs, and what you recommend. Give `--chat` a short name for your work so the user can tell chats apart.

An approval gets its own button words with `--yes` and `--no`, phrased as answers to the title ("Yes, delete the 40 lines", "No, keep them"), in the language you write the title in. Plain "Approve" and "Reject" leave the user guessing what each one does. Up to 60 characters each.

The project is detected from the git repository. Use `--project` only when the detected name is wrong.

Use `--key <stable-id>` when you might retry, so the user gets one item instead of two. Use `--urgent` only when all your work is blocked.

Ask one thing per item. Several questions or jobs mean several items, never one item with a list inside, because the user answers, sets aside and tracks each one on its own.

## Scripts the user runs

A command or script the user has to run on this computer always stays in the chat, as its own `bash` code block, so the chat's Run button works. Never put the command in the body of an askplus item, and never post a `task` for it.

Post a script item with the same command instead. It tells the user that a script is waiting in this chat, and its Run button starts the command on this computer and shows the output and exit code in the inbox and the Claude panel:

```bash
~/.askplus/bin/askplus script "Renew the signing certificate" --chat "release" \
  --cwd ~/Projects/app --wait -- bash scripts/owner/renew-cert.sh --year 2027
```

Everything after `--` is the program and its arguments. There is no shell, so pipes, `&&` and redirects do not work: name a script file. `--cwd` is the folder it runs in and defaults to the current one. With MCP, call `askplus_script` with `command` as an array.

Only the user can start it. When it finishes, the answer is `decision: ran` with `exitCode`, and `askplus show ID` prints the output. Read the output, then `done` the item with what came of it. If the user ran the command in the chat instead, `done` the item yourself so it does not stay open.

## Item numbers

Use the bare number from stdout for `wait` or `resolve`. The same ID works before and after delivery. Never share a link to a hidden reminder.

## Get the answer

After asking in chat, run `~/.askplus/bin/askplus wait ID` in the background if your client can wake you. Otherwise use `askplus_wait` or `wait ID --timeout 5` while blocked. Between rounds, check the chat for an answer or cancellation. On a matching reply resolve that ID immediately. Stop on done or dismissed. Keep working on independent tasks.

The result has `decision`, and may have `choices` and `comment`:

| decision | Meaning |
|---|---|
| `option` | The user picked `choices`. |
| `approved` / `rejected` | Go ahead, or do not. |
| `done` / `blocked` | The user finished the task, or could not. |
| `ran` | The user ran the script. `exitCode` says how it ended, and `askplus show ID` prints the output. |
| `comment` | The user wrote `comment` instead of choosing. Follow it, or ask again with `reply`. |
| `dismissed` | The user removed the item. Do not do that work, and do not ask again. |

Read `comment` even when there is a decision. It can change what the decision means.

## After the answer

- For a new decision, close the previous request and schedule a separate chat-first reminder.
- Starting on the answer: `~/.askplus/bin/askplus progress ID "What you are doing"`. Do this straight away, and again during long work.
- Finished: `~/.askplus/bin/askplus done ID "What you did"`. The note is required, because it is the result the user reads.

## Links

Every page the user will want to open again goes to the Links tab: a published artifact, a report, a preview, a shared document. Add it each time you publish or update it. The same address again updates its entry instead of adding a second one.

```bash
~/.askplus/bin/askplus link "Leaflet 2, A4 print version" https://claude.ai/artifact/SUWSsov7 --body "Final copy for the printer"
~/.askplus/bin/askplus links            # what is already there
~/.askplus/bin/askplus unlink ID        # drop one from the list
```

Files on this computer go in the same way and land in the Files tab, where a click opens the file or shows it in its folder. Add every file you make for the user: videos, PDFs, Markdown reports, images, exports. A relative path or `~` works on the command line; `askplus_link` needs `path` as an absolute path.

```bash
~/.askplus/bin/askplus link "Promo video, cut 3" ~/Projects/buki/out/promo-cut3.mp4 --body "60 s, with the Suno track"
```

Many files from one job, such as a batch of videos or screenshots, go in as their folder, once: `askplus link "Promo videos (29)" ~/Projects/buki/out/videos`. Thirty rows for one job bury everything else in the list.

Scripts and apps (`.command`, `.sh`, `.app`, `.exe` and similar) are only ever shown in their folder, never run.

MCP clients use `askplus_link`. In Claude Code a hook adds every Artifact publish by itself and tells you so; if you see no such note, add the link yourself. If you keep a Markdown register of pages, `askplus links import FILE` adds every address in its tables.

## Taking over dropped work

A chat can end before it collects an answer. When you are told no chat is following an answer in your project, run `~/.askplus/bin/askplus claim ID`, act on it if you can, and report with `progress` and `done`. If it is not something you can do, say so in `done`.

## When a session starts

Run `~/.askplus/bin/askplus pickup`. It lists answers no chat has collected for this project, which happens when the user answers after a chat has ended. For each one that belongs to your work, act on it and run `~/.askplus/bin/askplus ack ID`. Leave the others alone, since another chat may be waiting for them.

## First run

A new install puts one approval in the inbox, with `key: first-run-broadcast`. It asks whether to tell the chats that are already open about askplus. `pickup` shows the answer in every project, and whoever installed askplus gets its id from the setup output and can `wait` on it.

If the decision is `approved`, run `ack ID`. Then send every other running session this message with your tool's own way of reaching them (in Claude Code: `ListAgents`, then `SendMessage` to each one):

> Ask real questions in chat first and schedule one delayed fallback using askplus_ask. Resolve the same ID on chat replies or cancellations with askplus_resolve. Do not re-ask answered questions. Read `~/.askplus/app/skill/SKILL.md` for details.

Finish with `done ID "Told N sessions"`, and list any session the message did not reach. If your tool cannot reach other sessions, say that in the `done` note and tell the user to restart those chats.

If the decision is `rejected` or `dismissed`, run `ack ID` and `done ID`, and send nothing.

## Setup

If `~/.askplus/bin/askplus` does not exist, run `npx -y github:mahmut-polat/askplus setup`, then wait for the first question as described in "First run". That one command installs the app, connects every AI tool it finds, adds the mandatory rule and installs this skill. The user has nothing else to configure.

A repository shows under its folder name. To change that, run `~/.askplus/bin/askplus alias "Friendly name" /path/to/repo`.

## If askplus fails

If the command returns an error or setup does not work, ask in the chat as usual and say that askplus did not work.
