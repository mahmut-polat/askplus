# Installing askplus (instructions for an AI agent)

The user asked you to install askplus, a local inbox where AI chats post questions for them. Follow these steps.

1. Check that `node --version` is 20 or newer. If Node is missing or older, tell the user and stop.
2. Run `npx -y github:mahmut-polat/askplus setup`.
3. Read the output. Show the user every line that starts with `SKIPPED`, since those files need a manual edit. If you see `SKIPPED ChatGPT plugin`, check the Codex CLI and marketplace path as described in the [ChatGPT desktop plugin guide](https://github.com/mahmut-polat/askplus#chatgpt-desktop-and-codex-plugin). Preserve unrelated marketplaces. If you see `SKIPPED Claude panel`, the Claude Code panel was not added. Run `claude --version`. If it prints a version, run the two `claude plugin` commands printed under that line, exactly as printed, and tell the user the panel appears in Claude Code sessions they start from now on. If `claude` is not found, tell the user that the inbox works without the panel and that adding it needs the Claude Code command line tool, then point them to the "Claude Code panel" section of https://github.com/mahmut-polat/askplus#claude-code-panel.
4. Check whether the `Connected:` line names the tool you are running in. If it does not, run `~/.askplus/bin/askplus instructions` and add its output to your tool's global rules file. If your tool supports MCP, also register a stdio server named `askplus` with command `~/.askplus/bin/askplus` (use the full path) and argument `mcp`.
5. In ChatGPT desktop (Codex), choose **ask++** in the side panel menu of a new chat to open the interactive MCP App. Expand a card to answer, approve, reject or run a saved command. In Claude Code use `/askplus-panel`. For other clients use `~/.askplus/bin/askplus open`. Restart existing sessions to load updated instructions and MCP tools.
6. On a fresh install, the initial setup prompt appears immediately. For other questions, ask in chat first and allow two minutes before automatic inbox delivery. If setup prints a first question ID, follow the steps below.

   The setup output names the first question in the inbox. Tell the user to answer it, run `~/.askplus/bin/askplus wait ID`, and follow "First run" in `~/.askplus/app/skill/SKILL.md`.

On Windows the command is `%USERPROFILE%\.askplus\bin\askplus.cmd`.
