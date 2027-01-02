<p align="center">
  <img src="public/favicons/clay.svg" width="72" height="72" alt="">
</p>

<h1 align="center">Agent Lampboard</h1>

<p align="center">
  <strong>Keep your agents, files and next steps in view.</strong><br>
  Claude Code, Codex, Antigravity CLI and shell terminals in one browser workspace.
</p>

<p align="center">
  <a href="#quick-start"><strong>Quick start</strong></a> ·
  <a href="#whats-inside">Tour</a> ·
  <a href="#keyboard-shortcuts">Shortcuts</a> ·
  <a href="#remote-work-and-mobile-ui">Mobile &amp; remote</a> ·
  <a href="#configuration-and-cli-options">Configuration</a>
</p>

<p align="center">
  <sub>Node.js 22+ · No build step · <a href="LICENSE">MIT license</a> · <a href="README.ru.md">Русский</a></sub>
</p>

https://github.com/user-attachments/assets/e1ee95a3-f8a1-41f2-9700-5231ae17b8ff

<p align="center">
  <sub>40-second walkthrough · English AI narration and subtitles · Demo sessions · <a href="https://raw.githubusercontent.com/andrew-mart/agent-lampboard/main/docs/lampboard-promo-en.mp4">Download MP4</a></sub>
</p>

<details>
<summary><strong>Workspace screenshots: dark and light themes</strong></summary>

<picture>
  <source media="(prefers-color-scheme: light)" srcset="docs/screenshot.png">
  <img src="docs/screenshot-dark.png" width="100%" alt="Status lamps on the left, Claude editing an API route in the middle, and release notes and pinned files on the right">
</picture>

<p align="center">
  <sub>Workspaces on the left. Conversation in the middle. Project context on the right.<br>
  <a href="docs/screenshot-dark.png">Dark theme</a> · <a href="docs/screenshot.png">Light theme</a> · Demo sessions</sub>
</p>

</details>

<table>
  <tr>
    <td width="50%" valign="top">
      <strong><a href="#find-the-tab-that-needs-you">See what needs you</a></strong><br>
      Status lamps, reminders and a table of open tabs show where to go next.
    </td>
    <td width="50%" valign="top">
      <strong><a href="#reply-without-losing-your-place">Keep the conversation moving</a></strong><br>
      Answer questions, attach screenshots and use live terminals beside your agents.
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <strong><a href="#review-changes-beside-the-conversation">Review with context</a></strong><br>
      Open source files, compare a whole branch and keep specs and notes close by.
    </td>
    <td width="50%" valign="top">
      <strong><a href="#remote-work-and-mobile-ui">Pick up from your phone</a></strong><br>
      Read replies, answer prompts and reach the terminal through protected remote access.
    </td>
  </tr>
</table>

## Quick start

Run on the machine where your agents work. You need **Git** and **Node.js 22+** with npm. No build step is required.

**1. Install and start**

```bash
git clone https://github.com/andrew-mart/agent-lampboard.git
cd agent-lampboard
npm install --omit=dev
node bin/agent-lampboard.js
```

The command opens [127.0.0.1:7788](http://127.0.0.1:7788) in your browser. Select a session in the sidebar.

**2. Choose how you work**

| Mode | What you can do | Setup |
| --- | --- | --- |
| **Standalone** | Read local conversations, review files and diffs, write notes and bookmark replies | The commands above are enough |
| **Live workspaces** | Everything above, plus send prompts, answer agent questions and use terminals | Run `node bin/agent-lampboard.js` inside a [herdr](https://herdr.dev) pane once |

Lampboard remembers the herdr socket for future launches. To keep the viewer running in the background, use `npm run background`; see [server controls](#configuration-and-cli-options) for stop and restart commands.

<details>
<summary><strong>Already running, but no input box?</strong></summary>

A second launch only opens another browser tab. Stop the viewer first (`Ctrl+C` in its terminal or `npm run stop` for a background instance), then start it inside a herdr pane.

</details>

## What's inside

Follow the work, reply to your agents, then review what changed.

### Find the tab that needs you

| 🟡 Working | 🔴 Needs input | 🟢 Unread reply | 🔵 Reminder |
| --- | --- | --- | --- |
| The agent is busy | A question needs your answer | A reply is ready to read | You marked this tab to return to |

Select a red or green lamp to open the corresponding tab. Press `Ctrl+Q` to leave a blue reminder across devices. To silence a tab, click the active tab again and choose **Turn its lamps off**. The longer ago you opened a tab or a workspace, on any device, the paler its name; hover over it to see when.

- **Table** in the sidebar groups open tabs by activity. Review tabs quiet for two days, see which ended with a question and check each tab’s last reply, folder and memory use.
- **Filter** by folder to narrow the sidebar, tab strip and tab switcher. Other tabs stay open, with a count of hidden requests for input.
- **Restore** reopens a closed tab with its conversation. **Continue** resumes an agent in a tab that herdr brought back after a reboot.

<details>
<summary><strong>More: tab controls, usage bars and system meters</strong></summary>

Drag tabs and workspaces to reorder them; the workspace order changes in herdr too. To group workspaces under a heading, click the open one again and press the layers button, or drag it under an existing heading. The funnel on a heading leaves only that group in the lists, and the crossed-out eye hides the group. A bar above the lists names what is hidden, counts the tabs waiting for you, and brings the groups back. Pick icons or duplicate a Claude Code or Codex tab to fork the conversation. Hide idle workspaces with the crossed-out eye. They reappear when an agent finishes or asks a question.

Actions of herdr plugins declared for a tab (`contexts = ["tab"]` in the plugin's manifest) appear in the menu of the active tab. The menu reports when an action fails and why.

New sessions of Claude Code, Codex and Antigravity CLI can name themselves. Write down what a name is to be like in a text file, such as `Reply with a name of one or two English words for the subject of the prompt, or with a single - if it has none`, and start the viewer with `--name-rules ~/name-rules.txt`. It works in the background, with no page open and without herdr. Claude Haiku gets the title of the session or its first prompt, the name of its workspace or folder and the names beside it, through your own Claude Code sign-in. A name consists of up to four words in lowercase Latin letters. It stands in the session list, and on the herdr tab unless you named that yourself. **Regenerate name** in the menu of a tab, or in the details of a session, asks for another one. What a program wrote (`claude -p`, `codex exec`) is never sent. Of older sessions nothing is sent until you write in one again, or ask for its name: only prompts of the last ten minutes before the viewer started count as new.

The sidebar shows five-hour and weekly usage when available. Click the CPU, RAM and GPU meters to inspect processes. For a smaller display, choose **⋯ → Show the computer's meters in percent**.

![An interactive herdr terminal with workspace lamps and usage meters](docs/terminal.png)

</details>

### Reply without losing your place

Expand a group of tool calls to inspect a command, edit or subagent report. Click a question marked with 👉 to quote it, paste a screenshot or answer a terminal prompt using the buttons above the input box.

Type `/` to see commands for the current agent, such as `/model`, `/rewind` and `/mcp`. In Codex, `/btw` opens a separate conversation. Follow up there or return to the original thread. Above either conversation, **×** beside the other’s name closes the side one, and Codex archives it.

Click the model above a conversation to change the model or the effort of that session. Tick **Use by default** there, and new sessions of that agent start with this model and effort when you open them from the page. The agents’ own settings stay as they are.

<table>
  <tr>
    <td width="50%" valign="top">
      <img src="docs/agents.png" alt="Claude Code, Codex, Antigravity CLI and a shell in the same workspace">
      <br><sub><strong>One workspace, all your agents.</strong> Move between conversations and a live shell.</sub>
    </td>
    <td width="50%" valign="top">
      <img src="docs/question.png" alt="A multiple-choice question above the input box, expanded and collapsed">
      <br><sub><strong>Answer where you read.</strong> Terminal choices appear above the input box.</sub>
    </td>
  </tr>
</table>

### Review changes beside the conversation

Click a path like `src/routes/orders.ts:42` to open the file at that line. If an answer quotes code with its line numbers under the path, the panel looks for that code in the file: it opens where the code is now, and tells you when that is another line or when the code is not there. In a Markdown document the viewer works out which folder such a path starts from: it looks for the file from the document’s folder up, then in the folders the document names by their full paths, then in the folders next to it. **Blame** names who last changed each line, beside the code; where one person wrote the whole file, it shows what the commit was for instead. Press either to see the commit: its message and what it changed in the file.

**Branch changes** is a review of the whole branch: what its own commits changed, together with local edits and untracked files. What a merge brought in from the parent branch is left out, and the changes are still there once the branch itself is merged. The viewer finds the parent from git. You can choose another parent, another branch, a commit to count from, or another way to count: all that differs from the start of the branch, all but what came from the parent, or only what was edited by hand in merges.

The files stand in a tree. Each one opens whole, before and after, side by side and line against line, with the changed words marked; in a narrow panel and on a phone the two share one column. A new file and a deleted one show the only version there is. **F7** and **Shift+F7** go through the differences. **Fold unchanged** leaves only these, each with a few lines around it, in this file and the next ones; press a fold to see what is in it. **Blame** tells beside both versions who had last changed each line by then, for a line taken out as well. You can also show the edit of a single commit, leave blanks out of account, or give the review the whole window, the tree of files beside the comparison or hidden. **—** minimizes the review to a card above the input box. A large branch is read on meanwhile, and the card shows when the review is ready; it brings the review back to the same file and line, even after a reload of the page. Names lead to their definitions as in any code, and a file that is part of the review opens in its comparison. Tick a file as **Viewed**: it stays ticked on all your devices until the branch changes it again.

An agent may work in another folder than the one its session runs in: in a Git worktree that it made, or in those where it sent other agents to work. The **Outline** lists the branches worked on there under **Branches**, each with the time it was last worked on, and **Branch changes** opens at the latest of them. A field over the files leads to the others. The file tree of any folder in a repository, a pinned one for example, has a button for the changes of its branch too.

![A branch's changes over the whole window: the tree of files on the left, a file before and after side by side](docs/changes.png)

To open a file or folder that no conversation links to, start the viewer with the folders to browse: `--browse ~/projects --browse /srv`. The folder button above the session list then takes a path, typed or pasted, with its line if it has one (`app.ts:42`), and offers what is on the disk as you type. A file opens in the side panel, a folder as a tree you can search. Nothing outside these folders opens this way, not even through a symbolic link that leads out of them. Links in conversations and pinned files are not limited to them.

Files on another machine open the same way, once you [tell the viewer how to reach it](#open-files-on-another-computer).

**Ctrl+F** (**⌘+F** on a Mac), or the magnifier over the file, finds in the open document: code, logs, tables, Markdown, HTML pages, PDF and Word documents. Matches light up as you type, **Enter** and **Shift+Enter** go through them, and **Esc** closes the search. Click anywhere outside the panel, and **Ctrl+F** is the browser's own search again. An HTML page cannot be searched while its scripts run.

In code, **Ctrl+click** a name (**⌘+click** on a Mac) to go to its definition, or right-click it for a menu: **Go to definition** (F12), **Go to implementations** (Ctrl+F12) and **Find uses** (Shift+F12). On a touch screen, select a word and the same buttons appear under the code. The back button returns to where you were. TypeScript and JavaScript work out of the box, down to the types of libraries. For C#, install Roslyn's language server (`dotnet tool install --global roslyn-language-server --prerelease`) and pass `--csharp-server roslyn-language-server`. In other languages, and while a server is still reading a project, names are found by searching the file's git repository, so members that share a name are listed together.

A language server starts with the first name you look up in a project, and stops after 20 minutes without one. A large C# solution can take half a minute to read and over 1 GB of memory, so at most two C# servers run at once. Reading one runs its build files, as opening it in an editor does, so the C# server only starts in folders where a session has worked. It does not restore packages: names from libraries are found once you have built the project.

![An open Markdown specification with a Mermaid diagram beside the conversation](docs/file-panel.png)

<details>
<summary><strong>More: file previews, project search and transfers</strong></summary>

Browse source code, CSV and images, play MP4 videos of any size, zoom into Mermaid diagrams, preview HTML and select text in PDF and Word documents. A link to a file in an HTML page opens in the panel too, at its line. What you open from a document lies over it: close it with × or `Esc`, and the document is as you left it. The button with two columns shows the two side by side. Edit text in place or open the file in your local editor. Use `--vscode` for browser VS Code.

Search the project with regular expressions. On upload conflicts, choose **Replace**, **Rename** or **Skip**. Resume individual downloads or stream a folder as a ZIP archive (up to 2 GiB and 20,000 entries, excluding `.git`).

![Project tree with upload and download actions in the toolbar and a file conflict prompt](docs/files.png)

![PDF, DOCX, HTML and image previews](docs/documents.png)

</details>

### See what fills the context

Click the context gauge above a Claude Code or Codex session (`326k/1M`) to open its **Harness** in the side panel: what the agent works with besides the conversation, and what each part costs.

- **Context** divides the model's window into tool output, thinking, rules, skills, MCP servers, hooks and the agent's own prompt. Unfold a share to see its sources, and a single piece to read its text as the model got it. The chart shows how the context grew and where it was compacted; click it to go to that moment in the conversation.
- **Worth a look** names what is missing or costs tokens for nothing: rules the session has not read although it works in their folder, rules changed on disk since, the same file in the context twice, MCP servers nobody called, a talkative hook, a lost prompt cache.
- **Events** tells when each file of rules, skill, MCP server and hook came into use, and leads to the place. In a Claude Code conversation, a tool call also shows the rules that came with it and marks a hook that spoke.
- **Rules** lists the `CLAUDE.md`, `AGENTS.md` and memory files the session goes by, and those it does not see, with the reason. A button asks the session, as a side question, which of them it went by.
- **Skills**, **MCP**, **Hooks** and **Plugins** show what each takes of the context and how often it was used. Click a name to read and edit the file, and turn things on and off right there.

![The harness beside a conversation: what the context consists of, what is worth a look, and how it grew](docs/harness.png)

<details>
<summary><strong>More: where the numbers come from, and what the switches change</strong></summary>

The size of the whole context is what the API counted. How it divides is written down nowhere, so the viewer shares that number out by the length of each text. The shares add up to the whole; a single piece may be off by a few percent. Older versions of Claude Code left out of the transcript the system prompt and the tools: what those took is told as **Not written down**.

The switches change the agent's own settings, one value at a time, and leave the rest of the file as it is:

- **Claude Code**: a skill goes by `skillOverrides`, for all projects or for this one: on, by its name only, for you only, or off. A plugin goes by `enabledPlugins`. An MCP server is turned off by `/mcp disable`, typed in the session. There is no setting for a single hook: the viewer takes it out of `settings.json`, keeps it, and puts it back when you turn it on again. Skills of a plugin are turned off with the plugin.
- **Codex**: its app server changes skills, plugins and MCP servers, so it has to run (`codex app-server daemon start`). Hooks are turned on and off in Codex itself, by `/hooks`.

What is in the context already stays there until it is compacted or the session is restarted. Claude Code writes down only those runs of a hook that printed something, so a silent hook shows how many calls it was there for, and no runs. Antigravity CLI does not write down what its model is sent, so its sessions have no harness.

</details>

### Keep notes and specs with the project

Pin a spec to one session or share it across sessions with a project **Desk** (`.desks/<name>.json`). The **Outline** keeps pinned files, notes, bookmarks and your prompts within reach.

Notes save automatically. If a note was changed on another device while you wrote in it, your words become a note of their own. Export a note to a file or open **Notes history** to compare changes and restore deleted notes. Each Desk keeps the last 200 changes.

<details>
<summary><strong>More: pinned files, Markdown editors and note history</strong></summary>

![Notes and files pinned to a session and a Desk](docs/pins.png)

Use the **T** button on a note or Markdown file to switch between CodeMirror’s live preview and Milkdown’s block editor. Live preview reveals Markdown syntax on the active line. The block editor offers `/` commands and draggable blocks.

![The same Markdown in live preview and block modes](docs/editors.png)

![Note history with the previous text and undo actions](docs/notes-history.png)

</details>

## Keyboard shortcuts

| Shortcut | Action |
| --- | --- |
| `Alt+Enter` | Save a prompt for later without sending it |
| `Alt+↑` / `Alt+↓` | Jump between your prompts |
| `Ctrl+C` | Copy selected reply text as Markdown, including tables and code |
| `Ctrl+Q` | Toggle a reminder |
| `Alt+T` / `F2` | Add a tab beside this one / rename the current tab |
| `Ctrl+Tab` | Switch recent tabs when the browser passes the shortcut to Lampboard |
| `Ctrl+S` | Save a file in the editor |

A draft you left in the terminal is not sent with your prompt from the page: Claude Code and Codex keep it meanwhile and put it back into their box. Antigravity CLI cannot, and gets both as one message. To clear text left in the terminal while keeping your browser draft, open **⋯ → Clear CLI input** in the session header.

## Remote work and mobile UI

Swipe from the screen edges to reach workspaces, the Outline and your last document. Minimize files above the input box. The terminal adds keys for `Esc`, `Tab`, arrows, `Enter`, `Ctrl+C` and paste.

![Phone views of the conversation, workspace drawer and terminal with an extra key row](docs/mobile.png)

Long conversations open at the latest turns. The browser caches recent sessions for offline reading and can queue prompts until you reconnect. Notes, pins and bookmarks you change meanwhile are saved then too, as long as the page stays open.

> **Protect remote access with a login.** Conversations can contain secrets and live terminals can run commands. `--public-url` allows an address. It does not authenticate visitors.

<details>
<summary><strong>Connect from another device with Cloudflare Tunnel and Access</strong></summary>

1. Create a [self-hosted Access application](https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/self-hosted-public-app/) for `viewer.example.com` **before publishing the route**. Restrict its Allow policy to your account.
2. Create a tunnel, install `cloudflared` on the viewer machine and route the same hostname to `http://127.0.0.1:7788`.
3. Enable [Protect with Access](https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/configure-tunnels/origin-parameters/) on that route to validate Access tokens.
4. Start the viewer with your hostname. If an instance is running, use `--restart` in place of `--background`.

   ```bash
   node bin/agent-lampboard.js --background --public-url https://viewer.example.com
   ```

5. Open the public URL in a signed-out browser and verify that it requires authentication before showing any session data.

</details>

### Open files on another computer

An agent often works on a second machine over SSH and names files there: `D:/shop/src/orders.ts:42` in a session that runs on a Linux server. Run a viewer on both machines, and such a link opens in the side panel like a local file: code with blame and go to definition, documents, images, folders with search. You can edit, pin, download and upload files there too. The viewer on the other machine does the work, with the git and the language servers installed on it.

1. On the machine whose page you open, describe the other one in `~/.agent-lampboard/computers.json`:

   ```json
   [{ "name": "PC", "folders": ["D:/", "C:/Users/ann/projects"], "viewer": "http://127.0.0.1:7788", "tunnel": 7789 }]
   ```

2. From the same machine, keep an SSH tunnel to the other viewer open:

   ```bash
   ssh -N -L 7789:127.0.0.1:7788 -o ServerAliveInterval=15 pc
   ```

3. Restart the viewer. Paths in the listed folders now open from the other machine, with its name beside the file.

> **The tunnel gives access to the whole viewer on the other machine, terminals included.** Any program on this machine that can connect to it has that access. If you share the machine, forward to a socket only your account can open, as shown below.

<details>
<summary><strong>Settings, a private socket and a viewer behind a login</strong></summary>

The file is a list: add an item for each machine.

| Setting | Meaning |
| --- | --- |
| `name` | What to call the machine in the side panel |
| `folders` | Full paths on that machine. Everything in them is looked for there, not on this one. From Windows, `["/"]` covers a whole Linux or macOS machine |
| `viewer` | The address its viewer opens at: on that machine if you use a tunnel, otherwise an address this machine can reach |
| `tunnel` | This machine’s end of the tunnel: a port or the full path of a Unix socket. Leave it out if `viewer` can be reached directly |
| `headers` | Headers for a login in front of that viewer, such as `CF-Access-Client-Id` and `CF-Access-Client-Secret` of a [Cloudflare Access service token](https://developers.cloudflare.com/cloudflare-one/access-controls/service-credentials/service-tokens/) |

On Linux and macOS a tunnel can start at a socket instead of a port. Set `"tunnel": "~/.agent-lampboard/pc.sock"` and run:

```bash
ssh -N -L "$HOME/.agent-lampboard/pc.sock:127.0.0.1:7788" -o StreamLocalBindUnlink=yes -o ServerAliveInterval=15 pc
```

- A page opened here reaches only files in `folders` on the other machine, not its sessions or terminals. Leave out folders with keys. A symbolic link inside a listed folder opens even if it leads outside.
- When the other machine is off or the tunnel is down, the side panel says so. The reason is in the viewer’s log.
- To keep the list in another file, pass it with `--computers <file>`.

</details>

## Codex voice and meetings

In a live Codex session, click the microphone for spoken chat with live captions. Open **⋯ → Voice and meeting options** in the session header for text-only replies, quick hints and a live meeting document. Check the audio source, screenshot and journal settings before starting. Share audio and images with Codex only with permission.

<details>
<summary><strong>Modes, call controls and connection requirements</strong></summary>

- **Chat** starts without preloading the transcript. Delegated tasks run in the original thread. Meeting modes use separate agents without terminal tools.
- **Switching tabs** keeps a call connected. Click its title to return. You can keep multiple calls open, but only one uses the microphone at a time. **End** closes one call. Reloading the page closes them all.
- **Connection** requires HTTPS or localhost, Realtime v3 and access to the Codex daemon holding the thread. Windows uses the daemon’s proxy. On Unix, make the socket and its symlink target reachable. Forward WebSocket upgrades for `/api/voice` through any reverse proxy. Only one viewer window can speak to a thread at a time.

</details>

## Configuration and CLI options

Run these commands from the repository root. For a custom port or other options, use `node bin/agent-lampboard.js --help`.

### Server controls

| Task | Command |
| --- | --- |
| Start in the foreground | `npm start` |
| Start in the background | `npm run background` |
| Restart in the background | `npm run restart` |
| Stop the viewer | `npm run stop` |

### Reference

Expand only the settings you need. See [Development](#development) for checks and the data flow.

<details>
<summary><strong>All command-line options</strong></summary>

| Server and desktop | Effect |
| --- | --- |
| `--background`, `-b` | Run in the background and log to `server.log` |
| `--stop` / `--restart` | Stop the viewer / restart it in the background |
| `--port <port>`, `-p` | Listen on `127.0.0.1`, default port `7788` |
| `--public-url <url>` | Allow an additional origin behind a login. Repeat for more origins |
| `--browse <folder>` | Open any file or folder inside this one by its path. Repeat for more folders |
| `--computers <file>` | Read the list of [other computers](#open-files-on-another-computer) from this file instead of `computers.json` in the settings directory |
| `--name-rules <file>` | Name new sessions, and the herdr tabs that nobody named, through Claude Haiku by the rules in this text file. Nothing is sent without it |
| `--no-open` | Skip opening the browser |
| `--no-herdr` | Disable live workspaces and terminal input |
| `--palette <name>` | Set the accent and icon to `clay` (default), `sea`, `moss` or `plum` |
| `--install-shortcut` | Create a Windows desktop shortcut that starts the viewer in the background with the other options you give. Add `--start-menu` for the Start menu instead |
| `--help`, `-h` / `--version`, `-v` | Print help / version |

| Agents and editors | Effect |
| --- | --- |
| `--claude-command <cmd>` | Start Claude Code with this command (default `claude`) |
| `--codex-command <cmd>` | Start or resume Codex (default `codex`) |
| `--agy-command <cmd>` | Start or resume Antigravity CLI (default `agy`) |
| `--claude-gpt-command <cmd>` | Offer a GPT gateway launcher alongside Claude Code |
| `--chatgpt-usage-file <path>` | Read the gateway’s usage snapshot |
| `--restart-env <NAME=VALUE>` | Set a variable for sessions restarted from the UI. Repeat for more variables |
| `--editor-command <cmd>` | Open a local editor using `{path}`, optionally `{line}` and `{project}` |
| `--vscode <program>` | Serve browser VS Code at `/vscode/` |
| `--csharp-server <program>` | Look up names in C# files with Roslyn's language server |

</details>

<details>
<summary><strong>Session files and viewer settings</strong></summary>

Lampboard stores `herdr.json`, `server.log` and usage snapshots in `~/.agent-lampboard/`. If only the older `~/.claude-code-webview/` exists, Lampboard keeps using it. Your list of [other computers](#open-files-on-another-computer), `computers.json`, goes in the same directory.

- **Claude Code** reads from `~/.claude/projects/` or `$CLAUDE_CONFIG_DIR/projects/`, including subagent transcripts.
- **Codex** uses `sessions/`, `thread-writer-locks/` and `session_index.jsonl` under `$CODEX_HOME` (default `~/.codex/`).
- **Antigravity CLI** uses `brain/<id>/.system_generated/logs/`, `conversation_summaries.db` and `log/` under `~/.gemini/antigravity-cli/`.

</details>

<details>
<summary><strong>Usage bars, session metadata and Claude GPT</strong></summary>

**Claude Code.** Lampboard reads cached usage from `~/.claude.json` by default. For fresher readings, save `rate_limits` from your [status line](https://code.claude.com/docs/en/statusline) script. This Bash example uses jq and assumes the viewer has created its settings directory. Reuse `$input` for the rest of the script.

```bash
input=$(cat)
echo "$input" | jq -c '.rate_limits // empty' > ~/.agent-lampboard/rate-limits.json
```

**Codex and ChatGPT.** Lampboard reads Codex usage automatically. For a gateway, point `--chatgpt-usage-file` at a JSON snapshot. Use Unix milliseconds for `at` and seconds for `resets_at`. Replace the sample times with live values.

```json
{
  "at": 1800000000000,
  "status": 200,
  "limits": {
    "five_hour": { "used_percentage": 28, "resets_at": 1800018000 },
    "seven_day": { "used_percentage": 19, "resets_at": 1800604800 }
  }
}
```

**Antigravity CLI.** Save the `model` and `quota` objects from its status line input to `agy-statusline.json` in the settings directory.

**Session metadata.** A status line can also write `session-status/<session-uuid>.json` in that directory.

```json
{ "at": 1800000000000, "model": "model-id", "contextTokens": 64000, "contextWindow": 1000000, "effort": "high" }
```

**Claude GPT.** Replace `my-claude-gpt` with your gateway launcher (for example, a ccproxy wrapper).

```bash
node bin/agent-lampboard.js --claude-gpt-command my-claude-gpt
```

Choose **Claude Code** or **Claude GPT** when opening a tab or workspace. In session details, use **Restart in Claude GPT** or **Restart in Claude Code** to switch.

</details>

## Development

```bash
npm install
npm run check
npm test
```

Before you change the code, read [CONTEXT.md](CONTEXT.md): what things are called, where to look first, and which rules hold across modules.

After updating Milkdown, run `node scripts/build-milkdown.mjs` to rebuild the editor bundle.

<details>
<summary><strong>How data reaches the browser</strong></summary>

- [Session stream](server/stream.js) sends new entries over `/api/stream` using server-sent events. A reconnecting page can request just the changes.
- [Viewer server](server/app.js) listens on loopback, checks the host and requires an allowed origin and `X-Viewer` for prompt submissions. The [herdr adapter](server/herdr.js) sends input through the socket or invokes the CLI without a shell.
- Lampboard sanitizes transcript Markdown and isolates HTML previews in sandboxed frames. [Uploads](server/transfer.js) go to temporary files before moving into place.
- Requests about files on [another computer](#open-files-on-another-computer) are passed on to [the viewer there](server/other-viewer.js): only those that [name a path](server/api/files.js). Pages from another computer always run in a sandbox.

</details>

---

<p align="center">
  <a href="#quick-start">Quick start</a> · <a href="#whats-inside">Tour</a> · <a href="README.ru.md">Русский</a> · <a href="LICENSE">MIT license</a>
</p>
