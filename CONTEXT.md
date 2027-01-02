# Agent Lampboard: words, modules, rules

Agent Lampboard is a page in the browser for coding agents that run in terminals: Claude Code, Codex and Antigravity CLI.
The terminals are those of herdr, a terminal multiplexer. Without herdr the page only shows what the agents have written down.
A Node server on the agents' computer reads that, types into the terminals and serves the page.
The code is plain JavaScript: ES modules with types in JSDoc, no framework, no bundler, no build step.

This file tells what concerns more than one module. What a single module does is told in the comment at its head.

## Words

The code, its comments and the commits use these words. _Avoid_ names a word that means something else here, or that nobody uses.

- **viewer**: the server of this program, one Node process that listens on 127.0.0.1 alone. Its files are in `~/.agent-lampboard`. _Avoid_: backend.
- **page**: what the viewer serves to a browser, all of `public/`. Open in two tabs of a browser, it is two pages. _Avoid_: client, frontend.
- **build**: a hash of all the files that the page consists of. It stands in their addresses, `/b/<build>/…`. _Avoid_: version.
- **another computer**: one whose files open in the page through the viewer that runs there (`--computers`).

### Agents and what they write down

- **agent**: a coding agent that the viewer works with: `claude`, `codex`, or `agy`, which is Antigravity CLI. A **subagent** is one that an agent starts for a part of its work.
- **session**: a conversation that an agent keeps under an id, with its folder and its title, running or closed. _Avoid_: chat; thread, which is Codex's own word.
- **name**: of a session: a word or two that a model made up of what its user wrote in it, or that its user gave its herdr tab. _Avoid_: title, which the agent gives, a sentence mostly.
- **story**: of a session, for its name: the title, the first prompt and the latest, those of a program left out.
- **start choice**: the model, and maybe the effort, that new sessions of an agent start with from the page, typed behind the agent's command: those of a session
  where "Use by default" was ticked. An agent without one goes by its own settings, and so does Claude Code through GPT. _Avoid_: default, which is what the agent itself has.
- **transcript**: the file, or several, that an agent writes a session to, one JSON record on each line.
- **entry**: a record of a transcript in Claude Code's form; those of the other agents are translated into it. _Avoid_: message, which is a prompt or an answer alone.
- **feed**: the entries of a session as a page shows them. New ones are added as they are written, and what was rewound is left out.
- **rewind**: taking a conversation back to before one of its prompts. Claude Code and agy leave in the transcript what was rewound.
- **turn**: what an agent does from a prompt until it waits for its user again. In `server/turns.js` and `server/pane-turns.js` it is a place in a queue of work.

### herdr

- **workspace**: herdr's, a list of tabs with a name. _Avoid_: project, which is a folder whose files the side panel shows.
- **tab**: herdr's, with one pane or several. In the modules of the prompt box "another tab" is one of the browser's.
- **pane**: herdr's, one terminal: a shell, and what was started in it. Its id changes when its tab moves to another workspace.
- **lamp**: the sign of what an agent is doing, beside the agent, its tab and its workspace. It is **lit** while the agent works, asks, has an answer not seen, or is kept lit.
- **seen**: said of an answer once a page on any device has shown its session or its terminal. The lamp goes out on all devices.
- **opened last**: said of a tab, when a page on any device showed it: noted as it is opened and as it is left. The longer ago, the paler its name.
- **kept lit**: said of an agent that its user marked to come back to, until the mark is taken off or the agent changes state. The READMEs say reminder.

### Writing to an agent

- **prompt box**: there are two: the page's under the feed, also called composer, and the agent's own in its terminal. The words in a box that were not sent are its **draft**.
- **line of prompts**: those sent from the page's box and not known to be in the terminal yet. The browser keeps it. _Avoid_: queue.
- **queue**: the agent's own: the prompts that came into its terminal while it worked, and that it has not taken yet.
- **stash**: where an agent keeps the draft of its box while a command of the page's has the box: Claude Code's own stash, or what Codex's ↑ goes back through. _Avoid_: set aside, which is said of prompts.
- **prompt set aside**: one written for later, kept by the viewer for every device and sent only by hand. The code calls it `later`.
- **side question**: one asked with `/btw`. The agent answers it from the conversation, and the conversation stays as it is.
- **side conversation**: what Codex opens for a side question: a session of its own, forked from the one it was asked in.
- **dialog**: what an agent asks in its terminal in place of its box: a question, a permission, a list. Its **card** over the page's box has a button for each answer.

### Beside a session

- **desk**: the **notes** and the pinned files of a piece of work, in the folder of that work: `<folder>/.desks/<name>.json`. A note is a text in markdown. Sessions at one desk have the same ones.
- **pin**: a file or a folder listed beside a session: on its desk, which the code calls the scope `folder`, or for that session alone.
- **bookmark**: a flag on a message of the feed.
- **check**: a green mark on a message that is dealt with. The viewer keeps checks, but `public/app.js` gives them to no feed, so the page shows none.
- **outline**: the column to the right of the feed: notes, pins, the branches worked on, bookmarks and prompts.
- **side panel**: the panel at the right edge that shows a file, a note or a list, such as the changes of a branch. Its module is `public/view/file-panel.js`.
- **fragment**: lines of a file that an answer or a document quotes, each with its number, under a link to them. The file may have them at other lines, or not at all:
  the agent read another version of it, or it has changed since.
- **leaf**: of the side panel: a file, a file's change, a note or a list, and the head over it. What a link in a document opened is on a leaf of its own, over the document's or beside it.
- **document put away**: a file, a note or the changes of a branch that the side panel has shown, kept as a card under the feed until it is closed.
- **overlay**: what is open over the page: a menu, a small form, a question, a picture.

### What a session works with

- **harness**: of a session: what its agent works with besides the conversation: its rules, skills, MCP servers, hooks and plugins. _Avoid_: setup, tools.
- **rules**: the files that an agent reads by itself to go by them: CLAUDE.md, AGENTS.md and the like, and the index of its memory. _Avoid_: instructions.
- **piece**: of the context: what came into it from one place at one moment: a file of rules, a skill's line in their list, a prompt, what a tool gave. All of a kind are a **share** of it, those of one tool, file or server a **source**.
- **firing**: a rule, a skill, a server or a hook come into use at some moment, mostly with a tool call. The page says event.
- **set up**: said of what the agent's settings and files have, whether the session has it or not.

### What a branch changed

- **work tree**: git's: a folder where a branch is checked out; a repository may have several. A session **runs in** one folder, and **works in** every work tree
  that its agent's tools name, those where it sends other agents to work among them.
- **parent**: of a branch: the one it was made from, as git has recorded it, as the viewer finds it by the commits, or as its user chose it.
- **start**: of a branch: the commit at which it left its parent. The parent has a start too, and so on, down to the main branch.
- **edit**: what one commit changed in a file, or what is not committed there yet. All the edits of a branch in a file, one after another, are the file's **change**.
- **versions**: a file's whole text before a change and after it. Lines that differ between the two, one after another, are a **difference**.
- **blame**: git's answer whose each line is: which commit changed it last, by the time of the version asked about. Lines one after another of one commit are a **run**.
- **viewed**: said of a changed file that its user has read and ticked, on any device. The viewer keeps a **mark** of what the change consists of, so one more edit
  has the file to be viewed again. _Avoid_: seen, which is said of an answer.

## Where to look first

### `cli/` and `server/`

- **The command**: `cli/main.js` (`main`) starts and stops the viewer, `cli/args.js` (`parseCommand`) reads the options, `cli/serve.js` (`serve`) starts a viewer by them.
- **The viewer**: `server/viewer.js` (`startViewer`) puts it together out of parts. A test gives it made-up ones.
- **Requests**: `server/app.js` decides who may ask and finds who answers. `server/http.js` describes a group of addresses (`Addresses`) and sends replies and streams.
  A group is a module of `server/api/`: `prompts.js`, `feeds.js`, `sessions.js`, `herdr.js`, `kept.js`, `files.js`, `changes.js`, `computer.js`, `harness.js`, `meetings.js`, `session-names.js`, `vscode.js`.
- **Agents**: `server/agents.js` (`createAgents`) has an entry for each (`Agent`): its sessions in herdr's tabs, one of them in its pane, its commands, usage and models.
  An agent's modules are `server/claude-*.js`, `server/codex-*.js`, `server/agy-*.js`: `-tabs` finds its panes and starts it, `-terminal` carries out the page's commands, `-screen` reads its screen.
  One more agent is one more entry there, a line in `server/formats.js` on how to read its transcripts, and its files found in `server/sessions.js`.
  For the page it is a line in each `Record<Agent, …>` of `public/`, such as `public/model/box-offers.js` and `public/model/feed-traits.js`.
  Once its name is in `Agent` of `public/model/composer.js`, the type check asks for all of this but the files. No check asks for the two places
  where the page reads the name: `agentOfSession` in `public/model/herdr.js`, `sessionOf` in `public/model/session-list.js`.
- **herdr**: `server/herdr-view.js` tells what herdr shows (`layout`) and carries out the page's commands to it (`carryOut`). `server/plugin-actions.js` has what its plugins do on a tab. `server/terminal.js` has a pane's terminal for the page.
- **Transcripts**: `server/sessions.js` (`createSessionIndex`) finds sessions and their files, `server/transcripts.js` (`createTranscripts`) reads what is in one.
  `server/stream.js` (`streamTranscript`) sends a feed and what is added to it, `server/branch.js` tells what was rewound.
- **Names**: `server/naming.js` (`createNaming`) names the new sessions by itself every few seconds, whether a page is open or not, and has herdr's tabs go by the same names.
  `server/session-story.js` (`readStory`) reads what a session is about, `server/name-question.js` puts the question, `server/naming-model.js` asks the model by the rules of the user's (`--name-rules`),
  `server/tab-names.js` (`ownerOf`) tells whose the name of a tab is. The page has them from `server/api/session-names.js`.
- **What is kept**: `server/state-file.js` (`createStateFile`) keeps a value in a JSON file: `read`, `change`. `server/viewer-state.js` (`openViewerState`) lists all that is kept.
  `server/desks.js` knows which desk a session is at, `server/desk-files.js` the desks' files. `server/told-once.js` (`once`) does once what a page may tell many times.
- **Files**: `server/files.js` reads and saves a text, `server/project.js` lists and searches a folder, `server/transfer.js` has downloads and uploads, `server/language-servers.js` looks up names.
  Files of another computer go through `server/computers.js` and `server/other-viewer.js`; `server/api/where-it-is.js` passes on a request that names a path there.
- **What a branch changed**: `server/branch-changes.js` (`branchChanges`) has its files with their edits, `server/branch-starts.js` (`startsOf`) finds the parent and the start,
  `server/commit-changes.js` (`createCommitChanges`) remembers what the commits changed, git being slow to tell it.
  `server/file-versions.js` (`fileVersions`) reads a file before and after, `server/blame.js` (`versionBlame`) tells whose the lines of either were. `server/changes-kept.js` keeps the marks of what was viewed, and the parents chosen by hand.
  In which work trees a session works `server/work-trees.js` tells (`createWorkTrees`, `workTreesOffered`), by the paths in its transcript (`server/named-paths.js`).
- **What a session works with**: `server/harness.js` (`createHarness`) puts together what is set up, what the context has of it, and when it came into use (`server/harness-firings.js`).
  The context is read from the transcript by `server/context-reading.js`: `server/claude-context.js` and `server/codex-context.js` tell the pieces that a record brought, `server/context-ledger.js` (`keepLedger`) how many tokens each takes.
  What is set up `server/claude-harness.js` reads from Claude Code's files, and `server/codex-harness.js` asks of Codex's app server; `server/rules-files.js` looks for the rules on the disk, those that the session does not see among them.
  `server/harness-switches.js` (`createHarnessSwitches`) turns all of it on and off. On the page these are `public/view/harness-view.js`, `context-view.js` and `harness-lists.js`, with the words in `public/model/harness-words.js`.
- **Voice calls and meetings with Codex**: `server/codex-voice.js`, `server/meeting-*.js`, and on the page `public/view/voice.js`, `public/view/meeting-*.js`.

A prompt goes into a terminal through these, one after another:

1. `server/api/prompts.js`: `/api/send`, and the other addresses of the prompt box.
2. `server/composer.js` (`createComposer`): a method for each command of the page to a session: `send`, `interrupt`, `answer`, `btw`, `rewind` and more.
3. `server/pane-turns.js` (`take`): one piece of work at a time in a pane. `server/session-panes.js` (`find`) tells which pane the session runs in.
4. The agent's adapter, a `ComposedAgent` of `server/composer.js`: `server/claude-terminal.js`, `server/codex-terminal.js` or `server/agy-terminal.js`.
5. `server/stash.js` (`makeRoom`, `around`): a draft that stands in the box is put by before, and brought back after. How, each agent has its own way: `server/claude-stash.js`, `server/codex-stash.js`.
6. `server/prompt-box.js` (`typeIntoBox`, `sendTyped`) types into the agent's box and sends. An answer to a dialog goes by `server/dialog-answer.js` (`answerDialog`) instead.
7. `server/agent-terminal.js` (`paneTerminal`, `settleOn`) presses keys, reads the screen, and looks again until it shows what it should.
8. `server/herdr-socket.js`, `server/herdr.js`: the command given to herdr, through its socket or its program.

### `public/`

- **Shared by both sides**: `public/model/`, functions and types that import nothing from outside the folder and use neither the DOM nor Node.
  Terminals: `composer.js`, `dialog.js`, `refusals.js`. herdr: `herdr.js`, `lamps.js`, `herdr-commands.js`. An entry as what the feed draws: `entry.js` (`interpretEntry`).
  What is kept of a session, read and changed: `notes.js`, `pins.js`, `bookmarks.js`, `later.js`. Values of unknown shape: `narrow.js` (`isRecord`, `text`, `count`). Ids: `ids.js`.
  Paths compared, however they are written: `paths.js` (`pathKey`, `samePath`, `holdsPath`), and `folderKey` in `server/folders.js` for a folder of the viewer's own computer.
- **The page as a whole**: `public/app.js` puts it together and says which part is told what. `public/sw.js`, the service worker, keeps its files, for it to open without the viewer.

The rest is in `public/view/`:

- **What the page knows**: `page-state.js` (`now`, `change`, `watch`).
- **Asking the viewer**: `ask-viewer.js` (`askViewer`, `tellViewer`, `refusalIn`), `polling.js` (`pollWhileShown`), `retry.js` (`createRetry`), `feed-hub.js` with the page's one stream,
  `viewer-store.js` (`createViewerStore`) for a list that the viewer keeps, `herdr-catch-up.js` (`carryOut`) for herdr, `list-catch-up.js` for the sessions.
- **The prompt box**: `prompt-box.js` (`createPromptBoxes`) holds it, `composer-view.js` draws it, `box-prompts.js` and `outbox.js` have the line of prompts, `send-prompt.js` tells the viewer of one.
- **The feed**: `feed-column.js` shows one, `session-view.js` (`mountSession`) draws it, `tool-view.js` a tool call in it, `markdown.js` (`renderMarkdown`) a text.
- **Around the feed**: `heads.js` chooses the buttons over it, `session-header.js` draws them. `outline-view.js` is the outline, `session-desk.js` the desk in it (`notes-store.js`, `pins-store.js`), `work-trees-view.js` the branches.
- **The sidebar and the tabs**: `sidebar.js` shows one of two lists, `herdr-sidebar.js` or `session-list.js`. `tab-bar.js` has the tabs over the feed, `tab-switcher.js` is for Ctrl+Tab.
- **The side panel**: `file-panel.js`, with `panel-trail.js` for what it shows, over what, and where Back leads. `panel-leaf.js` is what each step is shown on. `shown-file.js`, `project-view.js`, `changes-view.js`, `shown-change.js` and `note-panel.js` draw what is in it.
  The search in a file is `find-bar.js`, over what `searched-document.js` has of the document drawn; the editor and the comparison have CodeMirror's.
  A file linked over a fragment is shown at the line that `placeOfQuoted` of `public/model/quoted-place.js` finds.
  A file's change is compared by `diff-editor.js` (`createDiffEditor`), loaded with the first one: `diff-changes.js` finds the differences, `diff-columns.js` sets the versions side by side.
  Whose the lines are `file-blame.js` puts beside a file, and `change-blame.js` beside both versions of a changed one, where `diff-blame.js` draws it. What stands there, and the commit behind it, is `blame-runs.js` for both.
- **For all of them**: `overlays.js` (`open`, `close`), `page-address.js` (`go`, `willLead`), `settings.js`, `dom.js` (`h`, `byId`), `icons.js`, `remembered.js` (`recall`, `remember`).

### `test/` and `test-support/`

- **The whole page**: `test-support/page.js` (`openPage`) runs it in jsdom, `reader.js` presses and types in it, `memory-viewer.js` answers it as the viewer does.
- **A part of it**: `test-support/composer.js` for the prompt box, `herdr-views.js` for the sidebar and the tabs, `around-view.js` for others. `viewer-by-hand.js` has a test give each answer.
- **herdr**: `test-support/simulated-herdr.js` has tabs, `simulated-agents.js` agents that draw screens and take keys, `listening-herdr.js` a socket.
- **The viewer**: `test-support/real-viewer.js` starts one over a made-up home. For what it starts there are `fake-serve-web.mjs`, in place of VS Code, and `stand-in-language-server.mjs`.

### Three changes, file by file

- **A new button in the head of a session**
  1. `public/view/heads.js`: in `buttonsOver` it stands over terminals too, in `overSession` over sessions alone. It goes into a group of `navigation`, and into `folds` if a phone has no room for it.
  2. `public/view/icons.js`, if no icon there fits. `HeadParts` in `heads.js` and `createHeads` in `public/app.js`, if the button leads to something new.
  3. `test/heads.test.js` names every button of the head.
- **A new setting of the view**
  1. `public/model/view-settings.js`: its options in `choices`, the default first, and what a press leads to in `resultNames`.
  2. `public/view/settings.js`: its button in `atHand` or `rare`; its name in `onRoot` if `public/style.css` goes by it, in `heard` if a part of the page has to hear of it. No check asks for these.
  3. `test/view-settings.test.js` and `test/settings.test.js`.
- **A new command to herdr**
  1. `public/model/herdr-commands.js`: a line in `commands`, with a reader for each of its parts and one for the reply. The type check then asks for the next two.
  2. `server/herdr-view.js`: what does it. If herdr is given a command that `server/herdr-socket.js` (`socketCall`) does not have, add it there, or herdr's program is started each time, which is slow.
  3. `test-support/memory-herdr.js`: the same for the tests of the page. `test/memory-viewer.test.js` compares the two, `test/herdr-commands.test.js` lists every command.
  4. The page asks for it by `carryOut` of `public/view/herdr-catch-up.js`, which `public/app.js` hands to the views.

## Rules that hold across modules

- **The viewer presses a key in an agent's terminal only right after a look that shows what the key is for** (`server/prompt-box.js`, `server/dialog-answer.js`, `server/trust.js`),
  and while the agent has the pane's keys (`isHeld` in `server/pane-turns.js`). Otherwise Enter allows a command just asked about, or a shell runs the prompt.
- **A draft in the terminal's box is its writer's** (`server/stash.js`). A command of the page's that wants the box has the agent put the draft by (`makeRoom`), and the draft is back once the command is over (`around`).
  Where it cannot go back yet, the page says by which key it does (`draftKey`). Where the agent cannot keep it, a prompt goes behind it, both as one message, but not behind the `!` of a command for the shell, where it would run.
  A rewind of Claude Code's leaves such a draft in the terminal's history (↑), and other commands are refused.
  Whoever is typing is waited for, twelve seconds at most, and the page says so (`waitsForTyping`). What they type once a command has the box nobody tells from its own words: with a prompt to Claude Code it goes along, and a prompt to Codex that it comes beside is not sent.
  An agent may be slow, so a key that did nothing yet is not pressed again before some seconds: a second Enter would send the draft that Claude Code brings back as soon as it takes the first one (`hasDraft`).
  A question may wait for the draft to be gone. The page has it with its answers where it stands over the draft, as Claude Code's does (`questionOverDraft`), and the draft
  is put by only once one is given: to the same question alone, shown in the place of the box by then (`sameAnswer`), or a "Yes" meant for one command lets another one run.
  Of a question out of view the page tells that there is one, for its reader to have it shown there (`showQuestion`).
- **Ctrl+C goes to a thread of Codex's only in one write with a line break before it, once the box has shown another one** (`server/codex-stash.js`): with nothing in the box it ends Codex, or the turn, and the draft may be sent in the terminal right after a look.
  In a side conversation it asks whether to archive that one (`server/codex-archive.js`), from an empty box alone.
- **In an agent's pane the viewer does one thing at a time** (`server/pane-turns.js`). Otherwise the keys of a prompt pick something in the menu that a rewind has open.
- **Where a session runs is asked anew before anything is typed there** (`find` in `server/session-panes.js`). A pane's id from before may be another session's by then.
- **Only the viewer says what became of a prompt.** The page tells it a prompt under an id, as often as it takes, and the viewer types it once (`server/told-once.js`).
  Until the viewer has answered, the prompt stays in the line (`public/view/outbox.js`). Otherwise a lost answer means a prompt typed twice, or not at all.
- **A prompt is read without the tags that Claude Code writes about what was pasted** (`withoutPasteTags` in `public/model/pasted.js`), and is compared with the one that was sent
  by what one sees of both (`asCompared`): not by what nobody sees, such as the characters that colour a log, nor by the `\` in a tag that it quotes.
  Otherwise it is taken for one that came cut short, and its agent is stopped each time.
- **A change of what is kept of a session names the state to reach, such as `check` or `uncheck`** (`public/model/checks.js`), and has an id as well (`public/view/viewer-store.js`).
  So it may be told again when its answer was lost, and be made on two devices at once.
- **A change belongs to the desk that the page showed when it was made** (`public/view/viewer-store.js`, `server/desks.js`), though the session may be at another when the viewer hears of it.
  The page names a desk by its file. One that was moved is known by the files where it was as well, and is told with them (`was`): it is the same desk.
- **What is told is done only if the viewer says so** (`refusalIn` in `public/view/ask-viewer.js`). A login or a proxy in front of it may answer instead, with status 200.
- **A change that was made is answered as made, though the rest of the answer cannot be read** (`server/api/kept.js`): what else is on the desk, say. The page tells a change that failed again and again,
  and it would be made each time, over what others have changed since.
- **A JSON file of the viewer's is changed by `server/state-file.js` alone, and one that cannot be read is not written over.** Its user made what is in it.
- **Nothing that a program wrote goes to the model that makes up names** (`server/session-story.js`): most sessions on a computer may be a program's, and the list of the sessions takes one that it has not read yet for a person's.
  So each prompt is told by its own record whose it is. An archive is not gone through either: a session counts once its user writes in it (`server/naming.js`).
- **The viewer names a tab by itself only if herdr has it named so still as it was taken for** (`renameTabFrom` in `server/herdr-view.js`). The model takes seconds, and the name that its user gave the tab meanwhile would be gone.
- **Of the files of the agents only the settings are written, by `server/harness-switches.js` alone**, and only as the user presses a switch: one value, each other character as it was (`server/json-edit.js`), in one go (`server/change-text.js`), and nothing in a file that cannot be read, or is no valid JSON.
  Codex changes its own, when its app server is asked. All the others are only read, for the agents have them open. `server/agy-conversations.js` copies agy's database before it reads it.
- **The shares of a context add up to what the API counted** (`server/context-ledger.js`). How it divides nobody writes down: what a text weighs only divides a number that is known, and what no record explains is told as such.
- **An address under `get` changes nothing** (`server/http.js`): any site can have a browser ask for it. What changes something is taken from the viewer's own page alone (`server/app.js`).
- **What goes into a shell was given on the command line, or is checked by its shape** (`public/model/ids.js`). Otherwise a page could have any command run.
- **A page may be older or newer than the viewer**, for it stays open over an update. Each side reads what the other says as a value of unknown shape, and the viewer still answers an older page.
- **A page is of one build**: `server/page-files.js` and `public/sw.js` refuse a file of another. A part loaded later may not come after an update (`whyPartIsMissing` in `public/view/ask-viewer.js`).
- **What several parts of the page show is told to `public/view/page-state.js`** (`change`, `watch`). Values are compared by identity: a copy that says the same has all those parts drawn again.
- **What was asked for a while ago opens only if the user has gone on to nothing else** (`willLead` in `public/view/page-address.js`), and what the page comes to takes the cursor
  only if they have written nothing meanwhile (`mayTakeCursor`). Otherwise the rest of a sentence is typed to another agent, or into a shell.
- **What opens over the page is opened by `public/view/overlays.js`, which closes it too**: by Escape the one opened last, by a press outside, or with its session.
  Code that waited closes the opening it was given (`OpenOverlay`), not the element, which may be open again.
- **A key that opened or closed something does nothing more while held down** (`public/view/overlays.js`): the Escape that closed a menu would stop the agent.
  An Enter that ends a composed word sends nothing (`isEnterMeant` in `public/view/dom.js`).
- **The page asks for no news by a timer while it is out of sight** (`public/view/polling.js`). The viewer tells it over its stream what changed (`topics` in `server/http.js`), and it asks then.
- **Nothing on the page is drawn in every frame of the screen for long** (`public/view/endless-animations.js`): an animation of the styles that never ends goes in steps, all of them at the same moments.
  Otherwise Chrome has no frame to spare after one that came late, and shows whatever the reader does, text selected or a letter typed, a frame behind.
- **Polls, and whatever the page tells the viewer, have a time limit** (`answerMs` in `public/view/ask-viewer.js`). A phone loses requests without an error, and what comes after one would wait for good.
  What may take the viewer longer has a longer limit of its own, or says every few seconds that it is under way (`sendOnceDone` in `server/http.js`).
  A command to herdr that was given up may be done all the same: the page says so, and looks at herdr (`carryOut` in `public/view/herdr-catch-up.js`).
- **A text of an agent becomes markup only by `renderMarkdown`** (`public/view/markdown.js`), which sanitizes it. Otherwise a script in an answer runs in the page, which can type into terminals.
- **No test uses the home folder, an agent or the herdr of whoever runs it** (`test-support/home-folder.js`, `test-support/own-agents.js`). Otherwise it works on their files and their account.
- **The viewer in memory answers as the real one does** (`test/memory-viewer.test.js`). Otherwise the page is tested against answers that it never gets. A new address is added to both.

## How to check

- `npm run check` checks the types, in ten seconds. `npm test` runs all tests, in about three minutes. `node --test test/<name>.test.js` runs one file.
- Node 22 and 24, on Linux, Windows and macOS (`.github/workflows/ci.yml`). The tests of the whole page need 22.15 or later.
- Linux skips six tests: five need Windows, one a disk that takes `a` and `A` for one name. Windows skips those of links and file modes, and the comparison of the two viewers.
- A test of the page fails also when the page throws, warns on its console, or asks for what the viewer in memory does not know. It tells what: `The page went wrong: …`.
- `page.feed()`, `page.texts('.a-class')` and `page.viewer.asked('GET /api/herdr')` tell what the page shows and what it asked (`test-support/reader.js`, `test-support/memory-line.js`).
- `PAGE_ORDER=7 node --test test/page-notes.test.js` has the viewer's answers come in another order. What fails only then does not wait for an answer that it needs.
