# Changelog

All notable changes to CovenCave land here. Format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/). CovenCave uses
[SemVer](https://semver.org/) while still in 0.x — minor releases may carry
breaking config changes; patch releases stay additive.

## [Unreleased]

## [0.5.29] - 2026-12-29

> Coven starts and stays running more reliably, tool results in Chat are easy to read, and an available update shows in a bar on every page.

Patch release on top of v0.5.28. Headline: **setup and start-up recover on their own**. Cave starts Coven after a slow launch, offers **Start Coven** when it is stopped, and closing Cave on Windows leaves Coven running (#7269, #7290, #7293, #7299). **Tool results come first and in plain words** (#7267, #7271), and **updates show in a bar across the top of every page** (#7246).

### Added
- **Tool results you can read** (#7267, #7271). Commands show their exit code and output, lists become tables, and files and pictures open from the card. Raw shows the saved text.
- **Start Coven** (#7269, #7290). When Coven is stopped, Cave offers a button to start it instead of a terminal command.
- **Confidence over time** (#6761). A familiar's analytics page charts confidence, tool reliability, memory recall and file-finding.

### Changed
- On iPhone, the message box stays visible at larger text sizes (#7363). Replies use the available width and respect your text size (#7364). Finished replies show fewer distractions (#7365).
- Loading, empty and error screens now look consistent on iPhone (#7366). The chat list highlights conversations that need attention (#7367).
- Empty chats offer a starting suggestion (#7368). You can start your usual chat in one tap (#7369).
- iPhone Settings groups related options (#7370) and explains how to pair by scanning a code (#7371). The retired Tasks, Projects, Plugins and Familiar hub screens have been removed (#7379).
- **Update bar** (#7246). An available update has its own row at the top of every page, from download to install. Dismissing it stops the repeated checks.
- **Closing Cave on Windows** (#7293). Coven keeps running, so Chat and terminals stay connected. This matches macOS.
- **New setups install Coven 0.5.3** (#7268). An existing Coven is not changed.
- **Your place in a chat** (#7286). If you scrolled up, switched chats and came back, the same message is still in view. **Latest** takes you to the end.
- **Run details** (#7298). A finished reply has one line for its activity and run facts, not two.
- **Access questions** (#7288). Confirming write access or Build takes the place of the bar that asked, so you see one question at a time.
- **Claude Build** (#7279). On a Mac, Chat offers the Coven update that Build needs. On Windows and Linux it says Claude can't change files there yet.
- **Claude's locked folders** (#7276). A familiar is told which subfolders stay locked, so it asks you instead of failing there.
- **Familiar avatars** (#7274). A familiar with an Order shows its Order's emblem everywhere, even if it has a portrait or a glyph you picked.
- **iPhone chat** (#6537). Chat has a black background, pill-shaped controls and a calmer drawer.

### Fixed
- Saved chats show their messages when you reload directly into a conversation (#7335).
- Cave checks for the expected journal entry before reporting that a reflection succeeded (#7381).
- On iOS, Settings exposes a single navigation button while the chat stays open behind it (#7382).
- On a closed iPhone Duo, the message you just sent stays in view while you wait for a reply. At the largest text size, the waiting tip can still hide it when the keyboard is open (#7385).
- Four iPhone and iPad tests now give more reliable results (#7383).
- **Coven after a slow launch** (#7290, #7299). Cave keeps trying to start Coven when the computer is too busy for the first check or start.
- **Coven updates on slow computers** (#7291). A slow answer is no longer taken for an unsupported version, so the update can finish.
- **Retry after repeated crashes** (#7266). Cave watches its server again as soon as Retry works, not after a 15-minute wait.
- **Following a reply** (#7285, #7296). Chat stops following when you move up the page, and keeps following when a finished step folds away.
- **Message box in narrow windows** (#7278). Tools and the mode tabs sit inside the box, and Create task lines up with Send.

### Security
- **Read-only access requests stay read-only** (#7272). A request made for another familiar could be saved as write access. The approval row now names the level.
- **Long secrets stay hidden** (#7261). A secret longer than about 4 KB could show in part when program output was shortened.

### Internal
- Split chat rendering and message handling into smaller modules (#7305, #7314, #7320). Tightened size limits for builds and source files (#7349).
- **Smaller modules** (#7265, #7270, #7273, #7277, #7280, #7284, #7287, #7289, #7292, #7294, #7295, #7297). Splits large chat, GitHub, board, research, conversation, desktop and iPhone files without changing behaviour.
- **Claude Fast speed** (#7238). Stays hidden until a Coven release supports it.
- **Attachment test** (#7303). Looks for the file input where it now sits.
- **Release and docs** (#7247, #7249, #7283). Fixes the notes for a release with a missing installer, refreshes the README and records the v0.5.28 check.

## [0.5.28] - 2026-12-25

> Chats say plainly what ran, why it stopped and what to do next. You can open files, see diffs and commit without leaving a chat, and projects get shared Sources.

Patch release on top of v0.5.27. Headline: **chats are clearer about what
happened**. Tool calls read the same for every runtime, a stopped run says why,
and a blocked message offers a way on (#7179, #7226, #7227, #7230, #7231).
**Files and commits open over the chat** (#7209, #7214), **Back and Forward
return to where you were** (#7229), and **each project gets a Sources tab** for
familiars with Full access (#7058). The Coven theme takes the OpenCoven UI v2
colours (#7181).

### Added
- **Project Sources** (#7058). Each project has a shared set of notes and
  links. Only familiars with Full access to the project can read or add to it.
- **Open any file from a chat** (#7209). A file that a familiar names, reads or
  changes opens over the conversation, with its diff when it has one.
- **Commit from a chat** (#7214). The git chip opens a sheet where you stage
  files, write a message and commit. It never pushes.
- **A speed switch for Codex models** (#7232). Thinking and speed share one
  panel in the message box. The switch appears when the model lists speeds.
- **Usage this month** (#6763). The chat usage chip shows tokens per day, and
  no longer needs a plan limit to appear.
- **Storage by area** (#6760). Settings → General shows how much space each of
  Cave's folders uses.
- **Drag the familiar cards** on the start page with a mouse or pen (#7211).

### Changed
- **Tool calls in plain words** (#7226, #7227). Every runtime shows the action,
  its target and its result the same way. A call that was refused or cancelled
  says so, and an unclear one says "Outcome unknown".
- **Stopped and blocked runs** (#7179, #7230, #7231). Chat says why a run
  stopped and offers a next step that can work. Choosing a project no longer
  sends your message, and switching to Build asks first.
- **One run summary** (#6973, #6977, #6978, #6984). The chat header shows calls
  and working time in one place, and a turn's activity is one block of rows.
- **Chat terminal** (#7207). Drag to resize it. A lost connection says why and
  offers **Reconnect**, and a running command is kept while you're away.
- **Coven theme** (#7181). The default theme uses the OpenCoven UI v2 colours
  in dark and light.
- **Familiar pages** (#7208, #7222). Analytics has page tabs, summary cards and
  a half-width Activity view, and every familiar tab shares one card style.
- **Tasks** (#7216). Tasks are grouped by status only. A project picker
  remembers its choice for each familiar.
- **Project cards in Chat** (#7211, #6904). Projects are folding cards in the
  chat rail and the Chats list.
- **Research** (#7225, #7213). Research v0.2.6 checks every spoken turn and
  cleans up titles. Social threads and infographics are hidden for now, and
  saved ones are kept.
- **Voices** (#7220). Local voices read a little slower and pause longer
  between sentences.
- **Calmer menus and views** (#6974, #7218). "Start a coven with…" is a
  submenu, and X Comms always uses its compact view.
- **Fewer GitHub requests** (#7176). Queue and Work share a 60-second cache, so
  they use much less of your hourly GitHub allowance.

### Fixed
- **Back and Forward** (#7229). They retrace your steps in order, including
  chats, tabs and filters, and survive Settings and a reload.
- **Skills on a phone** (#7222). The Skills list can be reached and scrolled.
- **Background pictures** (#7211). Your chosen picture shows on the start page
  again.
- **Mac window** (#7224). The empty band above the avatars and sidebar is gone
  in full screen.
- **Replies keep their text as they finish** (#6967). A streamed reply no
  longer collapses and redraws at the end.
- **Latest pill** (#6972). It's centred, so it no longer covers the Show and
  Hide buttons.
- **Long chats on iPhone** (#6966). A chat stays on the latest reply when older
  messages finish loading late.
- **Active roles reach the familiar** (#6819). A role you switch on now shapes
  new chats. Only the first 1,500 characters of each role are used.
- **Unknown outcomes are shown** (#7005). Recent outcomes lists a proposal whose
  result can't be determined, and says to check the file. It was left out before.

### Security
- **Marketplace tool servers lock their dependencies too** (#7150, #7154). Each
  `npx` and `uvx` server now uses its dependencies as they were on 17 December
  2026, not whatever is newest each time it starts. **Copy each tool server's
  command again** from the Familiar **MCP** tab: a command copied before this
  release still fetches the newest ones. Cave marks each server whose command
  changed. Desktop Commander moves to 0.3.5, which clears 8 of its 10 known
  high-severity advisories.
- **The GitHub, E2B and Browserbase tool servers are withdrawn** (#7150). Their
  publishers archived them, and each holds an account token or key while
  depending on code with known high-severity flaws that won't be fixed. Cave
  refuses new installs and says why. Removing one in Cave clears Cave's record
  only, so delete its entry from your runtime's MCP config too.

### Internal
- **Development server** (#7234). Stops a reconnect loop that used up memory,
  and warns when memory grows too far.
- **Tests and cleanup** (#6751, #6951, #7144, #7145, #7146, #7228, #7240,
  #7241). Isolates test data, steadies the split-view and packaged-app tests,
  removes unused analytics code and refreshes the README screenshots.

## [0.5.27] - 2026-12-22

> Warm Claude and Codex worker pools make replies start in milliseconds under a bounded memory governor, chat links open beside the conversation, and chat recovery handles unavailable models and idle archiving cleanly.

Patch release on top of v0.5.26. Headline: **persistent warm worker pools**
for Coven/Claude (`--stream-json-input`, #7157) and Codex (`app-server --stdio`,
#7158, #7182) cut per-turn startup overhead under a unified cross-pool memory
and slot governor (#7184), while SQLite search indexing bounds its page cache
and trims memory after bulk syncs (#7185). **Chat links now open beside the
conversation** with a dedicated Cave Browser option (#7175), **Projects** gets a
quieter list and folder-first creation (#7167), and **chat lifecycle & phone
layouts** receive focused reliability and polish fixes (#7177, #7189, #7191,
#7193, #7197, #7200).

### Added
- **Open chat links beside the conversation** (#7175). Links in chat can open
  in a side pane next to the thread or in a dedicated Cave Browser.
- **Persistent warm harness worker pools with cross-pool governance** (#7157,
  #7158, #7182, #7184). Keeps warm `coven --stream-json-input` and Codex
  `app-server --stdio` workers ready (including `codex-cli 0.179.x` bootstrap
  schema and collab tool support) under a unified slot and RSS memory governor.
- **Linux AppImage launch diagnostics** (#7166). Verifies the required Linux
  AppImage library and explains launch recovery clearly when missing.

### Changed
- **Projects** (#7167). Refreshes the Projects view with a calmer empty state,
  quieter list, folder-first New project flow, and an access-first header.
- **Chat titles, archiving, and runtime recovery** (#7177, #7189, #7191,
  #7193). Explains runtime refusals with working next steps, keeps short chat
  names current, brings back archived chats you write into while auto-archiving
  idle reflected chats, and replaces unavailable saved models while telling you
  why.
- **Research Desk** (#7171, #7190). Pins `@opencoven/research` v0.2.5 for
  clearer per-action **Use in** buttons and results on Resources.
- **Bounded SQLite search memory** (#7185). Caps SQLite search index page
  cache size and shrinks retained memory after bulk conversation syncs.
- **Phone layouts and starter cards** (#7162, #7188, #7197). Lets first-chat
  starter cards hold their own text, keeps the phone Tools row clear of
  composer notices, and refines touch targets, sidebar counts, and labels.
- **README screenshots and CI reliability** (#7161, #7186, #7187). Refreshes
  README screenshots from `v0.5.26`, fixes nightly validation commit/chart
  checks, and lets "Rerun failed jobs" resolve the shared browser bundle.

### Fixed
- **WebKit chat picture layout lag** (#7200). Stops chat images from slowing
  every layout pass in WebKit.

### Security
- **Bump `vite` override to `8.1.7`** (#7196). Resolves Dependabot alert #94
  (`GHSA-p4f5-76q4-ffq7` / `CVE-2026-140097`) and ratchets the `vite` security
  floor in `scripts/dependency-policy.test.mjs`.
- **Workflow cache hardening** (#7040). Addresses code scanning alert #297
  (cache poisoning via execution of untrusted code).


## [0.5.26] - 2026-12-18

> Chats open fast and never freeze, New chat starts from your familiars, and the desktop window gives its title row back to the page.

Patch release on top of v0.5.25. Headline: **the chat page no longer
freezes** on replies that open with a page card or messages that start with
`/` (#7135), and **an open chat asks for its own text first** (#7137).
**New chat starts from a carousel of familiar cards** (#7077) and opens at
once (#7068). **The desktop title row is gone** (#7004): the sidebar holds
the window controls and page content starts at the top. A broad
**performance pass** makes startup, chat, search and polling lighter.

### Added
- **Save links from ⌘K** (#7111). Paste a link into the command palette, or
  type `/save <url>`, to save it.
- **Vault API keys for Codex and Claude Code chats** (#6939). Under
  **Tools → Response options → Authentication**, a local chat can use an
  OpenAI key for Codex or an Anthropic key for Claude Code from Vault.
  Replacing or removing the key applies from the next turn.
- **A code block in the message box** (#7124). Text between ``` fences
  shows as one container while you type.
- **Diffs in the Coding Desk viewer** (#6949). A changed file opens as its
  diff, with Diff and Source to switch, and a session with unviewed changes
  opens on the first one.
- **Workflows in Routines can be reopened and edited** (#6964, #6965). The
  builder edits connections, reorders steps and never overwrites a newer
  draft. Activating a scheduled workflow needs a review of its runtime,
  schedule, authority and effects (#6989).
- **iOS follow-ups ask the desktop** (#7052). Cave verifies saved replies
  through the local Coven daemon, and every iOS continuation needs a
  desktop approval for the exact prompt.

### Changed
- **The desktop title row is gone** (#7004, #7059). The sidebar's top row
  holds the sidebar toggle, Back, Forward and search, and clears the macOS
  traffic lights. Needs you, the notification bell and Enhance move onto the
  pages they act on. The chat list groups each run of one project's chats,
  and every chat is a card.
- **New chat** (#7043, #7068, #7077, #7079, #7089, #7092, #7127). It opens at
  once and never fails on a background check. Choose a familiar from a
  carousel of cards, or start with the message. Recent chats show what each
  needs, and a cut-off title shows more of the opening message. When a chat
  can't start yet, it says why in plain words and asks rather than warns.
  The page rests on the Coven crown and uses the pane's full width on narrow
  windows.
- **Projects** (#7043, #7129, #7132, #7108). A project's first chat is an
  invitation with no dead ends. Project settings check the folder before
  asking to confirm it again, and the folder window opens above the dialog
  that asked for it.
- **Thinking levels** (#7043, #7050) are a slider in the composer, and
  handoffs send from Chat.
- **Familiar Studio** (#7098, #7118). The familiar's Settings tab is now
  Studio, with a slim section bar, soft cards and the Coven mark. Memories
  show as a timeline.
- **Quieter buttons** (#7119). Main buttons share New chat's quiet tint
  instead of a solid fill.
- **Chat** (#7063, #7064, #7067, #7074, #7125, #6938, #6955). The selected
  familiar follows the open chat. Fixes for a persistent blocker start in a
  background chat, so you keep your place. A failed reply explains itself in
  plain words with one action that works. Files a familiar attaches show
  their sender, actions and readable tables, and a local page card is one
  calm thing to press. Delete sits last in the chat menu, and the narrow
  changes panel keeps neighbouring file names apart.
- **The Coding Desk** (#6928, #6929, #6942, #6950, #6958, #6959, #6979,
  #7151). The viewer gets about half the desk. On phones, every control is
  44px, each step gets half the screen, and the terminal is the fourth step.
  The PR state stays consistent after a merge, review actions have distinct
  names, and returning to the tab reads the change list once.
- **Research** (#6956, #6981, #6924, #6961, #6962) pins Research v0.2.3.
  Desk labels follow the type scale, Publish stays pending until something
  is published, and podcast transcripts name their voices.
- **A lighter, faster app** (#6991, #6992, #6993, #6995, #6996, #6997,
  #6998, #7007, #7039, #7048, #7054, #7103, #7105, #7114, #7120, #7126,
  #7131, #7133, #7137). Startup imports run in parallel, the server bundle is
  58% smaller, streaming replies no longer re-render the page, search uses
  SQLite indexes, polling spawns far fewer processes, and the core surfaces
  compile without React Compiler bailouts.

### Fixed
- **The chat page froze** on a reply section that began with a page card,
  or a message that started with `/` and had a second line (#7135).
- **A chat could take minutes to open** while its text waited behind the
  page's other requests (#7137).
- **A pending chat launched twice** (#7060).
- **Cave started from a Claude Code terminal** refused every chat. Its
  variables no longer reach Coven or familiars (#6953).
- **Creating a project on the desktop** failed for a direct loopback
  session (#6941).
- **Routines** shows missing Codex replies in run logs (#7020) and keeps a
  partial automation feed marked stale (#7102).
- **The familiar picker** stays clickable across queue rows (#7035).
- **A first familiar that can't load** explains how to recover (#7109).
- **Linux on Wayland or NVIDIA** applies WebKitGTK's rendering workaround
  itself, instead of lagging or showing a blank window (#7015).

### Security
- **Every marketplace tool server launches an exact, reviewed version**,
  and two servers with unfixed flaws are withdrawn with the reason shown
  (#7083).
- Code scanning fixes in CI workflows: #6954, #6971, #6976, #6980, #6985,
  #6987, #6988, #7011, #7022, #7027, #7031, #7042, #7099.

### Internal
- CI, tooling and tests: #6926, #6932, #6933, #6934, #6935, #6936, #6937,
  #6943, #6944, #6957, #6990, #6999, #7019, #7021, #7026, #7028, #7029,
  #7030, #7036, #7071, #7072, #7084, #7085, #7086, #7088, #7090, #7093,
  #7094, #7097, #7113, #7115, #7122, #7153.
- Refactors: #7008, #7009, #7037, #7038, #7044.
- Psyche: a pinned, read-only observation kit and adapter with no UI
  (#7046, #7047).
- Docs and repository size: #6945, #7003, #7032, #7045.

## [0.5.25] - 2026-12-11

> Familiars can run on the Antigravity CLI, Chat becomes the workspace's home, and Projects gets a page of its own.

Patch release on top of v0.5.24. Headline: **familiar chat runs on the
Antigravity CLI** (#6871), with its models, quota, install and sign-in in
Cave. **Chat is the default workspace** (#6656). **Projects has a page of its
own** (#6820), redesigned before it ships (#6865, #6877, #6879). A **familiar
column** at the window's left edge replaces the familiar dropdown, in a
calmer shell (#6794), and **charts move to one system** (#6737).

### Added
- **The Antigravity CLI is a familiar runtime** (#6848: #6871, #6880,
  #6882, #6884, #6887). Summon a familiar onto Google's Antigravity CLI
  (`agy`) on this computer, or switch a chat to it. It chats with streamed
  tool steps, Stop, resume, a model menu read live from `agy models` with an
  effort control, and AGY's own quota on the usage chip. Read only blocks
  every write and shell command. Full access edits files only in folders the
  familiar can write to, and AGY runs no shell commands in Cave. Settings →
  Antigravity CLI shows its version and sign-in, opens AGY's sign-in, and
  installs or updates the Homebrew cask. Board tasks run on it. Workflows,
  flows, research missions, Enhance, step suggestions and Rewrite run on it
  with a Coven newer than 0.5.2, and say why when the installed Coven can't
  run it (#6856, #6899). [docs/agy.md](docs/agy.md) lists what remains.
- **Chat has a one-press way out of Explore** (#6445, #6450). An Explore chat
  says it is read only and offers **Switch to Build** for that chat; a
  finished Claude plan offers **Build this plan**. The composer's Access menu
  stays the shared default. Each access refusal names the action that clears
  it. For a read-only project, that is giving the familiar write access,
  which you confirm first, can undo, and is logged as a desktop grant change.
  It is refused if the grant changed in the meantime. You can also retry in
  Explore. When a runtime can't run Build, Chat and the Access menu say why
  instead of offering it, and a read-only project there offers only Explore.
  A plan made before you give write access keeps **Build this plan** after
  the grant.
- **A Projects page** (#6820, #6865, #6877, #6879). Projects sits in the
  sidebar after Familiar and in the command palette. The index shows rows or
  a grid and filters by Active, Needs you and Quiet. Its **Access matrix**
  (press **A**) shows which familiars can open each project, and edits wait
  for Save. A project's page leads with one status strip and keeps details
  on demand. **New project** fills the name and GitHub repository from the
  folder you choose.
- **A familiar column** (#6794). The window's left edge holds **All** and one
  avatar per familiar. Click to select one, ⌘/Ctrl-click to add or remove
  one, and All to clear. Chat, Weaves and the analytics pages share the
  selection. Phones keep the dropdown.
- **A workflow builder in Routines** (#6825). Turn it on in Settings →
  Routines. Describe a workflow to a familiar in a chat while it drafts the
  workflow beside it; you save and test it yourself.
- **A Chart Room planning graph** (#6721): a project-scoped graph with a
  ranked briefing, a task inspector and read-only replay of recorded Board
  revisions.
- **Connectors on iOS** (#6699, #6701). Settings → Wards → Connectors shows
  whether the paired desktop is connected to GitHub and Asana. The composer's
  **+ → Connectors** turns a connector on for one chat.
- **Watch access in Client v1** (#6643). An OpenCoven Watch viewer can verify
  an approved pairing with the dedicated `watch:read` scope.
- **Backdrops in Appearance** (#6719). New workspaces start on a static,
  theme-coloured background. Appearance offers Image, Gradient Waves and
  Letter Glitch with a full-width preview, and an optional splash cursor
  that is off by default and respects reduced motion.
- **Settings from the command palette** (#6875). Type "settings" and press
  Enter.

### Changed
- **Chat is the default workspace** (#6656, #6658, #6618, #6620, #6636).
  Desktop and phone open on Chat. The standalone Home is gone, and old Home
  links and saved panes open Chat. Cave's workspace uses the shared OpenCoven
  UI components.
- **One Chat** (#6901). The right-side Chat rail is gone. Analytics and
  Thread Signals hand their chats to the main Chat, which can open in a new
  window, and unsent drafts from the old rail are recovered without sending.
- **A calmer shell** (#6794, #6696, #6691, #6686, #6678). The title bar reads sidebar
  toggle, Back and Forward, then search. The sidebar eases open and closed,
  except with reduced motion. Thread lists are flat, and Group chat moves into
  the chat list's header on desktop. The familiar workspace is one surface
  across Chat, Calendar, Research and the desktop navigation.
- **Weaves** (#6794) gives each familiar a repair path, shows how fresh its
  data is, links deeply, and adds rail search and keyboard triage.
- **Chat's tabs** (#6730, #6736, #6739). The CMUX tab is removed, Projects
  moves from Chat to the Familiar page, and Chat keeps a single header row.
- **The chat start page** (#6870) offers compact choices and recent chats
  with faces. The collapsed rail shows icons only.
- **Harnesses** (#6712, #6895). The composer calls the Codex and Claude Code
  picker Harnesses, separate from Model. A failed refresh keeps the last model
  list. On a local Codex backend such as Ollama or LM Studio, Chat no longer
  offers a default model and asks you to choose one.
- **One chart system** (#6737, #6740, #6741, #6742, #6753, #6754, #6759,
  #6834). The dashboard, reports and analytics draw with one set of charts,
  and every palette has chart colours.
- **Settings** (#6725). Its sidebar matches the workspace rail, ⌘N opens a
  new chat, and five themes are retired.
- **Interface details** (#6893). The smallest project tiles show one
  readable letter, menu badges are 10px, and each page has one heading.
- **Workspace setup** (#6792, #6693, #6714, #6677, #6622). Setup is one card
  with a step indicator. An empty roster offers **Summon a familiar**, and
  the first message is editable before you pick a starter.
- **Tasks, Memories and Familiar** (#6702, #6705, #6638). A task's
  conversation keeps its title, familiar and status together and opens
  details over the thread. Journal keeps Retry beside its error, and the
  project pickers focus their search.
- **Gantt and Calendar** (#6683, #6689) keep deadlines and navigation in step
  and show undated tasks.
- **About** (#6642) groups each update status with its next action and offers
  Retry update and View release when automatic updates are unavailable.
- **Run skills** (#6650) records each run compactly. Marketplace seed
  destinations (#6621) and chat search fields (#6635) use the shared
  controls.
- **Touch and phones** (#6782, #6783, #6784, #6786, #6799, #6801, #6802,
  #6883, #6605). Controls are touch-sized, toolbars wrap, the dashboard is
  one column, and iOS restores edge-swipe Back in stacked Chats.
- **Lighter pages** (#6878, #6815, #6817, #6818, #6798, #6791, #6832, #6787,
  #6789). Surfaces load their code and styles when shown, 42 unused icons
  are gone, and typing while a reply streams is faster without the
  composer's hidden blur.

### Fixed
- **A reloaded Chat reattaches to its running turn** (#6598) instead of
  showing Completed and missing the reply.
- **A refused first send recovers** (#6640). Chat offers the projects the
  familiar can open, then sends the message once in the one you choose.
- **Shared Group Chat turns recover across clients** (#6685, #6709) without
  sending the prompt again.
- **Sends stay with the selected familiar** (#6673), and the saved familiar
  scope holds during startup (#6632).
- **The Antigravity CLI** (#6885, #6886, #6888, #6889, #6903). Setup checks
  AGY's own launcher and offers its sign-in terminal. When AGY ends a turn
  without a reply after a refused action, Chat says why instead of reporting
  an empty runtime. Board tasks on AGY run in
  Chat, and surfaces that need a newer Coven say so in words. Full access over Cave's
  private state is refused.
- **Setup grants** (#6710) reconcile on retry, and a failed grant read shows
  access as unavailable.
- **Changes** (#6681, #6556) validates canonical Git working directories.
- **A GitHub write** answered `ok: true` with an error status is reported as
  uncertain (#6770).
- **The document reader** (#6727) keeps tables and code inside its column.
- **Project file listings** are streamed and capped (`7e8c5e868`).

### Security
- **A read-only project grant now limits Full access on every runtime**
  (#6445). Codex, OpenCode and the other harnesses could start a Full access
  turn in a project the familiar could only read. With Codex's `sandbox_mode`
  set to `workspace-write`, that turn could write there. Cave now refuses it
  before launch, as it already did for Claude. A turn is also refused when
  the project's grant is removed while the turn is starting. Cave still never
  widens a runtime's own sandbox.
- Patched the remaining npm dependency alerts (#6657), updated `ws` to
  8.23.0 (#6617) and refreshed Babel's locked patch versions (#6716).

### Internal
- CI, tooling and tests: #6894, #6862, #6816, #6810, #6869, #6831, #6796, #6863,
  #6891, #6672, #6671, #6634, #6666, #6663, #6694, #6722, #6867, #6644 and
  `3d1a78e7f`.
- Release packaging: Windows builds extract their bundled runtimes without
  `unzip`, which the current Windows runner image no longer has, and the
  packaged runtime's file ceiling becomes 9,297 for this release's new
  routes and on-demand chunks (#6906).
- Docs: #6890, #6756, #6755, #6706, #6698, #6679, #6664, #6629.

## [0.5.24] - 2026-12-03

> Cave now tells you how to recover when a mobile gateway blocks setup or two servers share a discovery record.

### Fixed

- **First-run setup** identifies a mobile gateway startup failure in the dialog and copied diagnostics. If the gateway uses Tailscale, reconnect Tailscale on this computer and click **Retry setup**. If it still fails, check the configured gateway address, port availability, and file permissions. (#6619)
- **Running two Cave servers** now shows which live server paired clients will find. The second server's web UI remains available. To give both servers independent discovery on macOS, stop the second server and run the command printed in its terminal from its Cave checkout. The command sets a separate `COVEN_CAVE_HOME` and keeps the same port. Settings → Client access also identifies the discovery owner. (#6625)

## [0.5.23] - 2026-11-30

> Home leads with the composer, Chat pops out into its own window, and Board tasks start and settle on their own.

Patch release on top of v0.5.22. Headline: **Home puts the composer first**,
with what needs you and running work beneath it (#6438). **The right Chat
panel opens in its own window** (#6480), the **Notifications popover puts
what needs you first** (#6494), and **Board tasks start from their first
message and settle when their run ends** (#6565, #6571, #6572, #6573). First
use is a **shorter three-step setup** (#6489), and an **opt-in shortcut opens
Quick Chat from any app** (#6535). **Chats now launch only in a confirmed project folder**
(#6443): if a project's folder was never confirmed, the refusal offers
Confirm folder in place (#6563).

### Added
- **A Chat window of its own** (#6480). On the desktop, the right Chat
  panel's rail has a pop-out button. The window has its own familiar rail,
  conversation list, filter and New chat (⌘/Ctrl+N). A reply keeps streaming
  while you switch to another familiar. Its selection and drafts are separate
  from the main window's, and web links open in your system browser.
- **A Quick Chat shortcut** (#6535). Settings → General → Chat has a
  desktop-only toggle. While it is on, ⌘⇧Space on macOS or Ctrl+Shift+Space
  on Windows and Linux opens Quick Chat from any app. It is off by default,
  because a global shortcut takes that key from every other app.
- **Confirm folder where the refusal happens** (#6563). When Chat or a Board
  task chat is refused because the project's folder was never confirmed, the
  error offers Confirm folder in place. Before, the only route was through
  the project's settings.
- **"GitHub on" can use the desktop's `gh` login** (#6531). A familiar counts
  as connected to GitHub when `gh` is signed in on this computer. Cave only
  checks the login status. It never reads the token or passes it on.
- **Update the Coven CLI from Settings** (#6599). Settings offers Update
  Coven CLI when a newer version is published, and Check and update for a
  current one. Cave installs the published version through its usual install
  path and checks the new executable; a daemon you had stopped stays
  stopped. If the install fails, you can copy the command and run it
  yourself.
- **Sign in when Codex is signed out** (#6548). Chat and Canvas offer a
  sign-in action, and device login lets you finish on this computer with your
  security key.

### Changed
- Home and Chat browse by familiar. Each composer can choose a project or use that familiar’s workspace, and keeps its draft while you browse (#6603).
- Reviews includes your own open pull requests by default. Settings lets you exclude them. Reviews of your own pull requests use comments (#5932).
- The packaged sidecar now has an 8,946-file ceiling on all platforms (#6600). Release promotion checks that the final tag points to the validated candidate (#6607).
- **Home puts the composer first** (#6438). Below it, Home shows what needs
  your attention, running work, runs whose outcome isn't known yet and how
  recent that view is. Settled history opens on demand, and Continue is still
  there. When you switch familiars, the previous familiar's Continue cards
  stay hidden until the new familiar's work has loaded. Activity is shown in
  place on Home.
- **The bell puts what needs you first** (#6494). Replies waiting on you and
  past-due reminders sit in a Needs you section. Everything else follows under
  Today, Yesterday and Earlier, and daily summaries fold into one row. The
  whole row opens its item; a waiting reply opens its chat. Snooze offers
  5 minutes, 30 minutes, 1 hour or tomorrow at 9am, and you can undo Dismiss
  and Clear all for 8 seconds.
- **First use is three steps** (#6489). Choose an assistant, review a project
  and its Read or Full access, then prepare an editable request in Chat.
  Choosing a starter never sends it. Progress, conversations and drafts from
  the earlier guide are kept.
- **Setup dialogs can be closed for good** (#6512). The first-use guide and
  the local-component setup each have Close and a choice not to show them
  again. Settings can reopen either one.
- **Chat's project and familiar filter is in the title bar** (#6481, #6497).
  From 1024px wide, Chat shows the project picker and familiar switcher in
  the title bar, as every other page does, and shares their selection. An
  existing conversation keeps its own project, familiar and draft.
- **A refreshed macOS title bar and icon rail** (#6507): a compact title band
  and a 48px monochrome navigation rail. Navigation and actions are
  unchanged.
- **Settings is easier to move around** (#6599). The header names the
  section you are in, a new section opens at the top, and the arrow keys move
  between sections when the section list has focus.
- **Update details in one place** (#6546, #6547). Settings no longer repeats
  update status across the overview, About and OpenCoven tools, and the
  desktop sidebar no longer shows a version label.
- **A Tasks status you filter out disappears** (#6564). On the board it no
  longer leaves an empty column; on phones it loses its section and tab.
  Select all brings it back.
- **The supreme familiar shows its real project access** (#6527, #6529).
  Projects, on the desktop and on iPhone, said it had full access everywhere.
  The server never granted that, so its chats could be refused with no way to
  grant access. It now shows, and can be granted, access like any familiar.
- **GPT-6 family models** (#6510). Cave recognizes GPT-6.2 Sol and Astra,
  GPT-6.1 Terra and GPT-6 Luna. The context meter uses the window a turn
  reports, and marks the default as an estimate when none is reported.

### Removed
- **The notch Quick Chat** (#6480). The centered notch presentation is gone.
  The tray's Quick Chat window is unchanged.

### Fixed
- On macOS and Linux, Cave setup preserves the standalone Coven CLI installed by Chat and installs its own copy in the Cave toolchain (#6514).
- **Board tasks start, retry and settle** (#6565, #6571, #6572, #6573).
  - Retrying a failed or cancelled task unblocks it. Before, Dispatch stayed
    refused.
  - A task refused because its project folder isn't confirmed records that on
    the card, and confirming the folder clears it on every task.
  - Opening an Inbox or waiting task's chat to discuss it no longer starts it.
  - A running card whose run has ended settles to the run's real outcome.
    Reopening a task whose first prompt never sent offers it again.
  - The first message to a task's chat starts the task, from any surface and
    only once, even with several Cave windows open.
  - A task link opened while Cave is still starting up sends the task's first
    prompt, instead of opening the task without it (#6596).
- **A short Markdown attachment fills the preview** (#6591). A note with no
  headings opened in a narrow column with every line hyphenated.
- **A familiar's own chats are listed in Chat** (#6591). The chat list folded
  away every conversation in a familiar's workspace, including ordinary chats.
  It now folds only the automated runs, such as journals and reflections.
- **Loaded chats survive a slow refresh** (#6568). Overlapping refreshes
  could drop a chat list that had already loaded while a later request
  stalled.
- **A working Codex no longer shows as unavailable** (#6497). A missing
  optional runtime could stall runtime discovery.
- **Retry survives a trip to Projects** (#6498). When a send is refused over
  project access, opening Projects and coming back restores Retry for the
  original chat, with its attachments.
- **A refused Write grant names the folder in the way** (#6460). Projects
  blocks new Write grants that overlap Cave's private state and flags
  existing ones. Chat names the folder and the grant, with an Open projects
  action.
- **A signal fix runs once** (#6499). Another click, another window or a
  remount can't start a second fix for the same signal. A fix says up front
  when project writes are unavailable, and Retry fix after changes checks
  again.
- **Tailscale pairing works beside other apps' Serve listeners** (#6523).
  Another app's Serve listener on the same computer made Cave refuse to
  publish its own pairing route, so no pairing QR appeared.
- **One undo restores your draft after a pre-fill** (#6528).
- **Chat search no longer matches withheld reasoning** (#6465). Search could
  match and quote reasoning from older turns that the transcript hides.
- **Links stay in the browser pane on Linux** (#6548) through resizes and tab
  switches.
- **The packaged desktop app has the commands it needs** (#6503, #6525).
  Windows update recovery, update links, the folder picker, terminal replay
  and the Tailscale opener worked in development but were refused in the
  installed app.
- **Windows update recovery starts with UAC on** (#6505). Its watcher's file
  name contained "install", and Windows refused to start it without
  elevation.
- **The update banner shows real release notes** (#6504). v0.5.18, v0.5.21
  and v0.5.22 published a placeholder ("Release artifacts are still being
  assembled") as their notes.
- **iPhone** (#6479, #6513, #6533, #6574).
  - An approved iPhone no longer falls back to Pairing needed after the
    device-authentication prompt.
  - Swiping a reply to quote it no longer catches vertical scrolls.
  - Chat filters stay on one row, wide Duo layouts share the navigation rail,
    and Needs you is always listed in the status menu.

### Security
- **Chats launch only in the project folder you confirmed** (#6443). A
  registered project is pinned to its folder. A moved or unconfirmed folder
  is refused at launch, and confirming a folder or editing a project's root
  needs Touch ID on macOS. A familiar can't confirm one, and neither can the
  phone.
- **A revoked iPhone forgets the conversation** (#6500). When access is
  denied, the iPhone removes that conversation from its cache and memory.
- **Prompt Enhance sends tool names and outcomes only** (#6488). It used to
  include up to three recent tool results with your draft.
- **Next.js 16.4.5** (#6506) carries upstream security fixes.

### Under the hood
- Each install builds native modules on its own machine instead of reusing a
  shared CI cache, and the Windows sidecar archive keeps every file its
  extractor checks (#6578).
- The packaged runtime leaves out files Node never loads (#6575), and a
  generated duplicate of the image library becomes three forwarding files,
  40 fewer on every platform (#6595).
- iOS release builds use Xcode 27.1, with an older-SDK compile check (#6513).
  Native transport tests fail on a missed deadline (#6508), and the iOS
  performance capture records hitches per span (#6550).
- Model inventory caches are shared (#6554), and the flow webhooks share
  request parsing (#6555). Unused code, styles and probes are removed (#6542,
  #6543, #6544, #6545, #6552).
- Release acceptance records the v0.5.22 baseline and the local Chat journey
  (#6549, #6559). The read-only reflection replay is rebuilt (#6536).
- Test and tooling fixes: #6309, #6520, #6522, #6532, #6551, #6553, #6558,
  #6582, #6585. Documentation: #6566, #6569, #6570, #6593.


## [0.5.22] - 2026-11-13

> Updates restart into the new version again, and Cave gains a guided first use.

Patch release on top of v0.5.21. **If this update ends with "Update failed
(Failed to load chunk …)", it did install: quit CovenCave and open it again.**
That message comes from the version you are updating from. v0.5.22 fixes it
for later updates (#6470). This release also adds a **short guided first use
with saved project and familiar defaults** (#6458).

### Added
- **A guided first use and saved defaults** (#6458, #6462). Cave has a short
  introduction you can leave and resume. It walks through one practice
  outcome: the project, the acting familiar, access, approval, progress, Stop
  and checking the result. It doesn't call a model or change project files.
  Existing installs see it too. New work starts in a default project with a
  default familiar. A default that is missing or revoked shows a repair
  prompt and grants no access. You can reopen the guidance from Session
  options or Tools.

### Fixed
- **An update that installed no longer says "Update failed"** (#6470, #6471).
  On macOS and Linux, installing an update replaces the app before it
  restarts. Cave loaded its restart code after that, and v0.5.21 renamed the
  file it needed. The update installed, the app did not restart, and the
  banner reported a failure. Cave now loads the restart code before
  installing. If a restart ever fails after an install, the banner and
  Settings say the update is installed and ask you to quit and reopen.
  Updates from v0.5.20 or earlier still show the old message once, because
  the installed version runs the update.

### Under the hood
- The TestFlight upload no longer fails when Apple's upload tool logs a
  server error, retries it and reports success (#6474). Any other error
  still fails the upload.
- Saved proposal sources under `artifacts/` are excluded from TypeScript
  checks, so they can't break the build (#6467, #6468).

## [0.5.21] - 2026-11-12

> The iPhone transcript holds its place, Chat opens on All chats, and Ask Salem is retired.

Patch release on top of v0.5.20. Headline: **the latest reply on iPhone stays
where you are reading** while rich content finishes laying out (#6090, #6387).
On the desktop, **Chat opens on All chats** with one optional filter (#6434),
and the built-in **Ask Salem assistant is retired** (#6408). This is the first
release with Tauri 2.12 and updater 2.14.1 (#6382).

### Changed
- **Full-access Claude will take its permissions only from your project
  grants** (#6393). This needs a Coven release with the updated `--write-scope`
  and Claude Code 2.1.318 or later. A familiar can then run shell commands and
  owner-configured MCP tools without `settings.json` allow rules, and the OS
  sandbox limits shell writes to folders it can write to. A repository's own
  `.mcp.json` is never loaded, including at a workspace inside a repository.
  Local MCP servers and header helpers run outside Claude's sandbox, so on macOS
  they start outside your project folders and can't read, write or run anything
  in a folder the familiar can write to. A server that references one is left
  out of the turn with a notice. A tool that starts its own sandbox, such as
  Chromium, needs its no-sandbox option to run inside an MCP server. A writable
  grant that overlaps Cave's own state folder is refused. No
  Coven release has this yet. Until one does, a Claude Build request in Full
  access stops before the model starts (#6441, below), and Explore runs
  Read-only.
- **Chat opens on All chats** (#6434). The chat list shows every conversation
  across projects and familiars, and one optional filter replaces the two
  workspace selectors. Browsing keeps your draft and the conversation you
  have open. On phones the filter is in the chat-list sheet.
- **A Claude Build request no longer falls back to a read-only plan** (#6441).
  When Coven can't limit Claude's edits to your project grants, a Build
  request now stops before the model starts and says why. Before, it could
  run in plan mode and report success without making the edits. Explore
  stays read-only.
- **A failed Codex turn says what kind of failure it was** (#6448). A local
  Codex turn that fails on a context limit, configuration or a command-line
  argument is saved as a failed reply with that reason, even when Coven
  itself exits cleanly. Retry keeps the failed attempt and adds the new
  reply. A Read-only turn is no longer told that your project folders are
  writable.

### Removed
- **Ask Salem** (#6408, #6437). The built-in assistant, its Projects
  launchers and its command-palette answers are gone. Chat and search are
  unchanged. A saved link to Salem opens a notice where you can export your
  earlier Salem history, which stays on disk and in encrypted backups.

### Fixed
- **The latest reply on iPhone stays put** (#6090, #6387). A reply with
  rich content could grow above where you were reading and move the latest
  reply out of view after you swiped back. The transcript now keeps your
  place, follows a streaming reply only while you are at the end, and
  renders rich content as it comes on screen. Acceptance on a physical
  phone and with VoiceOver is still open on #6090.
- **Underscores in names stay as typed** (#6429). `MAX_RETRY_COUNT` and
  `snake_case_name` no longer lose their underscores or turn italic in a
  reply, while it streams or afterwards. Emphasis and code are unaffected.
- **Back leaves Settings** (#6442, #6444). After opening Cave from a link
  or a reload and going to Settings, the browser's Back button changed the
  address and left Settings on screen.
- **Cave starts when the OS account lookup is unavailable** (#6426). The
  server could stop at startup. The lookup now runs only for the two device
  administration actions that need it.
- **Encrypted backups include chat attachments** (#6426). A restored
  conversation's attachments download again. Older backups still restore;
  an older Cave refuses a new backup that contains attachments.
- **Daemon status settles on the newest check** (#6305). A slow health check
  could overwrite a newer one, and a timed-out request could return another
  request's answer or wait past 30 seconds.

### Security
- **Tauri 2.12 and updater 2.14.1** (#6377, #6382) clear three alerts on the
  `zip` library, which only the Windows updater uses. Update signatures are
  checked as before. A local macOS update install passed with the new
  updater; the Windows install on the acceptance machine has not run yet
  (#5981).
- **A test build can't read the installed app's offline-cache key** (#6449).
  A desktop build with a different application identifier now uses its own
  Keychain entry. The installed app's entry is unchanged.

### Under the hood
- The sidecar staging install copies dependency patches (#6432), and the
  Research archive's lockfile integrity hash is restored (#6435).
- Generated server bundles and dangling worktree links are cleaned up
  (#6428), and the worktree guidance and app-run examples are refreshed
  (#6430).
- The work queue filters by lane and state (#6459) and resumes an apply
  from a regenerated manifest (#6463).
- `pnpm release:train` reports the release step and prints the next
  command; the README screenshots are refreshed (#6461).

## [0.5.20] - 2026-11-07

> GitHub actions that admit an unknown outcome, service calls that heal on their own, and a shorter sidebar.

Patch release on top of v0.5.19. Headline: **a GitHub action that may have
gone through says so** instead of inviting a duplicate, and calls to GitHub
and other services recover on their own once the service is back (#6360,
#6380). Until a Coven release can limit Claude's file changes to your project
grants, **a local Claude chat in Full access runs Read-only** (#6364, #6420).

### Changed
- **Claude edits wait for a Coven that can scope them** (#6364). In Full
  access, Cave now asks Coven to limit Claude's file changes to the projects
  you granted write access, and no longer passes a read-only project as
  writable. No Coven release can apply that limit yet. A conversation in Chat
  falls back to Read-only (see Fixed). Quick Chat, group chat and voice don't
  yet, so a Claude turn there in Full access stops and suggests Read-only or
  another runtime (#6420).
- **A shorter sidebar** (#6410). Marketplace leaves the sidebar. Open it from
  Settings → General → Installed capabilities, ⌘K, a skill link in the
  composer or on a familiar, or a saved link. The familiar Feed tab is gone
  too: a saved Feed choice opens Memory and stays stored, so it returns if
  Feed does. Both are hidden, not removed.
- **Quick Chat says why Send is held** (#6421). When a message can't launch
  until you choose a project, the composer says so under the message box,
  screen readers hear it once, and the project picker is outlined. Choosing a
  project keeps your draft and returns focus to it. `/` commands still send
  without a project.
- **Tidier Quick Chat tray** (#6421). The Enhance control matches the height of
  Send on desktop; before, a phone-width rule made it 46px tall in the 580px
  tray. "Open in CovenCave" appears once there is a conversation to open,
  instead of sitting disabled. The footer chips are labelled (Model, Thinking,
  Speed), and the empty thread lists its `@`, `/` and Enter shortcuts as keys.
- **Familiar analytics agree** (#6361). The roster, share card and analytics
  dock count "Coven sessions · 90d" the same way, leaving out the familiar's
  automatic journal and reflection runs, and the all-time count is labelled.
  The share card shows the roster's memory count, or "unavailable". One model
  spelled several ways is one row, with its provider in its own column.
  Colour marks problems only: "0 critical" is muted, and success bars hatch
  the failed share. Renown and Contract open a breakdown of how they were
  reached, and Telemetry coverage says how many attempts lack each field.
- **The Chart Room reads dependencies from the board only** (#6330). v0.5.19
  copied each browser's old local links onto the cards; this release stops
  reading the local copy, and Clear legacy links is gone. A browser that never
  opened the Chart Room on v0.5.19 keeps those links in its storage, but they
  no longer show. A blocked card from before dependency tracking asks you to
  name what blocks it or move it out of Blocked.
- **Submissions is left out of the default build** (#6412). It already had no
  launcher. A saved Submissions link opens a page that says it isn't
  included, with Export and a two-step Delete for saved data, which stays as
  it was. Building with `COVEN_CAVE_INCLUDE_SUBMISSIONS=1` brings it back.
- **Setup diagnostics name the local-service failure** (#6416). When
  first-run setup can't start the Coven service, the diagnostics window and
  copied report show the failure code, launch mode, readiness attempts,
  elapsed time and exit code, and the recovery advice fits that failure
  instead of a generic restart. Raw errors and process output stay out. A
  report saved earlier gains these after a retry.
- **Settings → Daemon diagnostics include third-party services** (#6360):
  failure counts and cooldowns for GitHub, Asana and the rest, never URLs,
  headers, bodies or tokens.

### Fixed
- **A Claude chat answers instead of failing outright** (#6419). No Coven
  release can yet limit Claude's file changes to your project grants, so a turn
  in Full access now runs Read-only and says so. Scheduled and other unattended
  runs still refuse rather than report success without editing anything.
- **Retry uses the runtime and model you just picked** (#6419). It used to
  resend the failed model, so after moving a Claude chat to Codex every Retry
  was refused with the same error.
- **A GitHub action that may have gone through says so** (#6379, #6380,
  #6409, #6418). If a comment, reply, review, reaction, workflow dispatch,
  rerun, thread resolve or merge gets a missing, malformed or cut-off answer,
  or the connection drops partway, the proposal card shows "This may have gone
  through" with **Check on GitHub**, and its button reads **Send again
  anyway**. The composer offers **Refresh to check**. Before, these could read
  as a success with nothing in it, or as a plain failure that invited a
  duplicate. An unconfirmed merge never retries or cleans up the branch.
  Unusable reads show an error instead of a blank profile, "no runs" or an
  invented commit, and step enrichment no longer wipes a Board card's labels.
- **Outages at GitHub and other services clear on the next try** (#6360,
  #6394, #6417). Calls to GitHub, Asana, voice providers, skills.sh and the
  docs now have a deadline, and the first call after a service recovers
  reaches it again. A GitHub or Asana token check during an outage or rate
  limit says it couldn't verify the token right now, instead of calling it
  invalid. A voice preview that came back empty, not as MP3 or broken partway
  isn't kept as the sample, and ElevenLabs speech in the wrong format or with
  no audio is an error. A failed skills search or SKILL.md preview can be
  retried at once, and Ask Salem no longer fails for an hour after an empty
  answer from docs.opencoven.ai.
- **Revoked tokens and rate limits are told apart** (#6406). GitHub and Asana
  errors say when a token was revoked and needs reconnecting, or when you're
  rate-limited and for how long. A provider's stated wait is honoured to the
  end, even past an hour. A newly pasted token is checked at once during a
  host's cooldown, and saving it clears the cooldown.
- **Fewer false daemon warnings** (#6317, #6389). One slow or failed status
  read no longer shows "The Coven daemon didn't answer in time"; it takes two
  in a row. Once the daemon has answered as running, a slow Cave server takes
  about a minute of missed reads and then shows "Cave's server is taking too
  long to answer", instead of blaming the daemon.
- **On a phone, a tap on a reply control works while you're typing** (#6323).
  Focusing the composer lifts the transcript, and the composer dropped back
  mid-tap, so the tap missed: More response actions or a skill's details
  didn't open. The composer now settles only after the tap.
- **Automation occurrences** keep the newest page and at most one older one
  (#6322). A read that has been replaced can no longer change the list, and
  keyboard focus stays on the control you used; at the last page it moves to
  **Re-read now**.
- **Quitting Cave** lets a GitHub notification that is being written to the
  inbox finish instead of cutting it off (#6351).

### Security
- **minimatch 11.0.1** (#6381) clears a medium denial-of-service alert. Only
  development tools such as ESLint use it; it isn't in the installed app.
  ESLint still asks for 10.x, so an override sets the version.
- **One-shot familiar runs stay in the familiars folder** (#6376). Board card
  Enhance, step enrichment and the reader's Rewrite run Coven in the
  familiar's workspace. A workspace that is a symlink out of the familiars
  folder, or to the folder itself, is now refused, as chat sends already were.
- **Submissions answers only this machine** (#6412). In a build that includes
  it, a request from a paired phone or another remote device is refused
  before anything loads. Before, an authenticated phone request reached it.
- **ElevenLabs errors can't echo your API key** (#6417). Error text from
  ElevenLabs is scrubbed of the configured key and other recognised secrets
  before Cave shows it.

### Under the hood
- **Upstream services:** every third-party call the server makes is declared
  in one registry, and tests inject outages, timeouts, rate limits and
  malformed answers into each one and check that the next call heals (#6360,
  #6394, #6418). A failure while reading a response body now counts in
  diagnostics (#6418), and the X feed and RSS routes keep their last good
  answer (#6417).
- **Research:** a local route can turn Research off while Cave runs, and its
  routes then refuse at once (#6335).
- **Startup and shutdown:** the runtime startup supervision page matches the
  shipped lifecycle and workers, with a test that keeps it current (#6337),
  and shutdown tests register workers through one helper (#6355).
- **CI and releases:** signing jobs no longer restore shared caches, and a
  test keeps every job that reads secrets cache-free (#6373). Each of the six
  E2E shards must show executed tests (#6414).
- **Performance lane:** warm and offline shell boot to interactive and
  `coven doctor` are measured against their budgets, so none is left pending
  (#6336, #6348). The lane gains a rooms-absent baseline (#6339) and a
  production soak that samples memory and descriptor growth (#6349, #6354).
  Reports record their host (#6342), and a benchmark teardown race is fixed
  (#6345).
- **Dependencies:** transitive packages refreshed within their ranges (#6363,
  and a direct lockfile update). The Research archive checksum and the
  tweet-thread validator's Babel runtime pin that the refresh dropped are
  restored (#6384).
- **Tests and docs:** the daemon banner spec waits out the two-read retry
  (#6375), the native harness records a late write instead of crashing
  (#6343), the first real-provider runtime canaries (#6390), and the
  automations policy for external callers (#6365).

## [0.5.19] - 2026-10-30

> Wide windows filled, account switching from the Runtime menu, and the first Authenticode-signed Windows MSI.

Patch release on top of v0.5.18. **The Windows MSI is Authenticode-signed**
for the first time (#5986). The release workflow checks the signature, signer
and timestamp before it uploads the MSI. Every MSI through v0.5.18 is unsigned.

### Changed
- **Pages fill the pane on wide windows** (#6319, #6321). Chat conversations,
  assistant replies, the Familiar and Coven tabs, Familiar Growth, the daily
  report, the dashboard, Home and Settings → Profile no longer sit in fixed
  centered columns. The Medium and Narrow reading widths now narrow replies;
  before, replies ignored them.
- **Switch Claude account… and Switch Codex account…** (#6112, #6315). The
  local Runtime menu in Home and Chat opens a sign-in terminal for that CLI.
  CLI sign-in is machine-wide, running sessions keep their account, and API
  keys or Vault credentials can still override it. Remote, unknown and busy
  composers don't offer it.
- **Run details, tool cards and reasoning disclosures share one look**
  (#6275): the same summary rows, chevrons, focus rings and spacing.
- **Chat headers stay at two rows**, including in narrow split panes, and the
  Code pull tab no longer reserves a full-height column (#6220).
- **Settings → Daemon can export diagnostics** (#6304): the redacted bundle,
  now with the daemon's lifecycle state, as a file or a copy.
- **Daemon status reads one lifecycle state** (#6299, #6301, #6302). Settings
  shows states such as "Starting…", "Reconnecting…" and "Runtime missing", a
  second start or restart joins the one in progress instead of racing it, and
  a launcher that can't run is reported at once instead of after the whole
  readiness wait.
- **iOS supports iPhone Duo** (#6206): book pose keeps the list before the
  hinge, the upright inner display stacks like a phone, and the outer display
  no longer scrolls back and forth on a long newest reply (#6205).

### Fixed
- **Chart Room dependency edits keep each other's work** (#6287, #6292).
  Importing the old per-browser dependency overlay, linking, cutting and undo
  now apply to the current card, so an edge another device, familiar or
  person added in the meantime is no longer dropped.
- **Find jumps to its first match** even when a scroll to the latest reply
  was already queued (#6291).
- **Quitting the packaged app** drains scheduled chat, backup sync and inbox
  reminders on Windows too, and reports a worker that never registered
  instead of a clean exit (#6294, #6297, #6300).
- **Linux:** a task the kernel is reaping counts as gone, not as a cleanup
  failure (#6284).

### Under the hood
- **Automations:** `COVEN_CAVE_AUTOMATIONS_ENABLED=0` turns off Cave-local
  reminders and scheduled chat without touching stored records (#6297).
- **Remote access:** the device-access check runs only while a remote
  connection is live (#6311).
- **Research:** the optional package is detected only in the project's own
  `node_modules` (#6313).
- **Releases:** the release-object job can create the release (#6289), and
  release E2E runs inside the Playwright image so a stalled apt mirror can't
  cancel it (#6293).
- **Dependencies:** rustls 0.23.46 (#6296).
- **Contributors:** familiar provenance is recorded without a co-author line
  (#6306).
- **Tests and docs:** the runtime capability matrix and Hermes authorization
  boundaries (#6307, #6308), the narrowing spec (#6285), and living docs
  (#6282).

## [0.5.18] - 2026-10-26

> Security updates for Next.js and DOMPurify, and local models checked on every launch.

Patch release on top of v0.5.17. As in v0.5.17, **the Windows MSI is not
Authenticode-signed in this cut**. Its checksum and updater signature are
separate from Windows code signing.

### Security
- **Next.js 16.4.3 and DOMPurify 3.4.17** (#6267). v0.5.17 bundled Next.js
  16.3.8 and DOMPurify 3.4.16, which have critical advisories. Cave does not
  enable image optimization, `use cache` or Server Actions, the features the
  Next.js advisories target, but this release removes the affected versions.
  A release bundle below Next.js 16.4.1 is now refused, and v0.5.17 is no
  longer offered as a rollback target (#6264).

### Changed
- **Local models are checked on every launch** (#6263). Board, workflow, flow,
  rewrite, Research topic discovery and offline replay now run the same local
  server, model and tool checks as Chat, with the familiar's saved model and
  address. Ollama cloud models are marked Cloud in Settings and are never
  offered or launched as local models.
- **Coven history** can export the page you are reading as a bounded,
  redacted metadata file for diagnostics (#6255).
- **`coven:ui` blocks read as plain text outside the chat transcript**
  (#6274, #6278, #6279). Quick Chat, the expanded reader and the iOS app show
  a block as readable lines instead of raw markup, and every Copy hands back
  those lines. A fence indented under a list item stays a literal example. The
  chat transcript still renders blocks natively.

### Fixed
- **VoiceOver** names an enlarged chat image by its alt text, or "Enlarged
  image" when it has none (#6262).
- **Switching runtime in the composer** no longer fails with "invalid model",
  including in a chat with no saved conversation yet (#6271).

### Under the hood
- **Releases:** one job creates the GitHub release before the build legs
  upload, so a tag can no longer get two releases (#6254).
- **Automations:** every Codex-automations facade route is now checked against
  a released Coven daemon, with a staged deprecation plan. No route changes
  at runtime (#6266).
- **Windows:** the bundled server no longer carries 244 unused Next.js build
  files that only the Windows trace kept after the Next.js update (#6276).
- **Tests:** a picked @ file is proven to reach the turn through a real Cave
  (#6253), and session-list fixtures stay outside the Git checkout (#6256).
- **Docs:** plan documents point at the issues and outcomes from the plans
  audit (#6260).

## [0.5.17] - 2026-10-25

> Pick project files with @ on iOS, and tell Needs you from notifications at a glance.

Patch release on top of v0.5.16. As in v0.5.16, **the Windows MSI is not
Authenticode-signed in this cut**. Its checksum and updater signature are
separate from Windows code signing.

### Added
- **@ file mentions on iOS** (#6105). In a one-to-one chat with a project,
  typing `@` lists the project's files and picking one inserts its path, as on
  the desktop. Only picked files are sent, and a retry or queued reply sends
  the same files. A path typed into prose stays text.

### Changed
- **Needs you** uses a raised hand, so it no longer looks like the
  notification bell beside it (#6250).
- **Model label:** until the runtime reports its model, the composer reads
  "Runtime default (not reported yet)", on web and iOS (#6250).
- **Mobile Settings** is titled once: the section picker no longer repeats
  "CovenCave control room" under the top bar (#6250).

### Under the hood
- **Docs:** iOS priorities, run worktrees and push guidance follow the
  documentation audit (#6249).

## [0.5.16] - 2026-10-25

> Settings fits the phone, and chat UI blocks gain tabs and text input.

Patch release on top of v0.5.15. As in v0.5.15, **the Windows MSI is not
Authenticode-signed in this cut**. Its checksum and updater signature are
separate from Windows code signing.

### Added
- **Tabs and text input in chat UI blocks** (#6238). A `coven:ui` block can
  show tabs and a labelled text field. Typed text stays in the block's own
  state or a prefill, and nothing is sent on its own.

### Changed
- **Tool outcomes on iOS** (#6228). iOS keeps approval-requested,
  cancel-requested, rejected and cancelled tool states instead of showing
  "Outcome unknown", matching the web.

### Fixed
- **Mobile Settings** (#6242, #6245). The section picker scrolls its last row
  clear of the footer hint, and it is no longer titled three times.
- **Settings › General** (#6244). The header shows the workspace path compactly,
  with `~` for home, and keeps the full path on hover.

### Under the hood
- **macOS validation:** the runtime-validation ceilings are back to 60 minutes
  now that the build-time TypeScript pass is fast (#6223).

## [0.5.15] - 2026-10-24

> Codex runs on local models, and Windows setup and startup recover on their own.

Patch release on top of v0.5.14. Headline: a Codex chat can run on a local
Ollama or LM Studio model (#6049). As in v0.5.14, **the Windows MSI is not
Authenticode-signed in this cut**. Its checksum and updater signature are
separate from Windows code signing.

### Added
- **Local models for Codex** (#6088, #6092, #6106, #6143). Run a Codex chat on
  a local Ollama or LM Studio model, and configure local model servers in
  Settings. LM Studio's LM Link models no longer pass as local, and the docs
  explain how Full access follows Codex's `sandbox_mode`.
- **Automations oversight** (#6048, #6055, #6077, #6081). Automations show a
  canonical lifecycle, a schedule preview, and occurrence, run and attempt
  views, with each cron's current occurrence on the overview rows. An edit that
  meets a newer revision shows the conflict for review before it re-applies.
- **Update release notes** (#6155). The updater shows what changed, and its
  recovery links open in the system browser.
- **Windows sidecar recovery** (#6158). When the local runtime can't start, the
  shell shows the recovery banner with a native Retry.

### Changed
- **Chat layout** (#6204, #6109, #6227, #6053). Chat headers stay within three
  rows, the sidechat header is just the title and overflow menu, and the chat
  sidebar lists sessions as compact outlined rows that keep their interactions.
- **Run details** (#6041, #6043, #6046). One Model row and plain-language
  activity labels. iOS matches the web's rows and folds Run details into a
  collapsed disclosure.
- **Tool activity and reasoning** (#6050, #6056, #6176, #6185, #6141). Tool
  lifecycle states are preserved and milestones are announced. Rejected and
  cancelled calls no longer read as running or as a clean run. Withheld
  reasoning shows without an invented summary length, and a local refusal no
  longer gains a "detail withheld" line.
- **Native chat UI** (#6073, #6175, #6229). Token-bound `coven:ui` blocks render
  natively with their state kept through settlement, with readable fallback
  text, and the catalog gains layout and text entries.
- **Windows windows** (#6167). The main window opens centred and clamped to the
  usable monitor, the title bar follows the app theme, Quick Chat opens near the
  tray, and the tray icon stays legible.
- **Windows startup and updates** (#6159, #6183, #6181). Startup failures show a
  dialog and keep their diagnostics, Cave relaunches after a declined or failed
  update install, and the current and previous runtime generations are kept
  with process leases.
- **Local setup** (#6165, #6157, #6171, #6168, #6117). Setup uses the
  lightweight reviewed Coven CLI, tells an unverified install from an old one,
  recovers from a transient Node verification failure, reconciles daemon health
  when it finishes, and guides daemon failures into repeatable recovery.
- **Research** (#6145, #6151, #6202, #6212). Research styles load only with the
  enabled room, optional runtime failures are actionable, and automation
  consumers use typed Coven commands (Research host contract v2).
- **Settings** opens with the left siderail collapsed (#6084).

### Fixed
- **Shell:** widening past the mobile breakpoint with the right Chat panel open no
  longer crashes the shell (#6222).
- **iOS:** the transcript lands on the latest reply instead of scrolling back
  up (#6214), and trace titles stay off Live Activities (#6080).
- **Drafts and caches:** prompt enhancement keeps your draft when it fails
  (#6203). Revoked chat caches are invalidated and delayed updates are fenced
  (#6190), and cached chats stay quiet during refresh failures (#6028).
- **Projects:** a project registered through an alias keeps its identity when a
  chat resumes, and the remaining project-root comparisons use the on-disk path
  (#6219, #6233). File mentions resolve against the authorized runtime directory
  (#6133).
- **Data preservation:** unreadable or newer backup settings are preserved, with
  recovery guidance in Settings (#6174). Inbox data survives invalid or
  unreadable storage, and reminder work stays bounded during storage stalls
  (#6154, #6162). Memories keeps drafts, its graph controls stay reachable,
  and traversal recovers (#6146, #6134).
- **Errors:** access-group load failures show an error instead of empty data
  (#6161).
- **GitHub:** the Board inspector no longer shows duplicate attachments (#6131).
  The watcher stops polling after stalled reads and when subscriptions change
  (#6132, #6136), and daemon status polling resumes after stalled reads
  (#6123).
- **Branding:** Coven skills use OpenCoven branding in the Marketplace (#6030).

### Security
- npm and Rust dependency alerts are resolved (#6140). A release bundle whose
  Next is below the #5339 floor is refused, and rollback never names a target
  below it (#6051, #6079).

### Under the hood
- **macOS builds:** Next's TypeScript pass now runs before compiling (#6217).
  On the macos-15 runner it fell from 19.3 min to about 1.2 min.
- **Build traces:** traces no longer walk `node_modules`, the checkout or
  `.worktrees`, and CI gates that (#6085, #6091, #6097, #6100, #6102).
  Deterministic build-gate failures are no longer retried (#6089).
- **E2E:** tests run inside the Playwright image (#6192) against production
  fixtures (#6115).
- **Runtime tests:** forged decisions and stale or replayed approvals are pinned
  as never runtime authority (#6180, #6184), and the 10,000-event stream budget
  is enforced (#6138).

## [0.5.14] - 2026-10-15

> Discord presence recovers on its own, and Chat fits narrow windows.

Patch release on top of v0.5.13. Headline: the Discord Rich Presence card no
longer disappears for good after one slow call to Discord (#6021). As in
v0.5.13, **the Windows MSI is not Authenticode-signed in this cut**. Its
checksum and updater signature are separate from Windows code signing.

### Added
- **Send later** (#5948). Single-familiar chats on desktop and iOS can schedule
  a reply for a later date and time, then view or cancel it before delivery.
  Scheduled replies survive closing the chat and restarting Cave.
- **Chat runtimes from setup** (#5987, #5985). After local setup, Cave offers
  the Codex, Claude Code and Copilot CLI installers. Settings → General → Setup
  shows setup status, and Home starts cleanly with no familiars.
- **Usage-limit switch** (#5984). A harness quota notice is treated as an
  error, and Chat offers a one-turn switch to another model instead of retrying
  the exhausted one.
- **Per-chat connectors on the server** (#5989). GitHub and Asana connectors
  are scoped per chat, with connector status for the phone.

### Changed
- **Chat on narrow windows** (#5995, #6012, #6013, #6015, #6017, #6019). The
  open nav gives way to the Chat list when both don't fit. The transcript,
  title, runtime status chips, composer footer and reply author line stay
  inside a narrowed pane.
- **Run details** (#6032, #6037). The runtime and model chips under each reply
  fold into one muted Run details line that opens to show the full trail, in
  Chat and Quick Chat.
- **Sidebar sized to its content** (#6010): 188px by default, 220px at most.
- **Image generation defaults to GPT Image 2.5** (#6020).
- **Leaner startup** (#5996). Cave no longer warms every surface or preloads
  every route at launch; surfaces load when used.
- **Research is an optional package** (#6025). The Research desk, missions,
  ingestion and media workers now ship as the separately released
  `@opencoven/research` package, which Cave pins and verifies. Cave also runs
  with Research absent or disabled, and existing Research data keeps its
  formats.
- **Journal reflections** (#5853) run in the morning about yesterday, from
  fixed read-only commands, and the automation card is fixed.
- **Environment panel** (#5983) opens from the composer's branch chip.
- **Summoning circle** (#5976) collapses each choice to a summary once chosen.
- **Access panels** (#5990) share one ledger layout across client access,
  device access and access groups.

### Fixed
- **Discord Rich Presence** (#6022). A slow or unanswered Discord IPC call,
  such as after Discord restarts, stopped presence until Cave restarted, and
  Discord showed its own "CovenCave ?" entry instead. Cave now backs off and
  reconnects with a fresh connection.
- **Large attachments** (#5962). Chats accept up to 50 attachments, and six
  ordinary images no longer fail with "invalid json body".
- **iOS** (#5940, #5991). The phone reconnects when its network path needs a
  connection instead of reporting offline, and a sent message stays visible
  while its reply is pending.
- **Windows** (#5978, #5974). Windows wording and behaviour from first launch
  to first chat, and the project picker opens redirected Desktop and Documents
  folders.
- **Claude sign-in** (#5972). A rejected Claude Code OAuth token offers the
  sign-in repair instead of a generic run error.
- **Terminal** (#5975) starts without a separate echo diagnostic gate.
- **Home send** (#5994) waits for the familiar's project read before asking
  for a project.
- **Production builds** (#6031) no longer write Turbopack's 1.5 GB build
  cache, which stalled macOS builds for up to 44 minutes.
- **Maintenance.** Research host contracts are separated from the mission
  engine ahead of its extraction (#5998, #6003, #6004, #6006), and the
  packaged server's file budget is raised for the Research package's chunks
  (#6023).

## [0.5.13] - 2026-10-13

> Windows MSI builds return, and the chat layout is easier to read and control.

Patch release on top of v0.5.12. The Windows MSI publishing path again builds,
checks its component and size budget, uploads, and signs the updater artifact.
**The MSI is not Authenticode-signed in this cut.** Its checksum and updater
signature are separate from Windows code signing.

### Added
- **Thinking and Speed controls** (#5902, #5905). Home and Chat expose the
  controls supported by the selected runtime; Codex and Copilot forward the
  chosen reasoning effort on their direct transports.
- **iOS model choice.** Claude and Codex model lists are available on iOS, and
  the Chats title stays on one line at accessibility text sizes.
- **Activity-backed daily notes.** Daily notes derive from recorded activity.

### Changed
- **Chat reading layout.** The desktop chat uses one frosted surface, a compact
  composer and title row, clearer author boundaries, and more consistent
  context and activity summaries.
- **Research Desk and Studio.** Navigation and workflows have been polished;
  Familiar Settings and the reading pane also receive layout refinements.

### Fixed
- **Windows releases** (#5964, #5967, #5971). Partial release pages list only
  assets actually uploaded. A new complete release can use v0.5.7 as its
  rollback target without replaying intervening tags. MSI builds no longer
  depend on the unconfigured eSigner credentials.
- **Chat and integration recovery.** Codex chats keep their own model choice;
  reflection and journal generation are isolated; X publishing failures retain
  drafts; OAuth callbacks identify only listeners on the callback port.
- **Release and dependency maintenance.** CI recovery retries eligible PR
  runs, protocol assets are smaller, and Next.js moves from 16.3.6 to 16.3.8.

## [0.5.12] - 2026-10-09

> The Thread Signal card uses its whole width, and the chat composer splits Runtime and Model.

Patch release on top of v0.5.11. Headline: the in-chat Thread Signal card no
longer leaves most of its width empty when a report has no signals, its weights
read as percentages, and the "New response content" pill stops covering it.

### Added
- **Composer chips** (#5896, #5899). The combined "Runtime · Model" chip is now
  separate Runtime and Model chips, and Thinking and Speed chips appear when the
  selected model reports those controls. For Claude Code, Speed maps to the
  runtime's effort setting.

### Fixed
- **Thread Signal card** (#5898, #5900). A report with no signals puts the
  rationale beside the score tiles instead of leaving an empty column; with no
  tile selected the tiles span the card. Weights read "20% of score" and the
  formula "Confidence 35% + Tools 25% + Memory 20% + Files 20%". The transcript's
  "New response content" pill steps aside while a card is open.

## [0.5.11] - 2026-10-09

> A calmer left sidebar: one label column, a straight active marker, no redundant headings.

Patch release on top of v0.5.10. Headline: the left navigation sidebar is
cleaned up. Every label shares one column, the active row's marker no longer
bends around its corners, and the redundant "Navigation" heading and Rooms
count are gone. The iOS chat list also learns to show what each chat is doing.

### Added
- **iOS chat status** (#5850, #5852). Rows on the Chats home carry a status
  pill when there is something to say: Running, Blocked · credentials,
  Awaiting you · decision, Failed, or Ready to archive, each with a glyph and a
  word.

### Fixed
- **Left sidebar** (#5888, #5889). New chat, destinations and footer rows share
  one label column; the active marker is a short straight bar; section labels
  use the design language's 0.08em tracking; the "Navigation" heading is kept
  for screen readers but not drawn; Rooms no longer counts the rows beneath it;
  the footer shares the 32px row pitch under a divider that matches the rows;
  and Dashboard has its own icon instead of Canvas's.
- **iOS project filters** (#5877, #5886). The chat list's project filter and
  its accessibility menu offer only projects that have matching chats.
- **iOS transcript** (#5881, #5882). Short system notes render as compact
  notices, runs open a Run details view, and repeated steps fold together.

### Changed
- The iOS simulator script picks an available iPhone automatically when
  `SIMULATOR_NAME` is unset and prefers the simulator's UDID for `xcodebuild`.

## [0.5.10] - 2026-10-08

> Voice calls say "Thinking…" while your familiar works on its reply, instead of looking dead.

Patch release on top of v0.5.9. Headline: during a voice call with a
harness-backed familiar (ElevenLabs or the familiar brain), the call screen
read "Listening" for the whole time the familiar worked on its reply, which
can take 20 seconds or more, so calls looked dead and were hung up before the
reply arrived. The call now shows "Thinking…" until the familiar starts
speaking.

### Added
- **iOS composer menus** (#5846, #5875, #5876, #5878, #5879, #5880). Typing
  `/model ` or `/familiar ` opens an argument picker instead of dead-ending;
  `/skill` and `/prompt` are native pickers backed by the desktop's skills and
  prompts; and commands, arguments and mentions share one suggestion menu with
  hardware-keyboard navigation on iPad.
- **Event plane, still off by default** (#5838, #5844, #5855, #5860, #5863,
  #5866, #5868, #5872). Board and session invalidations publish after durable
  writes; daemon and familiar-roster watchers start only when
  `COVEN_CAVE_EVENT_PLANE_ENABLED=1`; web surfaces connect in shadow mode; the
  board can hand its refresh to the plane in primary mode; server and debug-pane
  diagnostics report the plane's counters; iOS gains the wire contract and a
  socket wired into the app model; and conformance tests and a request-count
  gate close out the plan. With the plane off, nothing connects and polling is
  unchanged.

### Fixed
- **Voice call status** (#5856, #5857). A brain turn in flight shows
  "Thinking…"; speech still shows "Replying…", and muted or non-live states
  keep their own labels.
- **iOS Chats** (#5849). At accessibility text sizes the project strip
  becomes one full-width menu instead of chips that fit one per screen.
- **Rituals → Needs you** (#5873, #5874). Session-finished notifications
  collapse into one "Finished · N" row with Dismiss all, so the items that ask
  for something are no longer buried.

### Changed
- The Coding Desk switch-announcement test reads live regions every 50 ms, so
  it no longer misses a message cleared after 250 ms (#5859, #5861).

## [0.5.9] - 2026-10-07

> Chats stop sending a model to a runtime that can't run it, and the Coding Desk handles very large change lists.

Patch release on top of v0.5.8. Headline: a chat whose saved model belongs to
a different provider than its runtime (for example a Claude model on a Codex
chat) is refused before any run starts, with a sentence naming both sides,
instead of failing seconds later as an opaque exit 1.

### Added
- **Event plane, off by default** (#5831, #5834). The protocol, broker,
  authenticated socket, and the demand-driven web client and React hook for
  the WebSocket event plane. Nothing connects unless
  `COVEN_CAVE_EVENT_PLANE_ENABLED=1` is set, and no component uses the hook
  yet, so polling is unchanged.

### Fixed
- **Model and runtime mismatch** (#5820, #5821). A provider-qualified model id
  that the chat's runtime cannot run is refused at the send boundary, and a
  stale client cannot resend it as a fresh pick.
- **Coding Desk** (#5807, #5826). A dropped terminal split takes focus, change
  lists stop at 5,000 files with totals and a truncation flag, and the chat
  rail joins the shared changes refresh.
- **iOS** (#5828, #5829). Projects at a drive root resolve their worktrees, and
  a call ended while recognition was still partial no longer keeps an empty
  chat bound to it.
- **Worktree retention** (#5818, #5819). The retention hook no longer pushes
  back merged PR branches that GitHub deleted on merge.

### Changed
- `sharp` 0.35.4 → 0.35.5 (#5825).
- The Glitter Crypt browser test no longer times out on layouts that pin every
  wisp out of sight (#5801, #5827).

## [0.5.8] - 2026-10-06

> Voice calls can use the microphone again on macOS: the released app keeps its microphone and camera entitlements.

Patch release on top of v0.5.7. Headline: the notarized macOS app lost the
`com.apple.security.device.audio-input` entitlement when the release script
re-signed it, so the hardened runtime denied the microphone without ever
showing a prompt and nothing in System Settings could allow it. Install this
version and the microphone prompt appears on the first call.

### Added
- **Chat siderail** shows runtime identity, live work state and PR context.
  Chat distinguishes the runtime-reported model from the requested one and
  orders reasoning summaries and tool activity with the prose.
- **Memories Library reader** uses the full pane, capped at `max-w-screen-2xl`,
  with a drag handle on the column edge to resize the reading width (#5769).
- **Memory exploration** (#5777) works in narrow panes; the Relations graph
  gains familiar filtering, labeled colors and explicit navigation controls.
- **iOS** filters chats by project in one tap (#5802) and gains a repeatable
  inline-image zoom performance driver (#5768).
- **Windows release** signs the MSI with the pinned SSL.com eSigner action and
  verifies the Authenticode signature before publishing (#5758).

### Fixed
- **macOS microphone** (#5822). The release script now seals the app with
  `src-tauri/Entitlements.plist` and stops before notarization when the sealed
  app is missing a declared entitlement. The camera entitlement from #5696 is
  restored by the same change.
- **Chat sign-in** (#5796). A failed Chat authentication no longer discards the
  message: a confirmed CLI sign-in failure offers an interactive Connect
  terminal, and a key-specific failure opens that familiar's Vault while Chat
  stays mounted for retry. The sign-in terminal replays its login command once
  per Retry and never on an automatic reconnect (#5800, #5813).
- **Chat turns** (#5773). A send to a chat with a live turn returns
  `409 chat_run_active` before attachments, queueing or transport startup, so a
  second harness cannot replace the first run's Stop. Reopening a chat reuses
  its recent model state instead of re-requesting it (#5750).
- **Activity** keeps cancelled tool calls visible and inspectable when a
  response is stopped (#5815), and retains Hermes tool results that arrive
  before their call is announced (#5811).
- **Coding Desk** keeps unsaved edits, saves to the right file and refuses
  stale overwrites (#5746), with the remaining findings from the fourth to
  seventh desk reviews fixed (#5751–#5806) and relayed Codex failures no
  longer described as silent (#5754).
- **Desktop reachability** on macOS is guarded by the compiled app identifier,
  so an alternate build no longer talks to the installed app's service.
- **Shell** saves the right Chat width after resizing and keeps its
  conversation and draft mounted while navigating elsewhere (#5742).
- **Reflection notes** classify a missing delivery receipt as incomplete rather
  than a blocker (#5744).

### Changed
- **Worktree curation** drops the 3-hour recency wait (#5810), binds retention
  proof to one exact remote tag (#5784), accepts committed `AUTO_MERGE` residue
  (#5789), corrects the retirement PR head search (#5793), and treats XcodeGen
  and iOS markdown bundle output as disposable (#5817).
- **Release acceptance** defers the `cli-*` steps (#5747) and drives Cave
  against the released Coven daemon in the automations canary (#5782).
- **Vault** documents the committed `vault.yaml` format and ignores `*.lock`
  files.
- Saved transcript history loading moves out of ChatView into a typed
  coordinator, with no change in behavior.

## [0.5.7] - 2026-10-02

> Cave stops starting a second Coven daemon, so harness sessions can sign in again.

Patch release on top of v0.5.6. Headline: when a launchd service owns the
Coven daemon, Cave hands every start and restart to it instead of racing it
for the daemon's lock. That race displaced the service and left harness
sessions unable to sign in.

### Fixed
- **Daemon auto-start** (#5734). On macOS, when a loaded launchd job runs
  `coven daemon serve` for Cave's own Coven home and socket, automatic
  recovery, onboarding and Start use `launchctl kickstart` instead of
  launching a daemon of Cave's own, and Restart uses `kickstart -k`. Restart
  also hands a displaced daemon back: it stops the daemon holding the lock,
  then restarts the service. Settings → Daemon says when the running daemon
  isn't the one the service runs. A daemon Cave does launch no longer
  inherits the app server's `PORT`, `HOSTNAME`, `NEXT_*` or package-manager
  lifecycle variables (a user's own exported `NPM_CONFIG_*` is kept).
- **Spawn environment** (#5736, #5738). The server's `NODE_ENV` no longer
  reaches the daemon, harnesses, onboarding probes, npm, SSH or user tools.
  Vault can no longer restore `NODE_ENV`, `INIT_CWD` or `PNPM_SCRIPT_SRC_DIR`
  into a harness. A harness shell no longer builds with the wrong React or
  installs without devDependencies.
- **Coding Desk review findings** (#5733, #5735, #5737).
  - A handed-off file no longer reopens on every re-render.
  - A focused terminal no longer traps the keyboard.
  - The viewer is readable in light mode.
  - The composer reports a stopped or failed reply honestly.
  - Failed change lists, file opens and panel actions say what failed and
    offer Retry where it helps.
  - Shortcuts that collided with the app's own keys move or start unbound:
    help starts unbound, and "Focus the follow-up prompt" moves to ⌘I.

### Changed
- iOS performance capture can measure cold launches (`--cold`), and the
  2026-10-01 device baseline is recorded (#5724). No app code changes.

## [0.5.6] - 2026-10-02

> Memories draws its graph again, and iOS shows familiar avatars over Tailscale.

Patch release on top of v0.5.5. Headline: the Memories Relations graph no
longer renders blank, the journal follows the familiar you are scoped to, and
iOS loads familiar avatars when connected over Tailscale.

### Fixed
- **Memories** (#5723). Relations no longer draws an empty canvas: the layout
  diverged around heavily linked tags and pushed every node off-screen. The
  journal lists only the scoped familiar's days, and Library opens research
  findings in a reader instead of an editor. Journaling now runs per familiar
  as a native Coven routine.
- **iOS familiar avatars over Tailscale** (#5715). Avatar requests to Cave now
  carry the access credential, which is sent only to Cave's own origin and
  never to another host. The credential is resolved once rather than for every
  chat row.
- **Coding Desk pass 2** (#5720). Open tabs, viewed files and an unsent draft
  survive switching sessions; the header and rail show one diffstat; the
  viewer header no longer clips; the terminal drawer can no longer cover the
  rail's controls in a short window; and the selected file keeps its highlight.

### Changed
- CI's end-to-end jobs install browsers in a bounded, retried, cached step, so
  a slow package mirror no longer cancels them (#5728). Worktree cleanup treats
  `next-env.d.ts` and `tsconfig.tsbuildinfo` as disposable output (#5727).
- Documentation: the Threads adapter header names the daemon as the default
  (#5725), and the license lines in PROVENANCE, PATENTS and CONTRIBUTING are
  corrected (#5719).

## [0.5.5] - 2026-10-01

> The Coding Desk grows tabs, and the Linux AppImage runs on current Arch.

Patch release on top of v0.5.4. Headline: the Coding Desk keeps every opened
file in tabs and gains a context-aware follow-up dock, and the Linux AppImage
no longer fails to start on current Arch.

### Security
- Next.js 16.3.3 → 16.3.6 (#5712). 16.3.6 fixes GHSA-vcvr-r3jv-pc5j, a
  critical remote code execution in `next/og`'s `ImageResponse`. Coven Cave
  does not use `ImageResponse`, so it was not exposed, but the patch is
  applied. 16.3.4–16.3.5 are bug-fix backports.

### Added
- **Coding Desk overhaul** (#5707). The desk fills its window. A row of
  readable chips shows activity, branch, PR state, diffstat, review progress and
  age. Opened files stay in tabs (Alt+↓ / Alt+↑ cycle them). The follow-up dock
  can attach the open file to your ask. The terminal drawer is resizable and
  remembers its height. **Next unviewed** steps through the files left to
  review.

### Fixed
- **Linux AppImage on current Arch** (#5711, from #5698 by @nilhemdot). The
  AppImage no longer bundles its own `libsystemd` and `libwayland`. Those
  copies stopped it from loading on current Arch and crashed the web view on
  launch; it now uses the system's.
- `pnpm build` always builds for production, so building from a shell that
  inherited `NODE_ENV=development` (any Cave agent or terminal session) no
  longer fails on `/_global-error` (#5710).
- iOS: hidden Settings no longer sits on top of Chats, where taps and VoiceOver
  could reach its rows (#5709).

### Changed
- iOS 26: the chat header matches native toolbars. Back and navigation share
  one glass capsule, Call is a tinted primary action, and the title gets more
  room (#5713). iOS 18–25 keep today's header.

## [0.5.4] - 2026-09-29

> Chats open instantly, and reflections get their own shelf.

Patch release on top of v0.5.3. Headline: opening, reopening and switching
chats no longer waits on the network, and a familiar's "Thread you just
completed" reflections move out of the live chat list into their own collapsed
section on desktop and iOS.

### Added
- **Reflections section** (#5677, #5694). A familiar's post-thread reflection
  runs sit in a collapsed Reflections section below the live chats, on desktop
  and iOS, instead of crowding them.
- Thumbs votes on replies count as familiar outcomes, with an optional one-tap
  reason (#5678). The analytics page shows the familiar outcome numbers.

### Fixed
- **Chats open instantly** (#5699). A chat reopened after 45 seconds paints its
  kept copy at once instead of waiting on the server; the top chats in the rail
  are loaded ahead while idle; and the composer no longer re-scans the whole
  transcript for secrets on every render and keystroke.
- A dropped connection or a server restart no longer shows "Couldn't load chat
  history": the transcript request retries once before reporting an error
  (#5699).
- Switching familiars or projects in the chat rail paints at once instead of
  blanking while projects and chats reload (#5677).
- Familiar self-reports keep their source thread, so a Thread Signal's Fix
  button opens the right project (#5666).
- iOS: the chat transcript no longer goes blank after the latest message
  shrinks (#5673), and chat headers align under the status bar (#5689).
- Tools launched from a Coven Cave shell can prompt for camera access.

### Changed
- The sessions list drops a chat's settled backing sessions: about 40% less
  data on every refresh with no change to the chats shown (#5706).
- The board list leaves out Enhance proposal history, which made up 5 MB of
  one real board's 5.6 MB response, and Schedules fetches every last-run badge
  in one request.
- iOS performance capture ends the destination span at the tick after its
  commit (#5692).

## [0.5.3] - 2026-09-28

> Every task Enhance reviews now says why it is where it is.

Patch release on top of v0.5.2. Headline: when a familiar reviews a task and
keeps it where it is, its reason is now recorded instead of discarded.

### Fixed
- **Enhance keeps the familiar's review reason** (#5685). The Board recorded a
  task's reason only when its lifecycle changed, so a familiar's explanation
  for keeping a task open was dropped. Most open tasks showed no reason. Enhance
  reviews now record the reason even when the task stays put. Every other write
  still records a reason only for a lifecycle change.
- An older shared request can no longer overwrite a forced refresh.

### Changed
- Familiar outcomes are measured against the familiar's self-reported
  confidence (#5676).
- Settings stays mounted after its first visit (#5681).
- Rendered avatar thumbnails survive server restarts, and the Grimoire graph is
  reused while its corpus is unchanged.

## [0.5.2] - 2026-09-28

> Enhance lets each familiar decide when a task is done.

Patch release on top of v0.5.1. Headline: Enhance no longer marks a task
complete just because a linked PR merged. That rule closed tasks on PRs linked
only for context, including one that removed the feature the task asked for.

### Fixed
- **The familiar decides completion; GitHub state is evidence** (#5670).
  Enhance completed a task whenever any linked PR merged or any linked issue
  closed, overriding the familiar. An audit of the 41 tasks it closed found 13
  wrong and 5 only partly done. Now the familiar's own verdict decides. Its
  prompt lists each linked issue and PR with its state and close reason, and
  says a merge completes a task only if it delivered that task's outcome.

### Changed
- Voice calls are fullscreen, with faster speech and voice switching.
- The project folder picker's layout and selection are clearer (#5664).
- Switching familiars is cheaper. Each familiar's chat list filters one
  shared list, composer and launcher data survive remounts, and the usage
  meter fetches once per switch.
- Next's all-route preload waits until after the app launches.

## [0.5.1] - 2026-09-28

> Enhance reviews every task on the Board, from the desktop or your phone.

Patch release on top of v0.5.0. Headline: Enhance now sweeps every open task
through its assigned familiar, which updates or closes it with the evidence it
found, and the iOS app can run it from the Tasks screen. Opening chats is much
faster.

### Added
- **Enhance tasks on iOS** (#5653). Tasks → View options → **Enhance tasks**
  runs the same sweep as the desktop. Progress shows in the Tasks title, and a
  closing toast accounts for every task. The sweep streams on the long-lived
  connection, so it isn't cut off at the 5-minute request limit.
- Claude Opus 5.5 is available as a model, and the Opus alias no longer
  mislabels it.

### Changed
- **Enhance reviews every open task** (#5631). A single run covers the whole
  Board, not just the selected familiar's tasks. Each task is reviewed by its
  own assigned familiar, and up to three familiars work side by side.
  Unassigned tasks are reported rather than silently dropped. The familiar is
  told to close delivered work, cancel obsolete work, or set the status to
  where the work really stands, with a reason each time. The closing toast
  counts updated, closed, unassigned, skipped, and not reached.
- **GitHub state decides completed vs cancelled** (#5636, #5648). A merged PR,
  or an issue closed as completed, completes the task. A PR closed without
  merging, or an issue closed as not planned or as a duplicate, cancels the
  task, provided nothing linked landed and nothing linked is still open.
- Chat opens are much cheaper. An unchanged chat or chat list answers with a
  304. Pasted and agent-attached images move out of the transcript. Tool
  outputs load on demand. GitHub card, checks, and review-thread lookups are
  shared and briefly cached. Git enrichment and conversation summaries persist
  across restarts. Login-shell PATH discovery is warmed at start and no longer
  blocks the server (#5623).
- The phone composer rests at its input, slims to two lines while engaged, and
  never collapses while in use. The phone chat chrome folds away so the
  transcript gets the height.
- The Queue and Work tabs are rebuilt on GitHub Issues (#5578). "Sessions" is
  renamed "Chats" in the chat rail and list.
- The catalog fonts are vendored in every subset, so builds never fetch Google
  Fonts.
- Remote clients receive compressed API JSON.

### Fixed
- **Enhance wrote nothing** (#5631). The stream reader parsed the system-init
  frame instead of the familiar's answer, so every run saved the card
  unchanged and still reported it as done. A familiar's cancel was always
  rejected. A rejected dependency suggestion discarded the rest of the review.
  Legacy cards without notes crashed the run.
- Opening a chat no longer flashes offline, hangs on a fetch, or shows chats
  that were deleted. A failed or degraded chat-list load no longer wipes panes
  and deep links.
- The daemon-unreachable message is plain and shows once. When chats or
  reminders fail to load, the app now says so.
- Keyboard focus stays inside the first-project gate and dialogs, and lands in
  Tasks after "Open Tasks".
- On iOS you can archive from the phone and filter chats by familiar, and
  thread reviews are filed away.

### Removed
- The Watchtower room.
- Beads data, tooling, and the Beads-backed worktree lifecycle (#5573, #5574).

## [0.5.0] - 2026-09-22

> The Needs-you inbox, and a pass that removes what the app could not back.

A minor release, not a patch: three surfaces are gone and the desktop menu
bar's running-activity popover is replaced. The Needs-you inbox merged minutes
after v0.4.2 was published and missed that cut — it has been on `main`,
unreleased, since 2026-09-14.

### Added
- **Client v1 release gates** (#4781). Release and candidate validation now
  verify the committed Client v1 contract fixture against source and run the
  Client v1 release smoke against the freshly built server before any
  installer or updater manifest is produced. `docs/client-v1-release.md`
  documents the compatibility metadata a release advertises and what those
  gates prove.
- **The Needs-you inbox** (#5411). Replaces the running-activity popover in the
  desktop menu bar. It drops `running` entirely and shows only what cannot
  advance without you, ordered oldest-wait-first. Rows compose through the same
  `sessionLifecycle()` the rail uses, so the inbox and the rail cannot disagree
  about a session's state. The badge counts actionable work only and is absent
  at zero. The panel is opaque and loads on demand — built eagerly it cost
  6.1 KB of first-load CSS on a 945 KB budget, which is markup nobody sees
  until they click the bell.

### Changed
- Theme changes apply together without briefly animating through mixed colors
  (#5456).
- Background surface preloading pauses when data saver is enabled or a 2G
  connection is reported, and resumes when the connection recovers (#5456).
- Settings loads its sections on demand, and the summary and controls now read
  one source instead of two (#5421, #5424).
- The Dashboard's loading path is simpler and its attention states stay
  truthful while data is in flight (#5433).
- Canonical memory moves out of the Cave to the dedicated memory app
  (#5418, #5419).

### Removed
- Review Desk and generic Comms Operations (#5415). The live X publishing panel
  is unaffected; X Comms remains.
- The empty Marketplace Skills preview (#5426).
- Settings controls that were present but did nothing (#5421).

### Fixed
- Search clears outdated results as you type, reports failed searches with a
  retry action, and avoids a redundant chat search for structured queries
  (#5456).
- Dashboard refresh failures preserve the last loaded counts, identify partial
  data, and offer retry without waiting for slow sibling requests (#5456).
- Core workspace polling waits for a pending refresh before starting another
  from its timer or a window-focus event (#5456).
- Sessions grouping labels are fully readable again (#5437).
- The command palette stops its conversation search when dismissed, instead of
  leaving it running (#5428).
- The process intent bakery gains Lamport's choosing phase, closing a lock race
  (#5443).
- `ci:recovery` warns on a stale branch rather than failing, and fails only on
  a real fault (#5416).

### Internal
- Beads is retired from development tracking in favor of GitHub Issues and the
  Cave Project (#5399).
- Signed registry guard validation is consolidated (#5444); the theme
  initializer carries a note against a plausible but wrong "fix" (#5441); the
  markdown reader is named for what it is (#5418).
- The 200-session list's rendering behavior is verified and the implementation
  ledger now distinguishes browser render skipping from DOM windowing (#5435).


## [0.4.2] - 2026-09-14

> X Comms, and the iOS conversations rework — everything since v0.4.1.

The three version numbers between this release and v0.4.1 were stamped and
tagged but never published: v0.4.2 and v0.4.3 had their release runs cancelled,
and a later attempt failed its authorization gate. Their work was never
withdrawn — it stayed on `main` and ships here, under the next number after the
last release anyone actually received. `scripts/check-version-continuity.mjs`
now refuses a stamp that skips a published version, so the gap cannot silently
reopen.

### Added
- **X Comms room.** A console for the one decision X publishing turns on: a
  person releasing a single write, once, at a slot they chose. A work queue
  grouped by what each draft needs, a composer for posts, threads, replies,
  quotes, DMs and long-form Articles, a six-state approval card, a slot picker
  drawn from follower activity, and an agenda of what is queued.

  **It is demo-backed and says so.** Its drafts are seeded fixtures, and
  Approve moves a local record and schedules a slot no dispatcher reads —
  nothing reaches X. A banner above the room states this, and the live publish
  path remains the X panel inside Comms Operations. The room appears only for a
  familiar you have granted the X publish capability.

### Changed
- Replace native iOS workspace navigation with Conversations and Settings,
  chat search, and familiar selection inside each conversation (#5379).
- Remove Tasks, Reminders, and global project navigation from the native app,
  including their widget and shortcut entrypoints. Project access remains an
  explicit conversation-level binding.
- Preserve cached history, conversation drafts and attachments, and per-thread
  read state across navigation and reconnects.
- Desktop now persists tailnet device approvals it manages.
- Native chat lands on the latest message instead of a blank scroll position.
- Session rail corners are symmetric again.
- Deliver visual comparisons without depending on session-owned servers.
- Update Next.js, Sharp, and Vitest patch dependencies.

### Fixed
- Preserve a protected read-only Windows `OWNER RIGHTS` ACL entry when validating
  client v1 discovery paths, while continuing to refuse any such entry that can
  write data, delete content, or rewrite ownership or permissions.
- Reduce ordinary iOS chat renderer startup JavaScript from 3.6 MB to about
  160 KB by loading the bundled diagram engine only for completed diagrams
  (#5350). This is a payload reduction, not a measured device-latency percentage.
- Release detached iOS message renderers and ignore callbacks after teardown
  while preserving streamed-response recovery (#5324).
- Recheck exact conversation access before sends, retries, and queued replay;
  stop active voice when that authority is revoked, without auto-restarting it.
- Keep cached conversations readable when live catalogs are unavailable.
- Accept bounded App Store Connect key identifiers without assuming a fixed
  ten-character length in the read-only TestFlight availability receipt.
- Restore reliable chat prompt enhancement and make protocol conformance probes
  portable across supported platforms.
- Bounded discovery readiness failures are classified rather than swallowed (#5377).
- Client v1 keeps SDK v0.0.1 compatibility (#5376).
- iOS accepts an empty optional TestFlight inverse linkage, and binds TestFlight
  beta details through build linkage.

### Included source updates
- Improve desktop Home and chat entry flows, title visibility, automatic
  conversation naming, and Markdown attachment reading.
- Separate Flow execution conversations from ordinary Chat and retain research,
  image, and human-answer commands during chat enhancement.
- Strengthen cross-thread continuity, standard-user discovery, research run
  projections, and isolated workflow/runtime fixtures.

## [0.4.1] - 2026-09-09

> Makes assistant responses easier to read in native iOS chat.

Patch release on top of v0.4.0, carrying the iOS assistant response formatting repair.

### Fixed
- Normalize assistant protocol markers and citations before native rendering.
- Preserve Markdown code examples and improve inline-code wrapping.
- Bound automatic link previews and hide empty control-only message bubbles.

### Changed
- Advance desktop and iOS release metadata to 0.4.1 and refresh the TestFlight build number.
- Remove the temporary August worktree recovery notice from the tracked tree.

## [0.4.0] - 2026-09-05

> Starts the v0.4 release line from the fully validated v0.3.13 payload,
> preserving GPT-6 Astra and the complete cross-platform release baseline.

Minor release on top of v0.3.13. This stamp intentionally carries the
validated v0.3.13 application payload forward without additional functional
commits, establishing v0.4.0 as the baseline for the next minor series.

### Changes
- Advance the desktop, daemon, and iOS marketing version to v0.4.0.
- Refresh the iOS App Store build number for a new TestFlight upload.
- Preserve the validated v0.3.13 feature set, including Claude Fable 5.1 and
  GPT-6 Astra, unchanged.

## [0.3.13] - 2026-09-01

> Makes native iOS chat recovery more durable, introduces a review-first
> Coding Desk, adds generated model catalogs with Claude Fable 5.1 and GPT-6
> Astra, and strengthens automation supervision, Research, mobile handoff, and
> release reliability.

Patch release on top of v0.3.12. Native iOS now retries safe mutations
idempotently, preserves authoritative task chat during navigation hydration,
reconciles archived and pinned state from the server, and carries improved
group-message recovery plus WebRTC symbol coverage. The release also adds the
canonical Research run gateway, a fail-closed GitHub repository review queue,
and workspace-scoped automation supervision with an explicit execution graph.
Focused reliability fixes span mobile handoff, Chat, the sidecar, CI, and
authenticated clients. Post-candidate work also adds familiar contract
analytics, commit-pinned Research resources, safer findings parsing, and
stable Windows candidate validation.

### Changes
- fix(release): stabilize Windows candidate validation (#5306)
- Add Fable 5.1, GPT-6 Astra, and generated model catalogs (#5304)
- docs(ios): ratify project workspace direction
- Fix active chat archive and iPhone navigation
- docs(plans): reconcile live program status
- Prevent exponential findings prefix parsing
- feat(client-v1): serve familiar contract and analytics (#5288)
- Add commit-pinned GitHub Research resource viewer
- Delete the orphaned initiator chip; correct the CodeQL note
- Drop the session initiator chip from chat rows
- Bank four stale design-token ratchet baselines
- Chat session header and list row: one status, one truth
- feat(code): add review-first Coding Desk (#5276)
- docs(roadmaps): reconcile Automations v1 tracker mapping to terminal state (#5278)
- chore: seed the Automations v1 execution graph (#5277)
- Update interactions.jsonl
- Keep composer Tools opaque on hover
- Update interactions.jsonl
- Remove duplicate desktop familiar selector
- Fix duplicate chat run-rail keys
- Update interactions.jsonl
- fix(mobile): arbitrate Tailscale Serve ownership (#5270)
- feat(research): add canonical run gateway (#5254)
- Fix nested AvatarLightbox modal ownership (#5269)
- Add OpenClaw-only release recovery override
- Keep AvatarLightbox open inside a Popover (#5267)
- Retry Tailscale CLI probe once on timeout in mobile handoff (#5266)
- Remove band-shed tests pinning CSS already dead before 641ccac12 (#5268)
- Add familiar presence design spec
- Compact home dashboard and composer
- Sanitize squash attribution metadata
- feat(avatars): extend lightbox peek to more familiar avatar surfaces (#5262)
- Update interactions.jsonl
- Clarify Research Desk topic decisions
- fix(research): bound stored paper metadata and gate zoom on ready state (#5259)
- fix(research): gate iteration limit on computed number, not array length (cave-oct20)
- Polish chat response actions (#5214)
- docs: operationalize Coven Automations v1 roadmap and Beads rollout (#5219)
- feat(auto): supervise missions at workspace scope (#5227)
- fix(podcast): scan dense lead takeaways (#5249)
- fix(vault): smooth the secret visibility transition (#5257)
- Retire dead ChatProjectSidebar and its coverage (#5213)
- feat(chat): negotiate OpenClaw tool activity per conversation and persist projected events (#5216)
- docs(program): refresh Chat v1 P2 canonical-read conformance record (#5242)
- feat(automations): human oversight projection slice — daemon run-state projection with honest staleness semantics (#5239)
- docs(research): refresh the X API status record against main (#5241)
- docs(program): refresh Chat v1 Phase 7 rollout status record (#5243)
- docs(program): refresh Chat v1 P2 shell record after upstream landing (#5240)
- docs(chat-v1): refresh SDK Coven IPC status record for issue #4780 (#5244)
- docs(program): refresh Chat v1 Phase 1 program status record (second pass) (#5245)
- fix(build): ignore semantic index runtime paths (#5253)
- fix(projects): guide Canvas roots before selection (cave-cu0x) (#5255)
- fix(research): align input character limits (#5246)
- fix(ui): keep overflow submenus open on click (#5247)
- fix(research): classify local daemon update gaps (#5248)
- fix(worktrees): launch bd safely on Windows (#5250)
- fix(sidecar): bound startup and diagnostic reads (#5238)
- fix(server): log startup heap ceiling (#5229)
- fix(design): retire safe undefined token references (#5237)
- docs: reconcile fixed port behavior (#5228)
- test(rust): run doctests in CI (#5226)
- test(release): pin checksums build dependency edge (#5223)
- fix(dev-app): diagnose owned server OOM exits (#5224)
- fix(paths): reject remote Windows Coven homes (#5225)
- feat(research): reduce canonical run events safely (#5222)
- feat(github): support in-place review thread replies (#5218)
- feat(chat): make the run rail the automatic right-side instrument (cave-5m5hv) (#5215)
- fix(ios): preserve authoritative task chat during navigation hydration (#5221)
- Bake absolute node path into the beads-jsonl merge driver (#5212)
- Upstream CompleteDotTech main changes (#5211)
- chore(chat): drop redundant project/branch/model chips from session context row (#5208)
- WIP: same-thread blocker admission (#5207)
- fix(shell): label expanded sidebar (#5205)
- Accept an agent-written envelope around sources.json (#5161)
- Strip the chat header to a title and its verbs (#5128)
- fix(familiars): re-render the glyph grid when the lazy catalog lands (#5200)
- docs: record daemon fault-injection CI coverage decision (#5199)
- fix(mobile): reject non-HTTPS Serve handoffs (#5203)
- fix(chat): keep skill paste handoff responsive (#5202)
- fix(familiars): route studio destinations correctly (#5204)
- fix(settings): hide macOS-only reachability card on Windows (squash)
- Update interactions.jsonl
- fix(settings): prefer installed Coven version on Windows (#5189)
- Redesign the Research Reader around Evidence Edge (#5193)
- fix(ci): bound daemon-less E2E memory (cave-dejw3) (#5195)
- test: stabilize semantic cleanup and Grimoire E2E (#5187)
- fix(ci): serialize main validation runs (cave-wi81e) (#5185)
- Move shared familiar selector above Home and Chat tabs (cave-3pnnq) (#5145)
- fix(ci): refuse a green Frontend build built on carried-forward upstream evidence (cave-38aud) (#5097)
- test(mobile): wait for composer dock to settle before measuring geometry (cave-vkb2d) (#5108)
- feat(research): browser-capable resource preview modal (cave-m13fh) (#5158)
- Bead: cave-21rp — Show actual running activity from the top bar (#5160)
- Inset sidepanel layout around main content (cave-x1hk6) (#5171)
- fix(client-v1): raise conformance build heap (#5182)
- fix(client-v1): stabilize conformance packaging (#5181)
- test(client-v1): add packaged compatibility controls (#5179)
- Update interactions.jsonl
- feat(projects): surface workspace-root guidance across project entry points (cave-cu0x) (#5167)
- fix(ios): idempotent mutation retries and retry toast (cave-ioswipe.1) (#5178)
- fix(attention): guard clear/projection paths against sessions lacking attention (cave-zdbij) (#5175)
- feat(search): context scopes, URL sharing, relocation, and performance/a11y verification (cave-ychtl.6, cave-ychtl.7) (#5141)
- feat(chat): persist research run id on /research chat turns (cave-8o5s7.2) (#5176)
- Research Desk: GitHub repository viewer (#5173)
- feat(avatars): wire project + human avatars onto the shared lightbox (cave-ocy8) (#5114)
- docs: demand-driven WebSocket event plane plan (cave-qjvbb.1) (#5148)
- feat(research): Local Context Packs — Unit 1 seal/reopen/delete (cave-6sles.10) (#5140)
- feat(chat): restore organization level in group-by-project mode (cave-1vpy) (#5169)
- fix(ios): restore vendored WebRTC dSYM symbolication coverage (cave-ea6dw) (#5164)
- test(chat): pin composer send-state grammar (cave-9v9jr) (#5137)
- feat(automations): route the Codex-automations facade through Coven routines (cave-4990) (#5117)
- fix(cave-lzl2e): guard the browser preview pane sliver fix (#5172)
- Parameterize Beautiful UI ApprovalCard for permission prompts (#5142)
- fix(onboarding): require @opencoven/cli 0.4.0 for supervised research (cave-kvgtd) (#5152)
- feat(ios): reconcile server archived/pinned onto local thread flags (cave-sve2a) (#5131)
- feat(passkey): verify WebAuthn attestation statements (cave-01v4u) (#5168)
- fix(chat): mint new-conversation origins server-side (cave-cst0g) (#5135)
- Split /auto blocked into needs-approval vs cannot-proceed (cave-l9hsu) (#5147)
- feat(board): gate dependency and next-step suggestions in the Enhance route (cave-bmcoe) (#5165)
- fix(usage): emit token usage and cost from the codex/opencode harness adapters (cave-0osmn) (#5162)
- feat: move archive visibility into Sessions and segment grouping (cave-zdbij) (#5124)
- perf(copilot): memoize bundled plugin startup dirs across turns (cave-wks6) (#5157)
- ci: fail PR jobs on a stale merge-tree checkout (cave-d9xfq) (#5153)
- feat(group-chat): add shared conversation topic and goal (cave-o1za) (#5159)
- fix(a11y): make full-bleed right-chat drawer close reachable (cave-4snk9) (#5138)
- feat(chat): fade the first visible turns below the earlier-turns fold (cave-4akqc) (#5134)
- Add questions variant to the inline approve marker (ApprovalCard) (#5143)
- feat(search): complete the coordinator contract — cursors, abort/timeout, warming, safe diagnostics (cave-ychtl.4) (#5139)
- Tighten the Rituals Day view: one date, one runs summary, readable projections (#5133)
- feat(ios): reconcile server archive/pin flags back onto threads on load (cave-ioswipe.6) (#5136)
- docs(cave-wc0j7): audit Coven Grimoire.dc.html frame conformance (#5151)
- docs(search): re-scope global intelligent search and structured filtering plan (cave-ychtl) (#5150)
- fix(cave-eg1ag): patrol surfaces worktree lock reasons alongside live verdicts (#5146)
- fix(desktop): keep Cave runtime alive until the last main window closes (cave-4hhna) (#5144)
- feat(familiars): wire growth hints to their verbs (cave-mo4q) (#5132)
- fix(ios): give refused and partial group message deletes a recovery path (cave-7nrp9) (#5116)
- skills: daytona (cont)
- docs(worktrees): design bounded retirement for clean landed work (cave-jcdgb) (#5122)
- Broadcast one message into many selected chats (#5130)
- Vendor the Daytona plugin, regenerate the logo audit, and plate grid tiles (#5129)
- fix(shell): single writer for navOpen; spec awaits settled state (cave-az3ha) (#5126)
- feat: validate attached source URLs client-side in the evidence ledger (cave-k4kp) (#5125)
- docs: add release-candidate CI implementation plan (cave-7kix8.8) (#5123)
- fix(ios): never re-adopt a group reply the thread already owns (cave-bm3qq) (#5121)
- feat: revive the client-v1 proxy bearer-presentation gate (cave-q5mwb) (#5119)
- fix(ci-recovery): treat concurrency-blocked pending runs as recoverable (cave-q7spw) (#5118)
- fix(inbox): surface agent inbox item when a session finishes unwatched (cave-fgey) (#5115)
- fix(client-v1): surface the client-v1-disabled and waiver states in Settings (cave-6rwq0) (#5109)
- fix(release): stop OpenClaw registry from blocking Cave releases (#5127)
- docs(cave-ui5z): re-run conformance counts after P1.5 fixes (#5120)
- fix(scope): roll up per-root read/write access level in the permissions UI (cave-fydri) (#5112)


## [0.3.12] - 2026-08-27

> Streamlines iOS navigation, adds packaged mobile recovery, and strengthens
> local Research, authenticated clients, and everyday workspace reliability.

Patch release on top of v0.3.11. Native iOS now keeps Chats and Tasks focused
as primary destinations while grouping project and familiar context beneath
them. Cave also gains packaged mobile transport recovery, local Research
resource contracts, stronger authenticated-client authority, and a collection
of focused Chat, Code, Calendar, and maintenance fixes.

### Changes
- Simplify the iOS navigation drawer (#5058)
- Plan the simplified Canvas GitHub import modal (#5057)
- Clarify Beads skill trigger boundary (#5030)
- Stop GitHubActionPopover positioning itself inside a Popover (#5047)
- Define local Research resource contracts (#5054)
- Retry blank failed Copilot resumes (#5052)
- Add packaged Cave mobile transport recovery
- Define the Cave mobile recovery contract
- Match OpenClaw profiles to real Gateway discovery (#5050)
- Remove stale hydration test helper (#5049)
- Portal the Code Desk action popovers so the drawer cannot clip them (cave-cadp4) (#5046)
- Bind authenticated client requests to Cave authority (#5044)
- Say which calendar cells are short when a projection is truncated (cave-fdcd4) (#5043)
- Scope --allow-cooldown-override to named units (#5041)
- Add a focus-first Research PDF reader (#5039)
- Credit worktree-retention tags by OID rather than only local tag name (#5040)
- Adopt the shared surface toolbar
- Keep X hydration cache fixtures fresh (cave-290os)
- Restore focused sidebar contracts
- Correct the port-claim occupant docs and harden the two contracts that pin them (#4980)

## [0.3.11] - 2026-08-25

> Makes iOS pairing land on the requested chat reliably, adds richer Familiar
> insight, and sharpens everyday Chat, Research, Rituals, and Calendar flows.

Patch release on top of v0.3.10. Native iOS now preserves invite destinations
through approval, pairing, discovery relocation, and delayed reconnects, while
Familiar profiles gain a comprehensive overview and truthful analytics.
Shared surfaces add calendar-backed cron visibility, live run feedback,
stronger research recommendations, compact chat chrome, and hardened release
and recovery gates.

### Changes
- Refuse to report a worktree creation whose unit is not present (#5036)
- Route paired iOS invites to requested chats (#5035)
- Project cron runs into Day, Week and Month calendar views (cave-aa10e) (#5034)
- Show the run you just started (#5031)
- Scale Research resources and ground topic suggestions (#5032)
- Tell the cron detail pane when the cron next runs (#5029)
- Compact Chat workspace chrome (#5028)
- Put the crons on the calendar (#5027)
- Show the cron dialog what it will actually do (#5026)
- Make the first magnification step a nudge, not a jump (#5025)
- Keep Research runnable without Codex launch policy (#5024)
- Require the signed OpenClaw release contract (#5015)
- Make project identity host and worktree aware (#5017)
- Use dropdowns for podcast voices (#5023)
- Let an operator discharge the retirement cooldown, on the record (#5022)
- Say what the last run did, and stay legible while hovered (#5020)
- Match Research Desk to familiar model defaults (#5021)
- Rebuild the Rituals Crons tab from the design handoff (#5019)
- Modernize branded destination cards (#5018)
- iOS: add truthful Familiar analytics digest (#5004)
- Refine chat continuation controls (#5013)
- fix(gate): report a coven spawn that never ran as a timeout, not a bad version (#5014)
- Reconcile X publish surface with its design spec (cave-uajyn) (#4988)
- perf(chat): share large-list project grouping (#5012)
- fix(ci): skip desktop publishing for iOS releases (#5011)
- fix(rituals): compress calendar chrome (#4998)
- fix(ios): restore deterministic XCTest gate (#5010)
- iOS: build Familiar Overview command center (#5005)
- ci: shard final release E2E validation (#5009)
- Refine the command palette into a sleek search surface (#4995)
- fix: make Client v1 fixture cursors canonical
- ci: isolate PR and release E2E servers (#5008)
- feat(ios): build comprehensive Familiar profile (#5003)
- feat(projects): finish AI-generated project icons

## [0.3.10] - 2026-08-24

> Modernizes native iOS chat and project controls, adds familiar avatar
> editing and Auto mode, and turns the XCTest suite into a real release gate.

Patch release on top of v0.3.9. The native app gains a full-width project
selector, focused runtime and model controls, editable familiar avatars,
stronger reconnection behavior, and repaired project-context tests. The shared
experience also includes a calmer composer, unified response status, faster
chat rendering, OpenCoven UI alignment, and GitHub-connected Canvas sketches.

### Changes
- Run iOS XCTests in CI instead of only compiling them
- feat(canvas): connect sketches to GitHub projects (#4963)
- feat(ui): align Cave with OpenCoven reference (#4960)
- fix(chat): unify familiar response status (#4961)
- Polish the chat composer (#4959)
- fix(ios): repair 12 XCTest failures the suite's first run exposed (cave-vz17i) (#4958)
- feat(desktop): make main-window identity multi-window-safe (#4956)
- perf(chat): reduce list and transcript latency (#4957)
- fix(desktop): stop a failed startup holding the port claim across its dialog (#4953)
- test(research): pin the cache-expiry semantics X hydration depends on (cave-gbqwe) (#4954)
- feat(chat): add mobile Auto mode control (#4955)
- fix(cave-wh97u): gate the frozen-write / live-read test time-bomb class (#4943)
- fix(settings): harden Client access reconciliation (#4889)
- Add routing decision workflow schema (#4915)
- Verify the Chat v1 Phase 2 canonical reads gate (cave-ma00l) (#4951)
- fix(desktop): align offline cache validation with native limits (#4919)
- Polish native iOS project and chat controls (#4930)
- Verify the Chat v1 Phase 1 discovery and pairing gate (cave-ob9ue) (#4950)
- fix(board): preserve the blocker pin through deletion repair (#4949)
- Keep Thread Signal details out of transcript flow (#4884)
- Stabilize cold E2E surface coverage (#4923)
- Restore fully hidden desktop sidebar (#4936)
- fix(desktop): repair background reachability updates (#4947)
- feat(research): add durable ResearchRun surfaces (#4872)
- fix(ci): synchronize code rail readiness (#4938)
- feat(code): Work scheduler from the Cody Code Reading v2 handoff (cave-7c329) (#4940)
- feat(ios): Familiar hub shell and dashboard refresh store (cave-9rwd.2) (#4946)
- Give a research run one origin across chat and the Research Desk (cave-8o5s7) (#4916)
- Render markdown live in the chat composer (cave-7ncq) (#4937)
- Resolve Coven under the search-path key Windows actually uses (cave-6bb4m) (#4934)
- fix(cave-6r4t4): give the worktree patrol a real process-cwd probe on Windows (#4922)
- Surface in-flight /auto missions outside their own chat (cave-7gryo) (#4939)
- feat(api): versioned Familiar dashboard read contract (cave-jsnfl) (#4944)
- fix(research): anchor the X hydration test's cache seeding to the real clock (cave-p36ov) (#4942)
- Force behavioural credential-refusal coverage for every authenticated client-v1 route (#4917)
- fix(cave-3458e): give the unsupervised research fallback an actionable remedy (#4885)
- fix(cave-apg39): fail on var(--token) references to tokens defined nowhere (#4927)
- fix(desktop): claim the dedicated port before spawning the sidecar (#4925)
- fix(design): rescale --radius-panel with the corner-radius setting, and close the codemod's radius blind spot (#4350) (#4881)
- fix(beads): resolve bd natively on Windows instead of silently using WSL (#4924)
- Stop a legacy conversation leaving the keyless tail mid-walk (cave-wbxcu) (#4888)
- feat: page the Home Continue strip instead of truncating it (cave-9oi1s) (#4933)
- fix(cave-eo0b0): stop the filemode override pinning every Windows worktree active (#4918)
- fix(shell): stop a keyless keydown killing the shell handler at a third site (#4931)
- Choose the Cave servers' heap ceiling instead of inheriting it (cave-7pksp) (#4932)
- feat(research): make the podcast render's delivery directable (cave-sl7je) (#4926)
- feat(client-v1): make capability discovery operationally truthful (#4882)
- fix(projects): share one root hash between projectTint and the icon prompt (cave-72em) (#4935)
- fix(cave-4x1ag): define --destructive and --shadow-popover on the base palette (#4929)
- Hydrate attached X sources into a mission run and remove them afterward (cave-v3ajh) (#4867)
- Unify dashboard and familiar page framing (#4921)
- fix(cave-lcxc6): keep the toast stack off the shell's top-right chrome (#4887)
- Protect the packaged desktop's plaintext mobile access token on Windows (cave-hdt3f) (#4886)
- fix: serialize Cave store locks and shard E2E (#4890)
- Show default title for new chat sessions
- Update interactions.jsonl
- fix(cave-2aahf): release provably-stale auto-locks in the unattended worktree sweep (#4883)
- Update interactions.jsonl
- Differentiate strict Git probe timeouts (#4880)
- fix(worktrees): fail closed on hygiene mutations (#4877)
- Manage Client v1 access in Settings (cave-9pifu.3) (#4875)
- fix(sidebar): remove project scope disclaimer (#4876)
- Tighten Client v1 capability plan gates (#4878)
- Feat/cave 20wrn calm streaming chat (#4879)
- Remove recurring local access pairing prompt (#4874)
- Bump Next to 16.3.1 and update bead history
- Add sidecar lock parser, digest, and tests
- Page canonical conversations by an immutable key (cave-fhjlu) (#4863)
- docs(client-v1): plan operational capability semantics (#4873)
- Add guarded local worktree hygiene and scheduled reporting (#4871)
- Bound Beads Dolt sync credential hangs (#4861)
- Let a hardened Windows host boot, and restrict the raw mobile token (cave-37fxr, cave-fawvh) (#4864)
- Fix explicit research title provenance (cave-d1p8s) (#4866)
- Stop racing the drawer animation to reach the backdrop (cave-m1mgi) (#4865)
- Preserve project picker expansion focus (#4868)
- Polish project switcher and simplify chat rail (#4862)
- fix(research): preserve explicit mission titles
- fix: make iOS Cave reconnection self-healing
- fix(research): polish prompt recommendations
- Record real-authority client-v1 conformance (cave-2hjtv) (#4859)
- Wire the four uncalled X cache/OAuth lifecycle paths (cave-1tu16) (#4858)
- Persist a group message delete to every session it fans out to (cave-1osn7) (#4857)
- Serve the client-v1 canonical read projections (cave-jfa9y) (#4856)
- Bind the client-v1 ingress gate to every path it claims (cave-uuxga) (#4855)
- Reference the eight shipped client-v1 routes (cave-2kyas) (#4850)
- Derive the client-v1 public path list from the contract (cave-d1sjz) (#4851)
- Enforce client-v1 filesystem ownership on Windows (cave-adcmu) (#4852)
- Meter the pairing poll route against the exchange brute-force budget (cave-11w87) (#4849)
- Stop pre-authorizing client-v1 paths with no handler (cave-4841) (#4847)
- Give X publishing a surface in Comms Operations (cave-8i8q5) (#4828)
- Allowlist local roots for the Coven CLI binary (cave-ckk.1) (#4825)
- Land the Chat v1 Phase 1 pairing authority on current main (cave-9pifu) (#4840)
- Persist a single-message delete from iOS (cave-ioswipe.6) (#4827)
- Pin the release-notes guard-disclosure env expressions (cave-9dg) (#4826)
- Persist single-message delete to the server (#4824)
- Confirmed, non-retrying X publishing for familiar comms (#4823)
- Hide dot folders by default in the project folder picker (#4822)
- Report and attribute a red main after a direct-to-main push (#4792)
- fix(scripts): repair the direct-run guard that made two CLIs inert on Windows (cave-zya, cave-wxq) (#4821)
- Gate staged rollout on acceptance evidence and a bounded rollback drill (cave-udcn7) (#4789)
- fix(release): pin release gates by consulting them, not by naming them (#4809)
- Gate rollout on a verified rollback target (cave-ilh1h) (#4782)
- test(e2e): count Enhance's own sends, not every POST to a shared endpoint (#4800)
- Refuse off-machine daemon sockets on Windows (#4780) (#4787)
- Pin exclusivity, not just existence, in the streaming-chat guards (#4784)
- fix(scripts): resolve the Windows bd npm shim instead of spawning a bare name (#4807)
- Fix main's last e2e failure (no duplicate send), and forbid duplicate suite wiring (#4790) (#4793)
- Encrypted replaceable offline read cache (cave-f1k8n) (#4786)
- fix(release): key the iOS provisioning profile off each target's bundle id (#4815)
- feat(client-v1): serve release compatibility metadata on a health route (#4785)
- feat(performance): enforce phase-6 production budgets (cave-o8gc4) (#4788)
- Verify updater signatures before publishing the manifest (cave-gcb0i) (#4783)
- fix(release): sign the iOS archive manually against the installed profiles (#4814)
- Add agentic Research Improve and Mermaid draft rendering (#4811)
- Fix use-undo-delete-deferred test: extract scheduleDeferredDelete from React module (#4805)
- fix(release): let the iOS archive resolve provisioning headlessly (#4813)
- Attach Research resources before the first pass
- fix(dev): disable persistent Turbopack cache


- Remove the recurring fresh-pairing-token interruption for trusted local browser REST and terminal access.
- Refuse a second desktop copy cleanly instead of letting it race the first onto
  the dedicated port. Launching another CovenCave used to end on a raw
  `EADDRINUSE` dump from Node; it now names the copy that already holds port
  3020, or says what kind of program is holding it, and points at
  `COVEN_CAVE_PORT` for running two copies side by side. The refusal now
  arrives before the second copy touches anything the running one is using, so
  it no longer wipes the live diagnostics file, prunes the shared reliability
  store, or adds a duplicate tray icon on its way out. On Windows that means
  the second copy never opens the CovenCave startup screen: the refusal arrives
  right away, in the same plain-text note other early-exit messages use, rather
  than inside that screen behind a runtime-preparation wait that can take
  minutes.

## [0.3.9] - 2026-08-21

> Restores the release pipeline and ships the refreshed desktop chrome.

Patch release on top of v0.3.8. v0.3.8 tagged but never produced builds: its
platform validation failed on all three runners, which skipped the iOS
TestFlight upload. This release repairs that path and the frontend contracts
that went red behind it.

### Changes
- Repair red main frontend contracts (#4797)
- docs: add Bead Quests design prompt (#4795)
- Add chat kind filters and PR state fixes
- Refresh desktop chrome and activity UX (#4791)
- Restore the iOS release path by patching every canonical reading key (#4794)
- Document AICSS chat approval and segment fix
- Enforce local remote-tracking hygiene so Desktop's branch list stays honest (#4769)
- test: repair the stale contracts deadlocking every PR, unit and e2e (#4768)
- Update interactions.jsonl
- Update .gitignore
- Update interactions.jsonl
- Reuse board resource and fix split pane sizing
- Document analytics and fix split pane sizing
- feat(chart-room): consume canonical multi-parent dependencies and import the legacy overlay (#4757)
- Consolidate recovered platform reliability work (#4759)
- Consolidate recovered product experience work (#4758)
- fix: restore browser access prompt (#4761)
- Implement Research Protocol v1 (#4760)
- Establish signed release-candidate validation (#4753)
- fix(desktop): mint dev sidecar auth token
- wip(cave-atox4-marketplace-logo-colors): marketplace logo color treatment
- wip(cave-kex69-performance-reports): Cave performance report workflow
- wip(cave-w3hx6-empty-self-report): empty thread self-report handling
- wip(cave-b21o1-appstore-status): App Store Connect release status wiring
- wip(cave-w7wzu-research-video-e2e): research studio video e2e coverage
- wip(cave-cma81-remove-ios-terminal): remove the iOS terminal surface
- Fix Task9 stale source contract
- feat(chat): surface released stream updates
- fix(chat): await late quick-chat stop promises
- fix(quick-chat): separate BFCache Stop ownership
- fix(quick-chat): reconcile BFCache stop outcomes
- fix(chat): coordinate Stop without stream fields
- fix(chat): isolate run stops and terminal streams
- fix(chat): isolate stop intent ownership
- fix(chat): harden final streaming contracts
- fix(chat): preserve early cancellation intent
- fix(quick-chat): close terminal cancellation races
- fix(quick-chat): honor late stop outcomes
- fix(quick-chat): close final stop races
- fix(quick-chat): harden stop and rich replies
- fix(quick-chat): stop active server runs
- feat(quick-chat): share calm streaming responses
- Fix Task7 meaningful output guard
- Fix non-prose empty-success fallback
- fix(chat): preserve rich response chronology
- feat(chat): use stable streaming response model
- Fix blank citation-only markdown blocks
- Fix streaming Markdown integrations
- Fix Task 6 streaming response gaps
- feat(chat): render shared streaming responses
- Fix streaming presentation scheduling
- Fix projected streaming source mode
- Fix streaming buffer source modes
- Fix exact streaming replacement detection
- Optimize streaming boundary scans
- Fix streaming presentation hook lifecycle
- Fix snapshot transition boundaries
- Fix streaming boundary detection
- fix(chat): calm streaming presentation buffer
- feat(chat): coalesce live response presentation
- Fix tool activity chronology merge
- fix(chat): suppress mirrored tool progress
- Restrict tool activity classification
- feat(chat): derive shared streaming turn model
- Fail closed on test runner flags
- fix(chat): reject raw multiline shell input
- feat(chat): normalize trusted verification results
- fix(chat): partition first nested list boundary
- fix(chat): close nested list boundaries
- fix(chat): finalize stable list items
- fix(chat): detect nested list markers conservatively
- fix(chat): retain list identity for nested tails
- fix(chat): preserve streaming block identity
- fix(chat): honor markdown block precedence
- fix(chat): stabilize markdown block boundaries
- feat(chat): partition stable streaming markdown
- fix(chat): protect result marker parsing
- feat(chat): parse streaming result markers


## [0.3.8] - 2026-08-20

> Familiar memory stats now count workspace-owned memories, plus a guided
> diagram command, a rebuilt research PDF reader, and Dependabot cleanup.

Patch release on top of v0.3.7.

### Changes
- feat: add guided diagram chat command (#4751)
- Open markdown file refs in chat reader
- Safely unlink disposable symlink artifacts during retirement (#4756)
- fix(dev): disable persistent Turbopack cache (#4755)
- Merge workspace memory into familiar stats
- docs: cross-link the OpenCoven UI specimen browser (#4754)
- fix: ignore generated PDF worker during retirement (#4752)
- Fully hide the collapsed sidebar (#4747)
- fix(familiars): clarify runtime selection (#4750)
- Modernize document reading and Memories (#4736)
- fix: canonicalize Windows managed CLI path (#4749)
- fix(desktop): mint dev sidecar auth token (#4748)
- Fix and expand the research PDF reader (#4746)
- fix(research): make the pdf.js worker a verified build artifact (#4745)
- Add governed agentic recommendations across Cave surfaces (#4743)
- fix(test): stop a swallowed Escape sinking the shortcuts sheet suite (#4744)
- fix(deps): bump nanoid to 3.3.18 (Dependabot #17) (#4739)
- fix(deps): force postcss >=8.5.23 (Dependabot #7 #9 #10 #11) (#4741)
- fix(deps): bump serde_with to 3.21.0 (Dependabot #19) (#4737)
- docs(security): record glib VariantStrIter constraint (Dependabot #18) (#4738)
- fix(deps): bump sharp to 0.35.3 (Dependabot #1 #8) (#4742)
- build(deps): bump mermaid from 11.16.0 to 11.16.1 (#4735)
- Harden production iOS pairing recovery (#4731)
- Add X Article Research Desk ingestion (#4730)
- Skip blocked worktree retirement candidates (#4734)
- Overhaul the Review Deck workflow (#4733)


### Fixed
- Verify Cave’s private Coven CLI after first-run installation on Windows even
  when the inherited environment spells `Path` with different casing.

## [0.3.7] - 2026-08-19

> A calmer native iOS shell, clearer Chats, and a safer cross-platform foundation.

Patch release on top of v0.3.6.

### Changes
- Refine native iOS navigation, Chats chrome, Settings shelves, and accessibility
  while retiring the native-only Terminal surface (#4729)
- Layer native destination titles above app toolbars for clearer hierarchy
  (#4727)
- Require explicit Research cost approval and protect active Terminal missions
  (#4726)
- Publish a deterministic Client v1 contract with precise success and error
  envelopes (#4717, #4725)
- Preserve marketplace logos through shared transport handling (#4724)
- Harden CI recovery, managed worktree retention, and release lifecycle guards
  (#4719, #4720, #4721)
- Improve Chat follow-up pills and session-toolbar alignment (#4718, #4707)
- Add familiar execution analytics, durable local previews, direct podcast
  rendering, and the inference-route foundation (#4710, #4714)
- Restore compact Code-rail Terminal access and improve cross-theme Beautiful UI
  legibility (#4713, #4702)
- Honor `COVEN_BIN` in the desktop shell and retry transient managed Node
  installation failures (#4703)


## [0.3.6] - 2026-08-17

> Seamless familiar credential intake and a Chat panel that stays with you across the Cave.

Patch release on top of v0.3.5.

### Changes
- Make familiar Vault credential intake dynamic, secure, and copy-paste friendly (#4700)
- Add a global shell-owned right Chat panel (#4697)

## [0.3.5] - 2026-08-16

> Hardened iOS mutations and familiar avatars, now with corrected cross-platform packaging.

Patch release on top of v0.3.4.

v0.3.4 was tagged but stopped at release validation before any artifacts or
TestFlight build were published. v0.3.5 supersedes it and carries its complete
product payload.

### Changes
- Carry forward replay-safe iOS mutations and Familiar avatar management (#4695)
- Restore cross-platform packaging with the measured sidecar runtime budget (#4698)
- [Review every product change since v0.3.3](https://github.com/OpenCoven/coven-cave/compare/v0.3.3...v0.3.5)


## [0.3.4] - 2026-08-16

> Faster iOS mutations, safer chat and research flows, and a more reliable first-run Cave.

Patch release on top of v0.3.3.

### Changes
- Harden iOS mutation recovery (#4695)
- feat(ui): vendor Beautiful UI AI-native primitives onto Cave tokens (#4693)
- docs: plan Research Desk resource program (#4694)
- Clarify first-run setup progress (#4690)
- fix: preserve managed Node setup without Coven CLI (#4691)
- feat(research): ingest Hugging Face papers and read them with pdf.js (#4688)
- docs: design daily report history backfill (#4687)
- Fix familiar visual runtime resources (#4686)
- Add complete marketplace logo coverage (#4684)
- Render onboarding before the workspace (#4677)
- feat(chat): compact assistant tool activity (#4685)
- Fill chat carousel image frames (#4683)
- Replace plumbing-speak in the phone handoff modal (#4681)
- Document durable source-text pin conventions (#4682)
- Skip unavailable Chat project grants (#4675)
- Fail-closed on Read-only chat runs when runtime cannot enforce permission (#4641)
- Preserve Claude hook evidence after protocol drift (#4670)
- Preserve installer launch diagnostics (#4679)
- docs(x6rw): re-land the approved waste-free half-splits design and plan (#4680)
- Repair Chat filter reset contract (#4678)
- docs(research-desk): approve externalized Research Desk implementation spec
- fix(shell): keep the outer frame solid under a backdrop (#4676)
- Exercise every React hook lint source glob (#4671)
- fix(worktree): make the head-mismatch diagnosis reachable (#4673)
- docs: make approved specs durable (#4674)
- test(lint): assert the hooks gate FIRES, not just that the config says so (#4672)
- fix(chat): keep runtime skill roots read-only (#4642)
- feat(lint): enforce the Rules of Hooks instead of stubbing them (#4668)
- feat(chat): render familiar handoff documents (#4669)
- feat(backdrop): fall back to an accent wash when a familiar has no image (#4667)
- fix(code): disable review/merge actions for transcript-attributed PRs (#4645)
- fix(backdrop): let the familiar backdrop reach the top bar (#4666)
- docs(code): record the two-GitHub-surfaces decision where a reader will find it (#4664)
- fix(security): preserve Copilot path verification (#4646)
- test(research): clarify prompt limit coverage (#4665)
- fix: align research and review character limits (#4663)
- Harden research media contract tests (#4659)
- fix(a11y): give PopoverItem a menuitemcheckbox variant for boolean toggles (#4651)
- fix(worktree): scope the WIP recovery rule to a namespace, not a token (#4652)
- Require passkey presence for remote PTY WebSocket upgrades (#4643)
- fix(grimoire): run the scoped-memory count before the empty-state return (#4662)
- ci: fully parallelize frontend validation (#4654)
- fix(grimoire): scope the graph scan before truncating it (#4660)
- fix(chat): gate a registered project that lives inside a familiar workspace (#4653)
- fix(codex): let the probe timeout be overridden instead of raising it again (#4656)
- fix(worktree-lifecycle): stop closed beads voting in the orphan ownership tally (#4655)
- fix(tests): restore green main after media playback changes (#4658)
- fix(ci): skip an un-dispatchable PR head instead of aborting the whole recovery (#4657)
- perf(worktree): read the remote head list once per inventory, not per unit (#4620)
- fix(copilot): reject versions that cannot start Research (#4597)
- fix(chat): block Read-only Hermes CLI sessions (#4640)
- fix(chat): reset Sessions filters to familiar scope (#4647)
- ci: parallelize frontend validation (#4650)
- Update interactions.jsonl
- Restore Tauri Research media playback (#4634)
- fix(reader): enforce read-only permission for rewrite harness runs (#4639)
- fix(salem): keep local Cave context out of hosted Salem API (#4644)
- fix(e2e): stop the desktop project collecting tests/mobile specs (#4649)
- fix(split): collapse the inactive mobile pane, and repair two stale e2e assertions (#4648)
- fix(release): verify tag before dependency install and disable pnpmfile hooks (#4632)
- fix(ios): route the Xcode project regeneration through a pnpm alias (#4627)
- fix(github): prevent fork PR cleanup from deleting base branches (#4631)
- fix(openclaw): restrict keychain credential ACLs (#4630)
- Restore the green frontend baseline (#4637)
- fix(research): align reader text controls (#4613)
- fix(tests): register beads-delivery-source with the @/ alias loader (#4626)
- Add portable tweet thread optimization protocol (#4635)
- fix(chat): re-prove Opus 5 routability at launch, not only in the picker (#4619)
- fix(ci): stop a recovery dispatch cancelling the run it exists to rescue (#4636)
- Update interactions.jsonl
- docs: write the source-text pin convention (#4625)
- fix(analytics): stop redaction collapsing self-reports and crashing the view (#4617)
- fix(chat): a mid-draft slash command completes on Enter, never runs (#4614)
- fix(worktree): stop resurrecting branches this hook itself pushed (#4616)
- fix(ci): warn before the branch cap bites, and explain a rollback (#4615)
- feat(chat): global right-side Chat panel (#4611)
- fix(worktree): stop a stale tracking ref masking a deleted branch (#4612)
- fix(siderail): keep every control in place when the collapsed rail peeks open (#4609)
- fix(canvas): lock artifact previews to an offline CSP (#4606)
- test(docs): ratchet the docs index, and make it run on docs-only PRs (#4610)
- fix(marketplace): generate the skills field the runtime requires (#4608)
- docs: freeze docs/specs and point per-surface design at superpowers/specs (#4607)
- docs: index the docs tree by living, program, historical, and tombstone (#4605)
- Register Coven recall and require delivery receipts
- Add familiar-drafted research refinement (#4603)
- docs(readme): space the startup-diagnostics answer off its summary (#4601)
- test(chat): wire organization hook alias loader
- added line breaks to FAQ section for better readability (#4583)
- docs: codify exact-head PR review standard (#4600)
- Resizable text in the document reader (#4595)
- Size the app icon by optical weight, and the notification bell at all (#4594)
- fix(worktree): archive a remote-deleted branch instead of resurrecting it (#4593)
- Add redacted Codex launch diagnostics (#4586)
- fix(dev): allow the access-gated local origin to start Tauri (#4588)
- test(e2e): compile lazy surface chunks once in a serial warmup project (#4592)
- fix(chat): harden spec reader
- fix: remove stale sidebar archive state
- fix(chat): token-scrim the attachment lightbox, harden the z-index assertion
- fix(chat): lift expand lightboxes above the reader overlay band
- docs(onboarding): baseline the desktop journey
- docs(onboarding): baseline the desktop journey
- fix(proxy): exempt stamped local-peer document navigations from the mobile gate
- Fix middleware source test drift
- fix: restrict Tauri gate bypass to direct sidecar credentials
- Revert "feat(auth): remove the access-token requirement (#4559)"
- fix(analytics): validate persisted thread reports
- feat(afs): integrate daemon review contract
- feat(trace): focus linked daemon events
- fix(chat): migrate legacy project root aliases
- fix(chat): canonicalize disclosure migration scope
- fix(chat): migrate archived project disclosures
- fix(beads): guard overview cache generations
- fix(chat): centralize project disclosure state
- fix(chat): version organization expansion migration
- fix(beads): invalidate delivery overview after writes
- fix(chat): defer organization expansion migration
- fix(chat): preserve organization disclosure intent
- test(beads): register overview API contract
- fix(projects): reveal migrated organization groups
- test(beads): wire overview route aliases
- feat(beads): expose local delivery overview
- test(chat): preserve organization tree drag contract
- feat(chat): group visible sidebar by organization
- fix(beads): type surface audit rows
- test(beads): update validated route contracts
- test(projects): wire organization tests into app suite
- fix(beads): harden surface enforcement
- feat(beads): require platform ownership on creation
- test(projects): target organization section labels
- fix(beads): honor strict stale thresholds
- feat(beads): add delivery overview model
- test(projects): cover organization grid sections
- test(workspace): cover registered split pages (cave-x6rw)
- docs: plan Beads delivery accounting
- docs: design Beads delivery accounting
- feat(projects): group cards by organization
- fix(workspace): preserve exact embedded split pages (cave-x6rw)
- fix(chat): clarify search-forced disclosures
- fix(chat): reveal selected organization groups
- feat(chat): nest projects under organizations
- test(chat): cover no-organization disclosure key
- feat(chat): persist organization disclosure state
- feat(chat): carry project organization metadata
- feat(projects): derive organization groups
- feat(workspace): deep-link registered split pages (cave-x6rw)
- feat(workspace): embed registered split pages (cave-x6rw)
- docs: plan project and terminal delivery
- docs: design project grouping and terminal delivery
- fix(workspace): make half splits waste-free (cave-x6rw)
- refactor(workspace): normalize split rendering (cave-x6rw)
- feat(workspace): add split pane foundations (cave-x6rw)
- refactor(workspace): normalize split page requests (cave-x6rw)
- feat(workspace): add exhaustive page registry (cave-x6rw)
- fix(code): preserve project context in collapsed sessions
- feat(code): make sessions rail collapsible


### Fixed

- Native iOS task, reminder, session, theme, and avatar mutations now retry
  transient network failures only when the operation is explicitly replay-safe,
  stay within the existing 20-second request budget, and treat a repeated delete
  as already complete. The missing Familiar avatar mutation client required by
  the shipped XCTest contract is now implemented as well (cave-ioswipe.1).

## [0.3.3] - 2026-08-12

> Closes an access-gate bypass on mobile, keeps chat attachments and skills
> inside their runtime boundaries, revives Research Desk missions that had been
> failing at their first iteration, and dresses every surface in the Coven crown.

Patch release on top of v0.3.2. Headline: the mobile access gate is restored
without locking the desktop webview out, and the chat runtime no longer stages
files or resolves resume roots outside the boundaries it grants.

### Added

- The Coven crown is now the app icon on every surface — the Tauri desktop set,
  Windows tiles, Android mipmaps, the iOS asset catalog, the PWA icons, the
  macOS tray glyph, and the Tauri startup splash, all regenerated from the
  brand art as rounded-rect tiles with transparent corners (#4577).
- Familiar avatars are now stored host-authoritatively in the desktop host
  workspace and refresh from it, replacing the split model where desktop
  uploads lived in IndexedDB while host avatars lived in the workspace (#4579).
- Research Desk short videos now default to the ElevenLabs Rachel voice (#4581).
- Research diagnostics now carry a fuller trace (#4585).
- Release automation can publish an authenticated TestFlight build (#4587).

### Security

- Restored the mobile access gates that had been removed, closing an auth
  bypass, and fixed the gate's own blind spot in the same change: a document
  navigation is not a fetch, so it never carried the sidecar token and could
  not exchange it for a cookie. The gate now admits that one request shape
  rather than refusing the desktop webview outright (#4571).
- Chat attachments and advertised skills now stay inside runtime boundaries.
  Per-turn image files stage beneath the familiar workspace instead of
  `os.tmpdir`, which sat outside every runtime grant; narrow skill roots are
  granted read-only; and staged files a crashed turn stranded are swept on the
  next delivery, matched strictly against the names Cave itself writes (#4576).
- A hidden generation's resume root is now authorized rather than exempted.
  Canvas, enhance, and journal turns skipped the project-launch check because
  they run in the familiar's own workspace — but with no Cave conversation
  record the resume root falls back to the daemon's global session list, which
  is not the familiar's directory (#4582).

### Fixed

- Chat sandboxes now refresh after grant changes instead of holding the
  boundaries they were created with (#4580).
- Both chat expand lightboxes — attachment and carousel — now sit above the
  reader overlay band. They portal to `body`, which puts them in the root
  stacking context competing with every other portalled overlay rather than
  with the transcript (#4584).
- Research missions fall back to a direct Copilot spawn when Coven's native
  process supervisor is absent. Every mission had failed at its first iteration
  since #4524 with advice — update the Coven CLI — that no published CLI could
  satisfy, so the feature was dead for every user (#4578).
- The worktree auto-lock now counts a **pushed tag** as retention, matching the
  guard it claimed to mirror. It had used `git rev-list --count HEAD --not
  --remotes`, which consults only remote-tracking *branches* — git keeps no
  remote-tracking refs for tags — so a branch archived as a pushed tag was still
  treated as at-risk (#4573).
- A refused maintenance fence now explains itself and prints the admissible
  rerun instead of failing with an opaque message (#4572).
- Deleting a project now cascades correctly, the worktree lifecycle patrol
  reports managed-creation exceptions, and a flaky standalone-budget assertion
  was stabilised (#4567).

## [0.3.2] - 2026-08-12

> A maintenance patch: worktree-lifecycle reporting states a repository-wide
> failure once rather than once per unit, and the Coven brand assets now live
> in the repository.

Patch release on top of v0.3.1. Headline: a single checkout-level probe failure
no longer reads as N independent problems in the worktree lifecycle report.

### Added

- Added the Coven brand assets under `assets/brand` — logo, Discord banner, and
  a wordmark banner variant.

### Fixed

- The worktree lifecycle inventory now reports a repository-wide default-branch
  probe failure in its global errors, and the patrol states it once under its
  own heading instead of stamping the identical sentence onto every affected
  unit. Classification is deliberately unchanged: each unit still fails closed
  on the error and still carries it in its own probe errors (#4565).
- Retargeted a stale comment that cited the removed
  `scripts/worktree-sweep-prompt.md` to `scripts/worktree-sweep.sh`, and the
  patrol report now hints that a retired worktree's bead may still be open so a
  human can close it from the sweep log (#4568).
- Resolved Chat model application state when the downstream harness echoes the
  request, so the applied model is reported from the harness response rather
  than assumed from what was sent (#4569).

## [0.3.1] - 2026-08-12

> ⚠️ Removes the access-token requirement. A Cave published over Tailscale
> Serve is reachable by anything on the tailnet with no credential. This
> partly reverts the loopback authorization added in 0.3.0 (#4533).

Patch release on top of v0.3.0. Note that it is **not** additive in the sense
the preamble above describes: it removes a security control rather than adding
behavior.

### Removed

- Removed the `COVEN_CAVE_ACCESS_TOKEN` request gate, access page, and
  query-to-cookie exchange. Remote ingress remains classified separately so
  host, passkey-presence, automation, and desktop-only route policies can keep
  applying at their existing boundaries (#4559).

### Security

- Remote deployments no longer authenticate callers with an access token:
  anything that can reach the Cave port can reach the app unless
  `COVEN_CAVE_PASSKEY_REQUIRED=1` is enabled. The PTY sidecar-token gate remains
  in place, which also means paired phones cannot open the packaged terminal
  without a sidecar credential (#4559).

## [0.3.0] - 2026-08-11

> Search that understands Cave's workspace, more legible multi-agent Chat,
> safer operator-controlled handoffs, and sturdier local runtime boundaries.

Coven Cave 0.3.0 is a minor release on top of v0.2.5.

### Added

- Added workspace-wide Search with a deterministic query parser, SQLite FTS5
  index, provider registry, file-backed sources, and a ranked `/api/search`
  surface (#4481, #4482, #4484, #4490, #4502).
- Added Cave agent filesystem surfaces, a Chat run rail, inline audio and video
  playback, and grouped multi-agent runs with earlier runs folded into the
  transcript (#4457, #4460, #4461, #4486, #4504).
- Added orchestration validation at the Board write boundary, including
  actionable failure blockers while preserving human-authored direction (#4527).
- Added an accessible iOS terminal composer and macOS CI compilation for iOS
  changes (#4475, #4446, #4516).

### Changed

- Redesigned streamed Chat responses with stable rendering, accessible status
  controls, copy/retry/collapse affordances, and clearer task-work and code
  rails (#4515, #4462, #4463, #4478).
- Made first-run setup more guided and diagnosable, including honest progress,
  managed-NPM timeout diagnosis, checksums, and Windows CLI repair (#4477,
  #4476, #4518, #4523, #4539).
- Improved worktree lifecycle operation with bounded reprobes, explicit
  deferred states, retention proof, local-plane apply, and more precise
  per-unit metadata diagnostics (#4471, #4480, #4499, #4519, #4520, #4526,
  #4529, #4530, #4532, #4536, #4538, #4540).

### Security

- Loopback access-token deployments now require user-bound authorization, and
  familiar handoffs are operator-approved proposals rather than automatic work
  dispatch (#4533, #4551).
- Hardened local process and workspace boundaries: private research ownership,
  cross-platform process launches, resolved-CWD authorization, bounded prompt
  transport, constrained worktree handoffs, and authenticated sidecar readiness
  (#4524, #4531, #4537, #4543, #4546, #4550).

### Fixed

- Stabilized daemon connectivity, lifecycle diagnostics, sidecar recovery, and
  iOS credential-failure handling (#4487, #4489, #4495, #4496, #4497, #4498,
  #4500, #4506, #4509, #4510).
- Corrected Board mirrored-card retention, stored Asana/GitHub titles, Chat
  reply ordering, reader typography, and task/journal controls (#4469, #4507,
  #4508, #4514, #4535, #4459).

### Build and release

- Decoupled Cave release readiness from the daemon's version while retaining
  the requirement that a published daemon package is available (#4450).
- Reduced routine CI fan-out, recovered cancelled coverage safely, and added
  regression coverage for Chat-to-Coding workflows (#4503, #4505, #4517,
  #4549).


## [0.2.5] - 2026-08-08

> A reading-first Coding Desk, a rebuilt Research Desk, safer remote access,
> steadier navigation, and release and runtime checks that name what went wrong.

Patch release on top of v0.2.4.

### Added

- Rebuilt the Coding Desk around a worktree-aware file tree, source viewer,
  resizable Changes/PR rail, persistent terminal drawer, session picker,
  per-version viewed state, and rebindable shortcuts; narrow layouts now use
  the room's measured width (#4418, #4423, #4443).
- Rebuilt the Research Desk with structured briefs, recommendations, resizable
  rails, richer mission progress, searchable and pageable Library results,
  truthful provider readiness, and improved resource cards and grids
  (#4417, #4419).
- Added the full familiar activity lattice, comparing a 52-week density grid,
  eight-week trend, and 14-day pulse from one shared data model (#4425).
- Added app-wide loaded-data search and richer project/task context to iOS, and
  made contextual New Chat reuse the visible familiar with recoverable project
  loading (#4397, #4424).
- Added sub-surface Back/Forward history, beginning with the Chat scope strip
  (#4407).
- Added durable Chat attention states and an **Awaiting you** group for explicit
  requests, conversations left hanging, and overdue replies, with persistence,
  replay, and stream reconciliation that clears requests on a newer human reply
  rather than merely opening the chat (#4391).
- Enabled Discord Rich Presence consistently in local and release builds, with
  links to OpenCoven and Coven Cave (#4403, #4409, #4410, #4411).

### Changed

- Unified the Home and Chat sidebar header, kept the rail open when navigating
  away from Chat, and made desktop collapse leave a usable icon rail with
  hover-to-peek instead of hiding navigation entirely (#4404, #4405, #4406).
- Restored the prior familiar creation and avatar flow by removing the
  experimental image-driven summoning, scrying, rite, and foil-card path
  (#4412).
- Made Grimoire Relations counts explicitly scope-aware and expanded the
  bounded graph window while preserving the renderer's measured performance
  ceiling (#4431).
- Kept unfinished Role Surface rooms out of production builds while preserving
  them for development, with an explicit build allowlist and honest
  under-construction messaging; Research Desk and Chart Room remain available
  in production (#4440).

### Fixed

- Refused a proven occupied daemon address before spawning, now returning an
  actionable `address_in_use` result while preserving conservative recovery
  and ownership behavior (#4429).
- Stopped Windows child-process console windows from appearing over Cave and
  made macOS report an already-running second GUI instead of aborting
  (#4413, #4416).
- Made `dev:app` reject ANSI-contaminated port captures and report a desktop
  shell that dies before setup completes instead of claiming a successful
  launch (#4401, #4426).
- Closed spoken-text normalization edge cases from the reader and voice paths
  (#4399).
- Made reader citation chips reliably reconcile anchors added or replaced after
  rendering, without making unrelated reader behavior depend on citation
  enhancement timing (#4441).

### Security

- Added fail-closed Tailscale device authorization using an explicit stable
  node-ID allowlist rather than trusting a client-controlled host header
  (#4402).
- Added an opt-in WebAuthn presence gate that binds a user-verified passkey to
  the allowlisted tailnet device; local access and first enrollment remain
  deliberately recoverable (#4415).

### Build and release

- Added preview, transactional preparation, and fail-closed verification for
  releases. The stamp now updates every canonical desktop, Cargo, and iOS
  version source plus the changelog; release CI accepts only a verified
  annotated tag on `main` and builds every artifact from its immutable commit
  (#4433, #4437).
- Split frontend and Windows-native CI work, sharded Playwright, stabilized
  citation-chip waits, restored two Windows source guards, and added
  repository-wide protection against committed merge-conflict markers
  (#4420, #4421, #4422, #4427, #4430, #4434, #4436).
- Added fail-closed recovery for same-repository pull requests whose CI event
  never arrived, with explicit apply mode, cooldowns, and shared head-SHA
  concurrency (#4435).
- Excluded detached worktrees from managed-creation admission, required verified
  remote retention before retiring units whose branch is gone, and documented
  the current gate-blocked retirement path (#4414, #4432, #4438).

## [0.2.4] - 2026-08-06

> A tabbed sidebar, the Coding Room rebuilt as a three-zone workbench, image
> carousels familiars can drive, summoning a familiar from a likeness, and an
> app that now keeps its own address and brings its runtime back when it dies.

Patch release on top of v0.2.3.

### Added

- Rebuilt the Coding Room as a three-zone workbench and landed its approved design (#4311, #4319).
- Added a shared chat image carousel that familiars can drive (#4315).
- Added playable canvas sketches, a waiting-room arcade, and iOS voice calls (#4314).
- Restructured sidebar navigation from stacked sections into a tabbed layout, with collapsible side-panel destination groups (#4347).
- Gave the web folder picker Explorer's Quick access and This PC rails, and made Settings > Workspace path's Browse actually choose a folder (#4352).
- Added a mission catalog with renown bonuses, and the first cut of the activity lattice (#4335).
- Added the orchestration task validator with readiness derivation, and wrote down the orchestration-ready task contract (#4343, #4306).
- Added a Cave-safe branch-to-merge skill available to every familiar (#4307).
- Added a fast local worktree status dashboard (#4313).
- Added the conjuring rite: summon a familiar from a likeness, with the scrying stream, the foil-plate card and its holographic preview.
- Added a fold for long threads — earlier turns collapse behind a pill instead of scrolling forever (#4383).
- Gave dev and production builds **dedicated ports** — dev 3000, production 3020, e2e 3100 — overridable with `COVEN_CAVE_PORT` (#4393). The packaged app used to ask the kernel for any free port on every launch, so its address changed each time; that also moved the phone-pairing state directory, which is why a paired phone could stop finding the desktop after a restart.

### Changed

- Bounded PTY streaming and added replay cursors, so a busy terminal no longer floods its client (#4362).
- Bounded desktop sidecar output (#4373).
- Improved chat discovery, titles, and reflection archiving (#4357), and the adaptive chat context controls (#4356).
- Injected the familiar contract (`SOUL.md` / `IDENTITY.md`) into chat prompt assembly (#4344).
- Raised the worktree admission budget from 12 to 20 (#4348) and the sidecar file-count budget to 5,926 for the image carousel, recording that the budget is a rate problem rather than a count problem (#4331, #4332, #4333).
- Hardened exact-head branch merges (#4346), stopped creation exceptions from blocking worktree retirement (#4366), and made a budget refusal name the exception that would admit it (#4308).
- Lifted the notification dropdown above page content (#4273).
- Removed Play mode from the canvas editor.
- Retired the Chat rail's Scheduled/Plugins chip band — both destinations already live in the Home rail's list — and moved the overflow menu onto the grouping-tabs row beside Recent/Projects.
- Quieted the New chat button on both rails: same full width and keyboard hint, an accent tint instead of a solid fill. The collapsed icon rail keeps its filled square, where a label-less tint would vanish among the outline glyphs.
- Aligned the Home and Chat siderails so the section tabs, familiar selector and primary action sit in the same order in both.
- Routed every WebSocket URL through one helper, so a TLS-terminated page can never derive an insecure `ws://` (#4393). Cave reaches the same origin over plain loopback, `tailscale serve`, and a MagicDNS host; each surface used to decide the scheme for itself.
- Stopped Turbopack tracing dynamic runtime paths into the bundle's file trace, and declared the sidecar runtime file-count budget in one place (#4392, #4396).

### Fixed

- **The iOS app compiles again.** A `ChatProjectPicker` call in `ChatView` closed its argument list with `}` instead of `)`, and `refreshToken` sat between the flag and the callbacks so the memberwise initializer's argument order disagreed with both call sites. The Swift target had not built since 2026-08-03; CI never noticed, because it builds the web app and the Rust shell but not the Swift one.
- **`scripts/stamp-release.mjs` now refreshes the iOS `CURRENT_PROJECT_VERSION` build stamp alongside `MARKETING_VERSION`.** A stamped release used to carry the previous cut's build number, which App Store Connect rejects as a duplicate — that is what blocked the v0.2.3 TestFlight upload.
- Fixed the iOS session picker not switching conversations, kept the thread-row zoom anchored to the row itself, and kept the ⌘1–4 tab shortcuts out of the accessibility tree (#4322, #4360).
- Fixed the iOS build generating its web bundles after xcodegen had already scanned for them (#4345).
- Fixed cold managed npm startup on Windows during onboarding (#4359).
- Hardened chat capability help probes (#4363).
- Reaped Unix sidecars on parent exit (#4374), with a portable test for it (#4368).
- Restored the Canvas and focus-ring contracts and cleared the Canvas editor merge remnants (#4367).
- Parsed image data URLs without running a regex over the whole payload (#4340).
- Reported thin budget headroom everywhere and reseated the caps by rate (#4353).
- Contained async polling failures (#4349).
- Fixed the Home slash-command handoff and discovery (#4342), and restored accessible solo-to-coven promotion (#4295).
- Kept automatic daemon recovery fail-closed when restart is set, and supervised daemon startup coherence (#4329).
- Aligned scoped analytics workbench evidence (#4283).
- Snapped the voice call overlay's spacing to the scale (#4303).
- **The desktop app brings its runtime back when it dies (#4395).** Nothing watched the packaged sidecar after startup, so if it exited an hour later the window kept pointing at a dead port — no message, no recovery, quit-and-relaunch the only way out. The one retry path that existed was Windows-only and manual. A supervisor now revives it with a backoff that cools off and then tries again.
- **The familiar is no longer written off after four failed restarts (#4393).** The restart schedule ran out and stopped for good, and only a successful poll could reset it — which never arrives for a daemon that is genuinely gone. The budget now refills after a cooldown.
- **A daemon that listens but stops answering is now detected (#4393).** It previously reported as running forever: alive, and answering nothing.
- Preserved capability-probe failures instead of reporting them as an unsupported model, so a spawn failure or timeout no longer reads as "your model does not work".
- Guarded the workspace-root override on read and stopped re-parsing it per entry.
- Fixed the foil card blowing out everywhere except the top-left quadrant, the seal printing every scried value twice, and the card scrolling away mid-rite.
- Preserved legacy GitHub code navigation during room hydration.
- Made the thread fold caret turn, and dropped the rule that pointed at nothing.
- Dated a whole release cut from one instant, so a stamp crossing midnight no longer splits across two days (#4381), and refreshed the iOS build stamp on every cut.
- Resolved the iOS project-picker merge conflict that broke the Swift target.

## [0.2.3] - 2026-08-03

> Live call transcripts, answer rewriting in the reader, a familiar analytics
> workbench, and a familiars-first iOS chat home.

### Added

- Added a live call transcript with spoken-word highlighting and in-call replies, and centralized voice configuration in Settings.
- Added answer rewriting in the chat reader — Full, Condense, and ELI5 — alongside a prompt echo that shows what produced an answer and allows edit and rerun (#4276).
- Rebuilt familiar analytics as a dock + stage workbench with a hero trust ring, confidence panel, and scoped evidence (#4277).
- Rebuilt the Expand reader as a dedicated reading surface with real citation chips, rendered cited bodies, and worktree citations as their own source cards (#4255).
- Added a familiars-first iOS chat home with session selection in the config card, and server-persisted thread archive, pin, and delete (#4287).
- Added `/auto` mission mode with status cards and feedback across desktop and iOS.
- Added infographic generations rendered as SVG/PNG stat posters, and podcast scripts rendered as screenplays rather than flat lists (#4279).
- Added the Thread Signal card as a triage surface, plus a refined conversation siderail (#4218, #4256).
- Added a unified runtime model inventory with shared defaults and controls, and promotion of a session model to the familiar default (#4209, #4221).
- Added chat pin persistence as server state so it reaches other clients (#4271).
- Added automatic locking of worktrees holding unrecoverable work, and duplicate-record-id guards for `.beads/*.jsonl` (#4231, #4260).
- Added the `src/app/api/x/` route handlers (#4235).

### Changed

- Moved voice configuration into one Settings surface and normalized speech output, trimming per-segment TTS dead air.
- Removed familiar reordering from the iOS Chats screen and stopped refetching every session when a threads view appears (#4280).
- Retired the orphaned marketplace skill detail drawer and its dead adapter (#4237).
- Consolidated project-root handling: one canonical form served and followed by client stores, with `legacyRoot` stripped at the write boundary.
- Raised the sidecar runtime file-count budget for the call transcript and rewrite route, with the measurements recorded beside the budget.
- Moved worktree lifecycle retirement to an eight-hour cooldown and scoped inventory drift to the units it can affect (cave-63m12, cave-v59dk).

### Fixed

- Fixed the Windows notch and quick chat so both stay visible across spaces and over fullscreen apps.
- Fixed the research video renderer painting black — `sharp`/`librsvg` render `oklch()` as black, so the palette is now hex (#4291).
- Fixed three surfaces picking a familiar the user never chose, including boot compose and GitHub safe merge (cave-26sg4).
- Fixed iOS Select All covering hidden sessions, bulk-delete toasts counting the wrong number, partial thread deletes, and reverts applying to the whole task list instead of the card that failed (cave-2qyqu).
- Fixed iOS tool calls rendering as a bare `{` instead of their argument (#4281).
- Fixed iOS connectivity with a one-probe reconnect via the last-good URL, recoverable destructive swipes, and cancellable status writes.
- Fixed the chat reader's weight being paid on every visit to `/` rather than on open, and made the source card's Open a real action (#4285).
- Fixed Claude tool bubbles disappearing through the rate-limit usage notice.
- Fixed local-only project creation and picker failures being swallowed instead of surfaced, and kept local registrations visible before familiar setup.
- Fixed the OS notification banner disappearing when the notification sound is Silent.
- Fixed the macOS sidecar missing its Piper dylib closure, and Windows transient sidecar cache activation.
- Fixed lifecycle patrol treating squash-merged PR associations as malformed, and scoped the create gate to errors that can actually affect creation.
- Fixed release tooling: `appimagetool` is verified before signing, hidden-X recovery is explicit, and the v0.2.2 Windows runtime is accepted.
- Fixed mobile refresh responses being cached and required HTTPS for native pairing.
- Fixed safe extraction of official Node archives during onboarding.

## [0.2.2] - 2026-08-01

### Added

- Added privacy-safe Discord Rich Presence for desktop, with automatic recovery after Discord restarts (#4093).
- Added durable Research Studio podcast, short-video, and long-video generation with readiness checks, cancellation, recovery, and native review/playback (#4091).
- Added a gated GitHub card composer with comments, merge controls, assignees, labels, familiar-assisted drafts, and interactive reactions (#4068, #4075, #4100).
- Added wide-transcript navigation with a per-turn run spine and per-event thread minimap (#4046, #4048).
- Added read-aloud actions for assistant replies, packaged Kokoro support in desktop builds, and selectable named Kokoro speakers (#4027, #4079, #4102).
- Added verified, read-only canonical-memory access for Mobile Cave and the native iOS live-voice transport foundation (#4081).
- Added optional device-owner authentication to iOS for app unlock and sensitive desktop-connection approvals, with app-switcher privacy shielding and a 60-second relock window (#4092).
- Added distinct Reply, Task, and Action follow-up cards while keeping compact chats reply-only.
- Added GitHub artifact attestations for release installers and SHA256SUMS (#4070).
- Added richer chat collaboration: visible session participants, solo-to-Coven promotion, familiar drag-and-drop, transcript search with match navigation, and inline source previews (#4127, #4131, #4132, #4152).
- Added interactive chat-context instruments for completion, elapsed time, and context pressure, with runtime/model promoted to the leading context position.
- Added optional thread instruments with a machine-clock stamp lane, plus batched tool-call summaries that name the skills used during a turn (#4115, #4147).
- Added a transcript-powered chat naming action and a streamlined new-session composer with familiar defaults and clearer launch guidance (#4121, #4190, #4194).
- Added a PR-backed Review Deck with file navigation and readiness gates, and a stage-sectioned GitHub triage stream with landing-gate detail (#4116, #4198).
- Added one shared runtime model inventory and default-selection path across supported harnesses (#4095).
- Added a shared document reader across Memories and working-tree-aware code-block reading (#4156, #4197).
- Rebuilt the Navigator Chart Room around five operational lenses—Flow, Band, Chain, Orchestration, and Decisions—with real board dependencies, voyage history, and a briefing surface (cave-iuc8h).

### Changed

- Moved chat settings into the active familiar’s Familiar surface, removed duplicate local familiar switching, and retired the legacy Settings Familiars tab (#4040, #4049).
- Unified familiar-memory search across compact and master-detail views, preserving local file discovery while keeping canonical matching per-field and path-free (#4105).
- Routed Codex chat tool activity through the verified schema transport, with compatibility drift presented as a notice rather than a runtime failure (#4069, #4064).
- Refined Research Desk hierarchy with lifecycle scopes, priority groups, persisted focus mode, keyboard handling, and responsive rails (#4085).
- Rebuilt Weaves and Proposals as one fail-closed decision flow with shared list/detail chrome, scoped worst-first inspection, evidence-backed maps, deep-linked staged writes, and shared audit reads (#4108, #4113).
- Refocused Marketplace on owned plugins and local skills, with Crafts remaining available only behind its explicit feature flag.
- Refined project selection with deduplicated fetch processing, stable frecency ranking, spaced-name coverage, and consolidated project-root normalization (#4137, #4142, #4145, #4158).
- Adopted the inset detail-shell layout and floated sidebar edge while preserving responsive content ownership (#4139).
- Made structured Hermes tool activity configurable in-app, then removed the obsolete Hermes API setup and readiness gate after runtime parity was restored (#4138, #4150).
- Improved release observability with explicit compatibility-guard disclosures, wired release-note fixtures, and build-budget headroom reporting (#4134, #4140, #4143, #4157).

### Fixed

- Fixed native microphone permission recovery, including partial plugin wiring, platform gating, legacy macOS prompts, and late failures after cleanup (#4039).
- Fixed Copilot replies losing message boundaries around pauses and tool calls (#4031).
- Fixed iOS chat creation and recovery so authorized project context survives forwarding, retry, import, and replay (#4067).
- Hardened worktree cleanup against active processes, incomplete ownership evidence, audit gaps, false self-detection, and remotely archived work (#4032, #4052, #4054, #4060, #4080, #4087).
- Fixed the Board GitHub picker so partial, failed, and truncated sources are disclosed instead of producing misleading empty states (#4056).
- Fixed new-project selection being overwritten and made repository rows visually distinct from workspaces (#4019).
- Fixed Familiar grouping appearing outside true multi-selection and corrected Board popover shadows in light themes (#4088).
- Fixed sidebar navigation so the version opens Settings → About and Dashboard remains available in the collapsed rail (#4013, #4044).
- Fixed chat attachments so cancel controls remain legible and images render after reload, preserved arrow-key editing around suggestions, and gated the initial send on runtime readiness (#4119, #4128, #4141).
- Fixed iOS thread persistence by serializing snapshot writes and making lifecycle flushes durable (#4135).
- Fixed Linux browser panes so hidden webviews no longer steal half the window, and bounded dev-server readiness retries during local startup (#4130, #4195).
- Fixed Hermes compatibility notices, OpenClaw resume/runtime bridging, and nonzero Codex/Coven exits without turning recoverable drift into chat failures (#4096, #4055, #4062, #4122, #4136).
- Fixed legacy project-root migration so existing local state is preserved (#4185).
- Made Thread Signal chat cards compact and container-responsive, switching directly from one to three score columns without overflow (#4186).
- Improved Research Studio podcast output with punctuation-aware dialogue joins, cleaner spoken titles, sentence chunking, and editorial template tuning (#4118, #4189, #4193).
- Fixed GitHub row hand-off so it uses the operator's familiar picker and retains its accent on the hand-off slot (#4203, #4205).
- Kept incomplete X surfaces hidden until their routes are ready, avoiding release of a partial integration (#4175, #4180, #4192, #4206).

### Security

- Prevented memory archive and restore operations from escaping through symlinked parents, stopped GitHub post-merge branch deletion from trusting a request-supplied branch name, and added the repository-local maintenance-gate core with fenced writer leases and race-safe owner cleanup for branch/worktree curation (#4084, #4068, #4107, #4111).
- Hardened release and contribution integrity with cached-runtime preservation, guarded synthetic secret fixtures, protected attribution rules, and visible compatibility-gate exceptions (#4098, #4124, #4134, #4169).
- Gated automatic local worktree retirement on the repository maintenance transaction and restored lifecycle patrol coverage before release (#4192, #4199, #4200).

## [0.2.0] - 2026-07-26

> 🗣️ **The Cave gets a voice, ears, and a Code room of its own.** Local Piper TTS with a signature voice roster and sidecar Whisper speech-to-text land fully offline. A dedicated Code Workshop becomes the Coding familiar's room, Research Studio gains mermaid diagrams and a typeset Reader, encrypted backups run on a schedule, and the Tauri mobile remnants are gone — iOS continues as the native design-handoff app.

### Added
- **Local voice (mouth)** — managed local Piper TTS with fail-closed probes, model download management, and a signature voice roster with mouth-engine badge parity (#3830, #3888).
- **Local voice (ears)** — sidecar Whisper speech-to-text with locale-aware model guards and ARM runtime bounds (#3826, #3864).
- **Scheduled encrypted backup sync** — daily + on-quit snapshot push (#3881).
- **Research Studio** — mermaid diagram rendering, budget-aware threads, and source dropdowns (#3885); typeset Research Reader for findings deliverables (#3837); Desk chrome refreshed to the design handoff (#3840); final research artifacts produced and saved (#3786); long mission summaries clamp behind a "View more" toggle (#3879, #3886).
- **Code Workshop** — dedicated Code surface with Diff/Files/Terminal tabs, PR pipeline (checks, review threads, merge), session inspector, follow-up composer, mobile drill-in, and file/diff opens routed to the surface (#3716, #3719, #3722, #3724, #3727, #3728, #3730, #3731, #3732, #3735, #3760).
- **Citations** — shared Citation UI for chat and research, plus a directive teaching familiars to cite sources (#3817, #3822).
- **Projects** — per-familiar access matrix with registry CRUD, grouped/flat toggle, ad-hoc chat folders as projects, GitHub repo ties, and new chats inheriting the most recent project (#3712, #3713, #3723, #3797, #3835, #3872).
- **Chat** — queued follow-up messages (#3709), opt-in periodic auto-rename (#3755), runtime tool-call adapter seam with copilot decoder (#3867), and resilient tool activity for Hermes, OpenCode, and Codex runtimes (#3849, #3851, #3853).
- **Canvas** — preview expand toggle, edge-to-edge editor stage, opaque grounds over backdrop (#3871); viewport presets for sketch preview (#3744).
- **Review Deck** — rebuilt as a tri-pane change-review surface (#3767).
- **Marketplace** — "Explore" redesign merging Browse + Skills into one pool (#3775).
- **Analytics** — modernized Familiar Analytics surface, contract review launch, and double-blind eval arm-token routing (#3769, #3776, #3814).
- **macOS reachability** — the desktop app stays reachable via a hardened sidecar lifecycle with ownership + uninstall verification (#3828, #3875).
- **MCP doctor** — health probes for the Cave's MCP registry (#3715).
- **Backdrop** — Blaze animated style, explicit Off style, and WebGL context-loss remount (#3764, #3778).
- **iOS (native design app)** — redesign v2 with Chats/Tasks/Terminal/Settings tabs, terminal reliability, Settings IA redesign, and install-QR on the Phone card (#3815, #3818, #3874).

### Changed
- **Code becomes the Coding familiar's room** — the Code workbench now lives as a Role Surface room ("Code Workshop") granted by an explicit familiar Type, matching how Research gates its desk. Familiar Studio → Identity gains a multiselect Type picker that unlocks matching rooms; role labels keep granting rooms as before (types add, never subtract). `?mode=code` deep links alias onto the room (#3741, #3816).
- **Home** — launcher redesign 3a work-led dashboard, then hearth Home restored with the work dashboard moved to the new-chat view (#3758, #3777, #3789).
- **Tasks & Queue** — toolbar redesigns with tokenized search and first-class verbs; Queue tab meta row + scope segment; trash button owns Clear done (#3746, #3748, #3782, #3877).
- **OpenAI theme renamed to Codex** — same void-dark monochrome palette under `data-theme="codex"`; stored `openai` preferences migrate automatically (#3718).
- **Familiar Studio** — consolidated to five tabs, merging Look + lifecycle into Identity (#3751).
- **Sessions list** — single click opens the session (#3754).

### Fixed
- **Hermes transport hardening** — a deep sweep across SSE framing, resume retries, lifecycle recovery, streamed tool arguments, and Windows launch safety (#3704, #3864).
- **Dev shell recovery** — the Tauri shell recovers after a Next/Turbopack crash instead of stranding a dead pane (#3854, #3890); plain-pane fallback after the peel context-loss cap (#3878).
- **Windows** — MSI updater log-argument quoting, sidecar bundle detection, archive preserved on manifest publish failure, and npm-global coven CLI resolution (#3747, #3819, #3821).
- **Board & workflows** — task sessions launch non-interactively (no more coven.sqlite3 bloat), familiar rosters scope by project, stale sessions reset on reassignment (#3796, #3798, #3801, #3855, #3863).
- **UI polish** — chat page no longer blinks on backdrop toggle (#3873), ClampedText resets on text change (#3882), modal Escape gated during submit (#3869), WCAG AA hover contrast for accent CTAs (#3729), button labels visible on monochrome accents, HiDPI native webview alignment (#3823).
- **Reliability** — Cave home reconciliation classified with lazy hashing (#3884), collision-safe corrupt-aside names across JSON stores (#3726), workspace Back/Forward history (#3833), GitHub org listing scoped to current table (#3876).

### Removed
- **Tauri mobile remnants** — iOS-via-Tauri and Android build scaffolding removed; iOS continues as the native design-handoff app (#3887).
- **Orphaned skill-browser component** (#3868).


## [0.1.6] - 2026-07-22

> 🏡 **Calmer hearth, sharper GitHub surfaces, and a quieter API footprint.** The launch home settles into a cards-only hearth with appearance-radius theming, Projects becomes a per-familiar access matrix, and GitHub surfaces gain diff syntax highlighting and an instant activity-heatmap tooltip. Under the hood, session PR context now resolves over REST instead of GraphQL, migrations gain stronger destructive-action guards, and the research desk gets a wide stability sweep.

### Added
- **Cards-only hearth** — the launch home drops the pill row, centers Continue cards, and adopts appearance radius tokens; hearth centered vertically with radius-token chat glass (#3673, #3679).
- **Projects as access matrix** — chats › Projects rebuilt as a per-familiar access matrix; profile cards stretch to fill the page (#3689, #3692).
- **GitHub surfaces** — GitHub-style instant hover tooltip on the session activity heatmap; a shared Shiki singleton powering review-thread diff syntax highlighting (#3697, #3694).
- **Composer & chat** — footer context pill split into project · model · branch chips; composer linked-work shows one task at a time with an overflow dropdown; sidepanel hover-archive button plus a Show archived option (#3696, #3693, #3688).

### Fixed
- **Session PR context over REST** — branch/PR lookups on the sessions-list poll now use GitHub REST instead of `gh pr view` (GraphQL), so the 4s poll can no longer exhaust the GraphQL rate-limit budget (#3698).
- **Migration guards** — destructive keep/recover resolutions gated behind size-imbalance confirmation; discard guard extended to directories with confirms pinned to content tokens (#3683, #3691).
- **Research desk sweep** — desk-wide bug sweep (reconcile crashes, stuck missions, silent action failures), travel-replay run re-pointing, ACTIVE-automation guard, default-tab latch, and pre-approved tools for unattended copilot flow spawns (#3680, #3684, #3676).
- **Theme fidelity** — normalize unprefixed custom-theme keys in live apply, de-finick appearance color overrides, and restore custom theme accent when the backdrop releases `--accent-presence` (#3695, #3686, #3674).
- **Home & chat polish** — flatten the launch background (retire radial washes and hearth halo), round the hearth backdrop scrim with appearance radius tokens, and compact the operator avatar to the familiars' optical size (#3690, #3681, #3687).
- **Familiar tab** — landed the 12 post-merge review follow-ups from #3655 (#3682).
- **Task-work & dashboard** — fill the conversation panel with task-chat alignment; open familiar profile pages from the top-collaborators footer (#3677, #3675).
- **Voice & canvas** — voice connect fails gracefully with an in-place vault key fix; canvas uniquifies corrupt-aside capture names (#3685, #3678).

## [0.1.5] - 2026-07-22

> 🏠 **Refined home, richer iOS, and new runtimes.** The launch home gets a unified hearth cluster with Continue cards and a split composer toolbar. iOS gains a focused 4-tab bar, turn-completion notifications, Live Activity, Canvas view mode, and motion polish. New runtimes: Grok Build, OpenCode, and a native Tailscale Server Hub connection.

### Added
- **Refined launch home** — unified hearth cluster, split composer toolbar (utility row + submit row), Continue cards for reference parity, violet persistent composer border, context pill in footer band, and a settle animation for a calmer cold-start (#3670, #3662, #3664).
- **iOS tab bar & Live Activity** — a focused 4-tab bar with a sidebar-adaptable More section, bottom tab bar hides while a conversation is open, turn-completion notifications, chat Live Activity, and live agent tool/progress activity in chat (#3666, #3667, #3661, #3658).
- **New runtimes** — native Grok Build and OpenCode chat runtimes; Tailscale Server Hub connection synced with the desktop daemon (#3649, #3647, #3641).
- **iOS Canvas & polish** — Canvas view mode behind a fail-closed desktop opt-in; iOS transcript micro-polish (unread divider, draft badges, day chip); zoom-push-to-chat and subdued queued-send entrance motion (#3657, #3668, #3669).
- **Chat & composer improvements** — `/image` command, familiar image-gen settings, image skill templates; unified ComposerAddMenu with cascading submenus; rail code preview wraps flush; `/image` familiar-level settings (#3648, #3651, #3645).
- **Familiar redesign** — five-section rebuild from skills-page design handoff (#3655).

### Fixed
- **Mobile & pairing** — pairing status self-heals with TTL half-open on retry breaker; forward request in project-file POST so phone saves honor the opt-in; smart iOS connect screen + desktop handoff ladder; don't classify trusted local peers as mobile ingress (#3665, #3663, #3654, #3646).
- **Chat resilience** — parse SSE frames carrying `id:` lines; env panel gates at 2xl width; popover submenu click after hover-intent no longer re-closes flyout; draft flush-on-unmount and adapter-heal early settle (#3656, #3642, #3653, #3637).
- **Hermes & stream** — expose authenticated models and repair Debug events (#3636).
- **Misc** — launch OpenClaw npm shims without cmd; hide Coven Code from runtime binding pickers (#3660, #3659).

## [0.1.4] - 2026-07-19

> 🏠 **Home-first, safer, and calmer.** The Cave now opens on Home with a redesigned navigation and chat interface, a broad security-hardening pass locks down mobile and project surfaces, iOS chat gets noticeably smoother, and a neutral-graphite repaint unifies the whole design system.

### Added
- **Home-first launch + cross-surface sidebar memory** — every fresh launch opens on the Home surface (chat stays one step away via ⌘2 / the composer; `?mode=` deep links and `#chat-…` hashes still land where they point), and the sidebar's open/collapsed state is now remembered across launches and surfaces via one global preference (`cave:shell:nav-open`) (cave-igs4, #3567 area).
- **Chat & navigation revamp** — an icon rail information architecture, a single command bar, a progressive-disclosure composer, a left side-panel on every destination page, and a chats rail that sits beside the global nav with overflow-menu actions (#3487, cave-rf2q).
- **First-project onboarding** — a first-project gate with an inline folder picker, chat gated on the first project, project-root guidance, and closed gate-bypasses (#3566).
- **Rituals & queue** — rituals sidepanel redesign with per-item mute/snooze/done, a minimalist rituals overview, a queue triage toolbar (search · priority bands · sort) with a bead inspector, file-bead + claim-for-familiar flows, and tamed N-bead lanes (cave-u2p1, cave-p63a, cave-19jy).
- **Dashboard & analytics** — a bento-grid dashboard, a progression band (renown tier, next-rung meter, ritual streak), a coven ritual-streak KPI, and an ambient ritual-streak chip in the daily summary (cave-g9os, cave-p5d0, cave-eg4g, cave-qvox).
- **Design-system tooling** — an ESLint design-token lint gate plus a TSX tokenize codemod, and the danger/sunken token vocabulary formalized (#3494, cave-309m).
- **More surfaces & choices** — doc search moved into the header, voice-started chats, comma-separated stop-phrase options, per-familiar backdrop switch, mobile bottom tabs derived from the sidebar, degraded-familiar rendering on the weave rail, dev phone-pairing self-provisioning, a PR-merge reward flare on the chat GitHub card, and clickable recent-memory peek rows on familiar cards (#3283, cave-kf8p, cave-os73, cave-hshy, cave-00w0).

### Security
- **Mobile & project surface lockdown** — reject mobile access on local-only APIs while preserving write surfaces for mobile project APIs, gate project stores on Cave-home reconciliation, exempt direct loopback peers from the mobile access-token gate, remove a hijackable iOS app URL scheme, reject SVG familiar avatars, require local confirmation for installs, and use timing-safe compares for sidecar token checks (#3560, #3561, #3558, #3556, #3489-area).

### Changed
- **Neutral-graphite repaint** — the default Coven palette was repainted toward neutral graphite and default surfaces darkened for a calmer, more unified look (#3486, #3567).
- **Navigation consolidation** — standalone routes consolidated behind a redirect pattern with all 20 pages classified, formalized alias modes (canonical/alias split), and one canonical name per surface (Tasks & Rituals everywhere) (cave-m4ih).
- **iOS chat performance** — thread persistence debounced and moved off the main thread, assistant stream tokens coalesced, unchanged bubbles skipped while typing, and ISO-8601 parsers cached (#3456).

### Fixed
- **Chat resilience** — recover stale transcript after a stream drop, bound conversation writes with a documented write contract, canonicalize agent attachment paths, prevent deleted sessions from reappearing, abort stale mobile-handoff modal fetches, and add a friendly zero-session empty state (#3476, #3493, #3463).
- **Windows & daemon** — fixed Windows Cave launch and Hermes chat, daemon status during Cave-home lock contention, deferred notary credentials until submission, avoided daemon npm install during signed updates, let CLI updates proceed on launchd-supervised daemons, and honored models in daemon-backed sessions (#3495, #3488, #3557, #3559).
- **Canvas, board & charts** — stop corrupt stores from destroying sketches and harden the artifact sanitizer, preserve explicit artifact updates after dedupe, stop byte-identical duplicate saves, reject invalid board status/priority on create, and fix chart mount/label rendering (cave-byr5, cave-spq7, cave-pn9v).
- **Projects, run-history & misc** — allow creating projects anywhere under `$HOME`, harden flow/workflow run-history mutators, keep archived chats out of the browse-mode Recent list, and keep nav/chats panes solid over the backdrop image (#3480, #3489, cave-lzk2).

## [0.1.3] - 2026-07-18

> 🧭 **A more capable, resilient Cave.** Coven conversations gain selectable dispatch modes and durable task handoffs, live chats reconnect cleanly across desktop and iOS, and a broad security and performance pass makes everyday work faster and safer.

### Added
- **Selectable Coven dispatch modes** — choose Broadcast to send a prompt to every familiar at once or Round robin to advance through the roster one familiar at a time (#3377).
- **Richer chat continuity** — familiar task handoffs route back into chat, next-path suggestions can fill the composer, and reconnectable stream cursors let desktop and iOS re-attach to live turns without restarting them (#3374, #3358, #3331, #3351).
- **Weaves, progression, and creation surfaces** — a verified weave graph connects threads to memory, renown tiers and ritual streaks add milestone feedback, and Canvas gains an in-grid add flow for described, pasted, or blank sketches (#3363, #3350, #3359, #3342).
- **Deeper diagnostics and setup guidance** — chat debug tools gain filtering, safer exports, served-model and usage details; daemon status distinguishes offline from failed checks; mobile pairing now explains its probe ladder and recovery steps (#3361, #3357, #3352, #3378, #3305, #3257).
- **New appearance and model choices** — the OpenAI monochrome theme joins the palette, familiar selection scales through a dropdown, and GPT-5.6 variants are available in the Copilot catalog (#3355, #3360, #3345).

### Changed
- **Faster rendering and transcript loading** — unchanged conversation transcripts are no longer reparsed, and route-scoped styles cut the root stylesheet from 886 KiB to 630 KiB while keeping new bundle budgets around the improvement (#3375, #3364).
- **Clearer work surfaces** — research intake is reduced to a focused composer, Familiar analytics use full-width panels, the composer footer owns project/runtime/git/task context, and Skills adopts the Marketplace side-panel grammar (#3365, #3367, #3347, #3343).
- **Thread-backed truth** — daemon adapters become the default for Threads, decision refusals surface verbatim, dashboard confidence reads from thread self-reports, and the retired synthetic response-confidence path is removed (#3362, #3349, #3332).
- **Vault-gated fleet access** — Omnigent Fleet surfaces now appear only when `OMNIGENT_TOKEN` resolves through the user's Cave Vault rather than from ambient machine credentials (#3333).

### Fixed
- **Browser, editor, and iOS stability** — browser panes replace perpetual reconciliation with bounded event-driven recovery, Shiki can no longer mutate the shared theme singleton, and iOS WebView zoom only accepts trusted base URLs (#3376, #3366, #3379).
- **Chat and session correctness** — suggestion chips target their author, stale recent-chat deletes stay deleted, debug modals bind to the right session, startup blocks no longer leak into exec parsing, and desktop focus-listener teardown no longer throws an unhandled runtime error (#3373, #3369, #3339, #3326, #3334).
- **Self-healing local runtime state** — built-in-shadowed adapter manifests repair themselves, orphaned home-migration takeovers recover, sidecar ports stay synchronized, and disabled mobile serving clears stale state (#3372, #3356, #3301, #3303).
- **Studio input reliability** — typed voice IDs persist across field changes and unmounts, while IME composition no longer commits voice fields early (#3354, #3368).
- **Release provenance** — manual release rebuilds check out the exact tag receiving their artifacts, and Apple notarization credentials no longer appear in process arguments (#3318, #3328).

### Security
- Project roots, saved workspaces, project search, file actions, and offline replay now validate or constrain user-controlled paths before reading or executing (#3295, #3321, #3323, #3304, #3314, #3325).
- Local-origin, proxy, mobile, hosted-context, and automation routes now fail closed when tokens, trusted hosts, or loopback guarantees are absent (#3296, #3299, #3302, #3307, #3308, #3309, #3310, #3317, #3319, #3320, #3322).
- Child-process and prompt boundaries scrub toolchain secrets, fence untrusted daily-report facts, validate GitHub identities, and require local-human authorization for grant mutations (#3294, #3300, #3306, #3327).

## [0.1.2] - 2026-07-16

> 🛡️ **A safer, leaner Cave.** Windows home migration becomes lossless and contention-safe, the familiar glyph catalogue leaves the startup bundle, encrypted backup/restore arrives, and daily chat, dashboard, updater, and multi-host workflows get a broad reliability pass.

### Added
- **Encrypted backup and restore** — export Cave state into a manually controlled encrypted archive and restore it through the new persistence flow (cave-166o).
- **Voice model registry** — discover speech engines and models, download them with checksum verification, and surface honest engine readiness (cave-ti1j).
- **Threads Phase 4 surfaces** — read plumbing, weave rail, thread pane, strand inspection, and proposal approval complete the Phase 4 Cave experience, with follow-up validation hardened fail-closed (#3223, #3248, #3254).
- **Multi-host workspace routing** — Omnigent hosts can map their own workspaces for multi-machine runs (#3247).
- **Inbox series and project context** — repeating schedules group into series rows with a past-due filter, workspace threads show PR-status badges, and new familiars record the Cave runtime host (#3244, #3249, #3282).
- **Theme: Snow** — a frost-blue palette based on tweakcn's Frosty joins desktop and iOS, with contrast-tuned light and dark tokens (#3242).
- **Navigation polish** — sticky familiar-tab context and keyboard navigation for research missions reduce context loss in dense workspaces (cave-d9d6, cave-pwev).

### Changed
- **Faster startup** — the full familiar glyph catalogue is now lazy-loaded and guarded by a production bundle budget (#3288).
- **Quieter polling** — GitHub task results are cached, duplicate Recent Activity session polling is removed, and optional API failures stop creating request storms (#3272, #3271, #3280).
- **Clearer onboarding and updates** — readiness is separated from update checks, Coven CLI update tracing is hardened, and safe updater lifecycle traces remain available for diagnostics (#3259, #3260, #3274).

### Fixed
- **Lossless Windows home migration** — legacy Cave homes reconcile without overwriting divergent user data, and concurrent or orphaned migration locks recover without fixed timeout failures (#3270, #3289).
- **Dashboard truthfulness** — Needs-you counts remain accurate beyond the display cap, stale profile/growth requests cannot overwrite fresher state, and caught-up status reads from live polling (#3240, #3241, #3245, #3246, #3252).
- **Packaging and routing reliability** — standalone tracing stays scoped to release inputs, deprecated request URL parsing is removed, and copilot sessions preserve hub routing (#3284, #3279, #3239).

### Security
- Unsafe project roots are rejected, sidecar-only environment variables are scrubbed from child processes, thread adapter metadata is validated, pending listings fail closed, and the familiar contract path alert is resolved (#3238, #3255, #3254, #3286).

## [0.1.1] - 2026-07-15

### Features
- **Install: one Coven install — the CLI now manages its own engine** — Cave no longer provisions `@opencoven/coven-code` as a second, separately-installed tool. Installing `@opencoven/cli` is all a user needs: the unified `coven` CLI (compatibility floor bumped to v0.1.1) downloads, checksum-verifies, pins, and updates the engine itself on first run. The onboarding install flow and the OpenCoven-tools status surface drop the standalone `coven-code` install/status target and its separate version floor, so the app tracks and updates a single npm package instead of two. The engine binary still exists as the CLI-managed runtime — it's simply no longer something you install or update by hand (cave-unify-install).
- **Voice: honest ears — hybrid on-device recognition policy** — the native macOS engine now enforces the "Local (on-device)" provider's no-cloud promise: when a Mac lacks the on-device dictation model for the language, a Local-provider call refuses to start (actionable `stt_on_device_unsupported` hint pointing at System Settings → Keyboard → Dictation) instead of silently falling back to Apple's dictation service, while Familiar brain and ElevenLabs calls (whose brains already ride the network) keep working through the fallback. Every loop-based call now says how it hears: a small badge on the live overlay reads "Hearing on-device", "Hearing via Apple dictation", or "Hearing via browser speech", backed by `earsEngine` on the live session and an on-device probe (`speech_stt_available` now reports per-language on-device support and the resolved locale) (cave-vpe1).
- **Voice: the desktop app can hear you — native macOS speech recognition** — the packaged app's WebView has no speech recognition engine, which left the keyless voice modes (Local, Familiar brain, ElevenLabs) deaf outside Chromium browsers. The speech loop's ears are now pluggable like its mouth, and the desktop shell fills the gap natively: an AVAudioEngine mic tap streams into `SFSpeechRecognizer` and live partial transcripts flow back over the Tauri event bridge, with utterances endpointed client-side when the partial stops changing (testable timer policy, 30s runaway cap). Recognition prefers the on-device dictation model whenever this Mac has it (whether the Local provider should *require* on-device is tracked separately); first call prompts the system Speech Recognition permission, and unusable states fail at connect with actionable hints. New `speech.toml` permission set + loopback capability gate the commands, and bundles gain microphone + speech-recognition usage descriptions plus the hardened-runtime audio-input entitlement so packaged voice calls can open the mic at all (cave-0ogg).
- **Voice: ElevenLabs pickers browse your saved voices** — the ElevenLabs voice and model fields in Familiar Studio → Brain are now dropdowns backed by your account: the new vault-keyed `GET /api/voice/elevenlabs/catalog` proxy lists the voices saved in your ElevenLabs voice library (name + category, cloned voices included) and the TTS-capable models your plan offers, a saved id that's no longer in the library stays selectable instead of being silently cleared, and when the key is missing or the catalog fails the pickers degrade to the raw-id inputs with an actionable hint (cave-g8s0).
- **Voice: ElevenLabs provider — the familiar's brain with a signature voice** — pick "ElevenLabs (true voice)" in Familiar Studio → Brain: turns still run through the familiar's own harness runtime (real chat turns, same as Familiar brain), but replies are spoken by ElevenLabs streaming TTS — `voiceName` holds an ElevenLabs voice id (default: Rachel), `voiceModel` an ElevenLabs model id (default: `eleven_turbo_v2_5`), and every sentence chunk is synthesized through the new vault-keyed `POST /api/voice/elevenlabs/tts` proxy so `ELEVENLABS_API_KEY` never reaches the client. Minting probes the key with actionable failures (missing/invalid/unreachable), the Studio preview button auditions the actual ElevenLabs voice, and the speech loop gains a pluggable mouth (system synthesizer stays the default) (cave-pntg).
- **Voice: "Familiar brain (true voice)" provider** — a voice call can now BE the familiar instead of an impression of one: pick the new provider in Familiar Studio → Brain and every spoken turn runs as a real chat turn through the familiar's own harness runtime (`/api/chat/send`), with its full identity, memory, skills, and tools — replies stream sentence-by-sentence into the system synthesizer so the familiar starts talking before its turn finishes, next-path suggestion blocks are never spoken, and turns persist as first-class conversation history (no transcript double-append). Keyless like the local provider; ears and mouth ride a shared speech loop extracted from it (cave-exii).
- **Voice picker: gender, accent, and spoken previews** — the Familiar Studio → Brain voice menu now describes every OpenAI realtime voice with its perceived gender, accent, and character (`Masculine · British · gentle, melodic`), keeps the current pick's traits visible under the closed select, and adds the realtime-only `cedar` and `marin` voices. A play/stop button beside the picker speaks a sample: OpenAI samples are minted once per voice through the new `GET /api/voice/preview` (vault-keyed TTS proxy, per-voice cached, realtime-only voices degrade to a "no sample yet" note) and played via the sidecar-token fetch path, while the local provider auditions the named system voice through the browser synthesizer (cave-c2ad).
- **Distribution: Homebrew tap** — macOS installs via `brew install --cask opencoven/tap/coven-cave`: the new [OpenCoven/homebrew-tap](https://github.com/OpenCoven/homebrew-tap) serves the signed per-arch DMGs and keeps itself current from releases (instant `repository_dispatch` bump from the release pipeline when `HOMEBREW_TAP_TOKEN` is configured, 6-hourly schedule as the no-secrets fallback), with `brew style`/`brew audit`/install smoke tests guarding every cask change (cave-ylqc).
- **Marketplace Build: template gallery, agentic drafting, and a dry-run tester** — the Build tab starts from a gallery of skill kinds (procedure / tool wrapper / reference / review / orchestration) whose bodies Tab-fill through the shared `{{placeholder|default}}` engine, merged `user > pack > built-in` with pack-shipped and `~/.coven/skill-templates` templates via `GET /api/skills/templates` (packs declare a `skillTemplates` array in `catalog.json`); "Draft with AI" turns a description into a reviewable form fill through one bounded read-only assist (`POST /api/skills/draft`) with in-place Enhance on the instructions and a "Build in chat" brief carrying the full build-API contract (plus a companion `skill-builder` agent skill); and after saving, "Test this skill" proves the trigger fires — and optionally walks the steps in narration — through `POST /api/skills/dry-run`, with the same tester and daemon eval-loop status on the Skills detail drawer (cave-6ptj, cave-yz8n, cave-cyfc).
- **Crafts: "Describe it" closes its loop** — the create drawer now waits for the familiar's build: it snapshots the drafts store when the brief dispatches, polls while you watch the chat, and opens the arrived draft for review (with a cancelable waiting state). Draft detail gains **Refine in chat** (recreate-and-replace through a brief that carries the draft id + ledger), **Prepare for catalog** (a brief that walks the human-reviewed vendored-sources → catalog.json → sync-check → PR path, never writing the catalog directly), and a two-step **Delete draft** backed by a new guarded `DELETE /api/marketplace/crafts/drafts` (cave-46wg).
- **Grimoire: stitch patterns + sew destinations** — sewing can aim at a shape (Glossary entry, API contract, Decision record, How-to) whose section scaffold steers the distillation and prefills the manual sew (tags included), and file the entry into an existing vault collection — a collection's schema fields join the scaffold so pack-seeded collections keep their shape (cave-kwx4).
- **Grimoire: "Sew in chat" round trip** — the chat sew is now a brief carrying the thread id and the local sew API contract (plus a companion `stitch-sewer` agent skill), so the familiar saves the agreed draft itself with pin provenance and thread completion; the intake picks a chat-sewn entry up on re-focus and swaps to it like an in-intake sew (cave-x1za).

### Changed
- **Voice calls speak as the familiar's real identity** — voice instructions are no longer a five-field costume: `hydrateForVoiceCall` now assembles chat-parity identity for every provider (openai/gemini/local) — the Coven identity canon, the familiar's active roles, its SOUL.md / IDENTITY.md / MEMORY.md contract files inlined from the workspace, and the familiar-scoped Knowledge Vault block — each clamped so an oversized file can never fail a call mint, and each degrading gracefully when absent (cave-knq2).
- **Notch: parked top-center, never chasing the mouse** — the notch quick-chat pill no longer follows the cursor along the top strip; it stays fixed in the middle of the top bar where a notch belongs. The follow-mouse follower thread, its config field, and the panel's follow toggle are removed; existing `notch-config.json` files with the old `followMouse` key keep loading (the key is ignored), and the fit-menu-bar toggle and hand-editable sizes are unchanged (cave-cw5c).
- **Shared assist runner** — the stitch sew's bounded `codex exec` lane (read-only sandbox pinned inside the module, stdin prompt, `--output-last-message` parse) is extracted to `src/lib/server/assist-runner.ts` for every authoring assist to reuse (cave-c40b).

### Fixed
- **Recent chats stop disappearing: PR context is attributed per session, and auto reflections can't archive a live thread** — the sessions list stamped the project root's *currently checked-out* branch's PR onto every chat sharing that root, so one merged PR mass-archived unrelated conversations (two dozen chats vanished for a single `cast-codes` merge — some seconds after their last message). Chats now record their own work branch when a turn is saved and PR badges/auto-archive key off that (root-branch fallback only in branch-stable worktrees; unattributable rows are never PR-swept). Separately, `archiveOnReflection` treated every auto self-report as a wrap-up signal, but those fire when a *turn* completes — threads archived ~30s after each reply while still in use. Auto reflections now only archive threads already idle ≥30 minutes; manual reflections still archive immediately (cave-9q24).
- **Analytics: Resolve actually launches the thread** — thread-signal Resolve buttons on the familiar analytics pages dispatched `cave:agents-new-chat` into the void: those pages are standalone routes where no workspace listener is mounted, so the click was a silent no-op. Resolve now hands the primed resolution prompt off through sessionStorage and navigates to the workspace, which consumes it at boot into an auto-sent familiar chat — same handoff shape the in-app browser uses (cave-hbpb).
- **Workspace: chat-bridge effect no longer leaks the continue-on-phone listener** — the effect that bridges `cave:agents-new-chat` also registers `cave:continue-on-phone`, but its cleanup removed only the former; re-runs or remounts stacked handlers and could open the phone-pairing modal multiple times (cave-z9z8).
- **Tools: Update can now clear stale PATH launchers** — when `npm install -g` succeeds but an older copy of the same package still shadows the fresh install on PATH (orphaned nvm trees, old Homebrew-node prefixes), the Update/Repair flow no longer fails forever with "a stale executable is still first on PATH": it removes the stale same-package launcher under strict identity gates (the fresh npm-prefix copy must verify first; unrelated binaries and directories are never touched) and re-verifies — and when removal isn't safe or permitted, the error now carries the exact manual command instead of a dead end (cave-kii6).


## [0.1.0] - 2026-07-12

> 🌙 **First minor milestone.** CovenCave steps out of the 0.0.x patch stream with a rebuilt marketplace (Capabilities retired, Skills modernized, Crafts agentically buildable), familiar access groups with per-project read/write levels, cross-platform find-anything search, first-class OpenCode, a bounded research mission desk, the CovenWiki Phase 3 regeneration CLI, and a wide band of chat/settings/perf/a11y hardening — with React Compiler now on across the app.

### Features
- **Marketplace: Capabilities retired, Skills modernized, Crafts agentically buildable** — the marketplace drops the legacy Capabilities surface, refreshes the Skills experience, and makes Crafts something familiars can build agentically rather than hand-authored only (cave-4n7j) (#3072).
- **Permissions: familiar access groups** — familiars can be organized into access groups with read/write project levels, so project visibility and mutation rights are governed per group instead of all-or-nothing (#3071).
- **Search: cross-platform find-anything** — global search on iOS plus a command-palette search on web, so "find anything" works consistently across platforms (#3070).
- **Research: bounded mission desk** — a bounded research mission desk for scoping and running research missions inside Cave (#3046).
- **CovenWiki: Phase 3 regeneration hook CLI** — a `scan / diff / plan / run` CLI for the CovenWiki Phase 3 regeneration hook (#3064).
- **Runtimes: first-class OpenCode** — the registry-accepted OpenCode runtime now gets first-class treatment across Cave: a deliberate runtime glyph in the composer chip and adapter surfaces (instead of the generic fallback), and sign-in failure detection that offers the copyable `opencode auth login` fix. Everything else (onboarding detection, chat trust, adapter-manifest scaffolding, model selection, raw-stdout chat passthrough) already flows from the synced runtime registry (#3062).
- **Chat: consolidated Settings tab + auto-archive on thread reflections** — the chat page gains a Settings tab (beside Sessions and Projects) consolidating device-wide chat behavior: the full auto-archive policy (master switch, archive on task completion, idle windows for external and any chats) is now editable in the app instead of config-file only. It also introduces a new trigger — archive on thread reflection: when enabled, a thread archives itself the moment its reflection (self-report) lands, for manual and auto reflections alike; periodic reports and keep-marked chats never auto-archive, and the reflect flow refreshes the session list so the row moves immediately (#3050).
- **Onboarding: hand-held first run through the first chat** — the setup wizard now shows a three-beat journey strip (Set up Cave → Summon a familiar → First chat) so it never reads as a dead-ended infra checklist; completing setup surfaces an above-the-fold success banner, and the finish CTA keeps its promise by opening the Summoning Circle directly (decided on the wizard's own fresh status, immune to the workspace's slower daemon poll). In the circle, the name stage gains one-click identity templates (Code reviewer, Research assistant, Project planner, Writing partner) that fill the role and required description, and the success stage hands keyboard focus to "Begin the first conversation" so Enter completes the funnel (cave-uvv7).
- **Chat: keep/extend controls in the chat list** — per-chat keep/extend controls surface directly in the chat list, alongside a tailnet mobile-access marker fix in the proxy path (#3068).
- **Quick-chat: one shared notch route** — the notch is served from `/quick-chat?notch=1`, a single shared route instead of a divergent surface (#3043).

### Fixes
- **iOS: search deep link no longer tears down the tab tree** — the `.search` deep link is consumed so a stale marker can't collapse the tab tree on iOS (#3073).
- **Notifications: bell Open lands on the Inbox view** — a notification row's Open now marks the item read, scopes to its familiar, and opens the Inbox (Schedules) surface instead of jumping straight into a chat session; session jumps remain on the chat surface and Home "needs you" paths (cave-ipze) (#3067).
- **UI: stop consuming `--accent` as the brand accent** — the shadcn surface token `--accent` is no longer hijacked as the brand accent color (cave-ilkk) (#3066).
- **a11y: tablist semantics restored on the chat right-panel section tabs** — the right-panel section tabs regain proper tablist roles/keyboard semantics (cave-t7uz) (#3065).
- **Stitches: GitHub pin field primed with the repo prefix** — the GitHub pin input is pre-filled with the repo prefix (#3063).
- **Familiars: no phantom Summoning Circle on revisit** — a summon request handled by an already-open Familiars surface left the cross-surface latch armed, so the next visit popped the circle open uninvited; the event listener now consumes the latch too (cave-ibvl) (#3054).
- **Settings: recover missing OpenCoven tools** — a recovery path for missing OpenCoven tool installs, plus verified tool-update handling (#3031, #3029).
- **Settings: normalize Windows paths in post-install recheck** — the post-install recheck comparison normalizes Windows paths so a valid install isn't misread as missing (#3058).
- **Knowledge: hardened knowledge packs** — code-review follow-ups hardening the knowledge packs flow (#3051, #3045).
- **UI: guard fire-and-forget fetches** — a dead daemon can no longer crash the app through unguarded fire-and-forget fetches (cave-nwm5) (#3053).
- **About: diagnostics path redaction hardened + safe diagnostic states** — About diagnostics redact paths more strictly and preserve safe diagnostic states (#3059, #3061).
- **Settings: reattach to running OpenCoven installs** — Settings correctly reattaches to already-running OpenCoven installs (#3060).
- **Familiars: consume the summon latch in the already-mounted path** — the summon latch is consumed when Familiars is already mounted (cave-ibvl) (#3054).

### Performance
- **React Compiler enabled** — the React Compiler is turned on across the app (cave-n9a8) (#3056).
- **Chat: coalesce SSE assistant chunks** — `assistant_chunk` frames are coalesced into one commit per flush window (cave-w50e) (#3055).
- **Chat: memoize the transcript subtree** — the transcript subtree is memoized out of ChatView's keystroke path (cave-likl) (#3049).
- **Polls: hidden-window discipline** — client polls pause for hidden windows, with a structural guard (cave-e794) (#3057).
- **Sessions: async git enrichment + SWR cache** — `/api/sessions/list` git enrichment goes async, and the list gains a stale-while-revalidate cache (cave-n37w, cave-5m1c) (#3044, #3052).

## [0.0.182] - 2026-07-12

> 🧼 **The open-issue sweep, plus Hermes chat out of the box.** Every open UI issue from the queue lands fixed — the drifting comment pill, overflowing Salem answers, the stranded post-summon error screen, and the silent Enhance button — alongside working Hermes-familiar chat on fresh machines and a chat-tab home for the inspector.

### Features
- **Onboarding: hermes-coven shim auto-installs** — installing Hermes through the Cave now wires the `hermes-coven` shim automatically, so Hermes-familiar chat works out of the box with no manual shim step (#3025).
- **Chat: inspector lives in chat tabs** — finishes the inspector-into-chat-tabs migration, so session inspection happens in a chat page tab instead of a separate inspector pane (#3022).

### Fixes
- **Chat: comment pill tracks its selection** — the floating Comment affordance repositions with the live selection on scroll/resize instead of hovering over unrelated prose (#3024).
- **Search: long Salem answers scroll** — the Ask Salem answer region caps its height inside the palette instead of overflowing the viewport (#3024).
- **Chat: roster errors self-heal** — a transient familiar-roster failure (e.g. right after summoning your first familiar) now retries automatically instead of stranding an error screen behind a manual Retry (#3024).
- **Tasks: Enhance reports its outcome** — the top-bar Enhance button now states what happened (enhanced count, nothing to do, or failure) instead of finishing silently (#3024).
- **Chat: stranded "created" sessions are reaped** — daemon session rows left in "created" when the harness spawn dies pre-handshake are cleaned up instead of accumulating (#3023).
- **Runtimes: Hermes 1.0.1 sync** — registry sync picks up the hermes-coven shim and the `-q` prompt fix, unbreaking Hermes-familiar chat (#3021).

## [0.0.181] - 2026-07-12

> 🔍 **Trace what your familiars actually did.** Familiar analytics gains a session trace timeline (the daemon event stream finally has a surface), a Recent sessions drill-through list, a clickable 14-day pulse, and live auto-refresh — plus hardened cave-home migration and GitHub chat-launch fixes.

### Features
- **Analytics: session tracing + live drill-throughs** — a session trace overlay reads the daemon event timeline per session (reachable from the Familiars Sessions tab and the analytics page); familiar analytics adds a Recent sessions section where every row opens its thread or its trace, the hero 14-day pulse becomes a clickable day filter, response-confidence events link back to the conversation that produced them, analytics and growth auto-refresh every 60s, and growth signals carry next-step action links (#3018).
- **Cave: hardened home migration** — the cave-home startup migration merges directories per-file instead of skipping on collision, and surfaces conflicts instead of silently dropping them (#3019).

### Fixes
- **GitHub: chat launch payload aligned** — GitHub popover and safe-merge chat launches use `initialPrompt` (the retired `context` field is gone) and safe merge forwards the working `projectRoot`, matching the chat surface contract (#3017).
- **Tools: Coven CLI freshness floor + Windows shims** — raises the Coven CLI compatibility floor to 0.0.54, fixes Windows npm `.cmd` shim parsing so extensionless package bins resolve correctly, and uses the packaged CovenCave logo on the startup splash (#3011).

## [0.0.180] - 2026-07-12

> 🔌 **OpenCoven tools clarity: correct coven-code install path, cleaner harness versions, and GPT-5.6 models.** Every coven-code surface now points at the scoped `@opencoven/coven-code` package (min 0.6.0) instead of the deprecated bare squat, harness version probes ignore log noise, the notch centers correctly across monitors, and familiar auth failures explain how to recover.

### Features
- **Models: GPT-5.6 Codex models** — adds the GPT-5.6 Codex model family (`gpt-5.6-sol`/`-terra`/`-luna`) and moves the default familiar model to `gpt-5.6-sol` (#3007).
- **Cave: dedicated cave home with startup migration** — a dedicated cave home directory with an automatic startup migration and a one-click migration banner (#3005).

### Fixes
- **Onboarding: coven-code installs only as `@opencoven/coven-code`** — the bare `coven-code` npm package is a different, deprecated package (stuck at 0.0.22); every install/status/update surface now targets the scoped `@opencoven/coven-code` exclusively, with a 0.6.0 compatibility floor (#3013).
- **Runtimes: corrected coven-code install hint** — synced the registry so the install hint points at `@opencoven/coven-code` (the old `@opencoven/coven` does not exist on npm) (#3014, #3015).
- **Harnesses: skip log noise in version probes** — version detection ignores leading timestamp/log-level lines (e.g. OpenCode's `WARN FZF not found`) instead of reporting them as the version (#3006).
- **Notch: exact-center on the mouse's screen** — the quick-chat notch always centers on the top-bar middle and opens on whatever monitor the cursor is on unless pinned (#3009).
- **Familiars: actionable hub-auth error** — a 401/403 loading familiars now explains that the hub rejected this Cave's token and to reconnect, instead of a bare status code (#3008).
- **Onboarding: require descriptions for new familiars** — new familiars must carry a description (#3002).
- **Onboarding: quiet npm "Unknown env config" warnings** — npm config warnings no longer leak into Tools output (#3001).
- **Startup: sidecar cache validation** — validates the sidecar cache on startup (#3010).

### Chores
- **Copy: capitalize "Coven CLI"** — consistent "Coven CLI" casing across prose (#3012).

## [0.0.179] - 2026-07-12

> 🧹 **Chat housekeeping, familiar lifecycle, and updater polish.** Chats gain an automatic archive policy and a centered quick-chat notch, familiars get a discoverable Remove entry and a cleaner picker, the copilot harness renders tool calls, and the update banner leads with the native installer.

### Features
- **Chat: automatic archive policy** — a configurable policy sweeps stale chat sessions into the archive automatically, with session list/detail support and a settings surface (#2995).
- **Quick-chat: centered notch** — an optional centered notch that expands into quick chat (#2981).
- **Familiars: discoverable Remove entry** — the familiar detail panel gains a per-familiar overflow menu with Edit in Studio and Remove familiar…, routing to the canonical lifecycle confirm with undo and restore (#2993).

### Fixes
- **Chat: copilot harness tool calls** — tool calls on the copilot harness render via its JSONL stream instead of staying invisible (#2985).
- **Updater: native retry before browser fallback** — when the native update check fails, the banner now recommends retrying the signed native installer before falling back to the browser (#2986).
- **Familiars: cleaner defaults** — internal Coven familiar names no longer appear in the summoning circle's name dice, and the generated first-install roster is filtered from the picker (#2994).
- **Secrets: one GitHub token** — `GITHUB_PAT` is the single source of truth for the GitHub token; the duplicate `GITHUB_PERSONAL_ACCESS_TOKEN` vault entry is collapsed into it (#2989).
- **Linux: leaner AppImage** — libmount is stripped from the AppImage bundle (#2987).

## [0.0.178] - 2026-07-12

> 🪄 **Craft authoring, GitHub event subscriptions, and chat reliability.** Cave can now create local draft Crafts from familiar roles, subscribe to GitHub repository activity, keep pinned chats synchronized across surfaces, and render captured Codex output events reliably on the Windows harness path.

Patch release on top of v0.0.177.

### Features
- **Crafts: create local draft Crafts from familiars** — the Crafts page can extract a reversible local draft from a familiar's selected roles, including direct and effective skills, tools/capabilities, MCP servers, plugins, prompts, workflows, origin labels, and a review ledger before save (#2974, #2975).
- **GitHub: subscribe to repository events** — repository activity can now subscribe to opened PRs and CI completion events for Cave-side project awareness (#2978).
- **Desktop: Coven logo menu-bar icon** — the menu-bar tray now uses the Coven logo so Cave is easier to recognize at a glance (#2979).

### Fixes
- **Chat: captured Codex output events render correctly** — Coven stream-json `output` events are routed through the assistant filter, persisted, and still preserve error-looking output text for empty-response diagnostics on the Windows captured-piped path (#2982).
- **Chat: pinned chats persist across surfaces** — pinned chat state now flows through one shared subscribable store, so chat pins stay in sync between surfaces (#2980).

### Docs
- **Settings: attribution note** — the preference-persistence changelog credit now names the original author correctly (#2977).

## [0.0.177] - 2026-07-12

> 🗨️ **Chat context, discoverability, and durable settings.** The composer gains a live git context chip (branch · worktree · PR), chats get a visible rename button and smart chat→task autofill with promoted inspector tabs and AI project icons, granted project roots are now enforced at the harness level, and preferences survive sidecar port changes.

### Features
- **Chat: git context chip in the composer** — when the chat's project root is a git repo, the composer utility row shows the branch, uncommitted-change count, linked worktree, and the branch's PR; the PR segment opens in the in-app browser (#2967).
- **Chat: smart chat→task autofill + promoted inspector tabs + AI project icons** — creating a task from a chat mines links, GitHub references, priority keywords, natural-language due dates, and plan-list subtasks into a full board draft; inspector sections are promoted into the right-panel tab strip, and projects gain AI-generated icons (#2970).
- **Chat: visible rename button** — a pencil button beside the chat title opens the inline rename editor, making renaming discoverable; clicking the title and the overflow-menu item still work (#2968).

### Fixes
- **Chat: granted project roots enforced at the harness** — runtime grants are forwarded via `coven run --add-dir`, so familiars can actually read granted directories instead of failing on prompt-text-only grants (#2969).
- **Settings: preferences persist across sidecar ports** — appearance, theme, backdrop, and reading settings are server-persisted and bootstrapped at startup, so they no longer reset when the app serves from a different port (#2971, supersedes #2952).

## [0.0.176] - 2026-07-11

> 🪟 **Windows stability + chat robustness.** Native browser lockups and unresponsive shutdown are fixed, the send route gains a non-blocking filesystem boundary sentinel and a resilient chat-title helper, quick-chat gets a conversation cache, and mobile chat scroll anchoring is repaired.

### Features
- **Chat: conversation cache + quick-chat UX** — recently viewed conversations are cached so quick-chat and thread switches feel instant, with the composer/UX polish that shipped alongside it (#2961).
- **Settings: scalable familiar picker** — the familiar picker scales cleanly across window sizes instead of clipping or overflowing (#2950).
- **Cross-platform UI consistency program (Phase 0)** — shared field primitives land as the foundation for consistent form/input styling across desktop, mobile, and web (#2951).

### Fixes
- **Windows: native browser lockups and unresponsive shutdown** — the WebView2 environment callback work is isolated so a slow or hung callback can no longer freeze the main thread, plus a close watchdog and offscreen-at-full-size child realization prevent the shutdown hang (#2947, #2963).
- **Mobile: chat scroll anchoring** — the conversation no longer jumps or loses its anchor while streaming on mobile (#2946).
- **Chat: resilient conversation-title helper** — the `chatSummaryTitle` helper is restored with Windows path coverage so title derivation works consistently across platforms (#2955).

### Security
- **Chat: runtime filesystem boundary gains a non-blocking sentinel** — the send route now watches streamed tool calls for user-space paths outside the granted roots. Violations never interrupt the turn: they surface as a progress notice on the turn and append a corrective boundary reminder to the conversation's next harness prompt so the familiar self-corrects (observe → surface → steer) (#2949).

## [0.0.175] - 2026-07-11

> 🪟 **Faster, quieter Windows packaging plus a batch of chat/board/desktop polish.** The Windows sidecar runtime now ships content-addressed and zstd-compressed with prepared background updates and a startup-progress surface, quick-chat gains attachments + message queueing, chat threads split into panes, and a run of picker/board/pairing fixes land.

### Features
- **Quick chat: drag-and-drop/paste attachments, message queueing, and companion composer upgrades** — the tray/overlay composer stages files via drag-and-drop or paste as chips (attachment-only sends allowed, bridge composes natively), send-while-streaming queues the message and drains it in order on a natural done (Stop/error keeps it parked), plus slash-dispatch send path, project-root picker plumbing, Tab-accept reply recommendations, and Enhance sparkle/caret segments that stay inside their rectangle on mobile (#2937, #2938).
- **Chat: threads auto-name themselves with a short summary title** — when a thread's first exchange completes, the send route derives a concise title (filler-cleaned prompt, or the assistant's opening heading for long asks, clamped at a word boundary). Manual renames — including mid-stream ones — always win, and error/cancelled first turns keep the default.
- **Chat: split panes** — drag a conversation from the thread rail onto the chat surface to snap it left / right / above / below the current chat as a resizable pane. Each secondary pane carries a slim header (title · open as main · ✕); opening a pane's thread as the primary chat collapses it back out of the strip. Desktop full-width chat only (#2941).
- **Analytics: thread signals launch resolution threads** — review-queue items and actionable signal rows (blockers, access/clarity gaps, capabilities) now open a new chat primed with an auto-sent prompt that directs the familiar to diagnose, apply, and verify the fix, replacing the discuss-only prompt. Informational rows (skills used most) stay task-only.
- **Windows: prepared background updates + startup progress** — updates download and verify in the background, and a startup-progress surface (with retry/cancel controls) shows sidecar runtime bring-up instead of a blank wait (#2916).
- **iOS: honest reconnect pill** — tabs stay mounted through connection drops so a brief network blip shows a reconnect pill rather than tearing down and remounting the whole surface (cave-y482 part 2) (#2935).
- **Avatars: shared AvatarLightbox primitive** — one reusable lightbox for avatar imagery across the app (cave-ocy8) (#2931).

### Security
- **Chat: runtime filesystem boundary gains a non-blocking sentinel** — the send route now watches streamed tool calls for user-space paths outside the granted roots. Violations never interrupt the turn: they surface as a progress notice on the turn and append a corrective boundary reminder to the conversation's next harness prompt so the familiar self-corrects (observe → surface → steer).

### Fixes
- **Folder picker is summoned to the foreground** — the native "choose a folder" dialog no longer opens hidden behind the window. On Windows the `FolderBrowserDialog` now gets a `TopMost` owner form so it comes forward focused; macOS activates System Events before `choose folder`; Linux runs zenity modal (#2614, #2944).
- **A failed chat send keeps you in the conversation** — when the Coven CLI can't be resolved from the app's environment, the send failure now surfaces as an inline error strip with your message preserved for one-click Retry and a soft "Open Setup" link (wizard overlay, not a hard navigation) instead of eating the message and bouncing to Setup (#2618, #2944).
- **Board: table never mounts with the selected card hidden** — switching to the table view with a card selected in the collapsed-by-default "done" group used to leave no row for the anchor scroll to find; the collapse initializer is now selection-aware and the still-selected card is revealed after a view-mode switch (cave-iote) (#2940, #2943).
- **Board: detail-panel action popover no longer clips** — the popover anchors left so it isn't cut off at the panel edge (#2936).
- **Projects: deduped by normalized root at load** — projects registered under differently-normalized paths no longer show as duplicates (#2932).
- **Desktop: mobile pairing secret persists across restarts** — the pairing secret survives app restarts so paired mobile devices stay paired (cave-y482) (#2933).
- **Artifact comments: Comment fab stays on-screen** — the fab's x is clamped so wide selections don't push it off the viewport (#2934).

### Performance
- **Windows: content-addressed, compressed runtime extraction** — the packaged sidecar runtime is content-addressed and zstd-compressed (decompressed via the Windows inbox `tar.exe`), with lifecycle diagnostics and a guarded MSI uninstall cache cleanup, cutting extraction time and disk churn on install/upgrade (#2930, #2942).

## [0.0.174] - 2026-07-11

> 💬 **Copilot chats natively, cleaner Windows packaging, and the Grimoire becomes Memories.** Copilot (and other manifest adapters) now render their replies correctly in chat, the packaged Windows sidecar runtime is pruned and MSI publication is gated, and the knowledge surface is renamed Memories.

Rolls up on top of v0.0.172 — this release also carries the v0.0.173-stamped work below (board/palette project-scoping, chat/board polish, rollout-audit hardening, and the MSI sidecar collapse), which was stamped but never cut as its own release. **Windows note:** the v0.0.172 → v0.0.174 upgrade is the one-time legacy bridge that removes v0.0.172's expanded sidecar tree; archive-to-archive upgrades after this are the fast path.

### Features
- **Analytics: thread signals become a scrollable, task-promoting data table** spanning both columns (#2920, cave-bhh2).

### Fixes
- **Chat: Copilot (and other manifest adapters) render replies natively** — external adapters pipe raw CLI stdout without codex/claude output shapes, so the assistant filter was eating whole replies; they now pass through verbatim (with CRLF/backspace handling). Plus the code rail fills wide panels and the sidenav "Grimoire" is renamed **Memories** (#2927, cave-ns35).
- **Projects: drop stale scope on refetch; gate the palette project fetch until open** — prevents a mid-refetch pick from reaching a project the new familiar can't access (board chat-launch 403) (#2918).
- **Board: Tasks|Queue segment tabs standardized to the group-toggle footprint** (#2921).

### Windows runtime
- **Prune the packaged sidecar runtime closure** — traced dep closure instead of the whole tree, with file/size budgets (#2922, by @romgenie).
- **Gate MSI publication + upgrade diagnostics** — an MSI can't publish before its budget passes (#2923, by @romgenie).

### Internal
- **Runtimes: one label authority** — consolidated runtime label resolution, alias + merge-label fixes (#2919).


## [0.0.173] - 2026-07-10

> Board & palette project-scoping correctness, chat/board polish, and rollout-audit hardening.

Patch release on top of v0.0.172.

> **Windows upgrade note:** v0.0.172 → v0.0.173 is the one-time legacy bridge. Windows Installer must still remove v0.0.172's expanded sidecar tree; archive-to-archive upgrades after v0.0.173 are the representative fast path.

### Changes
- fix(windows): collapse the MSI sidecar payload into one verified runtime archive, reducing per-file upgrade work (#2911)
- fix(projects): drop stale scope on refetch; gate palette project fetch on open (#2908)
- docs: iOS onboarding + constant connection + cloud persistence — review & plan (cave-rku9) (#2909)
- fix(rollout): five P3s from the evening re-audit (#2907)
- feat(cave): chat/board polish batch — palette, pickers, header row, review fixes (#2906)
- fix(rollout): three P2s from the evening re-audit (#2904)


## [0.0.172] - 2026-07-10

> Analytics & daily-report polish, marketplace Crafts and Grimoire Stitches, plus cross-platform production hardening.

Patch release on top of v0.0.171.

### Changes
- fix(prod): short-circuit the POSIX login-shell PATH probe on Windows (#2902)
- fix(stitches): review hardening — connect-time SSRF guard, sandboxed sew, fence-safe output parse (cave-746p) (#2900)
- chore: delete retired ComuxView + FlowView sources; settle rail PTY lifecycle (cave-c3yt) (#2901)
- fix(prod): cross-platform path bug, silent quick-add failure, app error boundaries (#2899)
- feat(marketplace): add audited research Crafts (#2898)
- style(daily-report): full-bleed stats row + ultra-minimal Apple-style cards (#2896)
- fix(marketplace): preserve Craft dialog focus fallback (#2895)
- fix(board): reconcile bulk patch failures once, after the batch settles (cave-381s) (#2897)
- fix(rollout): seven P3 papercuts and dead-ends from the 100k-ft audit (#2894)
- feat(marketplace): equip Roles with Crafts (#2893)
- feat(grimoire): Stitches — KB intake via pins & threads, sewn agentically or by hand (cave-v7zs) (#2891)
- style(chrome): frost the opaque floating overlay chrome (cave-il65) (#2890)
- fix(inspector): open memory files via the server-resolved path, not a hardcoded dev home (#2889)
- fix(rollout): eight P2 dead-ends and papercuts from the 100k-ft audit (#2888)
- fix(marketplace): preserve Craft transaction diagnostics (#2887)
- feat(marketplace): verify Craft installs with Codex (#2886)
- fix(shell): keep headers adaptive across screen sizes (#2885)
- fix(rollout): six P1 UX dead-ends from the 100k-ft audit (#2884)
- feat(analytics): weight-honest confidence breakdown + clearly-labeled metrics (#2883)
- feat(chat): closed right panel leaves a rail — the reflection of the left sidebar (cave-zn19) (#2879)
- feat(marketplace): add Craft schema and Seeker's Lens (#2881)
- feat(analytics): give the standalone analytics route the left sidepanel (#2882)
- feat(analytics): thread signals span both columns with a scrollable, task-promoting data table (cave-bhh2) (#2880)
- refactor(runtimes): one label authority, alias + merge-label fixes, hoisted rank map (#2878)
- fix(chat): right sidebar mirrors the left panel's glass — flush fit, no far-right gap, whole tab labels (cave-wc78) (#2877)


## [0.0.171] - 2026-07-09

> 🧹 **Tidier familiars, leaner chat header** — removing a familiar is now undo-safe (a distinct track from Archive), and the chat header slims to Find + a kebab with compact project selection.

Patch release on top of v0.0.170.

### Features
- **Familiars: undo-safe Remove beside Archive** (#2873, cave-ykwk) — a dual-track lifecycle so Remove and Archive are distinct, and Remove can be undone.

### Improvements
- **Chat: the header slims to Find + a kebab menu** with compact project selection (#2874).


## [0.0.170] - 2026-07-09

> 🧑‍🤝‍🧑 **Asana, assignable per familiar** — connect Asana once, then decide per agent whether (and in which workspace) it works with your tasks, right in Familiar Studio → Brain. The board and Queue show each agent only their scoped tasks.

Patch release on top of v0.0.169.

### Features
- **Asana: seamless connect + per-agent assignment** (#2871, cave-vn19). One app-wide connection, then a per-familiar "Work with Asana tasks" toggle + optional workspace scope in the Brain tab. `/api/asana/assigned` honors each agent's assignment; the board inspector scopes to the card's familiar and the Queue strip to the active one (hidden for opted-out agents).

### Improvements
- **Asana: the Queue strip refreshes on the 30s poll** (#2870, cave-m4h9) with an equality guard against re-render churn.


## [0.0.169] - 2026-07-09

> Mobile Cave reconnects cleanly over Tailscale when a stale dev server is in the way, Queue gains Asana-linked task context, and runtime sync gets its second review hardening pass.

Patch release on top of v0.0.168.

### Changes
- fix(runtimes): second review pass — build-metadata precedence, un-persisted checkout token (#2868)
- feat(asana): integrate Asana tasks into the board, beads, and Queue (#2865)
- fix(mobile): recover stale Cave app server (#2867)


## [0.0.168] - 2026-07-09

> In-app updates work again on macOS — the updater tarball no longer breaks the app's code seal — plus a comprehensive title-bar fit and subtle titlebar glass.

Patch release on top of v0.0.167.

### Changes
- fix(release): updater tarball ships no AppleDouble entries — kills the macOS 'app is damaged' update error (cave-csl8) (#2864)
- fix(shell): comprehensive title-bar fit + subtle titlebar glass (cave-y894) (#2862)
- feat(cave): analytics model-performance votes, settings polish, composer/home refinements (#2860)


## [0.0.167] - 2026-07-09

> 🪄 **Polish + hardening pass** — the marketplace's prompt-pack "Try it" becomes an unmissable bordered pill with a hand-off arrow instead of near-invisible ghost text, and the desktop title-bar controls stop hiding under the macOS traffic lights. Under the hood: a ReDoS-prone path regex is replaced with a plain `trimEnd`, and the runtime-sync tooling gets spec-correct prerelease semver plus CI-triggering bot PRs.

Patch release on top of v0.0.166.

### Improvements
- **Marketplace: "Try it" is finally visible** (#2857) — the prompt-pack hand-off is now a bordered secondary pill with an arrow instead of ghost text that blended into the card.
- **Shell: title-bar controls never sit under the traffic lights** (#2856, cave-i7wf) — window controls reflow clear of the macOS traffic-light cluster.

### Fixes
- **Security: no more ReDoS-prone path regex** (#2845, CodeQL #99) — `next-paths.ts` uses `trimEnd` instead of a catastrophically-backtracking regex.
- **Runtimes: review follow-ups** (#2858) — spec-correct prerelease semver handling and CI-triggering bot PRs in the runtime-sync workflow.
- **Runtimes: drop a no-op identity newline replacement** in `sync-runtimes.mjs` (#2844).


## [0.0.166] - 2026-07-09

> 📓 **Journal moves into the Grimoire** — daily reflections are now a tab beside Docs and Graph, so the whole knowledge surface lives in one room. Plus registry-driven runtime adapter scaffolds and an analytics contract-compliance pass.

Patch release on top of v0.0.165.

### Features
- **Grimoire: Journal is now a tab** (#2854). The Docs/Graph switcher grows a third tab — Docs · Journal · Graph — rendering the full daily-reflection surface (day rail, generate, edit/delete with undo) in place. The Journal nav item opens it directly instead of routing to Settings; per-familiar journals still live in Settings → Familiars → Journal.

### Improvements
- **Runtimes: adapter scaffolds come straight from the registry** (#2853, cave-laxg).
- **Analytics: contract compliance shown beside confidence, with one-click enable for self-reporting** (#2852, cave-ydv5).


## [0.0.165] - 2026-07-09

> 🏛️ **Rooms for every vocation** — the Cave becomes role-aware: a registry-driven Role Surface system gives Familiars specialized workspaces (a Research Desk, a Comms operations center, an Archive) instead of generic tabs. Plus the Coven adopts its canonical typography, an "ultimate Enhance" streaming rewrite across every composer, and a full prompt-template + marketplace-pack workflow.

A feature release on top of v0.0.164.

### Features
- **Role Surface system — registry-driven rooms for Familiar vocations** (#2849, cave-htyp). A role-aware Cave with no role-specific branching in the shell: register a surface and it becomes a first-class room. Ships three — Research Desk (researcher), Comms Operations (messenger), The Archive (indexer) — with per-Familiar × per-surface state. See `docs/role-surfaces.md`.
- **Typography: adopt the Coven canon** — EB Garamond display, Inter body, JetBrains Mono (#2850).
- **Composer: ultimate Enhance** — model-backed streaming rewrite, race-safe, with an intent menu, across all three composers (#2842, cave-b6c2).
- **Prompts: template power** — placeholder Tab flow, favorites/recents/tags, save/edit/delete (#2847, cave-jg6k).
- **Marketplace: browsable prompt packs** — real previews, one-click Try it, prompt-pack shipping + docs (#2848, cave-1f9h).
- **Runtimes: sync accepted runtimes from the coven-runtimes registry** (#2841) — one command (or an automated PR) brings a newly-accepted runtime into Cave.
- **Chat: project group headers gain an activity meta line + explicit project colors** (#2846).
- **Cron: a prompt bar + analytics UX polish**, alongside a static Coven font preview (#2843).


## [0.0.164] - 2026-07-09

> 🚦 **Chrome that knows when to leave** — the macOS traffic lights hide with the side panel and glide back when it opens, Dia-style. iOS gets real split layouts on wide windows and a decluttered chat header, cron details fit every screen, and releases now stamp themselves with one command.

Patch release on top of v0.0.163.

### Features
- **Shell: traffic lights follow the side panel, Dia-style** (#2837, cave-9ja2). Closed panel → the native buttons hide and the title bar reclaims their inset; open or hover-peek → they glide back.
- **iOS: wide windows engage the split layouts** — no more sparse full-width columns (#2838, cave-bgmg).
- **Marketplace: skills-leaderboard detail** — click-to-copy CLI, minimalist stats, tidy actions (#2834).
- **Release tooling: one-command stamp script + partial updater-manifest resilience** (#2833, cave-ef6f).

### Fixes
- **Crons: cron detail fits every screen** — balanced expanded columns, adaptive list rows, honest mobile chrome (#2839).
- **Grimoire: editor batch** — dirty-tab dot + close confirm, next-paths stripped from journal (#2836, cave-vv2h/cave-onp8).
- **iOS: chat header sheds the Commands and Share toolbar buttons** (#2835, cave-yey7).
- **Release tooling: stamp script survives the gitignored-but-tracked generated iOS plist** (`git add -f`; found on this stamp's first real run).


## [0.0.163] - 2026-07-09

> 📱 **Hand off THIS chat to your phone** — the QR pairing carries the current conversation across and finally confirms it took. The Work Queue rides the Tasks page as a tab, the familiar switcher reads as a clean dropdown with a prominent Summon button, multi-file turns collapse into one "Review all" entry, and the chat header slims down for narrow panels. Plus a readable transcript over custom backdrops, mid-save file-switch no longer bleeds content, and Grimoire graph nodes are keyboard-traversable.

Patch release on top of v0.0.162.

### Features
- **Mobile: Continue on phone hands off the current chat** (#2827, cave-i74f). The QR code carries THIS conversation to the phone, and pairing now reports success instead of leaving you guessing.
- **Tasks: the Work Queue rides the Tasks page as a tab** (#2830, cave-oa1z) — queue and task views live together instead of split across surfaces.
- **Familiars: the switcher reads as a clean dropdown with a prominent Summon button** (#2825, cave-6p5l).
- **Chat: multi-file turns get one "Review all" entry into the Changes tab** (#2823, cave-qva4) instead of a row per file.
- **Chat: slim header + narrow-panel-aware sidebar rows** (#2831, cave-bmv0) — the header trims down and sidebar rows adapt when the panel is narrow.
- **Inbox: toast vibe pass** (#2828, cave-18nk) — glass surface, kind-tinted chip, and pill actions.

### Fixes
- **Chat: readable transcript over a custom backdrop** (#2829, cave-5oeu) — a frosted reading column plus quiet-text lift keeps the transcript legible over any wallpaper.
- **Grimoire: shell/nav batch** (#2820, cave-quct, cave-eg6f, cave-v1j0) — the graph reaches mobile layouts, the rail supports keyboard nav, and memory groups by source root.
- **Grimoire: quick wins** (#2822) — preference-aware journal dates, eviction announce, an editor skeleton, tappable chips, and search screen-reader counts.
- **Code: mid-save file switch no longer paints the saved file's content over the file you moved to** (#2824, cave-uv0t).

### Accessibility
- **Grimoire: keyboard traversal for graph nodes** (#2821, cave-2cx8) — Tab cycles nodes, Enter opens.

## [0.0.162] - 2026-07-09

> 🖼️ **Your wallpapers, straight from the camera roll** — the backdrop picker now takes HEIC photos directly, no conversion detour. Plus the side-panel footer stays put on chat pages, familiar switching can't flash another familiar's sessions, Grimoire's graph reaches narrow screens, and daily narratives drop their stowaway next-paths block.

Patch release on top of v0.0.161.

### Fixes
- **Backdrop: HEIC/HEIF wallpapers work in the picker** (#2815, cave-cjpb). The desktop app decodes iPhone photos natively; where a plain browser can't, the error now says what to do instead of a generic failure.
- **Shell: the side-panel footer (Dashboard + Settings) stays on chat pages** (#2811).
- **Workspace: switching familiars can't briefly show the previous familiar's sessions** (#2812, cave-jibj) — session loads are sequence-guarded.
- **Daily report: narratives no longer carry a piggybacked next-paths block** (#2813).
- **Grimoire: Graph mode is reachable on narrow/mobile layouts** (#2814, cave-quct).

## [0.0.161] - 2026-07-09

> 📱 **Threads that stay yours** — the iOS app stops flooding its Threads list with journal-generated runs, matching the web. The task loop closes on the board with live status chips and one-click Mark done, harness failures grow inline fix actions, and Claude Fable 5 joins the Copilot model menu.

Patch release on top of v0.0.160.

### Fixes
- **iOS: journal/generated runs stay out of familiar thread lists** (#2806, cave-48aa). The Swift session model now carries `origin`/`generated` and filters with the same rule as the web (#2798) — generated flag, hidden origins including `journal`, and the legacy truncated-title fallback.
- **Settings: typography controls pin to one standard 28px height** (#2809).

### Features
- **Board + chat: the task loop closes** — live session status on card chips and one-click Mark done from a settled chat (#2805, cave-32ks).
- **Chat + board: inline fix actions for harness/runtime failures** (#2807, cave-noox).
- **Models: Claude Fable 5 joins the Copilot model menu** (#2808, cave-ufvy).

## [0.0.160] - 2026-07-08

> 📖 **Responses worth reading** — the chat's Expand view becomes a real reading surface, tables read as rows instead of spreadsheets, inline code stops shouting, and mermaid diagrams finally wear the theme — on a drawing canvas, inline and fullscreen. Plus a backdrop vibe for Home + Chat and journal-run chats that tidy themselves away.

Feature release on top of v0.0.159.

### Features
- **Chat: modern reading polish** (#2801, cave-po4f). The Expand reader gets a centered 72ch book measure on a larger reading scale; inline code chips go quiet-neutral; tables move to row separators with sticky headers, zebra + hover tints, and a roomier expanded lightbox; mermaid diagrams render token-native across all 19 themes on a dot-grid drawing canvas, with a glassy zoom/pan toolbar fullscreen; user bubbles and thinking blocks soften.
- **Appearance: backdrop vibe** — an image behind Home + Chat with the accent derived from it (#2799, cave-bq7s).
- **Calendar: the agenda is a scannable timeline** (#2803, cave-cal-agenda) — date badges with sticky day headers, a connecting spine, relative cues ("in 2h", "now"), and cron cadence chips; today wears the presence accent.
- **Onboarding: first-run golden path** (#2802, cave-fy1q) — daemon auto-start, summoning-circle draft survival, and a time-to-first-reply funnel.

### Fixes
- **Chat: journal-run chats auto-hide** — `origin:journal` provenance with a truncated-title legacy fallback (#2798, cave-buih).
- **Journal: delete announces once** — UndoToast already speaks it (#2800, cave-6rhk).

## [0.0.159] - 2026-07-08

> 🪟 **Frosted glass and a Copilot in the cave** — overlay chrome goes translucent with real backdrop depth, GitHub Copilot CLI joins as a first-class runtime, the Changes panel reviews your diff in one click, and mornings start with a "Needs you" triage strip.

Patch release on top of v0.0.158.

### Features
- **Harness: GitHub Copilot CLI is a first-class runtime** (#2791) — bundled `copilot` adapter with install hints and aliases, a `github/`-provider model menu (Auto, GPT-5.5, Claude Opus 4.8 / Sonnet 5 / Haiku 4.5, Gemini 3.1 Pro), onboarding, logos, and analytics awareness.
- **Chrome: glassmorphic overlays** (#2790, cave-6u0j) — popovers, modals, the ⌘K palette, and the notification bell pair translucent theme-derived fills with backdrop blur, with opaque fallbacks for `prefers-reduced-transparency` and no-`backdrop-filter` environments.
- **Code: a Review button in the Changes panel** (#2785, cave-nqoy) starts a new session that reviews the uncommitted working-tree changes like a commit review — verdict first, then bugs, security, test gaps, nits.
- **Home: a "Needs you" morning-triage strip** (#2793, cave-925w) — one glance, one source, with today's report a click away.
- **Projects: hub round 2** (#2789, cave-dn9w) — task deep-links, Reveal in Finder, and the color row demoted to the overflow.
- **Settings: the summon chip rides the familiar roster** — picker wraps, project filter, capped decisions (#2782).
- **Dashboard: the recent daily-reports list scrolls** (#2794).

### Fixes
- **Appearance: theme-token edits layer on the selected theme** and the redundant color editor is gone (#2792, cave-qz3m).
- **Composer: visible input text and icons** — icons take the primary tier, placeholders 85% foreground (#2778, cave-tjcx).

### Accessibility
- **Journal: audible mutations, real headings, visible focus, and a spoken disabled reason** (#2780, cave-t1ou).

### Performance
- **Journal: day reads no longer block on the memory-inventory scan** (#2784, cave-tgx9).
- **Sidebar: the recent-activity poll is guarded** with content equality + a sequence id (#2779, cave-lb4e).

### Polish
- **Chrome: the title bar slims to the traffic-light height** (#2781, cave-p78p).
- **Marketplace: the skill-browser rail slims from five labeled groups to three** (#2786, cave-99k1).
- **Home: the news lane drops its newspaper chrome marker** (#2788, cave-e2zx).

### Docs
- **Golden paths** — eight journeys with grounded current state and conservative enablement plans (#2787, cave-60fu).

## [0.0.158] - 2026-07-08

> 🗂️ **Nothing hides the folder browser** — the project directory picker escapes its host's stacking context and always renders on top. Stale polls stop clobbering fresh state on schedules and the board, the sidenav familiar switcher settles into its final chrome, and the inbox goes quieter over SSE.

Patch release on top of v0.0.157.

### Fixes
- **Projects: the directory-picker modal portals to `<body>`** (#2773, cave-lj6j). A transformed/backdrop-filtered host (the home composer card) trapped the fixed scrim in its stacking context, letting composer chrome paint over the open folder browser. It now renders above everything from every mount.
- **Schedules: sequence-guarded loads** — a stale poll can no longer revert a just-toggled or just-saved cron (#2771, cave-1303). **Board: same guard** for stale poll/focus GETs vs fresher optimistic moves (#2766, cave-vdvy).
- **Chat: the sidebar's familiar switcher is restored** — the chat page's only familiar control (#2768, cave-l3ay); **runtime + host chips share the round icon buttons' pill radius** (#2769).

### Features
- **Sidenav: the familiar switcher is a full-width multiselector wearing the New-chat chrome** (#2761), aligned edge-to-edge with New chat, caret on the right edge (#2772).

### Performance
- **Inbox: SSE stays quiet when nothing changed** — content-equal updates drop, reconnect snapshots keep array identity, and ActionInbox follows the cockpit repoll (#2762, #2770, cave-bzch).

### Internal
- CI: the release workflow's Intel leg retries its network-dependent steps (#2767, cave-1hha).

## [0.0.157] - 2026-07-08

> 🔔 **Heard, not just seen** — inbox triage speaks to assistive tech: one snooze menu with real menu semantics everywhere, actions that announce what they did, urgency-aware toasts, and capabilities that narrate their refreshes. Plus the familiar switcher in every page's sidenav and split tiles that fit every screen.

Patch release on top of v0.0.156.

### Features
- **Shell: the familiar switcher lives in the sidenav header on every page** (#2750, cave-vtk9).

### Fixes
- **Inbox: prefs writes are serialized** — concurrent PATCHes can no longer drop each other's changes (#2758, cave-g6ew).
- **Shell: split tiles fit every screen** — pixel floor, even remounts, container-keyed grids (#2743, cave-hivd).

### Accessibility
- **One SnoozeMenu, real menu semantics** (#2760, cave-1y0d). The shared snooze menu (inbox toast, inspector, calendar, dashboard) declares `aria-haspopup`/`aria-expanded`, renders a named `role=menu` with `menuitem` options, traps focus with Escape-to-trigger, and the dashboard's hand-rolled copy is gone. Inbox actions announce their outcomes — item titles for single actions, counts for bulk — and the icon-only dismiss names its item.
- **Toasts: urgency-aware politeness, pausable auto-hide, one titled dismiss** (#2757, cave-bj68).
- **Capabilities: refresh lifecycle and copy outcomes are announced** (#2755, cave-vmj8).

## [0.0.156] - 2026-07-08

> 🎛️ **A palette worthy of the slash** — the chat composer's slash view becomes a sectioned palette: Commands and Skills headers, icon-led rows with inline descriptions, and a roomy elevated panel. The shell picks up a familiar dropdown atop the chat sidebar with a Codex-style title bar.

Patch release on top of v0.0.155.

### Features
- **Chat: slash menus become a sectioned palette** (#2752, cave-nl9n). Sentence-case Commands/Skills headers, leading icons with medium names and unified muted inline descriptions, inset rounded row highlights, and an elevated rounded panel — across the slash menu, /model, /skill, /prompt, and @-file pickers. Keyboard contract unchanged.
- **Shell: familiar dropdown heads the chat sidebar** · Codex-style title bar · one-row sidepanel chrome (#2747).

### Fixes
- **Models: the GPT-5.1 generation retires from the codex model menu** (#2751).
- **Settings: On/Off switches match the shared button shape** (#2741, cave-9yll).
- **Calendar: week view falls back to day rendering in narrow split panes** (#2748, cave-87zv).

## [0.0.155] - 2026-07-08

> 🔍 **Review means the one you picked** — a chat edit card's Review no longer keeps snapping the Changes panel back to its own file while an agent is mid-edit; whichever diff you expand stays expanded. Plus a roomier reading measure and a friendlier crons detail panel.

Patch release on top of v0.0.154.

### Fixes
- **Chat: Review jump-to-diff applies exactly once** (#2742, cave-bvbw). The Changes panel's focus effect re-asserted the original Review target on every 5-second poll while an agent was editing, clobbering whichever diff you had manually selected. Each Review click now consumes its focus once (still retrying until a just-edited file appears in the list), and path matching aligns on `/` boundaries so look-alike filenames can't cross-match.

### Features
- **Crons: sleek beginner-friendly detail panel**, expandable to full page width (#2740, cave-4p6k).
- **Chat: the shared reading/composer measure widens one step** (46rem → 52rem) for roomier transcripts (#2739, cave-cy8o).

## [0.0.154] - 2026-07-08

> ⚗️ **One family of controls** — the composer's runtime chip lands everywhere (logo + model, one-click switching, now on Home too) and every icon button rounds up to match it. The daemon's control-plane catalog gets a proxy route, the projects hub takes five upgrades, and an a11y sweep makes bells, schedules, calendars, and pickers honest to assistive tech.

Feature release on top of v0.0.153.

### Features
- **Composer: always-on runtime chip** (#2711, cave-yq5l) — the active runtime's logo + effective model live in the composer, one click to switch either; **on Home too, with instant roster refresh after runtime switches** (#2718, cave-v25g).
- **Composer: icon buttons match the chip** (#2735, cave-8jp4). Attach/voice/options/stop/send become 30px capsules like the runtime and host chips — one control family at every breakpoint.
- **Daemon: control-plane capability catalog proxy** (#2695/#2724). `GET /api/daemon/capabilities` normalizes the daemon's catalog with three feature-detectable states (offline / no catalog / ok).
- **Projects: five hub updates** (#2730, cave-ihox) — task quick-add, honest git chip, Recent sort, meta titles, grants clarity; **one project per root enforced in the store** (#2732, cave-729h).
- **Home: Chat/Task tabs above the composer card**, project chip width fit, wordless News lane (#2725).
- **Chat: externally-generated sessions stay out of the chat lists** (#2719, cave-73fr); **file links render only when the click can actually open them** (#2698).
- **Chrome: seamless ultra-minimalist title bar** (#2714, cave-r1f5).

### Fixes
- **Quick chat: the thread fills the window height** — the dropdown-era 46vh cap is gone (#2729, cave-8f9h); **intent-based follow release for quick-chat + group chat** (#2696, cave-o8si).
- **Home/palette: IME composition no longer sends half-composed drafts** (#2720, #2705); **palette Enter opens the top local match** with Ask-Salem as the fallback row (#2706).
- **GitHub: detail fetches abort on switch, optimistic resolves protected, PAT modal guarded mid-save** (#2726, cave-b8ba); **review familiar backfills once the list loads** (#2723).
- **Automations: stable in-flight run poll** (no interval churn, no N+1 fan-out — #2716), stale-response guard on the run log (#2702), status-shaped run icons + associated labels (#2703).
- **Settings: abort/ordering guards on daemon-status + config fetches** (#2701); the undefined `var(--danger)` becomes the real `--color-danger` token (#2700).
- **Board: a card's cwd derives server-side from its project, never the client body** (#2708, cave-pw83).
- **Browser: closing the active tab fully activates its replacement** (#2707); **popovers close on focus-out** per their non-modal role (#2712).
- **UX: confusion-helpers sweep** — jargon defined at decision points, states labeled, verbs made honest (#2699).

### Accessibility
- **Bell**: trigger names its dialog, chips are real toggles, times stay live, pointer-wide dismiss (#2728); failed notification mutations are announced (#2727).
- **Schedules**: both detail panels are real dialogs (#2717). **Calendar**: month gridcells keep a single tab stop (#2710) with a committed e2e keyboard model (#2722). **Projects**: the directory picker traps focus (#2733).

### Internal
- CI: `timeout-minutes` on every job — hung steps no longer stall required checks for the 6-hour default (#2715). Shared inline slash-menus hook (#2697). Committed e2e spec for the runtime-chip switch flow (#2721). Canvas sandbox postMessage invariant pinned (#2704).

## [0.0.153] - 2026-07-08

> 🕸️ **The grimoire grows a graph** — every doc's [[wiki-links]] and semantic kinships spread across a force-directed canvas you can wander. Chat learns the Codex model catalog, the browser pane finally leaves the boot bundle, and suggestion chips close out their 2-or-4 arc with the dead CSS swept.

Feature release on top of v0.0.152.

### Features
- **Grimoire: Obsidian-class doc graph** (#2676, cave-hand). Semantic edge generation plus a force-directed canvas viewer, with a surface UX pass to match.
- **Chat: Codex model catalog + anonymous-calm landing** (#2677). Model picking covers the Codex catalog; the landing calms down when no familiar is signed in; skill scans dedupe by realpath.
- **Marketplace: "Explain code" starter prompt in the Essentials pack** (#2690).

### Accessibility
- **Flow** (#2680, cave-sky3; #2685, cave-6pp8). React Flow controls and viewport pan/zoom honor `prefers-reduced-motion`; graph nodes open from the keyboard, not just double-click.
- **Dashboard** (#2687, cave-0k5b). Drag announcements speak panel titles and positions; grips name their panel.
- **Grimoire** (#2686, cave-mglw). Deletes and saves are announced; the document strip is a full tabs pattern.
- **Notifications + board** (#2684, cave-6fqb). The notification popover traps focus; the selected board card stays in view across view switches.

### Performance
- **Browser pane lazy-loads** (#2683, cave-masj) — the last surface out of the boot bundle.
- **Familiars: single 30s memory poll** (#2679, cave-5dnw) — the embedded memory view mirrors the parent feed instead of double-fetching.

### Changed
- **Settings and Capabilities action buttons standardize on the shared Button primitive** (#2675, #2678, cave-0k3z).
- **Dead code swept**: the unused /api/youtube chain and RailMemoryList (#2682, cave-kdkg), the zones-era dashboard model surface and test-only `dashboardLayout()` (#2688, #2689, cave-pbk4), hidden-Roles marketplace remnants (#2692, cave-vp4h), and the unreachable 3-column suggestion-pill breakpoint (#2693, cave-98bs) — closing out the chips 2-or-4 arc.
- **Terminal docs pin the keepalive visibility invariant** (#2681, cave-hnn5).

## [0.0.152] - 2026-07-08

> 🪟 **Quick chat, multiplied** — the tray window holds several conversations at once behind a glassy new face: tabs that inherit your familiar, ⌘N to open another, and vibrancy shining through on macOS. The summoning circle learns to hold a full OpenClaw roster, and the calendar gets a proper accessibility pass.

Feature release on top of v0.0.151.

### Features
- **Quick chat: multi-chat tabs + glassmorphic tray window** (#2666, cave-m80j). A tab strip holds several quick chats; the add button or ⌘/Ctrl+N opens a new chat on the familiar you're already talking to; ⌘/Ctrl+W or the pill's × closes one, and closing the last chat closes the quick chat itself. Background tabs keep streaming. On macOS the window goes transparent with OS vibrancy behind translucent, blurred surfaces (with a reduced-transparency fallback), and the window is resizable now.
- **Chat: instant compose boot + board-aware starter pills on the landing** (#2664, cave-qvwu).

### Fixes
- **Summoning circle: long vessel lists scroll inside the panel** (#2669, cave-hpsz). A full OpenClaw roster no longer blows past the dialog or paints under the Cancel/Continue footer.
- **Calendar accessibility pass** (#2663, #2665, #2668, #2670). The open event panel reconciles with live items, reschedules are announced with the owning familiar named on every chip, the now-line ticks on the wall-clock minute, and the month view is a real ARIA grid with 2-D roving day cells.
- **Group chat** (#2662, #2667). IME-composition Enter is ignored in the composer, mention picker, and rename; a11y labels, keyboard-visible focus, and per-coven composer drafts.
- **Chat: /skill picker renders one row per skill id** — no duplicate React keys (#2671, cave-rru2).
- **Terminal: find-bar match counter is non-live** (#2655, cave-eatw).

### Performance
- **Group chat: throttled transcript persistence, capped stored tail, single-pass thread grouping** (#2661, cave-lh78).

## [0.0.151] - 2026-07-08

> 🔁 **Updates that update themselves** — the native in-app updater finally works in packaged builds: check, download with progress, install, and relaunch without ever leaving the cave. Plus a rounder terminal: tabs you can drive from the keyboard, an SR mirror that follows visibility, and shells that end when their tab does.

Patch release on top of v0.0.150.

### Fixes
- **Desktop: the native in-app updater is no longer ACL-denied** (#2654, cave-51yk). The updater/relaunch permissions only existed in the local-only capability, but the main window runs from the loopback origin — a remote ACL context — so every native check silently failed and update prompts fell back to browser downloads. A remote-scoped `loopback-updater` capability (trusted main webview only) restores one-click *Install & restart*, and the update banner now re-checks every 6 hours so long-running caves hear about new releases. Users on ≤ v0.0.150 make one final browser-download update to this release; every update after is fully in-app.
- **Terminal: keyboard-operable tab strip + per-pane AT labels + reduced-motion cursor** (#2652, cave-p767).
- **Terminal: the screen-reader mirror follows pane visibility instead of focus, and `pty_resize` is throttled** (#2651, cave-2956).
- **Terminal: WS-transport shells are reaped on tab close** instead of lingering for a 5-minute grace (#2649, cave-wujw).

### Internal
- `src-tauri` test files (capability ACL pins, release-runtime pins) are now wired into the CI app suite — they previously ran nowhere, which is how the updater denial and a drifted terminal pin went unnoticed (#2654, #2653).

## [0.0.150] - 2026-07-08

> 🔮 **The Summoning Circle** — familiar creation leaves the setup wizard for a gamified in-app rite: choose a vessel (this machine, SSH, or an OpenClaw agent), name it, give it form, and summon — then return to the circle to enhance. Chat becomes the front door, seven surfaces adopt the shared compact chrome, and Windows launching gets sturdier.

Feature release on top of v0.0.149.

### Features
- **Familiars: the Summoning Circle** (#2635, cave-xxy8). Creation is a staged rite around an animated circle — vessel (local runtime, remote over SSH with a pre-summon connection test, or an OpenClaw agent bridge), name (with suggestions and a live id preview), form (sigil, portrait, aura), summoning (with celebration). An Enhancement Rite alters existing familiars — identity, form, and mind batched behind one act, with honest vitality signals.
- **Onboarding ends at infrastructure** (#2637, cave-ej9r). The wizard stops at tools → Coven home → runtime → daemon; familiar creation lives exclusively in the Summoning Circle, and a familiar-less dismissal lands on the circle's invitation.
- **Chat-first IA** (#2632, #2633, cave-hsa6). Cave boots into a ChatGPT-style compose landing — the conversation is the front door.
- **Chat: quieter shell** (#2628 cave-xsq.7, #2629 cave-xsq.8, #2606 cave-xsq.5, #2608 cave-xsq.6). Code rail closed by default, Journal + Grimoire join the quiet nav cluster, Group demotes to an icon, and the quick-chat overlay retires for a thin chat launcher.
- **Shared compact chrome across seven surfaces** (#2627, #2631, #2634, #2636, #2638, #2639, #2644). Schedules, Marketplace, Tasks, Grimoire, Work queue, the browser toolbar, and Settings adopt the one slim GitHub-style header band.
- **Chat: adaptive suggestion chips** (#2642, #2648). Next-path and artifact-refine chips come as 2 or 4, never a fixed 3.
- **Home: Continue/News digest carousel restored** (#2630, cave-ican) and the orphaned column components removed (#2645, cave-he9d).
- **Familiars: drag-to-reorder the Lifecycle roster** (#2609, cave-f2vo).
- **Work queue: world-class pass** (#2638, #2641, cave-d3pg). Truthful degradation, freshness, poll performance, cleanup dedup, composer focus.

### Fixes
- **Chat: stale-state fixes on rapid thread/root switch + /clear teardown** (#2607, cave-b63); **system echoes survive mid-stream** (#2646, cave-7ft); **the Reflect header button gets its own sparkle** — no more twin brains (#2643, cave-gdth); **quieter code-block header** (#2640, cave-8bfz).
- **Windows: sturdier launching** (#2621, #2625). Spawn PATH rebuilds from the registry instead of a login shell, and `coven` resolves through PATH before the literal-name fallback. The onboarding Smart App Control notice now explains itself and links Microsoft's doc (#2622).
- **Browser: close inactive native webviews** (#2626) and a WAAPI mode-fade replacing the localhost probe (#2620).
- **Board: simpler new-task modal** without workspace-specific defaults (#2647).
- **Desktop: folder picker no longer says "Choose a folder for Graphify"** (#2623); **platform-aware search shortcut badge** instead of a hard-coded ⌘K (#2624).

## [0.0.149] - 2026-07-07

> 🩹 **Chat polish** — prompt snippets fold into the composer's Options menu, and group chat gains a race-safe session recorder that aborts an in-flight broadcast when you switch covens.

Release on top of v0.0.148.

### Features
- **Chat: prompt snippets in the Options menu** (#2602, cave-xsq.4). The snippet picker moves into the composer's Options menu.

### Fixes
- **Group chat: race-safe session recording** (#2603, cave-z4s). `recordSession` is race-safe and aborts an in-flight broadcast on a coven switch.

## [0.0.148] - 2026-07-07

> 🔗 **Grimoire grows up** — the markdown editor gains a full `[[wiki-link]]` system (parser, outgoing chips, and a graph viewer), multi-tab editing, Open-in-Grimoire cross-links, live-follow of agent writes, and a diff-based 409 conflict resolver. Chat picks up a centered reading column, leaner per-message metadata, and create-task-from-chat. Plus more cave-4op button standardization and the legacy avatar store's retirement.

Feature release on top of v0.0.147.

### Features
- **Grimoire: `[[wiki-links]]`** (#2587, #2588, #2597, cave-xr0). A wiki-link parser + resolver, outgoing-link chips below the editor, and a cross-document graph viewer.
- **Grimoire: multi-tab editing** (#2582, cave-90u). Open several documents at once, persisted across reloads.
- **Grimoire: Open-in-Grimoire cross-links + delete/trash actions** (#2580, cave-kv3).
- **Markdown editor: live-follow agent writes** (#2583, cave-e3b). Open memory docs update as agents write them.
- **Markdown editor: 409 conflict resolver** (#2577, cave-utl). A diff view with keep-mine / take-theirs / merge, replacing cancel-and-reopen.
- **Chat: centered reading column + leaner metadata** (#2589, #2596, cave-xsq). A focused reading width, and name-plus-time per message with extras on hover.
- **Chat: create task from chat** (#2595, cave-px7). Turn a chat turn into a board task with a source audit trail.

### Refactors
- **Control standardization** (#2591, #2584, #2581, cave-4op). Board banner actions, the GitHub profile card, and the onboarding CTAs move onto the shared `Button`.
- **Marketplace: ultra-minimal Recommended cards** (#2586). Flat cards, chrome on hover.
- **Retire the legacy browser-local avatar store** (#2590, cave-154). The operator avatar is server-backed now.

### Fixes
- **Chat: thread-switch isolation** (#2594). Composer state and stream teardown scope per thread, with IME-safe Enter.
- **Popovers stack above the board task drawer** (#2579).

## [0.0.147] - 2026-07-07

> ⚡ **Faster and steadier** — memory inventory gets a 130x speedup, the markdown editor picks up debounced autosave for knowledge & journal docs, and the Work Queue surfaces a "Needs attention" strip for stale and unlinked PRs. Plus a round of session-changes and automations button refactors onto shared primitives.

Feature release on top of v0.0.146.

### Features
- **Work Queue: "Needs attention" strip** (#2568, cave-x1j). Surfaces stale and unlinked PRs at a glance.
- **Markdown editor: debounced autosave** (#2574, cave-b2v). Knowledge and journal docs now save automatically as you type.

### Performance
- **Memory inventory: 130x faster** (#2570, cave-od4). Head reads, pooled I/O, and an mtime cache slash inventory time.

### Refactors
- **Session changes: shared button primitives** (#2571, #2572, cave-4op). Commit/PR footer buttons standardize on the shared `Button`, and icon-only buttons normalize to the borderless `IconButton`.
- **Automations: shared row actions** (#2573, cave-4op). The remaining Schedules row actions route through the shared `RowActionButton`.

## [0.0.146] - 2026-07-07

> 📝 **Write where you think** — a new OpenKnowledge-style markdown editor lands across memory, knowledge, and journal, and the marketplace folds its Skills filter rail and leaderboard into one panel. Plus a Gantt scroll fix, cleaner GitHub comments, and a calendar controls refactor onto shared primitives.

Feature release on top of v0.0.145.

### Features
- **Grimoire: OpenKnowledge-style markdown editor** (#2562). A unified markdown editing surface for memory, knowledge, and journal entries.
- **Marketplace: unified Skills panel** (#2563, cave-8hn). The Skills filter rail and leaderboard merge into a single panel.

### Fixes
- **tasks: Gantt timeline scrolls on one bounded viewport** (#2559, cave-hsh). The Gantt timeline now scrolls within a single bounded viewport instead of overflowing.
- **github: remove @familiar tagging from the comment composer** (#2560, cave-803). The GitHub comment composer no longer injects @familiar tags.

### Refactors & chores
- **calendar: standardize toolbar, action, and jump-to-date mini-month controls on shared Button/IconButton primitives** (#2565, #2566, #2567, cave-4op).
- **marketplace: hide the Roles section for now** (#2564, cave-8vy).

## [0.0.145] - 2026-07-07

> 🛠️ **The work queue grows up** — the Familiar Work Queue lands as a beads + PR control tower with handoff notes and evidence-gated close, iOS finally reads your operator profile (name/avatar instead of "You"), and Projects gets a Files drill-through into the code rail. Plus a solid batch of daemon-resilience, dashboard, proxy, and nav fixes.

Feature release on top of v0.0.144.

### Features
- **Familiar Work Queue — beads + PR control tower** (#2547, cave-hlv.4). The epic's control-tower slice: a unified view over beads and open PRs.
- **Work queue: handoff notes + evidence-gated close** (#2553, cave-hlv.2). Cards carry handoff notes, and closing requires evidence — no silent completions.
- **iOS reads the operator profile** (#2550, cave-8xb). The iOS surface shows your name and avatar from the operator profile instead of a hard-coded "You".
- **Projects: Files drill-through into the code rail** (#2548, cave-z44). Jump from a project in the hub straight into its files in the code rail.

### Fixes
- **Daemon: bound and settle every call; retry transient GETs** (#2551, cave-4po). Every daemon call is now bounded and settled, with automatic retry on transient GET failures.
- **nav: honest Schedules top-bar button + split-open sidebar state** (#2555, re-land #2501). The Schedules button reflects real state and the sidebar opens split correctly.
- **browser: close native webviews on surface leave** (#2545, re-land #2500). Native webviews are torn down on leave instead of parked 1×1 offscreen.
- **dashboard: dedupe stalled-PR signals by URL + cap the Signals panel** (#2543, cave-2it). Stalled-PR signals de-dupe by URL and the panel is length-capped.
- **proxy: accept the real listen port in the CSRF origin gate on port fallback** (#2544, cave-5sg). The CSRF origin gate honors the actual listen port when the dev server falls back.
- **settings: show only section labels in the left nav** (#2549, cave-iwb). The settings left nav drops the description row for a cleaner label-only list.

### Tests & docs
- **e2e: dashboard cockpit interaction contracts** (#2554, cave-1if).
- **docs: clarify Tauri dev startup** (#2546).

## [0.0.144] - 2026-07-06

> ✨ **A home that feels like yours** — the cold-start surface gets a world-class visual pass (presence eyebrow, breathing hearth glow, resume affordance), and a new **server-side operator profile** lets you set your name, pronouns, bio, timezone, links, and avatar once — surfaced across chat and handed to your familiars as startup context.

Feature release on top of v0.0.143. Ships the redesigned home surface and the operator profile system.

### Features
- **Home world-class visual pass** (#2540). A distinctive cold-start surface: a time-aware presence eyebrow with a glowing accent dot, an accent-tinted project name in the headline, a signature breathing "hearth glow" behind the composer that brightens on focus, informational pills for board continuations, an always-visible `Resume →` affordance on the newest Continue card, and staggered entrance choreography — all collapsed under `prefers-reduced-motion` and honoring every pinned composer/centering/column contract.
- **Server-side operator profile** (#2541). Set your name, pronouns, bio, timezone, links, and avatar from a new **Settings → Profile** section. Text fields persist under a `profile` key in `cave-config.json`; the avatar is a single atomic file (SVG rejected as a stored-XSS vector). `GET/PATCH /api/profile` + `GET/POST/DELETE /api/profile/avatar` (field validation, 2 MB cap, ETag/304). The hard-coded "You" across chat, group chat, reply quotes, and grant labels now routes through your display name, and new sessions receive an `operator-profile` startup-context block — zero overhead when unset.

## [0.0.143] - 2026-07-06

> 🧹 **A tighter, more honest cockpit** — the dashboard's Familiar Insights table becomes sortable and filterable, a new space-usage panel gives you an honest read on where `~/.coven` disk is going (with cleanup drill-throughs), and the quick-chat box gets a hardening pass. Behind the scenes, a twice-daily PR triage patrol lands to keep the review queue from rotting.

Patch release on top of v0.0.142. Ships dashboard analytics polish, local space-usage analytics, a quick-chat hardening pass, and the morning/evening PR triage patrol.

### Features
- **Sortable + filterable dashboard insights, plus local space-usage analytics** (#2538). The Familiar Insights table gets real `aria-sort` column headers (click cycles sorted ↔ reversed ↔ curated default) and a live-count filter; a new space-usage panel does a bounded, symlink-safe scan of `~/.coven` and reports honest lower bounds (`1.3 GB+` when capped) with per-area cleanup drill-throughs. Donut/heatmap diagrams gain hover detail and accessible `role=img` summaries.
- **Morning/evening PR triage patrol** (#2536). `pnpm beads:prs:patrol` sweeps every open PR into a window-ordered digest — mornings lead with *Fix first*, evenings with *Ready to land* — and flags stale + unlinked PRs. `--apply` mirrors linked PR state into beads; the patrol itself never merges.

### Fixes
- **Quick-chat hardening** (#2537). Hardened the quick-chat box and de-duplicated the overlay/tray internals.

## [0.0.142] - 2026-07-06

> 📊 **Analytics you can actually steer by** — familiar analytics and growth pages get pulse trends, drill-through KPIs, and a triage roster, while the marketplace gets an ultraminimal header and a full functionality pass. On iPad, **The Diary** arrives: an experimental Apple Pencil handwriting surface.

Feature release on top of v0.0.141. Ships a revamped analytics/growth surface, a marketplace overhaul, the new experimental iOS Diary, Projects-table polish, and a batch of connection/desktop/onboarding/GitHub fixes.

### Features
- **Familiar analytics + growth revamp** (#2469). Pulse trend lines, drill-through KPIs, and a triage roster across the familiar analytics and growth pages, with dashboard cockpit analytics accuracy fixed so the numbers match reality.
- **Marketplace ultraminimal header + UX pass** (#2463). A comprehensive functionality and UX pass on the marketplace with a stripped-down header.
- **The Diary — experimental Apple Pencil handwriting page (iPad)** (#2457, #2458, #2471). A new experimental handwriting surface for iPad: longer replies, no option menus, sentence-length pen-lift detection, and presented from RootView so connection flaps can't dismiss it mid-session.
- **Projects table polish** (#2459). UI/UX cleanup on the Projects table, including de-duped project listings.

### Fixes
- **Seamless, stable iOS ↔ desktop connection** (#2465, cave-30b). Hardens the mobile/desktop connection path so it stays stable instead of flapping.
- **Titlebar drag** (#2464). Grants `start_dragging` to the loopback webview so the desktop titlebar actually drags.
- **Onboarding focus trap** (#2466). Keeps the wizard's focus trap airtight and stops it relaunching on already-set-up machines.
- **mobile:tailscale port squatting** (#2468, cave-gbo). Stops `mobile:tailscale` dead-ending when the port is squatted by an untracked server.
- **GitHub review-conversation regressions** (#2467). Addresses regressions surfaced in PR #2450 review conversations.

### Polish
- **GitHub surface** (#2456). Profile cache, live checks refresh, and thread-comment reactions.

### Tests
- **Inline file editing + Diary UI tests** (#2470). Adds coverage for inline file editing and the new Diary UI.

## [0.0.141] - 2026-07-06

> ⚡ **Quick chat is now a real conversation** — the menubar / ⌘J dropdown holds a full multi-turn thread: streaming replies, context that carries across turns, copy & regenerate, all without leaving what you were doing.

Feature release on top of v0.0.140. Remakes the quick-chat menubar dropdown
into a genuine multi-turn conversational surface.

### Features
- **Multi-turn quick chat** (#2451). The menubar / ⌘J quick-chat dropdown is now a real conversation instead of a one-shot ask: threaded user + familiar turns that resume the same session so follow-ups keep their context, streaming with a caret and a "thinking" pulse then full markdown once the reply lands, per-reply copy and regenerate, Stop mid-stream, an avatar familiar picker, empty-state starter chips, and Enter-to-send (Shift+Enter for a newline, ⌘/Ctrl+Enter still sends). The draft clears the instant a turn is sent, switching familiar starts a fresh thread, and the dropdown now traps focus (Tab cycles, Escape closes, focus returns to the trigger). The Tauri tray quick-chat window shares the same upgrade.

### Docs
- **Add `CONTRIBUTORS.md`** to credit community contributions. Records the fixes and improvements from Chris Thomas ([@Aimplemented](https://github.com/Aimplemented)) whose original PRs were re-landed through internal branches during merge — group-chat parallel first-pass replies (#2206), tokenless native iOS Serve route (#2404), installer links via the system handler (#2381, #2414), and the current-session-id flag (#1989).

## [0.0.140] - 2026-07-05

Docs release on top of v0.0.139. Adds the approved design spec for the
upcoming **contextual-only browser surface** — the plan to retire the in-app
browser as a standalone navigation destination and make it a companion split
pane on wide viewports / bottom-sheet overlay on mobile, while keeping every
existing URL-open entry point working unchanged.

### Docs
- **Browser contextual-only surface design spec** (`docs/superpowers/specs/2026-07-04-browser-contextual-design.md`). Documents the navigation removal, the `openBrowserAdaptive` behaviour for wide vs narrow viewports, and the deep-link paths that stay functional via `?mode=browser` / `#browser`.

## [0.0.139] - 2026-07-05

Security-hardening release on top of v0.0.138. A coordinated batch of fixes
tightens the trust boundaries around the mobile/tailnet listener, task-chat
project scoping, webhook CSRF, npm-install elevation, and loopback event
listeners — alongside the unified-workspace code rail, a marketplace category
browse, curated automation templates, WCAG-compliant theming, and a styled
macOS DMG.

### Security
- **Task-chat project root is now server-authoritative.** The board task-chat
  launch resolves the project root from the card's `projectId` server-side,
  rejects a client-supplied root that disagrees with the assignment (403), and
  authorizes the familiar via `assertProjectAccess` before starting a session
  — a forged `projectRoot` can no longer root a familiar in an arbitrary
  directory (#2419).
- **Tokenless GET webhooks are CSRF-guarded.** In tailnet-trusted, tokenless
  mode, state-changing webhook GETs now require a same-origin `Origin`/`Referer`
  header, closing the `Referrer-Policy: no-referrer` cross-site bypass (#2417).
- **npm installs no longer auto-elevate.** The onboarding installer drops silent
  `sudo -n`; system-owned prefixes now require the operator to run with sudo
  themselves, while user-owned prefixes (nvm/fnm/brew) stay one-click (#2418).
- **Loopback event listeners are scoped to the trusted webview.** The
  `core:event:allow-listen/unlisten` capability is removed from the broad
  loopback-browser context and restricted to the main webview (#2421).
- **Native mobile Serve requires a token at startup**, and the native iOS Serve
  route stays tokenless only over the tailnet interface (#2415, plus follow-up).
- **Agent chat attachments are scoped to granted roots** (#2411), **travel chat
  replay is project-access guarded** (#2413), **marketplace status checks no
  longer resolve secrets** (#2416), and **GitHub familiar-review prompts are
  hardened** against injection (#2412).

### Added
- **Unified workspace + code rail.** A consolidated workspace sidebar with a
  code rail: Changes foundation, a lazy-pty Terminal tab, a Files tab preview,
  and nav coupling with rail motion + a mobile sheet (#2359, #2374, #2375, and
  workspace unification follow-ups). Legacy code mode is retired.
- **Marketplace: category browse + installed surfaces.** Browse catalog grouped
  by category (#2399-adjacent), surfaced installed APIs and MCPs, plus new
  directory-backed skills entries and the Pretext layout skill (#2399, #2358).
- **Automations: Templates tab** with 18 curated cron templates (#2398).
- **Evals: export familiar runs** to Hermes Flight Recorder JSONL (#2402), with
  an HFR observer-hook JSONL export fix.
- **WCAG-compliant theming** across all appearances plus three a11y-first
  presets, and broad light-mode / dashboard / marketplace / familiars a11y
  passes (focus traps, AT announcements, reduced-motion) (#2353, #2355, #2350,
  #2346, #2357, #2377).
- **Project identity everywhere** — project avatars (uploaded image or monogram
  tile), identity tiles on Recent sidebar rows, board-lane avatars, comux header
  (#2354, #2360, #2365).
- **Workflow: Beads PR bridge + familiar tracking** (#2367), and prompt drafts
  enhanced without an API roundtrip.
- **Styled macOS DMG** installer window (#2400).

### Changed
- Composer moves to a `StandardSelect` primitive; evals + terminal composer
  modes removed (#2401). Home composer uses custom dropdowns and a polished
  command bar.
- Settings sidebar options flattened (#2401-adjacent); familiar-strip restyled
  (pill avatars, spring-scale hover, matched sidetrigger radius, dropped overlay
  badges) (#2392, #2393).
- Runtime vocabulary cleanup finished across copy; project scoping/ordering
  stabilized; host runtime selection scoped.
- External-PR freeze lifted for the Independence Day PR event (#2394, #2397).
- Consolidated Coven design-language reference + OpenCoven IP protection records
  added to docs (#2356, #2390).

### Fixed
- **Updater:** avoid running the direct installer after a native update failure;
  native updater installer fallback corrected (#2414, #2381).
- **Mobile/iOS:** trust the sidecar port for handoff serve (#2410); reset stale
  state and clear the bearer token when changing/reconfiguring hosts.
- **Chat streaming:** drop late/cancelled OpenClaw stream enqueues after
  close/abort (#2361, #2362); hydration-safe deep-link takeover with an
  "Opening chat…" state (#2364, #2351).
- **Home:** close/dismiss the news carousel (hover + dismiss control).
- **Familiars:** cancel stale daily-notes loads and stop the poll resurrecting a
  deleted memory row (#2352).
- **Layout:** use Next `Script` for inline boot scripts (#2366); project-picker
  and avatar sizing fixes (#2378).
- **Marketplace perf:** memoize the card and stop stale catalog loads clobbering
  the list (#2349).

## [0.0.138] - 2026-07-04

Patch release on top of v0.0.137. The dashboard cockpit becomes truthful and
navigable — the freshness pill reflects real data arrivals and doubles as a
manual refresh, and every KPI, panel, agent row, and signal drills into the
surface that owns it. Chat gains the **Host chip** arc for running sessions on
registered remote servers, the composer's control pills get a compact pass with
a warm gold accent, and browser/terminal/evals pick up fix + a11y hardening.

### Added

- **Chat** - Host chip: run chat sessions on registered remote servers, with a
  live-status popover and a shared chip module on the home composer (#2337,
  #2340, #2345).

### Changed

- **Dashboard** - the "Updated…" pill is stamped when fetched data actually
  lands (it was pinned to render time) and doubles as a manual refresh; KPI
  tiles, panel headers, agent/confidence rows, signals, and quick links all
  deep-link to the surface that owns the number; KPI deltas are colored by
  meaning (#2347).
- **Composer** - compact, content-sized control pills with a warm gold icon
  accent (#2341, #2343); the sidebar header gives the options button breathing
  room (#2332).

### Fixed

- **Home** - new tasks credit the familiar shown on the composer, and sent
  drafts no longer resurrect (#2344).
- **Browser** - forward history survives navigation, the iframe fallback
  sandbox is hardened, a listener race is fixed, and the reposition loop is
  throttled (#2335).
- **Evals** - the judge's pass/fail verdict is honored, stopped runs are not
  recorded, runs are capped per-suite, and the poll is guarded (#2333).
- **Terminal** - the screen-reader mirror stops re-rendering on hidden panes
  and the decoder resets on reconnect (#2338).
- **Mobile** - the Cave connection handoff is polished (#2342).

### Accessibility

- **Browser** - the tab strip is a real tablist with named controls, the
  collapsed toolbar is inert, and quick-open traps focus (#2336).
- **Evals** - the trend chart carries a text alternative, run lifecycle is
  announced, grader outcomes are named, and suite/progress state is marked
  (#2334).
- **Terminal** - connection-status transitions are announced to the assertive
  live region (#2339).

## [0.0.137] - 2026-07-03

Patch release on top of v0.0.136. A big **Flow** and **mobile** slice: Flow gets
a multi-pass world-class overhaul (config summaries, empty-canvas coaching,
keyboard shortcuts, working multi-select, branch labels on fan-out edges, plus
lifecycle accessibility and a ~1,600-line dead-code purge), the native iOS app
gains iPad/macOS adaptive layouts and a self-healing connection with seamless
QR/deep-link pairing, and the Library surface is faster and more accessible.
The desktop Chat and Code sidebars also land their world-class redesign.

### Added

- **Flow** - world-class overhaul across two passes: config summaries, an
  empty-canvas coach, keyboard shortcuts, memoized rails (#2327), plus working
  multi-select and branch labels on fan-out edges (#2329).
- **iOS** - iPad and macOS adaptive layouts across all tabs (#2317).
- **Mobile** - seamless pairing: QR / deep-link invites, Bearer auth, and
  rolling token renewal (#2320).
- **Board** - nudge to set a project on projectless task cards (#2319).

### Changed

- **Chat / Code** - world-class redesign of the Chat and Code sidebars (#2313).
- **Sidebar** - thread rows go full-width when not hovered (#2321).
- **Flow** - sessions launch in non-interactive mode (#2324).

### Fixed

- **iOS** - the cave connection is now self-healing (#2328).
- **Library** - fix reading-status rollback (#2325).

### Performance

- **Library** - lazy-load the surface (CodeMirror out of boot), memoize
  read-time, drop a dead type (#2325).
- **Flow** - index branch-label sources (#2330).

### Accessibility

- **Flow** - announce lifecycle events, name the nodes, and focus-trap the
  add-node & template dialogs (#2316).
- **Library** - name zoomable reader images, focus-trap the lightbox, mark
  reading progress, and `aria-current` the doc list (#2326).

### Removed

- **Flow** - purge ~1,600 lines of dead superseded workflow libs and dead
  flow-doc / workflow-graph exports (#2318).

## [0.0.136] - 2026-07-03

Patch release on top of v0.0.135. Headlined by the desktop browser fix — the
embedded native webview no longer paints over onboarding, modals, or the
command palette — plus avatar storage moving to IndexedDB (freeing the shared
localStorage quota), a unified project picker across surfaces, a
time-bucketed chat sidebar, and calendar/canvas hardening.

### Added

- **Chat** - the sidebar gains an Organize menu with a default time-bucketed
  Recent view (#2310).
- **Projects** - unified project picker: one selection UI and a one-step add
  flow across surfaces (#2307).
- **Sidebar** - the app version shows as the bottommost minimal-height line
  (#2312).

### Changed

- **Avatars** - avatar images move from localStorage to IndexedDB with a
  one-time migration, handing the shared ~5MB origin quota back to the rest of
  the app (#2306).

### Fixed

- **Browser (desktop)** - the embedded native webview yields to DOM overlays:
  it no longer paints over onboarding, modals, or the command palette, and
  navigating while covered loads offscreen and re-seats when the overlay
  closes (#2309).
- **Familiars** - avatar saves report the friendly "storage full" message
  instead of the raw browser quota error, and a refused write no longer leaves
  a phantom avatar that vanishes on reload (#2302).
- **Chat** - a task-linked chat opens in the task's project, not the first
  project (#2308).
- **Calendar** - timed events stay out of the all-day bucket, the add-day pin
  holds, and the minute tick no longer re-packs every column (#2304).
- **Canvas** - failed generations no longer leave blank tiles, sketch deletes
  ask for confirmation, and the dead canvas.css/ArtifactNode pair is removed
  (#2311).
- **Shell** - the titlebar drag lane spans the full height again (#2301).

### Accessibility

- **Calendar** - view, date, and mutation changes are announced; times and
  deadlines carry accessible names; the date popover traps focus (#2305).

## [0.0.135] - 2026-07-03

Patch release on top of v0.0.134. Continues the surface-hardening and
accessibility sweep: the **Code** surface stops showing stale file responses and
announces its save/revert/commit/PR actions, **Roles** folds into the
Marketplace as one hub, the shell's left nav/list panels are now pixel-sized for
full-width content, chat/board surfaces render at any pane or screen width, and
**Automations** audit batch C brings a kind-aware detail panel with uniform run
confirmation and action parity.

### Added

- **Shell** - the left nav and list panels are pixel-sized so content can use
  the full available width (#2299).

### Changed

- **Marketplace** - Roles merged into the Marketplace as a single hub surface
  instead of a separate view (#2295).
- **Automations** - audit batch C: the detail panel is now kind-aware, run
  confirmation is uniform across kinds, action parity across the list, and the
  surface lazy-loads (#2294).

### Fixed

- **Code** - drop stale file responses, reset the preview on project switch, and
  guard the changes poll so it can't race (#2296).
- **Responsive** - chat and board surfaces stay viewable at any pane or screen
  width (#2298).

### Accessibility

- **Settings** - announce async results, label the daemon inputs, and make the
  search jump move focus (#2293).
- **Code** - announce save/revert/commit/PR, focus-trap quick-open, and
  `aria-pressed` the toggles (#2297).

## [0.0.134] - 2026-07-03

Patch release on top of v0.0.133. A broad UI/UX + accessibility sweep: the
detail split now fills and re-fits its full width reliably, the split divider
gets a seamless magnetic even-split (no more ratio buttons), chat stops crossing
wires when you switch threads mid-stream, and Board/Automations/GitHub get
large accessibility batches. Also: the message action row swaps its redundant
Share button for privacy-safe local thumbs analytics, and the Automations
surface is lazy-loaded out of the boot shell.

### Added

- **Chat** - message action row mirrors 👍/👎 votes to a new local
  `/api/feedback/message` store so votes can seed later quality analytics.
  Whitelist-only fields, atomic writes, no message content ever egresses
  (mirrors the Salem pathfinder-feedback privacy model) (#2289).
- **Split view** - dragging a pane past the far edge collapses and promotes it;
  the divider snaps magnetically to an even split (#2280, #2283).

### Changed

- **Chat** - removed the redundant Share button from the assistant action row
  (it only copied text — the dedicated Copy button already does that) (#2289).
- **Split divider** - dropped the ⅓·½·⅔ ratio buttons in favor of the magnetic
  even-split gesture (#2283).
- **Dashboard** - removed the "Copy link" button from report pages (#2281).
- **Flow** - flow sessions launch in `nonInteractive` mode (#2287).

### Fixed

- **Shell** - the detail split now always fills the full width and re-fits when
  its width changes, closing the desktop far-right gap (#2277, #2284).
- **Chat** - switching threads mid-stream no longer crosses wires between
  sessions (#2282).
- **GitHub** - guarded the activity poll, stopped a manual refresh from eating
  drafts, and surfaced CI passing/pending state (#2286).
- **Board** - intent operations stop clobbering the full array on PATCH (#2275).
- **Automations** - audit batch A: poll guards, edit-wipe fix, run-history
  purge, and route hardening (#2278).

### Performance

- **Automations** - `AutomationsView` (~2500 lines) is now lazy-loaded like
  `BoardView` instead of shipping in the boot shell; also dropped the dead
  `workflow` automation kind (#2290).
- **Chat** - killed per-row sibling scans and an O(n²) stream buffer, gated the
  log, and made the artifact overlay a proper dialog (#2285).

### Accessibility

- **Board** - accessible names, focus restoration, scoped grab keys, and dated
  reschedule announcements (#2276).
- **Automations** - audit batch B: announcer, status labels, tab/menu
  semantics, and focus handling (#2279).
- **GitHub** - announce CRUD, label the composer, and focus-trap the action
  popover (#2288).

## [0.0.133] - 2026-07-03

Patch release on top of v0.0.132. Headline: the macOS overlay titlebar drags the
window again on external-URL webviews, and the build now fails fast on `sharp`
version skew with Next's pinned copy instead of only tripping the Windows-only
sidecar CI leg.

### Added

- **Marketplace** - ten hand-authored UI/UX skill packs under the "Design & UI"
  category: shadcn/ui + Radix, Tailwind design tokens & theming, Motion (Framer
  Motion) patterns, WCAG 2.2 AA accessibility audit, data-viz dashboard UX,
  design-system landscape, form UX patterns, empty/loading/error states,
  mobile touch UX, and command-palette keyboard UX. Each ships a long-form,
  source-referenced `SKILL.md`. `sync-marketplace.py` now honors a
  `skill.managed: "manual"` flag so these authored skill bodies stay the source
  of truth while their manifests and exports are still generated from
  `catalog.json`.

- **Supply chain** - guard against `sharp` version skew with Next's pinned copy
  in the dependency-policy test: the build now fails fast if `pnpm-lock.yaml`
  resolves more than one `sharp` version, if `sharp` diverges from `package.json`,
  or if any `@img/sharp-<native>` package drifts off it. This catches the skew
  that silently breaks the Windows sidecar bundle on every OS, instead of only in
  the Windows-only sidecar CI leg.

### Fixed

- **macOS titlebar drag** - the seamless overlay titlebar now actually drags the
  window. The webview loads from an external `http://127.0.0.1` URL, and WebKit
  only honors the `-webkit-app-region: drag` CSS hint on the native `tauri://`
  scheme — so the CSS-only approach (four prior attempts) was silently inert.
  The shell now calls the Tauri window API's `startDragging()` on pointer-down
  over empty titlebar chrome, which drives AppKit directly regardless of URL
  scheme, while interactive controls still fall through as no-drag. Also fixed
  the platform check that gated the whole titlebar mode: `navigator.platform` is
  deprecated and empty on newer WebKit, so it now prefers
  `navigator.userAgentData.platform` before falling back to the UA string.

## [0.0.132] - 2026-07-02

Patch release on top of v0.0.131. Headline: GitHub README images can be
inspected without leaving Cave, the board UI gets a focused audit pass, and the
desktop TypeScript toolchain is aligned with the Node 24 runtime.

### Changed

- **Library** - zoom GitHub README images in Cave instead of following GitHub's
  image link.
- **Toolchain** - aligned TypeScript and `@types/node` with the Node 24 runtime.

### Fixed

- **Board** - tightened card inspector remount behavior, polling guards, hoisted
  resolution state, undo snapshots, chips, and dead board UI paths.

## [0.0.131] - 2026-07-02

Patch release on top of v0.0.130. Headline: eval analysis is easier to scan,
board attachments are clearer from table to dispatch, quick chat opens on the
workspace's active familiar, and no-project chat sessions stay rooted in their
own workspace.

### Added

- **Quick-chat** - default the popover to the active familiar for the current
  workspace, so `⌘J` lands on the familiar already in focus.
- **Board attachments** - show attachment counts in board table rows and carry
  attachment names into follow-up task-chat context without inlining file
  bodies.
- **Board attachments** - drop files directly onto the inspector's Attachments
  section to stage them on a card.
- **Library** - show language and license icons in GitHub repository rows.
- **Library** - render GitHub README images, repo-relative links, owner avatars,
  homepage chips, social previews, and image lightboxes in the inline repo
  reader.

### Changed

- **Evals** - replaced the failures-by-case SVG block with labeled horizontal
  rows, untruncated stat cards, and readable failure counts.
- **Evals runs** - added pass-rate delta chips to run rows and quieted the
  attention queue styling so regressions and improvements are easier to scan.
- **Evals compare** - added verdict chips, guided empty states, and an
  only-changes empty hint to the compare tab.
- **Marketplace** - defaulted non-sensitive Netdata and Nuxt MCP URL fields in
  the setup modal while keeping sensitive API keys unset.
- **Shell** - made Marketplace and Evals split-pane layouts respond to their
  pane width instead of the full viewport.
- **Board attachments** - mark dispatched image attachments as metadata-only
  when the body is intentionally not inlined.

### Fixed

- **Evals** - keyed failure rows by stable case id and preserved non-zero
  proportional bar widths for small failure ratios; moved the new failure bars
  onto the shared eval CSS path.
- **Chat** - stopped `project access denied` 403s when a familiar continues
  chatting from its own workspace in a no-project thread.
- **Chat** - keep unregistered-cwd sessions and explicit **No project**
  selections rootless instead of falling back to the first registered project
  or the opener root.
- **Chat bridge** - preserve richer daemon error details in chat failures.
- **Quick-chat** - show loading placeholders while the familiar roster loads,
  including the tray picker.
- **Board attachments** - prevent browser file-drop navigation even when the
  inspector drop target is disabled or already at its attachment cap.

## [0.0.130] - 2026-07-01

Patch release on top of v0.0.129. Headline: the Changes panel can now commit
your working tree and open a GitHub PR, Kanban cards carry attachments through
the whole dispatch flow, and split panes are resizable.

### Added

- **Changes panel** - commit the working tree and create a GitHub PR straight
  from Cave; a server-generated, shell-safe `cave/<slug>-<stamp>` feature
  branch is derived from the commit message when on a protected/detached HEAD.
- **Board attachments** - carry composer attachments onto Task cards, forward
  them into the dispatched task chat, and add/remove attachments on an existing
  card.
- **Resizable panes** - drag to resize split pages when two or more are opened
  beside the primary page.
- **Quick-chat** - `⌘J` toggles the quick-chat dropdown.
- **Marketplace** - OpenClaw Skills are split into individual cards with
  per-skill config defaults.
- **Projects** - browse for a project folder when creating a new project.
- **Home composer** - attachment count indicator with a clear-all control.
- **Chat** - forward the composer permission mode to `coven run --permission`.

### Fixed

- **Dark theme** - model/familiar picker dropdown options were invisible in the
  dark theme; restored contrast.
- **Changes route (security)** - replaced the polynomial-ReDoS-prone
  `/^-+|-+$/g` trim in the feature-branch slug with anchored linear-time
  trims (CodeQL `js/polynomial-redos`).
- **Automations** - accessible label on the managed Run button; removed dead
  group/subrow markup.

## [0.0.129] - 2026-07-01

Patch release on top of v0.0.128. Headline: Cave clarifies Hermes mode as the
installed Hermes Agent runtime, not a bundled Hermes model selection.

### Fixed

- **Hermes runtime** - treated Hermes as a runtime-managed adapter in the model
  catalog, keeping its picker label in runtime-managed mode and defaulting new
  Hermes familiars to the synthetic `hermes-local` marker instead of a
  Nous/Hermes model id.

## [0.0.128] - 2026-07-01

Patch release on top of v0.0.127. Headline: Cave adds the first-party
OpenClaw Skills marketplace card and changes full-coven group chat to a
parallel roundtable first pass.

### Added

- **Marketplace** - added the OpenClaw Skills card to Cave's Coven collection,
  with regenerated marketplace, Codex, and role-affinity exports so the card is
  visible from the first-party plugin catalog.

### Changed

- **Group chat** - full-coven sends now fan out in parallel with shared roster
  context, so every familiar answers the same human request from its own
  identity and judgment instead of seeing earlier peer replies by default.

## [0.0.127] - 2026-06-30

Patch release on top of v0.0.126. Headline: Cave now has release-ready
travel/mobile resilience, safer group chat relay context, richer review and
automation surfaces, and stronger release CI coverage.

### Added

- **Travel mode** - added travel client state, offline chat/work queues, replay
  on reconnect, local daemon wakeup, hub daemon routing config, and hub executor
  availability so Cave can keep useful work queued across network changes.
- **Group chat** - full-coven sends can now relay sequentially with coven roster
  context so later familiars can see earlier replies in the same round.
- **GitHub review artifacts** - PR reviews and diffs can render/export as
  colored HTML artifacts, including familiar-review output.
- **Dashboard, Evals, Research, and Code** - added the dashboard cockpit and
  predictive signals, eval insights/groups management, the redesigned Research
  composer, and the latest Code surface layout passes.
- **Desktop and automations** - added tray quick chat, the header operational
  summary, all-list automation run actions, cron working-directory picking, and
  a release compatibility banner.

### Fixed

- **Mobile typing** - paused expensive shell polls while composing in inputs,
  debounced composer draft writes, and ignored late stream pushes after
  abort/close so cancelled sends no longer churn `Controller is already closed`
  errors.
- **Group chat safety** - escaped relay transcript text before embedding it in
  prompt context so user/reply text cannot break out of the coven transcript.
- **Navigation and polish** - fixed Evals deep links, desktop automation
  interaction/a11y details, and several release-line UI polish issues.

### Internal

- **Release readiness** - added secret preflight coverage, Tailscale host
  discovery proof, sidecar runtime smoke matrix coverage, and the
  cross-environment aggregate CI check.

## [0.0.126] - 2026-06-28

Patch release on top of v0.0.125. Headline: Cave now ships inline
agent-produced chat attachments, Cave-native eval templates, the latest Code
surface rebuild, and settings/home polish from the release-ready main line.

### Added

- **Chat attachments** - familiar replies can now surface files they produced as
  inline assistant-turn attachments, with allowlist-guarded file reads,
  sanitized names, bounded previews, live streaming, and reload persistence
  (#2035).
- **Evals** - added Cave-native starter eval templates for review risks, tool
  reliability, project context, merge readiness, permission blockers, memory
  hygiene, thread freshness, response confidence, eval-loop recovery, fast
  status updates, and familiar voice (#2049).
- **Code surface** - rebuilt the Code workspace around a Codex-style
  conversation and environment split, following the tab/order cleanup that
  landed on the same release line (#2077, #2081, #2084).
- **Settings** - section pages now include a compact overview header with icons
  and highlights so long settings areas are easier to scan (#2088).
- **Design specs** - added analysis-grade Evals and world-class Dashboard design
  specs for the next polish pass (#2087).

### Fixed

- **Home digest** - touch and coarse-pointer devices now use manual momentum
  scrolling instead of an unpausable auto-marquee (#2086).

## [0.0.124] - 2026-06-28

Patch release on top of v0.0.123. Headline: flow executions now show real
startup movement instead of appearing stuck at Start.

### Fixed

- **Flows** - new manual runs now mark local trigger/input steps complete
  immediately and show the first executable node as running while the daemon
  session starts producing step markers.
- **Flows** - live run polling now falls back to the daemon event stream when
  Cave/OpenClaw transcripts have not been persisted yet, so canvas and sidebar
  progress can advance during the startup window.

### Changed

- **Polling** - always-on API polls use the visibility gate path from the latest
  mainline performance work.

## [0.0.123] - 2026-06-28

Patch release on top of v0.0.122. Headline: desktop updates and the app header
are easier to use across macOS, Windows, and Linux.

### Fixed

- **Updates** - when the native desktop updater cannot finish installing, the
  Download action now resolves the direct platform installer through release
  metadata instead of dropping users on the generic releases page.
- **Desktop header** - the app header stays contained on one row and keeps
  controls clickable in macOS titlebar mode while shrinking cleanly on
  macOS, Windows, and Linux.

## [0.0.122] - 2026-06-28

Patch release on top of v0.0.121. Headline: chat generation state now survives
leaving and returning to an in-flight conversation.

### Fixed

- **Chat** - navigating away from a chat while a response is streaming no
  longer loses the live generation UI. Returning to the session restores the
  pending assistant turn, active branch, busy state, and cancel controller while
  continuing to follow stream updates through completion.

## [0.0.121] - 2026-06-28

Patch release on top of v0.0.120. Headline: flow required-input handling,
familiar eval loops, Windows runtime discovery, chat, onboarding, and
group-chat follow-ups on the mobile-mode release line.

### Added

- **Flow** - added explicit required flow inputs, a reusable required-input
  dialog, server-side required-input rejection, required badges, Deep Research
  topic prompting, vertical layout / port-flip controls, and a labelled
  Active/Inactive toolbar toggle (#1983, #1994, #1997, #1998).
- **Familiar evals** - added eval-loop control-plane wiring plus a dedicated
  eval surface for running and reviewing familiar evals (#1999, #2000).
- **Vault** - added encrypted local secrets support for Cave-managed secret
  storage (#1987).
- **Chat / Code** - added the two-way Chat / Code toggle and merged projects
  into the Chat surface (#1980).
- **Group chat** - added next-path suggestion chips for click-to-send follow-up
  prompts (#1979).

### Fixed

- **Windows runtime discovery** - Windows now launches `coven.cmd` npm shims
  through Node for prompt-bearing spawn paths, fixing `spawn EINVAL` failures in
  `/api/harnesses` and onboarding runtime discovery (#1992, closes #1993).
- **Flow** - missing required inputs now prompt from the run path, onboarding
  prompt actions align with the textarea, and Tidy / orientation re-layout
  applies in place on the canvas (#1986, #1995, #1996).
- **Onboarding** - Option A and runtime install lists now show honest empty
  states and re-probe PATH when adapter discovery misses locally installed
  runtimes (#1985, #1988).
- **Chat** - newer local session status wins over stale status, mermaid syntax
  errors no longer render as hard failures, and lightbox / expand overlays mount
  through `document.body` (#1978, #1981, #1984).
- **Group chat** - next-paths metadata is stripped from Coven replies before
  display (#1976).
- **OpenClaw integration** - launch paths now use the current session id flag
  when forwarding into OpenClaw (#1989).

### Changed

- **Cave follow-ups** - bundled small follow-up fixes on the v0.0.120 line so
  the release matches the current mainline UI and flow behavior (#1982).

## [0.0.120] - 2026-06-27

Patch release on top of v0.0.119. Headline: native mobile mode can keep the
desktop Cave reachable from phone clients without requiring terminal commands.

### Added

- **Mobile handoff** - added a default-on mobile mode toggle that reconciles the
  native Tailscale Serve host, persists the workspace preference, surfaces
  non-fatal setup warnings, and lets users copy the native host or reset Serve
  from the connect modal.

## [0.0.119] - 2026-06-25

Patch release on top of v0.0.118. Headline: the macOS desktop shell's topmost
bar is draggable again while keeping all toolbar controls clickable.

### Fixed

- **Desktop shell** - macOS Tauri titlebar mode now marks the rendered top-bar
  wrappers as drag regions, not only the outer shell row, so users can drag the
  window from the topmost Cave bar while buttons, inputs, links, and other
  controls remain `no-drag` (#1972).

## [0.0.118] - 2026-06-25

Patch release on top of v0.0.117. Headline: the current production line now
matches the `main` and `kitty/main-mirror` tree while shipping the latest chat,
flow, Feed, board-chat, screenshot, and home-composer polish.

### Added

- **Chat** - the Convo / Projects / Code mode switch now persists across reloads
  and its control is slimmed down to text-only for a quieter production surface
  (#1961, #1964).
- **Chat / Mobile** - Code mode is hidden from the compact mobile chat switch
  while staying available on larger desktop/tablet layouts (#1968).
- **Flow** - added the latest flow layout-direction controls and iOS Feed wiring
  from the production main line (#1962).
- **Docs screenshots** - added familiar Feed tab captures for desktop and iOS
  so release documentation reflects the shipped interface (#1966).

### Fixed

- **Tauri permissions** - allowed loopback browser event listeners in the
  desktop permission set so the native shell can receive local browser events.
- **Board chat** - task chats now start in the assigned project context instead
  of drifting into the wrong workspace.
- **Home composer** - removed the keyboard-hint UI and CSS from the home
  composer to keep the mobile production surface tighter.

## [0.0.117] - 2026-06-25

Patch release on top of v0.0.116. Headline: Cave no longer ships a built-in
familiar roster. Runtime familiar discovery, library routing, workflows, and
chat/document helpers now resolve familiar identities from user configuration
instead of hard-coded OpenCoven names (#1957).

### Changed

- **Familiar roster** - removed built-in familiar ids from runtime fallbacks and
  moved library workspace resolution to `~/.coven/familiars.toml`, preserving
  per-familiar research roots without assuming any default names (#1957).
- **Library** - document lookup, document chat, and rename/move paths now choose
  the configured familiar workspace by request, absolute path, or first
  configured workspace instead of a static research root (#1957).
- **Workflows** - bundled workflow templates use role-oriented ids and metadata
  rather than OpenCoven familiar names (#1957).

### Fixed

- **Regression coverage** - added source guards and API contract coverage so
  hard-coded runtime familiar rosters do not quietly return (#1957).

## [0.0.116] - 2026-06-25

Patch release on top of v0.0.115. Headline: flows get a proper production-publish
lane plus n8n-parity polish (per-node settings, duplicate node, display-note
toggle, tidy layout, expression-vs-fixed param descriptions) (#1947). Familiar
analytics finished wiring up across the stack (#1944, #1945, #1946).

### Added

- **Flow / Publish** - the flow toolbar now has a Publish action that snapshots
  the current draft into the production version, so webhook and schedule runs
  no longer pick up unsaved edits. Republish to roll the production snapshot
  forward; Unpublish to clear it (#1947).
- **Flow / Node settings** - n8n-style per-node options: `alwaysOutputData`,
  `executeOnce`, `retryOnFail` with `maxTries`, and `onError`
  (`stop` | `continue` | `continueErrorOutput`) (#1947).
- **Flow / Duplicate node** - one-click duplicate in the node detail view
  (positions, name, params, settings all cloned) (#1947).
- **Flow / Display note in flow** - per-node toggle that surfaces the node's
  notes as a subtitle on the canvas (#1947).
- **Flow / Tidy layout** - column-based auto-layout helper that respects
  sticky-note nodes (#1947).
- **Familiar analytics** - end-to-end wiring for the self-report backend,
  thread-signal card, chat-reflect trigger, and the analytics surface itself
  (#1944, #1945, #1946).

### Changed

- **Flow / Compile descriptions** - parameter logs now split expression-bound
  and fixed values so on-the-fly substitutions are easier to read at a glance
  (#1947).
- **Flow store** - `coerceFlowNodes` normalizes legacy node payloads and the
  new `disabled` / `displayNote` / `settings` / `published` fields on every
  write, so older flows upgrade cleanly without manual migration (#1947).

## [0.0.115] - 2026-06-25

Patch release on top of v0.0.114: a harness-identity fix that unblocks native
chat for aliased runtimes, onboarding/installer clarity, and reliability polish
for the terminal and chat surfaces.

### Added

- **Browser** - the tab rail opens (pinned) by default and remembers an
  explicit auto-hide choice across sessions (#1916).
- **Chat** - an inline debug/error strip below the chat surfaces the latest
  failure (#1920).

### Fixed

- **Harness identity** - canonicalize harness ids (e.g. `hermes-agent` →
  `hermes`) so an aliased familiar no longer triggers a spurious chat-bridge
  403, and dedup duplicate/aliased runtime rows in the capabilities view
  (#1921).
- **Terminal** - no longer hangs on "Starting terminal…"; added a watchdog,
  retry, and fail-visible state (#1919).
- **Onboarding** - require Coven Code at startup and make "install both" work
  (#1924); clarify the "Create your familiar" step and re-indent its config
  form (#1915, #1922).
- **Updater** - the About-page Download fetches a direct installer instead of
  the release page (#1923).
- **Familiar Studio** - "Open Brain Studio" now actually opens the Brain
  surface (#1917).
- **Home** - clear the daemon-offline banner immediately after the user starts
  the daemon (#1914).

### Changed

- Hide the add-a-new-harness/runtime panel in the capabilities view for now
  (#1918).

## [0.0.114] - 2026-06-25

Patch release on top of v0.0.113 with the next iOS utility sweep, a broader
marketplace catalog, and desktop polish for Home, Tasks, GitHub, and Flow.

### Added

- **iOS controls and notifications** - Control Center controls for reminders
  and running tasks (#1906), on-device notifications for upcoming reminders
  (#1892), and Lock Screen / StandBy widgets for the next reminder (#1897).
- **Marketplace catalog expansion** - 44 MCP plugins across 13 categories
  (#1902).
- **Home surface** - Codex-style composer + connector cards (#1907) and a
  "Jump back in" recent-chats strip (#1910).
- **Board table** - spreadsheet-grade task table striping, reorder, resize, and
  autofit (#1905).
- **GitHub view** - free-text search over the activity list (#1900).
- **Group chat targeting** - @-tag familiars to target a message at a subset of
  the coven (#1896).
- **Flow** - template gallery (#1893).

### Changed

- Removed the legacy Workflows page (#1898).
- Added `usePausablePoll` and adopted the canonical reduced-motion hook
  (#1909).

### Fixed

- **iOS navigation** - remove the empty nav-bar band atop Developer GitHub and
  Library (#1912).
- **Shell and sidebar** - align top sidepanel toggles to nav-rail button width
  (#1904) and size the New-chat icon to match the collapsed rail (#1911).
- **Chat progress** - make truncated progress-step details expandable (#1903).
- **Canvas accessibility** - fullscreen dialog, tab arrow navigation, and
  selected `aria-current` (#1895).
- **Journal accessibility** - save with Cmd/Ctrl+Enter and restore focus on exit
  (#1891).
- **Schedules** - per-row quick actions for run-now and pause/resume (#1894).
- **Eval loop panel** - guard undefined iterations (#1908).

## [0.0.113] - 2026-06-24

Another huge release: **120 PRs** building on the v0.0.112 push. The iOS app gains a real **Calendar tab**, **Library/Bookmarks**, **Journal**, **Live Activities**, **Siri Shortcuts / App Intents**, **iPad split-view** across Chats/Tasks/Developer, a **Board (kanban) view**, and an actionable **home-screen widget**. The desktop gets a new visual **Flow editor** (n8n-style), a **Marketplace** surface with credential & config collection, a redesigned **Code Projects explorer**, broad **undo** support, and a wide **accessibility sweep**. Group Chat (broadcast one prompt to many familiars) ships as the foundation for the v1 group-chat work tracked in opencoven/coven#258.

### Added

#### iOS — new surfaces
- **Calendar tab** — agenda of reminders + task due dates with per-familiar colour coding and a legend (#1844, #1885), and a calendar event-detail backdrop + outside-click dismiss with friendly errors (#1883).
- **Library** — saved reading + bookmarks (read-only) (#1863).
- **Journal** — daily reflections, read-only (#1857).
- **Board** — kanban view for Tasks with status / priority / familiar filters (#1854).
- **Live Activity** — running task surfaces on Lock Screen + Dynamic Island (#1877).
- **Siri Shortcuts / App Intents** — new reminder, "what's running" (#1880).
- **Home-screen widget** — "Up Next" widget with next reminder + task counts (#1884), then interactive buttons + deep links so widget Complete / Snooze taps roundtrip to the inbox endpoints (#1887).

#### iOS — chat, tasks, navigation
- **Quick actions on the Chats familiar rows** (#1782).
- **@-mention familiars in group chats** (#1785).
- **Group Chat ("coven")** — broadcast one prompt to many familiars (#1860).
- **Subtle haptic when a familiar's reply finishes** (#1789).
- **Failed chat replies get a visible Retry button** (#1783).
- **Rich link previews in chat** (#1798).
- **Delete confirmation, haptics, and revert feedback** in destructive actions (#1848).
- **Leading swipe to complete tasks** (#1882).
- **Accessibility pass** — VoiceOver, Dynamic Type, reduce-motion across the iOS app (#1851).
- **Removed** the Read tab in favor of the new Library surface (#1797).

#### iOS — connection & developer
- **Auto-recover the desktop connection** with launch backoff + foreground refresh (#1808).
- **Surface silent failures in the Developer surface** (#1809).
- **Paste + cleanup** on the connection setup screen (#1813).
- **iPad split-view** for Tasks (#1796), Chats (#1802), and Developer → GitHub (#1805).

#### Desktop — Flow (visual workflow editor)
- **n8n-style visual workflow automation editor** (#018ada5b — direct push, no PR number).
- **Drag-to-connect a new node + mid-edge "+" insertion** (#1861).
- **Live per-node execution overlay** (#1850).
- **Inline-edit and resize sticky notes on the canvas** (#1869).
- **Input/output data panels in the node detail view** (#1875).

#### Desktop — Code
- **Fluid-glass Projects explorer** with frosted active pill, identity tiles, sticky-header fix (#1832, #1838).
- **Projects explorer navigation** — filter, keyboard roving, monogram tiles (#1841); **right-click context menu** (#1847); **drag-to-reorder + pin favorites** (#1852).
- **Skeleton for the session changes list** instead of bare text (#1812).
- **Retry on file-preview error state** (#1826).

#### Desktop — Marketplace, Roles, Settings
- **Marketplace tab in the Roles hub** (#1823).
- **Credential & config collection** for needs-setup plugins (#1839).
- **Remote MCP endpoint validation** — Test connection button (#1867).
- **Live GitHub token validation** (#1849).
- **Permissions tab** for per-familiar project visibility; hide Submissions (#1828).
- **Searchable settings** — jump to any control across sections (#1830).
- **Skip-to-content link in the app shell** (#1780).

#### Desktop — Board & Calls
- **Per-column WIP limits** (#1864) and **overdue card highlighting + per-column quick-add composer** (#1859).
- **Extend bulk-edit** with set-priority and add-label (#1879).
- **Guard board-inspector loaders, step checkbox a11y, reduced motion** (#1876); **re-sync on window focus** so the desktop app isn't stale after external actions (#1873).
- **Undo for task delete** (deferred, no native confirm) (#1804).
- **Skeleton for the coven floor** instead of bare "Loading…" text (#1819); then the **Calls surface (floor + delegations) was removed entirely** (#1858).

#### Desktop — Chat, Command Palette, Command Center
- **Fuzzy search + score ranking** in the command palette (#1833).
- **Familiar growth & performance page** — derive signals (#99f283de), components (#e3672a3c), route (#f1809c97), styles (#ee844e8c), page composition (#dcc9c0f2), CI wiring (#850f59b1) — merged via PR #1787.
- **Skeleton-first restores** of chat history with message-shaped placeholders (#1831).
- **In-app ConfirmDialog primitive** replaces native `window.confirm` (#1810).
- **Kanban-shaped loading skeleton** instead of a spinner (#1811).
- **No-matches state** in the familiar switcher (#1837).
- **Surface usage plan consumption** in chat (#e6fb8b9e).
- **Coven workspace tabs** — rename DocsPane to CovenPane, add Coven tabs (#51c945c9).
- **YouTube collapsed-state polish** — mini bar + peek strip (#1821).

#### Calendar (web)
- **Keyboard reschedule for time-grid events** (Alt+↑/↓) (#1794).

#### Undo
- **Deferred undo for journal, vault & automations deletes** (#1814).
- **⌘Z undoes the last delete** across all undo surfaces (#1827).

#### Marketplace catalog
- **Restore catalog.json source-of-truth** (#1818).
- **OpenCoven runtime + harness submissions** (#a32fb286).

### Changed

- **Calls surface removed.** The floor + delegations surface was deleted (#1858) after the v0.0.112 introduction; the v1 server-side group-chat primitive replaces the use case it tried to address (see opencoven/coven#258).
- **Read tab removed on iOS** in favor of the new Library surface (#1797).
- **Project API** — allow human browse of familiar workspaces with id attached (#1824).

### Fixed

#### Accessibility
- **WCAG contrast** — accent-filled buttons paired with semantic foregrounds (#1793); priority pill text darkened in light mode (#1799); solid nav count-badge fill (#1791); bulk-select checkmark glyph paired with accent foreground (#1801).
- **Combobox & tablist ARIA** — /model picker combobox (#1842, #1845); calls view tablist + hidden-pause polling + honest trace counts (#1853); Roles tab bar as accessible tablist + labeled search (#1817); command-palette combobox + guard corpus loader + scroll active row (#1881); inbox feed section headings + selected-row aria-current (#1866); active conversation row aria-current (#1840); board card-stack row actions keyboard-accessible (#1878).
- **Voice + status** — announce voice-call status with friendly error messages (#1862); announce the /model picker (#1845).
- **Coven floor** — hidden-pause polling, load guard, reduced motion (#1856).
- **Reduced motion** honored for JS-driven smooth scrolling (#1784).
- **Icon-only buttons** — accessible names on close buttons (#1846).
- **Docs surface** — don't iframe un-embeddable tabs + complete the tablist a11y (#1829).
- **Title tooltips for truncated text** — calendar chips (#1786), library doc filenames (#1792), dashboard cockpit rows (#1795), workflow & step labels (#1800), code-block filenames (#1803), journal labels (#1806).

#### Stability & races
- **Stable DndContext ids** to stop dashboard hydration mismatch (#1790).
- **Day-fetch race guard** + keyboard/chronological day nav in Journal (#1788).
- **Guard async setState** after Canvas tab unmounts (#1825); workflows runs/layout fetch races + setState-after-unmount (#1820); schedules polling paused while hidden + guard async fetches (#1834); inspector memory loaders guarded against stale/post-unmount responses (#1870).
- **Daemon offline banner** stays sticky against a flapping daemon (#1874).
- **Onboarding** — Maintenance prune Check now offers Delete on daemon-native prune (#1865); detect `coven` CLI / `coven-code` install + version status (#1868).

#### Chat & familiars
- **Chat prefers opened-session familiar** (#661d85ab).
- **Empty-state hover affordance polish** (#c0fb3a1e).

#### GitHub & misc UI
- **GitHub compact header controls aligned + standardized heights** (#a2e3e734, #1781).
- **RelativeTime for PR comment timestamps** (#1807).
- **Suppress the native search-cancel glyph** on the shared SearchInput (#1835).

### Documentation

- **Project README** added (#1886).
- **Marketplace docs** — document configuration/validation + deferred work (#1872).
- **OpenMeow references scrubbed** (#1855) — aligns with opencoven/coven#256.

### Testing

- **Vitest** — ignore generated build artifacts (#358fe2f3); align local test discovery (#94728dd7); drop TSX-only render tests (#f38c5656).
- **Sessions/prune** — regression guard for dry-run wouldPrune contract (#1871).


A huge release across the board: 168 PRs that bring the **iOS app to feature parity** with the desktop on chat, tasks, library, reminders, GitHub, and theming; promote the **Gantt** to a real planning surface; layer **bulk actions + undo toasts** across every list-driven view; and add a **familiar `Calls` surface** that visualizes delegation activity.

_Note: this entry also folds in roughly two dozen UI/automations/permissions PRs that shipped in v0.0.109–0.0.111 without their own CHANGELOG entries (#1574–#1592 range). Future releases should keep `[Unreleased]` up to date as work lands._

### Added

#### iOS — chat
- **Liquid-glass theming arc** — theme-tinted glass chrome across chats first (#1770), then sheets/cards/connection surface (#1776), overlays/menus/tab chrome (#1772), sheets (#1757), inset-grouped lists (#1752), detail & settings screens (#1771), and a second depth pass that replaces remaining system fills (#1777).
- **Desktop theme follow-through** — the iOS app consumes `/api/theme` so the chrome matches the desktop (#1720); the desktop theme background shows behind the chat transcript (#1760) and through browse lists (#1746); inline-code in chat picks up the desktop theme colour (#1769).
- **Appearance controls** — "System" option that follows the device (#1756), independent light/dark override (#1747), and per-token theme overrides with a manual Resync to phone button (#1754).
- **Chat thread management** — pin (#1665), archive (#1663), mute notifications (#1673), rename (#1655), duplicate (#1682), browse by familiar (#1636), reorder familiars in the Chats tab (#1662), search threads from the Chats tab (#1669), search messages within a thread (#1715), persist unsent drafts per thread (#1697), bulk-delete threads in a familiar's chat list, bulk-select to archive or delete many (#1694), and date dividers between messages from different days (#1721).
- **Chat composer & display** — swipe-to-reply quotes a message into the composer (#1775); chat empty state + surface pull-to-refresh errors (#1736); chat message timestamps and editable task title & dates (#1708); expand & copy code blocks (#1640); attach multiple images plus hardware-keyboard shortcuts (#1699); landscape support in chat with tap-to-enlarge tables/diagrams/images (#1615); live streaming markdown, user-message markdown, native image zoom, and Reader upgrades (#1658); full-screen Reader for assistant replies and task notes (#1641, #1633); thread-list swipe parity, delete confirmation, return-to-send (#1660); native `/model` slash command to switch the chat model on the phone (#1744); per-chat model control — see and change a chat's model (#1730); familiar presence dots on the chat list & header (#1773); unread activity badges on the chat list (#1779).
- **Chat import/export** — export a thread as Markdown (#1678), export all chats as a `.zip` (#1685), export selected threads as a `.zip` from bulk-select (#1695), and import a thread from Markdown (#1680).

#### iOS — tasks, reminders, library, GitHub
- **Reminders** — Reminders view with bulk-select delete (#1728), reminder actions (done, snooze, dismiss) (#1737), bulk actions on selected reminders (#1740), select reminders by status in bulk-select (#1743).
- **Tasks** — manage status, priority, steps, and delete from the Tasks tab (#1635); group Tasks by Status/Project/Familiar/Priority (#1630); edit task notes from the detail view (#1651) with markdown rendering and full-screen Reader (#1638); add, remove & reorder checklist steps in a task (#1714); search tasks within their familiar scope (#1661); search the GitHub tab and sort tasks within groups (#1677).
- **Library** — Read sort, chat pull-to-refresh, terminal/icon a11y labels (#1679); add a "Chat with this doc" tab to the library viewer; bulk-select for the Bookmarks & GitHub lists (#1723); bulk-select to remove many reading items at once (#1705).
- **GitHub on iOS** — drop familiar-tagging from GitHub comments and add file attachments (#1648).
- **Settings & navigation** — restore Settings as a tab with About/version, disconnect confirm, and step haptics (#1687); Dynamic Type for toast/menu text plus Reduce Motion gating (#1774); remove the Canvas bottom tab and open on Chats (#1644); polish code browser file tree.

#### Desktop — board & gantt
- **Gantt evolution** — Day/Week/Month zoom plus Jump to Today (#1631); "group by Task" with step bars and click-to-focus groups (#1626); Familiar grouping in the All-familiars scope (#1628); show owner in task-grouped Gantt and colour bars by familiar (#1666); flush-left timeline plus drop redundant Owner column in by-familiar view (#1664); remove the Owner column from Gantt views (#1671); familiar colour legend in the by-familiar Gantt (#1670); make unscheduled tasks an expandable, schedulable tray (#1632); widen the task column so titles aren't truncated (#1675); drag bar edges to resize task start/end dates (#1624); clearer, narrower timeline-zoom control (#1683); auto-center on today, quick-schedule presets, status filter (#1690); month band, weekend shading & today-column highlight (#1702); overdue bar markers plus drag a tray task onto the timeline (#1719); re-center on zoom change plus keyboard reschedule (#1732); pinch / ⌘-scroll to zoom the timeline continuously (#1778); undo a gantt drag-reschedule (#1727).
- **Board** — bulk-select cards to move/assign/delete many at once (#1659).

#### Desktop — chat, projects, library, workflows
- **Bulk actions + undo toasts** — bulk-select to delete chats in a project card (#1602); bulk-select to delete/archive many chats (#1694); make chat & project bulk-delete undoable (#1759); make library bulk-delete undoable (#1735); bulk triage in the dashboard action inbox (#1742); a delete button on the chat session header (#1603).
- **Projects** — right-click context menus on projects and sessions (#1706); type-ahead jump in the keyboard navigation (#1724); "Move to project" submenu in the session context menu (#1729); rich session rows + project stat line (#1696); keyboard navigation + touch-visible row actions (#1700); motion polish + cross-project-move undo toast (#1712); persist expand/collapse and add a list-density toggle (#1689); virtualize session rows via `content-visibility` (#1718).
- **Chat — model & branching** — move model selection into the `/model` slash command (#1739); inline conversation branching on web (#1645); rename the Familiars tab to Chat, and scope sessions/projects by familiar grants (#1657).
- **Library** — "Chat with this doc" tab in the library viewer.
- **Workflows** — attach skills, MCP servers & API calls with inherited permissions (#1681); live per-step run progress with per-step debug detail (#1684).
- **Automations** — familiar scope (persisted field, row avatars, multi-select filter) (#1577); create + delete + skill picker (#1580); run-now plus run history (#1583); expandable run logs plus outcome-colored last-run badge (#1584); live-poll runs while in flight, with a visible cmd-click filter hint (#1590).

#### Desktop — calls, calendar, palette, dashboard, docs
- **Familiar Calls surface** — wire the Calls (familiar activity + delegation traces) surface into navigation (#1711); ⌘⇧C shortcut and active-call badge for the Calls surface (#1716); 3D trace-graph and coven calls visualization (#1701); render-virtualize for performance.
- **Calendar** — click an empty month day to pre-fill the add form (#1764); bug-fixes + polish for all-day overflow, month sorting, live now-line (#1751).
- **Palette** — switch board view + recency-sort tasks (#1710).
- **Familiars scope** — multiselect familiar scope in the top-bar avatar strip (#1625); extend multiselect scope to Calendar + Journal (#1627).
- **Docs** — add an in-app Docs surface embedding `docs.opencoven.ai` (#1595).
- **Schedules** — bulk-select reminders.

#### Cross-cutting UI
- **Time & density** — compact/verbose timestamp density preference (#1586); subscribe timestamp surfaces to density pref so the toggle applies live (#1591, #1596, #1597, #1599); unify category-B bare-compact timestamps onto canonical `relativeTime` (#1601); exact-time hover tooltips on bare relative timestamps (#1607, #1608).
- **Empty states & skeletons** — actionable empty states for GitHub + Workflows surfaces (#1604); skeleton loading states on 5 more surfaces (#1610); adopt skeleton/empty/relative-time conventions in 3 stragglers (#1672).
- **Shortcuts** — complete the keyboard-shortcut catalog (Terminal + Browser groups) (#1605); cover the keyboard-shortcuts sheet (⌘/ and ?) in e2e tests (#1619).
- **Menu-bar** — show all familiars in the top bar, not just 6 (#1588); standardize top-bar icons + buttons smaller/on-token (#1592); "Avatars shown" appearance setting; default to pinned-only (#1598).
- **Reports** — shared hover-able sparkline on cockpit + daily-report metrics (#1585).
- **Tooltips** — hover tooltips on truncated names/titles so full text is recoverable (#1612).

### Changed
- **OpenClaw bridge** — defined the bridge contract (#1693) and extracted bridge helpers (#1614) to firm up the boundary between Cave and OpenClaw.
- **Projects view** — split the monolith into a component tree (#1734).
- **Terminal** — dedup xterm setup + touch Find + a11y label (#1763).
- **Stores** — DRY four hand-rolled atomic writes onto `writeJsonAtomic` (#1621).
- **Security guard** — centralize the duplicated `isLocalOrigin` route guard (#1618).

### Fixed
- **Accessibility** — keyboard + screen-reader semantics across library, browser, calendar, workflows (#1767); arrow-key navigation for library list rows (browse mode) and drop `as any` casts (#1768); VoiceOver labels for status icons in chat / reading / tasks (#1753); GitHub keyboard row nav + memoization + polling pause (#1765); file-tree a11y + resilient loading on project-tree (#1761); markdown renders inline formatting inside table cells (#1629).
- **Theme** — make the theme-store path env-overridable (`COVEN_THEME_PATH`) (#1758); publish `/api/theme` tokens as resolved sRGB hex (#1733); rasterise theme tokens to sRGB hex (fixes ineffective #1733) (#1738).
- **iOS** — readable chat markdown in light mode (#1741); centre content on iPad instead of stretching edge-to-edge (#1762); render assistant replies — never blank when markdown bundle missing (#1639); hide desktop slash commands; drop the non-interactive GitHub user chip from the Developer tab (#1766); remove duplicate `notesHeight`/`notesReader` `@State` in `TaskDetailView` (#1643); streamline mobile chat and maintenance.
- **Chat** — order chat list by last message, not last viewed (#1642); branch the first exchange and validate switch target (#1647); remove the redundant delete from the overflow menu (#1606); allow familiars to roam granted projects; style voice call overlay.
- **Calendar/Gantt/Board** — gantt cleanup: dead CSS, coalesced keyboard reschedule, task-mode steps, memo (#1748); standardize tasks toolbar control heights to 30px (#1755); gantt legend labels match the board's actual statuses (#1668); standardize gantt toolbar control styling (#1709); enlarge the gantt status legend dots (#1713).
- **Permissions** — let the local human browse projects without a familiar (#1676); let the human browse familiar workspaces (project-tree 403) (#1698); bootstrap legacy familiar project grants (#1589); add project permission checks and grant APIs; guard mobile project API access; guard library chat document reads.
- **Stores** — atomic JSON writes for the inbox/config/runs/prefs file stores (#1617).
- **Familiar Studio** — clarify inherited runtimes; stop truncating the section-tab labels (#1703).
- **Capabilities** — backfill harnesses the daemon aggregate omits (#1616).
- **API** — add API contract entry for `/library/chat` (un-red main) (#1692).
- **Cave-projects** — eliminate ReDoS in `normalizeRoot` (CodeQL #65) (#1686).
- **Copy** — route GitHub copy buttons through context-safe `copyText` and add `useCopy` hook (#1611).
- **Menu-bar** — size top-bar action icons to the text (1.15em, not 22px) (#1578); bump top-bar action + search icons to 1.35em (#1579); match top-bar icons to the sidepanel toggle size (#1581); standardize top-chrome icons to the avatar size (16px) (#1582); shrink top-bar avatar tiles to match the compact chrome (#1594); size avatar tiles to match the action-button height (28px) (#1600).
- **Settings** — remove duplicate timestamp-density toggle (#1587).
- **Projects** — context-menu focus-return + dedup the undo toast (#1745).

### Performance
- **Calls** — remove the Three.js 3D delegation graph (drop the `three` dep) (#1722).
- **Projects** — render-virtualize session rows via `content-visibility` (#1718).

### Refactor / Chore
- **Dead code removal** — 8 dead component files (#1620); orphaned `CovenFloor` + `FamiliarStatusCard` (#1609); the dead `ShellNav*` cluster + unused `SkeletonGrid` export (#1622); the dead pre-cockpit dashboard cluster (#1623); rip out dormant Canvas feature on iOS.
- **UI underline tabs** — migrate Familiar Studio drawer + Inspector tab rows onto shared underline Tabs (#1574).
- **UI focus-return + CSS-driven undo toast** — deeper context-menu focus-return (#1750).
- **Docs** — define workflow-first branch hygiene (#1646).
- **Tests** — guard desktop theme adoption on iOS (#1725); allow notes task updates on iOS.

## [0.0.108] - 2026-06-20

Patch release: onboarding daemon readiness, Library loading polish, and GitHub detail-panel scroll containment.

### Changed
- **Onboarding** — Cave now starts the daemon before familiar creation, keeps the familiar creation actions disabled until daemon health is ready, and surfaces daemon start diagnostics such as exit code, stderr, and stdout.
- **Library** — the Library rail can load collection metadata without reading document bodies, defers full document loading until the Docs section is active, and avoids stale async updates when closing quick-open or switching previews.

### Fixed
- **Library** — the right list panel now expands only from the pinned/toggled state instead of hover timers.
- **GitHub** — the issue/PR detail panel is contained to the workspace height so hover/async content does not make the parent scroll.

## [0.0.107] - 2026-06-19

Patch release: a desktop UX pass on the left sidebar and the top menu bar, plus an in-panel YouTube viewer.

### Added
- **Companion-rail video tab** — a "Video" toggle in the right companion panel splits it into a resizable bottom pane with a YouTube viewer; the editable bar accepts any YouTube link, video ID, or playlist (#1025).

### Changed
- **Left sidebar declutter** — the familiar scope switcher and "New session" button moved out of the left panel (they already live in the desktop top menu bar and the mobile top bar), so the nav flows directly under the wordmark and sits flush against the panel edge (#1029). The panel now opens at the same width as the right companion panel, and the WORK/KNOWLEDGE/TOOLS section labels are widened (#1032).

### Fixed
- **Top search bar** — the desktop menu-bar search no longer clips or strands its icon under screen magnification: the bar grows to fit and the search icon scales with the text and stays centered (#1034).

## [0.0.105] - 2026-06-18

A coding-experience arc: turning the Projects/Code surfaces into a Codex/Cursor-class workspace where familiars (the coding agents) sit beside the files, editor, terminal, and change review.

### Added
- **Code workspace** — a top-level Code surface (⌘0) that places a familiar chat beside the project's file tree, editable preview, terminal, search, and git change review in one resizable IDE-like layout, with a Chat/Code switcher on mobile (#939, #944).
- **Project search** — ripgrep-backed search across the open project with a regex toggle and results grouped by file; clicking a match opens the file, scrolled to and briefly highlighting the matched line (#932, #934).
- **In-app editing** — files can be edited in place and saved through a CodeMirror editor with syntax highlighting and line numbers themed to the app palette; `Cmd/Ctrl+S` saves, `Esc` cancels (#937, #942, #943). `.mjs`/`.cjs` files are previewable and editable (#950).
- **Change review** — a Files/Changes toggle surfaces the project's git diff, per-file revert, and checkpoints right beside the files (#940).
- **Chat ↔ editor links** — file paths in a familiar's tool calls (#941) and in its prose, e.g. `src/foo.ts:42` (#946), are clickable and open the file in the Code workspace at the referenced line.

### Fixed
- **Code workspace** — the unified surface now shows the coding panes (file tree, editor, search, change review), not just a terminal (#949).

## [0.0.104] - 2026-06-18

Patch release: the Workflow Studio's **Play** now actually runs a workflow, plus terminal-split survival, a fullscreen diagram viewer, and assorted UI polish.

### Added
- **Workflows** — pressing Play now executes the workflow: when the daemon has no native engine, Cave compiles the manifest into an orchestration prompt and spawns a real agent session that carries out the plan, recorded in run history with an "Open in Chat" jump to the live thread. Only a fully offline daemon falls back to the honest plan preview (#923).
- **Workflows** — the spawned run session is now attributed to its familiar on the daemon, not just in Cave's local state (#928).
- **Chat** — fullscreen zoom/pan viewer for Mermaid diagrams (#922).
- **Theme** — Ember retheme into Vintage Paper (tweakcn port) (#929).

### Fixed
- **Terminal** — splitting a pane no longer tears down the shell into a dead/blank pane; panes can also be dragged by their title bar to reorganize the layout (#925).
- **Sidebar** — Recent Activity items now navigate to their session (#924); familiars fall back to their glyph when an avatar image fails to load (#921).
- **Chat & roles** — full-width role rows and a tighter session rail (#926), with the stray left whitespace removed from the session list (#927).
- **Mobile** — the handoff flow produces a working invite link/QR even when Tailscale Serve fails to start (#931).

## [0.0.103] - 2026-06-18

Patch release: respect persisted home navigation state after the v0.0.102 chat-width release.

### Fixed
- **Shell** — reverted the forced home-screen nav reopen so fresh desktop launches still default open, but a deliberate collapsed nav stays collapsed across reloads and app launches (#920).
- **Windows OpenClaw bridge** — Cave now resolves and launches npm `openclaw.cmd` shims safely, so OpenClaw-backed familiars such as TARS do not require a hand-built `openclaw.exe`.
- **OpenCoven tools update** — updating the Coven CLI from Cave now best-effort stops the running daemon first and surfaces clearer guidance if Windows still has `coven.exe` locked.

## [0.0.102] - 2026-06-18

Patch release: full-width chat composition polish and a desktop launch affordance after 0.0.101.

### Fixed
- **Chat** — conversation threads now span the full chat pane, and user message bubbles use the wider desktop pane while preserving right-aligned turn ownership (#917, #918).
- **Shell** — desktop launches on the home screen now reopen the left nav even if a previous session persisted it collapsed (#919).

## [0.0.101] - 2026-06-18

Patch release: mobile handoff diagnostics, model catalog cleanup, context-meter wiring, board and role polish, and the pending familiar-avatar/git-hooks/workflow WIP after 0.0.100.

### Added
- **Chat** — context meter in the header is wired to model selection at send time (#911).
- **Board** — added a Clear done action for completed cards (#910).
- **Familiars** — landed the pending familiar-avatar route/test work alongside git hook coverage and workflow updates (#912).
- **Mobile handoff** — invite links are shown directly in the modal, and dev-mode failures now explain that plain `pnpm dev` lacks the signed access token and point developers to `pnpm mobile:tailscale` or the packaged app (#907, #916).

### Fixed
- **Mobile handoff** — Tailscale Serve parsing is more tolerant, and the handoff control uses the mobile-phone icon (#905).
- **Models** — cleaned up the Claude Fable 5 / Opus 4.8 catalog sequence so unsupported Fable 5 is removed and Opus 4.8 remains available (#908, #913, #915).
- **Home** — model selector styling now matches the familiar dropdown pill, and the selector uses a native select so the menu is not clipped (#903, #904).
- **Studio** — inline tab-strip height matches familiar-list rows (#902).
- **Roles** — widened the role-card capability-label column so "Workflows" is not clipped (#914).

### Polished
- **Roles** — density pass on the role and capability map (#906).

## [0.0.100] - 2026-06-17

Patch release: Salem perch proximity polish, companion rail alignment fixes, next-path chat suggestions, and mobile handoff quality-of-life updates after 0.0.99.

### Added
- **Chat** — assistant responses can surface model-generated next-path suggestion chips to keep follow-up work moving (#898).
- **Mobile** — handoff now auto-copies invite details and includes small UI refinements for the mobile bridge.

### Fixed
- **Shell** — companion rail tab strip aligns cleanly with the corner side-panel trigger (#899).

### Polished
- **Salem** — the perch starts smaller and translucent, grows on cursor approach, and uses a brighter approach glow (#896, #897).

## [0.0.99] - 2026-06-16

Patch release: Windows first-run daemon startup fix and a Salem typecheck guard after 0.0.98.

### Fixed
- **Windows setup** — Cave now resolves npm-installed `coven.cmd` shims from `%APPDATA%\npm` / `npm_config_prefix`, preserves Windows PATH delimiters, and starts the daemon through shell mode for the fixed `coven daemon start` command. This fixes the welcome screen reporting `covenCli.ok: true` while the daemon button still surfaced "Coven CLI not found on PATH."
- **Salem** — restored the floating Salem perch `retreat` prop and right-edge retreat behavior so the workspace typecheck stays green.

## [0.0.98] - 2026-06-16

Patch release: capability inspector text-size polish, a more dramatic shell sparkle, and saved workflow node-position updates after 0.0.97.

### Fixed
- **Capabilities** — mono Path/Command text now applies only the compact `9.5px` class instead of losing to the base `11px` class in the cascade (#892).

### Polished
- **Shell** — corner-trigger sparkle now casts with a brighter, more dramatic pass (#893).
- **Workflows** — refreshed saved node positions for `curate-reading-list` and `research-brief`.

## [0.0.97] - 2026-06-16

Patch release: per-session branch-diff in the new recent-activity roll-up, magic corner sidepanel triggers (now click-to-open), Salem perch polish, and a sweep of capability-inspector polish after 0.0.96.

### Added
- **Activity** — recent-activity roll-up in the left panel + a top-right inbox toast (#880).
- **Activity** — per-session branch diff in the roll-up: each session's own branch vs the repo's default base, cached per `(root, branch)` (#883).
- **Shell** — corner sidepanel triggers cast from a distance (proximity-glow magic triggers) (#881).
- **Salem** — icon perch label; always hide the perch when the side panel is open (#888).
- **Workflows** — saved node positions for the `prepare-social-post` workflow (#886).

### Fixed
- **Chat** — session-row meta no longer overlaps in the narrow Companion Rail (#874).
- **Capabilities** — skill description now renders in the inspector Detail row (#875).
- **Shell** — tightened panel-toggle proximity-glow range (250→160px) (#884).
- **Shell** — corner triggers are click-to-open; drop the proximity auto-open behavior (#890).
- **CSS** — dropped orphaned `.chat-scope-tabs__new` styles (#877).

### Polished
- **Capabilities** — Detail/Warning clamps to 3 lines with Show more/less (#876).
- **Capabilities** — Show more/less toggle uses accent-color (#879) and tighter type (#882).
- **Capabilities** — Detail/Warning value text and mono Path/Command text use compact reference sizing (#885, #887).

## [0.0.96] - 2026-06-16

Patch release: GitHub org/repo filtering improvements, Codex-style floating panel toggles, an expanding chat right-panel, Agent Completion Reports, and theme/header fixes after 0.0.95.

### Added
- **GitHub** — selecting a repo now locks the Org filter to that repo's org, and grouping is a `None · Org · Repo` segmented toggle (#831).
- **Shell** — Codex-style floating panel toggles in the top corners.
- **Chat** — the right side panel can expand to cover the chat surface (#829).
- **Reports** — an Agent Completion Report schema + markdown generator.

### Fixed
- **Appearance** — imported tweakcn themes map onto Cave's semantic tokens.
- **Headers** — per-familiar role group headers use the shared clear-header treatment.

## [0.0.95] - 2026-06-16

Patch release: reminders gain links and editing, the Companion panel gets an in-panel collapse trigger, a new Familiar Studio Contract tab, workspace-sourced avatars, and more header/polish fixes after 0.0.94.

### Added
- **Reminders** — a `link` parameter (URL / board card / chat session) on reminders, shown as a routing chip in the detail panel, plus full **edit** of an existing reminder (title / when / recurrence / link) via the reused reminder modal (#826).
- **Companion panel** — an in-panel collapse trigger in the panel header, mirroring the left sessions rail's Hide button (#822).
- **Familiar Studio** — a Contract tab that tests a familiar's adherence to the Familiar Contract.
- **Familiars** — source avatars from the workspace `avatars/` dir, with the workspace avatar taking precedence (#821).

### Fixed
- **Changes** — allow the git Changes panel for daemon-known session roots (#d9a67288).
- **Headers** — consistent "clear header" treatment for library timeline groups, schedules sections, and workflow library group headings.

## [0.0.94] - 2026-06-16

Patch release: a chat composer and projects/sessions overhaul, configurable panel shortcuts, inline Familiar Studio in Settings, new research workflow templates, a markdown-rendering refactor, and a broad sweep of header/theme polish and accessibility fixes after 0.0.93.

### Added
- **Chat** — composer **thinking-effort** and **response-speed** controls (persisted), **quote replies**, and chat-project inference that groups the session rail by project (#798-equivalent composer/projects work in #801, #808).
- **Chat** — render assistant prose in Inter, and render ` ```mermaid ` diagrams via `@create-markdown/preview-mermaid` (#778, #786).
- **Sessions** — session git/PR context (branch / worktree / linked PR) surfaced in the rail (#801).
- **Shortcuts** — configurable panel-toggle keyboard shortcuts (#798).
- **Settings** — full Familiar Studio inline in Settings → Familiars (#802); per-runtime model picker with gated `--model` passthrough (model parity) (#791-era, #0399a089).
- **Board** — task-chat project selector / project-assignment picker in the card inspector and new-card flow (#801, #40ad738e).
- **Workflows** — new `research-brief` and `synthesize-sources` templates (#799).
- **Tasks** — nudge completed chats toward archive (#810).
- **Library** — a `/` quick-open palette across library content (#790).
- **Appearance** — a 4-level UI corner-radius control (#791).
- **Rail** — restored the "Open full memory →" button and folded the magnifier Inspector into the brain Memory tab (#785, #788).

### Changed
- **Markdown** — message-bubble now renders via `renderAsync` custom renderers instead of positional regex substitution (#800).
- **Performance** — ship only the Phosphor icons the app actually uses (~3.5 MB lighter) and reduce packaged sidecar size (#793).
- **UI polish** — uniform background across all themes (incl. custom), standardized "clear header" treatment across board / calendar / GitHub / rail section headers, sidebar spacing/rhythm, and new-chat start screen layout (#791, #803, #805–#807, #812, #813, #816).
- **Schedules** — split into Reminders and Automations.

### Fixed
- **Rail** — suppress the bare default-branch (`main`/`master`) suffix in session titles when it carries no signal (#809).
- **Honesty** — calls show the real trace count instead of capping at 30; chat reports model-application state from the run outcome, not echo alone (#795, #796).
- **Clipboard** — copy buttons work off-localhost (Tauri webview / Tailscale) (#772).
- **Accessibility** — focus-trap/Escape in workflow dialogs, accessible Connect-GitHub modal, board inspector row actions reachable by hover and keyboard (#58d80641, #6ab94b8b, #f97bba0a).
- **Misc** — keep the desktop left panel open on selection, surface bookmark-save failures, preserve familiar model-id casing, cap Pill-level card radius at 20px, and release-pipeline fixes (FUSE-less AppImage, foreign-sidecar pruning) (#776, #777, #784, #794, and others).

## [0.0.93] - 2026-06-15

Patch release: ships the familiar sessions polish, board project grouping, Delegations trace recovery, and chat runtime-scope hardening work after 0.0.92.

### Added
- **Familiars** — redesigns the familiar sessions surface around the Familiars header, moves familiar switching into the chat top bar, and restores uploaded avatar images across Cave (#746, #749).
- **Board** — groups task cards by Project in Kanban swimlanes and table sections (#755).
- **Chat** — injects familiar daily memory startup context into local familiar chat prompts and enlarges familiar avatars in assistant turns (#750, #752).
- **Delegations** — infers familiar-to-familiar traces from session initiator provenance, so Cave-visible sessions started by another familiar appear in the Delegations graph even without an explicit call ledger entry.
- **Chat** — routes Markdown links in assistant turns into the companion browser sidepanel while preserving right-panel collapse behavior (#763).

### Fixed
- **Release workflow** — installs platform runner dependencies needed by release builds (#747).
- **Familiars** — downsizes large uploaded avatar images before storage (#751).
- **Capabilities** — restores Markdown/Codex automation descriptor previews after the #742 regression (#753).
- **Layout** — tightens Cave sidepanel spacing (#748).
- **Runtime scope** — refuses invalid local project roots instead of silently falling back to the home directory, and injects a runtime filesystem boundary into Cave-launched harness prompts so sessions know to stay inside their declared local or SSH root (#763; OpenCoven/coven#230).

## [0.0.92] - 2026-06-15

Patch release: ships the post-0.0.91 hardening and Cave polish sweep.

### Added
- **Salem Pathfinder** — adds the Home entry point, deterministic pathfinder cards, Save-to-Board flow, local feedback capture, and eval fixtures (#703, #724, #727, #730).
- **Familiars** — replaces the scope dropdown with the horizontal dock, adds the sleeker Studio/dock surfaces, moves the switcher into the top bar, and gives the sidebar switcher a legible labeled trigger (#701, #722, #723, #729, #741, #744).
- **Capabilities** — expands rows with inline inspector details and previews supported Markdown/Codex automation descriptors safely (#732, #737, #742).
- **Calls** — surfaces delegation attention summaries in the calls graph (#740).

### Fixed
- **Security** — hardens daemon session APIs, launch cwd handling, local PDF serving, memory and skill file reads, checkpoint diff hooks, and sidecar dependency integrity (#705, #711, #715, #718, #719, #720, #721).
- **Terminal** — locks down PTY websocket auth while restoring credential-less loopback and verifying peer address for the local desktop path (#708, #714, #735, #738).
- **Mobile/Tailscale** — requires signed native access, avoids leaking handoff tokens, keeps proxy source checks same-origin, and fixes sidecar-token requests through Tailscale Serve (#706, #709, #710, #712, #713, #716, #739).
- **Library** — dedupes table-of-contents heading IDs so duplicate React keys do not break the reader (#731).
- **Memory** — blocks symlink escapes while preserving valid reads under a symlinked root (#717, #736).
- **Workflows** — pins the collapsed right-panel toggle to the top (#734).

## [0.0.91] - 2026-06-15

Patch release: tidies the GitHub PAT button.

### Changed
- **GitHub** — when a PAT is connected, the toolbar button is now icon-only (key icon, no "PAT connected" text), with an aria-label for accessibility; the disconnected state keeps the "Add PAT" text (#688).

## [0.0.89] - 2026-06-15

Patch release: the top-bar familiar switcher is always available.

### Fixed
- **Top bar** — the familiar switcher box now shows even before a familiar is active (e.g. on Home), falling back to the first familiar, so it's always reachable to make a selection (#684).

## [0.0.88] - 2026-06-15

Patch release: a familiar switcher in the top bar.

### Added
- **Top bar** — a familiar switcher box showing the active familiar; click it to open a picker and switch familiars, on desktop and mobile (#679).

## [0.0.87] - 2026-06-15

Patch release: positions the mobile scroll-to-bottom button correctly.

### Fixed
- **Chat** — the mobile scroll-to-bottom button now hugs just above the composer instead of floating high in the transcript (its `bottom` offset was tuned to the composer's actual height) (#674).

## [0.0.86] - 2026-06-15

Patch release: finishes repairing the auto-updater (the GitHub PAT no longer writes inside the signed bundle) and fixes the mobile scroll-to-bottom button.

### Fixed
- **Updater** — the in-app GitHub PAT form no longer writes `.env.local` inside the read-only, code-signed `.app` bundle (it resolves to a writable per-user path, read back via the vault resolver). This was the last of the runtime writes that broke the bundle's signature seal and the in-place auto-updater (#657).
- **Chat** — the mobile scroll-to-bottom button now renders correctly. It used `float: right` with `position: sticky`, which broke sticky positioning in the iOS WKWebView so the button landed too high or not at all; it now right-aligns with `ml-auto` and sits above the composer (#662).

## [0.0.85] - 2026-06-15

Patch release: a recoverable update flow, a mobile task-page fix, and the chat rail redesign on top of 0.0.84.

### Fixed
- **Updater** — a failed native install no longer dead-ends. The settings row and banner now surface the real failure reason and offer a working manual Download (release page) plus Retry, so the update is always reachable (#642).
- **Mobile** — the board card "task page" drawer header now clears the iOS status bar / Dynamic Island, so the title and close button are no longer occluded (#640).

### Changed
- **Chat rail** — modern redesign with a nav block, counted sections, and a familiar strip (#644).
- **OpenCoven tools** — added tool update controls.

## [0.0.84] - 2026-06-15

Patch release with capabilities, library, and iOS fixes on top of 0.0.83.

### Fixed
- **Capabilities** — the skill markdown preview now renders for real skills. The daemon reports a skill's folder path, so the preview resolves `<folder>/SKILL.md`, strips YAML frontmatter, and falls back to the description when no `SKILL.md` exists.
- **Library** — reading list sections now order Want to Read → Reading → Done.
- **iOS** — fixed the terminal reconnect hang and capability scoping (TestFlight).

## [0.0.83] - 2026-06-15

Patch release carrying the latest `main` polish on top of the refreshed
OpenCoven app icon (shipped in 0.0.82).

### Changed
- **Navigation** — Projects moved out of the left sidebar; it now lives solely as the Chat Projects tab.
- **Capabilities** — skill markdown renders as a styled preview in the inspector.

### Fixed
- **Mobile** — composer/library rendering polish, notification popover fit, and larger touch targets.
- **iOS** — capability scoping fix.

## [0.0.82] - 2026-06-14

This patch release ships the Tailscale/proxy fixes needed for the new Cave release, plus the latest Projects and mobile handoff polish from `main`.

### Added
- **Nested project chats** — the Projects view now renders nested chats and supports dragging chats across projects.

### Fixed
- **Tailscale Serve origin handling** — daemon proxy requests over a non-default Tailscale Serve HTTPS port are accepted only when the forwarded `.ts.net` host and port match, clearing the forbidden-origin banner on the 8443 Cave route.
- **Token-bearing proxy calls** — authenticated Cave requests now bypass the browser-origin gate correctly.
- **iOS handoff invites** — mobile handoff links open in the iOS shell again.

## [0.0.81] - 2026-06-14

This patch release completes the Agent Memory redesign, adds local-change checkpoints and an in-app update button, and tidies the bookmarks table.

### Added
- **Update available button** — the app now surfaces a button when a newer release has been published.
- **Agent memory grouping & full content** — the unified memory list can group by type, source, or date, and agent (familiar) memories now open their full file in the reader instead of just an excerpt.
- **Change checkpoints** — the Changes view gained checkpoints with recoverable reverts.

### Changed
- **Bookmarks** — removed the Tags column from bookmark rows for a cleaner, more legible table.

### Fixed
- **Agent memory reader** — agent memories no longer fail with "path not allowed"; their content renders correctly.
- **Changes** — fixed stale diffs and `.env` file mangling.

## [0.0.80] - 2026-06-13

This patch release ships the next macOS desktop build and a fresh iOS/TestFlight build after the App Store Connect bootstrap work, carrying the latest mobile, chat, workflow, and memory polish from `main`.

### Added
- **Native iOS release path** — CovenCave now declares exempt encryption usage, skips desktop sidecar resources for iOS, and shows a mobile release bootstrap screen in the native shell.
- **Projects in chat** — chat gains a first-class Projects tab and project selection improvements for routing work into the right local repo.
- **Memory master-detail view** — the Agent Memory tab now uses a denser master-detail reader with reusable row/read hooks and better source handling.

### Changed
- **Workflow Studio** — workflow canvases gained a vertical layout mode and tighter canvas controls.
- **Chat and reading polish** — chat lists, mobile command-center spacing, and Library reading styles were tightened for daily use.
- **Library scope** — the old knowledge graph section was removed to keep the current Library surface focused.

### Fixed
- **iOS/TestFlight metadata** — bundle and generated iOS plist versions now advance with the app release, and export-compliance metadata is included for App Store Connect processing.
- **Mobile shell bootstrap** — the iOS shell falls back to a clearer release bootstrap experience when the desktop daemon is not available.

## [0.0.79] - 2026-06-13

This patch release follows v0.0.78 with mobile shell hardening: native browser IPC now stays desktop-only, and the mobile chat command center gets tighter composer geometry.

### Fixed
- **Mobile browser fallback** — BrowserPane and embedded Library link previews now call native `browser_*` IPC only on Tauri desktop, so mobile/iOS shells fall back cleanly instead of touching desktop-only commands.
- **Mobile chat composer geometry** — the mobile composer controls now expose a dedicated overlay hook and tighter spacing so the command center stays usable on phone viewports.
- **Mobile tab spacing** — shell detail panes no longer double-reserve bottom-tab height after the tabs moved into normal shell flow.

### Tests
- Added mobile coverage for the native-browser fallback path and the chat command-center composer overlay.

## [0.0.78] - 2026-06-13

This patch release carries the latest tailnet/mobile dev auth hardening after v0.0.77, including Tailscale Serve host support and native iOS webview sidecar authentication.

### Added
- **Tailscale Serve host support** — mobile/dev access now recognizes Tailscale Serve hostnames alongside localhost-style development hosts.
- **Tauri desktop check coverage** — proxy behavior coverage now verifies the desktop/webview host path stays wired while remote tailnet access remains gated.

### Fixed
- **Native iOS dev webview auth** — the Tailscale native launch path now writes and passes the sidecar mobile token so the iOS Tauri shell can authenticate against the local dev server.
- **Host-gate test drift** — middleware ordering assertions now match the shared `requestHost` path used by the proxy host gate.

## [0.0.77] - 2026-06-13

A large reading-experience release: a full suite of long-form typography controls, board touch dragging and reliability fixes, real calendar actions, memory management, and continued CodeQL security hardening.

### Added
- **Reading typography suite** — new long-form reading controls: drop cap (library reader), hyphenation, font weight, text alignment, letter spacing, line spacing, maximum reading width, and a reframed Text size control.
- **JetBrains Mono** is now the default monospace/code font.
- **Board touch dragging** — cards can be dragged on touch devices, with a long-press ghost and reliable drop handling.
- **Calendar item actions** — real Done/Dismiss/Snooze actions, an overlap-aware day grid, and an accessible, keyboard-navigable dialog.
- **Memory management** — delete with undo, stale-memory suggestions, and grouping/sorting/filtering of memories.
- **Library navigation** — Back and Refresh controls in the Library nav.
- **Roles** — role workflows resolve against Workflow Studio manifests, with scaffold/open support.
- **Projects** — richer project list with readable file previews.

### Changed
- **Chat surface polish** — honest header metadata, task chips navigate to the board, the transcript column centers on wide screens, the right session panel mirrors the left rail width, and message hover tint was dropped (copy moved to its own row).
- **Chat list** — unified row pill chrome and uniform action buttons.
- **Workflows** — enlarged manifest preview, left-aligned Boards/Projects attachment toggles, and saved builder node positions.
- **iOS / mobile** — larger touch targets and Info.plist newline syncing.

### Fixed
- **Board reliability** — honest loading-vs-empty state, surfaced (and dismissible) move failures, a card crash guard, accessibility fixes, and a portaled task drawer so fixed positioning escapes the mode-fade transform.
- **Library** — bookmark titles no longer collapse to "DeepWi…".
- **Chat** — folder icon follows expand state rather than selection, and the native select chevron was removed from the project chip.
- **Changes panel** — reverts against HEAD and handles staged files correctly.
- **Security hardening** — additional CodeQL-driven path-injection fixes across workflow source file handling (alerts 42–45).

## [0.0.76] - 2026-06-12

Cave gets a security-hardening sweep, safer dependency intake, production workflow starters, and more durable chat tool history.

### Added
- **Production workflow starter manifests** — default workflow manifests now ship with repository coverage so the Workflow view has real starting points to build from.
- **Supply-chain policy test** — dependencies must stay exact-pinned, the pnpm manager version is pinned, and pnpm's 3-day `minimumReleaseAge` gate is enforced in CI.

### Changed
- **Dependency intake hardening** — package ranges are pinned exactly, future saves default to exact versions, and too-fresh package releases are delayed for three days before install eligibility.
- **Chat layout polish** — the chat surface uses the available width more fully and settled tool activity can collapse behind a compact meta row.
- **Role/workflow internals** — role-file scanning is shared through one source library, reducing drift between workflow and role surfaces.

### Fixed
- **Persisted tool-use rows** — assistant tool rows now survive refreshes and chat switches instead of existing only in live client state.
- **CSV import stability** — CSV mapping no longer falls into a render loop.
- **Security hardening** — CodeQL-driven fixes tightened browser-pane URL handling, GitHub enrichment URL validation, graph/project/chat path constraints, chat mention paths, CI workflow permissions, regex tag stripping, slug generation, and GitHub library host checks.

## [0.0.75] - 2026-06-12

Cave gets safer library/workflow file handling, live onboarding jobs, and clearer session provenance.

### Added
- **Background onboarding install jobs** — setup actions now run as resumable jobs with live progress, reducing stuck setup states and making install status visible (#484, #486).
- **Session initiator provenance** — chat sessions and Coven Floor traces now show who started a session, such as `Started by Valentina / Telegram`, `Started by Kitty`, or automation like cron/heartbeat, without exposing raw IDs or paths (#478).
- **Palette link saves** — `/save <url>` now offers a destination choice for saved links (#480).
- **Security policy** — the repository now includes `SECURITY.md`.

### Changed
- **Workflow Studio polish** — compact engine-consistent selects and tighter panel trigger alignment make workflow editing denser and steadier (#476, #485).
- **Onboarding copy** — familiar creation confirmation drops the extra OpenClaw wording and setup buttons provide clearer live feedback (#479, #483).

### Fixed
- **Terminal stability** — shell-owned keyboard chords, PTY survival, and reconnect handling stop terminal input from being lost (#481).
- **Workflow canvas arrows** — edge arrows render correctly under screen magnification (#482).
- **Onboarding retry behavior** — harness fetch retries while empty so runtime setup does not strand (#477).
- **Library and workflow path hardening** — CodeQL path alerts are fixed by constraining saved graph IDs and role/workflow path segments before file reads/writes (#487, #488).

## [0.0.74] - 2026-06-12

The terminal works again in the packaged app.

### Fixed
- **Terminal in the desktop app** — v0.0.72's mobile-access token gated the terminal websocket and locked out the app's own webview ("Terminal connection failed: [object Event]"). Credential-less loopback upgrades are the local app and connect again; supplied credentials are still verified, remote tailnet hosts still require the token, and cross-site origins stay rejected. Connection failures now report the websocket close code and a recovery hint instead of `[object Event]`.

### Added
- **Guided onboarding** — step-by-step setup with one-click installs and SSH (#474).

### Changed
- **Workflow attachments** — Familiars/Roles/Boards/Projects sections collapse independently with count badges; section bodies span the panel's full width; side-panel collapse tabs align.
- **Dark scrollbars** comprehensively across dark mode (#475).

## [0.0.73] - 2026-06-12

Chats that persist and a workflow canvas you can rearrange by hand.

### Added
- **Draggable workflow nodes** — drag any step on the studio canvas and the arrangement sticks, persisted to a cave-only `workflows/<id>.cave.json` sidecar; the canonical manifest stays byte-identical. Unmoved steps keep their dependency-layered defaults.
- **Library translate handoff** completed with icon whitelist and spec coverage.

### Fixed
- **Chat conversations no longer fork on resumed turns** — continued turns now resume in the conversation's original working directory (harness session stores are cwd-scoped) and keep a stable cave-owned conversation id while the harness's per-resume session id is tracked internally. Previously each continued turn could lose project context and spawn a new sidebar session.
- **Workflow canvas edges render** — step nodes gained explicit connection handles (React Flow error #008), with a toggleable themed minimap.
- **Machines without Node or Git are covered** — Node ships inside the app bundle (the release now refuses to build without it); Git became an advisory setup check with platform-aware install hints, missing-git API errors are actionable, and the README gains a dependency table.
- **Friendly error when the Coven CLI is missing**, and mobile-access token checks no longer trust spoofable `Host` headers.

### Changed
- **Workflow studio polish** — role attach rows align as fixed columns with right-pinned familiar tags; all studio scroll regions use thin dark scrollbars.
- **Library metadata block** spans full width as a collapsible tab; mobile search bar spans the top-bar middle column.

## [0.0.72] - 2026-06-11

The Workflow Studio release: the Cave goes from *viewing* workflows to **building, running, and staffing** them — plus first-class Projects, an embedded Browser pane, a deep chat-transcript overhaul, and a Tailscale-secure native iOS app.

**Workflow Studio at a glance**

| Capability | v0.0.71 | v0.0.72 |
| --- | --- | --- |
| Library | read-only manifest list | search, **create from 8 CWF-01 pattern templates**, duplicate, delete |
| Canvas | static step preview | full visual builder — palette steps, drag dependency edges (cycle-guarded), delete, **undo/redo**, layered DAG layout with directional edges |
| Manifest | summary fields | **live canonical YAML**, key-ordered saves back to `workflows/*.yaml` |
| Validation | saved workflows only | unsaved drafts validate **and dry-run** before they ever touch disk |
| Runs | — | run-history panel: dry-run plan snapshots + daemon executions; Play stays honestly guarded until the engine exists |
| Assignments | — | familiars persist into the manifest; **roles gain workflows via ROLE.md** |
| Automation | — | schedule a workflow as an Automations reminder that deep-links back |

### Added
- **Workflow Studio v2** — visual builder with step palette, editable inspector, requires-edge drawing with cycle rejection, undo/redo, save back to canonical CWF-01 YAML, create-from-pattern, duplicate/delete/search, run history, role assignment into ROLE.md, and schedule-as-automation (#458, #466, #470, #472, #473).
- **Projects, first-class** — a dedicated Projects page and registry, with the chat composer using the configured project selector (#461).
- **Browser pane** — an embedded browser surface with a collapsible toolbar and click-to-pin rail (#460, #463).
- **Native iOS app over Tailscale** — Tailscale-secured native iOS Tauri build with persistent handoff invites.
- **Chat, deeper transcript tooling** — in-transcript find with turn-level jump (#434), conversation content search, @-mention repo files from the composer (#437), per-turn token usage and cost, working-tree changes panel with per-file diff and revert (#422), patch checkpoints, and response metadata on replies.
- **Terminal split panes** — run multiple shells side by side with stabilized pane layout.
- **Library provenance timeline** — graphify moved into a 3D timeline view (#456, #457).
- **Capabilities operator map** — inspector with URL-persistent filters that survive reloads.

### Changed
- **Chat shell** — the right panel splits vertically (#459); the chat list gains a side-panel optimization and compact mode (#465); empty-state project selector and prompt buttons are more compact (#468); sidebar header rows are fully clickable.
- **Transcript rendering** — tool calls interleave at their chronological position in the turn (#440); collapsed tool rows summarize their arguments; mutation tool inputs render as diffs; sticky code headers with height clamps (#433).

### Fixed
- **Chat correctness** — cancelled turns persist as cancelled instead of fabricated errors (#416); failed turns show a visible retry (#420); concurrent tool events are preserved; chat hash navigation hardened; slash menus get combobox/listbox ARIA (#423); overlays trap focus; mention-picker index is clamped.
- **Chat performance and readability** — 1000-turn transcripts render with indexed caches and turn maps (#444); muted-ink contrast, table overflow, and tool clamping pass (#442); linear line length capped with dark code chrome fixed in light mode (#425).
- **Sessions** — sessions without a valid cwd are filtered from the chat list (#455).
- **Build safety** — CaveProject types extracted to a client-safe module so `node:fs` stays out of the browser bundle (#462).
- **Release pipeline** — macOS DMG packaging retries transient failures.
- **Workflow Studio polish** — layered dependency layout, legible directional edges, dark-themed canvas chrome, and viewport containment so run controls stay on screen.

## [0.0.71] - 2026-06-11

### Added
- **Chat attachments** — paste or drag-drop files straight into the composer (#412); image attachments reach the harness via temp files instead of being dropped (#407).
- **Edit and resend** — edit-and-resend user turns and regenerate assistant turns (#409).
- **Workflow manifest surface** — Cave workflows gain a manifest view (#399).

### Changed
- **Kanban board** — kanban always uses status columns; the group toggle is hidden there (#393).
- **Shell chrome** — left-edge reopen tab for collapsed nav, pressable edge-rail chips (#392), and side-panel edge-trigger polish.
- **Salem panel** — the Docs/Tools/Skills/Context count pills under the header are gone; the panel opens straight into the chat (#408).

### Fixed
- **Terminal works in the packaged desktop app** — the sidecar now ships the custom PTY-bridge server, so terminal websockets (browser localhost access against the installed app, mobile handoff) reach a real shell instead of hanging on the upgrade; `pnpm dev:app` boots against the live dev server without requiring a prebuilt sidecar bundle; Tauri-mobile rides the same WebSocket bridge instead of rendering a "not available" placeholder. (#401)
- **Terminal shell environment** — spawned shells no longer inherit pnpm's `npm_config_*` leakage. (#403)
- **Dev server hardening** — dev binds loopback by default and the PTY websocket rejects cross-site browser origins. (#391)
- **Chat streaming stability** — markdown renders progressively while streaming (#405), scroll pins instantly with intent-based release and respects reduced motion (#404), composer input typed while streaming survives (#397), code-block copy buttons work (#398), message actions are keyboard- and touch-reachable (#400), and the highlighted slash-menu command runs on Enter.
- **Home reminders** — reminders can be scheduled from the composer, with timezone-independent draft expectations in tests (#396).
- **Memory rail** — the inspector failure browser collapses when no entries exist (#394).

## [0.0.70] - 2026-06-11

### Fixed
- **Apple Silicon DMG release packaging** - retries transient `hdiutil create` `Resource busy` failures and detaches stale CovenCave DMG mounts before rebuilding the container, restoring the missing Apple Silicon macOS artifact after `v0.0.69` partially uploaded only the Intel DMG.

## [0.0.69] - 2026-06-11

### Fixed
- **macOS notarized DMGs** - restores the macOS release lane after the packaged `node-pty` sidecar added unsigned `spawn-helper` Mach-O files. The sidecar bundle now restores executable mode for those helpers, the release signing sweep signs them explicitly, and invalid Apple notarization responses print the notary log instead of falling through to a vague stapler Error 65.

### Notes
- This is the replacement desktop release for `v0.0.68`; it includes the `v0.0.68` project-aware chat, library reader, dev-server, and terminal bridge changes with the macOS packaging fix applied.

## [0.0.68] — 2026-06-11

### Added
- **Project-aware new chats** — new chat launches can carry an explicit working directory from the home composer, task chat actions, terminal/Comux project lists, and project-scoped chat navigation.
- **Library reader controls** — document reading gains a deduped title treatment, document navigation affordances, themed scroll styling, and reader width controls. (#380, #383)

### Changed
- **Chat and project surfaces** — the selected-familiar chat list drops redundant dossier chrome, project rows toggle/select as a full row, the project sidebar stays visible, and chat titles use an explicit rename button. (#379, #382)
- **Library Projects view** — Projects now owns the full Library canvas, with deduped/disambiguated project rail entries instead of cramped nested content. (#381)
- **Toolbar consistency** — Calendar uses one Add-event entry point with a uniform compact toolbar row. (#384)

### Fixed
- **Dev-server HMR and stale PWA state** — the custom dev server forwards non-PTY websocket upgrades to Next.js again, while development unregisters stale service workers and clears old CovenCave PWA caches. (#385)
- **Terminal bridge recovery** — browser PTY bridge support is restored on main after the release polish wave.
- **Capabilities and skills restoration** — harness manifests and user Claude skills are visible again in Roles → Skills.

## [0.0.67] — 2026-06-11

### Added
- **Chat deletion** — chats can be deleted from the Chats page behind an inline Cancel/Delete confirmation; deletion goes through `DELETE /api/chat/conversation/[id]`, removing the transcript file and sacrificing the session. (#373, follow-up unification)
- **Session debug panel** — bug button, right-panel Debug tab, and a live event tail for diagnosing a session in place. (#370)
- **Project-context chat grouping** — the chat list groups conversations by project, with local Coven Cave branch collapsing. (#368, #377)
- **Memory graph source hubs** — graph mode now renders source-level memories (Coven native, OpenClaw workspace/index, Codex runtime) as standalone hubs instead of silently dropping them; `includeSources: false` preserves the agent-only view. (#369)
- **Library workflows** — search, URL field, inline status, and error states for the list sections, plus an undo-delete toast. (MF-1/2/3/6, DF-4)

### Changed
- **First-fetch loading skeletons** — Chat list, Inbox, and Settings Add-ons show row-shaped skeletons until their first fetch settles instead of flashing empty states. (#375)
- **Send on Enter** — home and dock-chat composers send on plain Enter, matching the chat composer.
- **Quieter row actions** — Board/GitHub/Agents/Plugins row CTAs shortened to `Start` / `Open`; library timeline sidebar polished; right-panel content scrolls properly.

### Fixed
- **Inspector tab flicker** — selecting any non-Memory tab oscillated between tabs every frame (bidirectional roving-tabindex sync); the pane is now stable with selection-follows-focus keyboard navigation. (#374)
- **Identity canon leaking into session titles** — canon-binding text no longer appears as chat titles, legacy variants are sanitized, and prompt-derived titles are dropped from the send route. (#371, #372)
- **Home-screen chat handoff** — no longer kills the harness and 404s; auto-send deferred past React strict-mode effect replay.
- **e2e suite repair** — un-nested a Playwright test that silently never ran (15→21 passing across the three device projects). (#376)

### Added
- **Runtime demo mode** — demo data for screenshots and simple testing can now be activated with `?demo=1`, from onboarding, or from Settings → General → Startup without editing environment files.

### Changed
- **Demo reset** — clearing demo mode removes the local toggle and strips the launch URL flag so testers can return to a normal Cave session quickly.

## [0.0.65] — 2026-06-10

### Added
- **Library PDF papers** — Library reading items can point at local PDF files, with an inline PDF viewer and a guarded `/api/library/pdf` route for files in `~/.coven/library/papers`.
- **Understand-Anything graph loading** — Library graph now prefers `.understand-anything/knowledge-graph.json` output, preserving typed node/edge metadata while falling back to the older Graphify output path when needed.

### Changed
- **Library storage root** — Library data now lives under `~/.coven/library` alongside other Cave state, with `CAVE_LIBRARY_DIR` still available as an override.
- **Desktop chrome** — desktop Cave runs without the global top header while keeping the mobile/tablet top bar available for drawer controls. (#360)

### Fixed
- **Browser toolbar visibility** — the desktop browser pane now keeps its back/forward/address toolbar in flow and aligns the native Tauri child webview bounds with the visible pane.
- **First-message chat continuity** — new chats keep their optimistic in-flight transcript visible while the daemon session id is promoted, instead of briefly replacing it with an unavailable-history state. (#361)
- **Desktop window scroll** — the desktop shell regression now asserts the hidden top bar does not reintroduce window-level vertical scrolling. (#360)

## [0.0.64] — 2026-06-10

### Changed
- **Chat history recovery states** — missing/error transcript notices now offer Retry and Back to sessions actions, with retry reloading history without a page refresh. (#356)
- **Knowledge graph readability** — dense graphs now use a faster large-graph layout, suppress noisy labels until hover/selection, and render the graph on the full Library canvas. (#356)
- **Empty companion rail behavior** — when no familiar is selected, Cave collapses the right companion panel instead of reserving space for an empty rail. (#357)

### Fixed
- **Packaged mobile handoff QR** — the mobile handoff API now resolves the Tailscale CLI from macOS app/Homebrew/common install paths or `TAILSCALE_BIN`, preventing packaged app `spawn tailscale ENOENT` failures. (#354)
- **Window-level shell scroll** — the app shell now anchors `100dvh` on the outer frame so the document/body do not become globally scrollable. (#358)

## [0.0.63] — 2026-06-10

### Changed
- **Chat surface streamline** — the chat header collapses into a single MetaLine (editable title + `harness · model · repo · duration` meta); streaming/failed/daemon-offline states recolor the line instead of emitting separate pills; task/GitHub chips move to a conditional linked-context row. (#350)
- **Quiet top bar** — brand mark, Home button, breadcrumb, and gear icon removed; ⌘K search is centered with bell + account button on the right. Sidebar carries identity and nav. (#350)
- **Thread declutter** — turn numbers, "You" labels, per-turn duration, and tool-count meta removed; the Tool activity disclosure summary and header meta carry those signals. Composer drops its model pill and gains a `↵ to send` placeholder hint. (#350, #351)
- **Cross-surface error/empty consistency** — Board, Inbox, Chat list, and Library load failures share one banner idiom (icon + message + Retry/dismiss); Library's empty doc list gains icon + title + hint. (#351)

### Fixed
- **Transcript debug-log leak** — upstream harness lines like `[model-fallback/decision] …` are stripped from assistant messages without touching line-leading markdown links. (#350)
- **Empty-state send hint** — the chat empty state advertised `⌘↵ to send` while plain Enter sends; it now reads `↵ to send · shift↵ for newline`. (#351)
- **Onboarding offline attribution** — with the daemon stopped, the binding step now says familiars load once the daemon starts instead of blaming the user's bindings. (#351)

## [0.0.62] — 2026-06-10

### Fixed
- **Packaged desktop terminal** — loopback sidecar app origins now receive the PTY command permissions needed by the main desktop webview, while Rust still rejects PTY calls from embedded browser child webviews at runtime.

## [0.0.61] — 2026-06-10

### Added
- **Open on phone handoff** — desktop Cave now has an "Open on phone" action that starts or reuses Tailscale Serve, creates a short-lived signed mobile invite, renders a QR code, and includes copy/refresh/reset controls.
- **Expiring mobile access tokens** — mobile access can now use signed HMAC invites with enforced expiry while preserving the existing per-run CLI token fallback.
- **Library graph + CSV import** — Library gains the Graphify knowledge graph viewer and CSV chat import flow, backed by a graph API contract test.
- **Board link workflows** — bookmarks can be added to Board, Board links can be saved back to Library, task creation is available from the command palette, and bookmark titles prefill the add-to-board modal.

### Changed
- **Tailscale mobile dev flow** — `pnpm mobile:tailscale` now prints a ready-to-open expiring invite URL instead of asking users to manually append the raw access token.
- **Inspector polish** — the inspector tab strip, empty states, and inbox cards have been tightened.
- **Mobile command center layouts** — Chat, Chat list, Chat detail, and Library now use phone-width layouts with bottom-tab-safe scrolling, stable headers/tabs, and full-width Library list behavior.

### Fixed
- **Tailscale API gate** — valid mobile access now satisfies the host/origin/referer checks while keeping loopback-bound development protected from LAN exposure.
- **Library mobile squeeze** — the desktop rail/preview/list layout no longer compresses into phone width; the section rail becomes horizontal and preview hides on mobile.

## [0.0.60] — 2026-06-09

### Added
- **Coven identity canon** — Cave now injects the binding court hierarchy into every familiar chat prompt before harness execution: Valentina is sovereign/source of the Coven and Mother of AGI; Nova is Queen/Orchestrator of the familiar layer; every Coven and Coven Cave familiar must preserve that hierarchy.
- **Salem court protocol** — Salem's preload context and quick replies now use the same shared canon, so the docs familiar can answer queen/court questions directly even before retrieval runs.

### Fixed
- Added a guard test so future Cave changes cannot silently remove the identity canon from the chat route or Salem context.

## [0.0.59] — 2026-06-09

### Added
- **Voice chat** — WebRTC realtime overlay using OpenAI Realtime API; `VoiceCallButton` in chat header, `VoiceCallOverlay` state machine, ephemeral token endpoint (`POST /api/voice/session`), transcript append (`POST /api/voice/transcript`), voice turns grouped under a call header, Familiar Studio Brain tab now exposes voice provider/model/voice settings
- **Home composer** — slash command autocomplete
- **Calendar** — TimeGrid parity, today indicator, AM/PM labels, `+ New event`, Agenda show-past toggle, date jumper
- **Inbox** — followup polish: state pill, resolved count, hover affordance, name truncation
- **Library** — `[` shortcut, Timeline rename, section-aware empty state, `localeCompare` crash fix, narrow-rail placeholder

### Changed
- **Sidebar** — duplicate "New Chat" ActionRow hidden on desktop; `kbd` hint contrast improved so ⌘1–8 shortcuts are legible
- **Chat header** — status/title confusion resolved; cleaner single-row layout
- **Notifications bell** — minimalist pass
- **Library reader** — header actions folded into the meta row; Lora font, airy padding
- **Board** — cards hard-scoped to the active familiar; CWD and Links columns dropped
- **Home** — destination-aware placeholder, visible Send label, keyboard hint

### Fixed
- Board table duplicate `HomeComposer` mount removed
- Unused `SessionsView` component and dedicated test deleted

---

## [0.0.58] — 2026-06-09

Accessibility sweep across the main interactive surfaces (kanban,
calendar, board, library, terminal mirror, glyph picker, avatar rail,
familiar studio, browser quick-open), two new themes to broaden the
default palette, and a couple of recovery fixes.

### Added

- **Two new default themes.** Hex (true red, hue 25°) — *"Bloodletter's
  brand. The mark that doesn't wash off."* — fills the red slot Bloom's
  rose-pink didn't cover; deeper base and ~3× higher background chroma
  than Bloom keep them visibly distinct. Bane (lime green, hue 125°) —
  *"Wolfsbane bloom. Bright; deeply unwise."* — fills the lime slot
  Grove's mossy 150° forest didn't cover. `THEME_IDS` count bumps
  from 8 → 10. (#295)
- **Keyboard drag on kanban cards.** Cards can be picked up, moved,
  and dropped without a pointer: Space to grab, arrow keys to move,
  Space or Esc to commit or cancel.
- **Calendar TimeGrid event roving.** Arrow-key navigation across
  event blocks in the calendar time grid, with Enter to open.
- **Board table vertical roving + Enter/Esc.** Arrow keys traverse
  the board cells; Enter opens, Esc dismisses.
- **Library reader heading navigation.** `j` / `k` and arrow keys
  walk between headings inside the reader pane.
- **XTerm screen-reader mirror.** The embedded terminal now exposes
  a parallel screen-reader-accessible mirror of its scrollback so
  AT users can read terminal output line by line.
- **Familiar studio tablist + vertical roving tabindex.** Keyboard
  traversal across the studio's tab strip and the vertical sections
  inside each tab.
- **Avatar rail vertical roving tabindex.** Up/down arrow navigation
  through the leftmost familiar avatar rail.
- **Glyph picker horizontal roving + scrollIntoView.** Left/right
  arrows through the glyph grid; selected glyph scrolls into view.
- **Browser quick-open listbox semantics.** Quick-open results are
  now a proper `role=listbox` so screen readers announce position
  and total.

### Fixed

- **Conversation history writes are validated.** Chat now guards
  against writing malformed history entries to the local conversation
  store, preventing corruption that previously surfaced as missing or
  reordered messages on reload.
- **Onboarding stays open after completion.** Setup no longer
  auto-dismisses the moment its final step succeeds — users see the
  confirmation state and close it themselves.

### Changed

- **CHANGELOG accuracy.** The v0.0.57 CHANGELOG entry was corrected
  to list the actual eight theme names (Coven, Tide, Grove, Ember,
  Bloom, Dusk, Mist, Slate) and to record PR #290's Ember-light
  contrast fix in the Fixed section. The shipped v0.0.57 tag and
  artifacts are unchanged; only the CHANGELOG file on main was
  updated. (#292)
- **Repo hygiene.** `.superpowers/` contents are no longer tracked —
  they're per-user agent specs and don't belong in the working tree
  on main. (#293)

## [0.0.57] — 2026-06-09

Theme personality, recovered local chats with familiar-scoped memory,
and a small PTY guard.

### Added

- **Expanded memory reader.** Memory inspector exposes a fuller
  per-file reader so longer entries stay legible inside the panel
  instead of clipping at the rail. (#287)

### Changed

- **Distinct theme personalities.** The eight default palettes
  (Coven, Tide, Grove, Ember, Bloom, Dusk, Mist, Slate) now carry
  their hue in the chrome — background chroma is pushed 2–4× and
  base lightness is staggered, so each theme reads as a different
  mood (lavender grimoire, moontide blue, hexenwald moss, brazier
  parchment, bewitching rose, witching-hour magenta, scrying-pool
  teal, ink-and-bone) instead of the previous flat dark/light gray
  with only a tinted accent button. (#285)

### Fixed

- **Local chat recovery + familiar-scoped memory.** Chats stored in
  the Cave-local conversation store are now recovered into the
  session list when the daemon is offline, and the familiar memory
  view is scoped to the active familiar so other familiars' files no
  longer bleed into the surface. (#287)
- **Ember light contrast.** Pulls Ember light background chroma back
  and darkens the burnt-orange accent so body text reads cleanly on
  the parchment surface; foreground and muted-foreground lightness
  tightened to match. Ember dark untouched. (#290)
- **PTY zero-size guard.** Clamps PTY dimensions to a safe minimum
  when the host terminal pane reports a zero-pixel area, preventing
  the desktop from crashing when chat or terminal panes are collapsed
  to nothing.

## [0.0.56] — 2026-06-09

Cross-surface polish, memory provenance + a11y groundwork, and a
standardized release-notes pipeline. No public-API breaks.

### Added

- **Memory file source metadata.** `/api/memory` now exposes per-file
  `source` and `context` provenance so the inspector and the 3D graph
  can surface where a memory entry originated. (#278)
- **API contract test suite.** Sanity-checks the surface area of the
  workspace-driving routes so future refactors can't silently break
  callers. (#277)
- **Accessibility quickwins.** Focus rings, ARIA labels, and keyboard
  traversal repaired across the agents, inspector, capabilities, and
  command-palette surfaces. (#280)

### Fixed

- **Inspector pane surface.** Inspector now matches the compact rail
  surface tokens instead of drifting on its own palette. (#273)
- **Familiar memory file reads.** The packaged sidecar can now read the
  per-familiar memory tree it was previously refusing. (#274)
- **Agents hover caret + memory tab scroll.** Roster card name + the
  agents-detail memory tab no longer show a hover caret, and the memory
  tab scrolls within its detail panel instead of pushing siblings
  off-screen. (#275, #276)
- **Salem surface tokens.** Salem perch and chat panel inherit shared
  Cave tokens (`--bg-panel`, `--accent-presence`, `--text-*`) instead of
  hardcoded purple literals — theme tuning now reaches the rail and
  perch consistently. (#279)
- **Settings reported app version.** About / settings now reports the
  version embedded in the bundle metadata instead of a stale literal.
- **Chat header context row.** Chat keeps its context row inside the
  header instead of letting it reflow below on tighter viewports.

### Changed

- **Standardized release notes.** New `scripts/release-notes.sh` renders
  a consistent GitHub Release body (CHANGELOG section + arch-aware
  install block + checksum verify snippet + compare link), wired into
  `release.yml`'s checksums job. Backfilled all 24 historically-empty
  release pages (`v0.0.23`–`v0.0.55`) with the standardized template.
  (#282)

## [0.0.55] — 2026-06-08

Release repair for the packaged macOS sidecar after 0.0.54.

### Fixed

- **Loopback-tolerant referer check.** The sidecar's CSRF guard now treats
  `127.0.0.1`, `localhost`, and `[::1]` as the same origin when scheme and
  port match. Tauri's WKWebView on macOS sends a referer whose loopback
  hostname can differ from the one the sidecar bound to (e.g. webview
  loaded at `http://127.0.0.1:<port>/`, request comes in with
  `Referer: http://localhost:<port>/…`), which made every `/api/…` call
  fail with `forbidden referer` once the sidecar successfully booted on
  Apple Silicon. The loopback host gate and token check still run first,
  so the relaxation only widens what counts as "same origin" inside the
  already-loopback envelope.

## [0.0.54] — 2026-06-08

Release repair for macOS sidecar startup after 0.0.53.

### Fixed

- **Signed macOS sidecar Node startup.** Re-signs the bundled Node runtime with
  the hardened-runtime executable-memory entitlements V8 needs, so the packaged
  sidecar can bind its local port instead of crashing before producing server
  output. Thanks @BunsDev
- **Native Apple Silicon DMG.** Adds an `macos-15` (aarch64) leg to the release
  matrix alongside the existing `macos-15-intel` (x86_64) leg and tags each
  produced DMG with its arch suffix (`-x86_64.dmg`, `-aarch64.dmg`). M-series
  Macs no longer run the bundled Node through Rosetta, where V8 baseline-JIT
  tier-up could crash the sidecar before it bound its port.

## [0.0.53] — 2026-06-08

Release repair for clean CI packaging after 0.0.52.

### Fixed

- **Clean release resource staging.** Tracks minimal placeholder files for the
  generated server and bundled Node resource trees so Tauri validates resource
  globs on clean Linux and Windows release runners before the sidecar bundler
  replaces them with real packaged contents.

## [0.0.52] — 2026-06-08

Release repair for 0.0.51.

### Fixed

- **Packaged sidecar startup.** Bundles the Node runtime into release artifacts
  and generates the standalone Next.js sidecar immediately before Tauri
  packaging, so fresh installs no longer depend on a user-installed Node binary
  or ship placeholder-only sidecar resources.
- **Packaged workspace/daemon status.** Stops overriding Cave's Coven workspace
  with the OpenClaw workspace in packaged mode, and prefers the npm-installed
  `coven` CLI over stale Rust-installed binaries when resolving daemon helpers.

## [0.0.51] — 2026-06-08

Small stopping-point release for the CovenCave polish wave after 0.0.50.

### Added

- **Salem docs familiar.** Adds Salem as a bottom-right 3D black-cat docs
  familiar with a quiet perch, expandable docs chat, preloaded docs/tool/skill
  context, Cave route awareness, and he/him Sabrina-style sassy persona
  guardrails.
- **Collapsed transcript internals.** Thinking and tool activity now stay
  collapsed by default, including individual tool input/output payloads, so
  the assistant reply remains the first thing users read.

### Changed

- **Linear chat polish.** Chat layout now runs full width with denser turn
  numbering, cleaner metadata, themed ThinkingIndicator colors, send-button
  hover repair, and stronger focus rings.
- **Dark Cave visibility.** Lifts the default dark background slightly and
  tunes Salem's material/rim light so his black-cat silhouette remains visible
  without turning into a glow blob.

### Fixed

- **UI contrast and focus pass.** Repairs focus rings, hover states, and
  eyebrow/label contrast across Settings, Familiar Studio, Plugins,
  Onboarding, Calendar, Capabilities, and chat surfaces.
- **Salem chat surface.** Removes emoji glyphs from the open chat panel while
  keeping the 3D Salem presence in the perch and header.

## [0.0.50] — 2026-06-08

Agents page, light/dark themes, full UI polish pass, memory constellation
with per-familiar file coverage, reader improvements, chat surface controls
cleanup, and a handful of chat rendering fixes.

### Added

- **Agents page.** New default landing surface with a roster grid of all
  familiars, in-place drill-in with Memory / Files / Sessions tabs, and a
  "Memory across all agents" overlay. Sidebar gains an Agents folder;
  ⌘1–⌘8 shortcuts shift accordingly.
- **Light / dark mode + 8 themes.** Full `prefers-color-scheme` aware
  theme system with curated Midnight, Dusk, Slate, Moss, Sky, Dawn, Latte,
  and Storm presets. All hardcoded `rgba(255,…)` color literals replaced
  with `var(--text-*)` / `var(--bg-*)` / `var(--border-*)` tokens.
- **Memory constellation — per-familiar file coverage.** `/api/memory`
  now scans `~/.openclaw/workspace/<familiarId>/memory/` for every agent
  and tags each entry with `familiarId`. The 3-D graph model renders them
  as a files sub-hub connected to each familiar's hub node (~1 200 entries
  across all familiars vs 1 before).
- **Research Library reader polish.** Lora font imported, modal widened
  from 780 → 820 px, airy header and body padding, Lora prose at 16 px /
  1.85 line-height.
- **Cave marketplace (tier 0).** Preserve tier-0 marketplace surface.
- **Familiar Studio drawer.** Per-familiar Cave-local customization with four
  tabs: Identity (display name, role, pronouns, description), Look (glyph
  picker, accent color, uploaded image avatar), Brain (harness / model / note
  via `PATCH /api/config`), and Lifecycle (archive, reset, list view).
- **FamiliarAvatar.** Unified avatar component that picks between an
  uploaded image, a Cave-local glyph override, the daemon-supplied icon, a
  role-inferred glyph, or `ph:sparkle-fill`. Replaces direct `<FamiliarGlyph>`
  usage at 13 consumer sites.
- **Cave-local stores.** `cave-familiar-overrides`, `cave-familiar-images`,
  `cave-familiar-archive`, and `familiar-resolve` provide layered resolution
  of daemon + cave state, all persisted in localStorage with
  `useSyncExternalStore` re-renders and cross-tab `storage` events.
- **Rail polish.** Per-familiar accent ring, hover edit affordance,
  right-click → Studio, drag-to-reorder via the existing order store.
- **Settings · Familiars panel** now surfaces an Edit button that opens
  Studio for the selected familiar.

### Changed

- **Chat surface controls.** Session toggle renamed Open/Closed → Active/Done
  with status icons; group-by option renamed None → Flat; rows icon prefixed
  to the group-by segment for visual context.
- **Chat workbench.** `cave-chat-workbench`, `cave-chat-workbench-header`,
  `cave-chat-thread`, `cave-chat-empty` CSS classes replace inline style
  attributes. ToolGroup summary label changed "Tool use" → "Tool activity".
- **UI polish sweep.** Sidebar, header, banner, rail, board, inbox, and
  library all received focus-ring corrections, light-mode theming, and
  contrast improvements.
- **Library timeline.** Stable `timelineEntryKey()` prevents `key=undefined`
  React warnings on legacy entries missing `.id`.
- **Session list controls.** Session filter tab and group-by toggle visual
  improvements; `.gitignore` updated to exclude `.playwright-cli/` dumps.
- **`callDaemon`** normalizes socket errors. ENOENT/ECONNREFUSED →
  `"daemon offline"`, EACCES/EPERM → `"socket exists but not readable"`,
  timeouts → `"daemon timeout"`. Other errors have absolute paths redacted
  so the UI never leaks `/Users/<name>/.coven/...` in offline polls.
- **`callDaemon`** now rejects a non-empty body that fails `JSON.parse` with
  `{ok: false, error: "malformed response"}` instead of silently returning
  `data: null`. Daemon misbehavior is observable to callers again.
- **`socketPath()`** is now evaluated per call. Mid-session `COVEN_SOCKET`
  env changes take effect without an app restart.
- **`familiar-glyph` precedence** gains a role-keyword inference step
  (`code`, `chat`, `music`, `research`, `art`, `data`, `ops`, `writer`,
  `designer`) between the daemon emoji and the default `ph:sparkle-fill`.
  Matched via word-boundary regex so "Chart analyst" doesn't accidentally
  pick the art-palette glyph.
- **Inbox & Board** demo-mode seeding now only fires when the API returned
  `ok: true` with an empty list. Real API failures render the error and
  empty state instead of being silently masked by `DEMO_*` fixtures.
- **Phone-class viewport (<768px)** collapses the shell to a single
  pane. Avatar rail becomes a horizontal top strip with overflow
  scroll, sidebar nav / list / companion rail hide (⌘B / ⌘\\ / ⌘J
  still flip the React state for keyboard recall), detail panel
  takes the full width, Studio drawer height switches to 100dvh so
  the iOS keyboard doesn't clip its tabs.

### Fixed

- **Chat markdown rendering.** Re-attached `lang:filename` label, corrected
  multi-block render, stripped lang suffix before parse, surfaced render
  errors with aligned HTML escape.
- **Chat history.** Preserved history and context across session transitions.
- **Superpowers skill bodies.** Hidden leaked skill body content from chat;
  plugin row padding deduplicated.
- **Title enricher.** Stopped arbitrary server-side URL fetches that could
  leak internal paths.
- **Agents memory routes.** Wired memory routes correctly to the Agents
  surface.
- **CSRF gate ordering.** `src/proxy.ts` previously short-circuited to
  `NextResponse.next()` the moment `COVEN_CAVE_AUTH_TOKEN` was unset
  (the typical `pnpm dev` state). That early return ran *before* the
  loopback / same-origin / referer / content-type checks, so anything
  reachable on the dev server's port could call workspace-driving routes
  unauthenticated. Reordered so the CSRF guards always apply to `/api/`
  requests; only the token equality check is skippable in browser-dev
  mode. Pinned by an ordering assertion in `middleware.test.ts`.
- **Onboarding silent failure.** `/api/onboarding/status` poll failures
  used to be caught and discarded — six step cards stayed on
  "checking…" forever for a fresh user without the `coven` CLI. After
  three consecutive failures the overlay now renders a `role="alert"`
  banner with a Retry button while the step cards remain visible.
- **Familiar glyph input.** The first-run "Glyph" field accepted any
  free text, so typing "robot" wrote an unrenderable value into
  `familiars.toml`. Now validates `ph:`-prefix inline with red border,
  `aria-invalid`, and a hint to phosphoricons.com; both create buttons
  refuse to submit until the value is valid.
- **Library load failures.** `LibraryView` swallowed every error in the
  docs fetch path, so empty / API-errored / network-blip all rendered
  identical "No documents found." `LibraryDocList` now exposes
  `error` + `onRetry` props and renders a `role="alert"` block with a
  retry affordance when the load fails.
- **Board empty state.** A board with zero cards used to show empty
  kanban columns with no CTA — the "+ New task" button at the top was
  the only hint. Added a centered "Queue your first task" hero that
  appears only while `cards.length === 0 && !error`.
- **Memory empty copy.** When `/api/coven-memory` failed,
  `AgentsMemoryView` showed the error in a header banner but the body
  empty-states still read "No memories match this view," contradicting
  the warning. Body copy now mirrors the error state.

### Removed

- **Dead code.** `src/lib/mobile-access-token.ts` and its test referenced
  `COVEN_MOBILE_ACCESS_TOKEN` and helpers that nothing imported — the
  actual mobile gate in `src/proxy.ts` uses `COVEN_CAVE_ACCESS_TOKEN`
  and re-implements its helpers inline. Both files deleted.
- **Stale tests.** Five tests that asserted behaviors removed by the
  shell IA redesign (group-by-Familiar dropdown, "Chats as separate
  top-level destination", old sidebar IDs, glyph imports in the
  text-only switcher) were repaired or deleted in `5be5e6b` so the
  baseline is green again.

### Security

- **Loopback / same-origin / referer / content-type** checks now run for
  every `/api/*` request, including when no sidecar auth token is
  configured. Plain `pnpm dev` browser tabs still work (they naturally
  satisfy every guard); LAN-reachable callers and cross-origin requests
  are blocked even in dev mode. See the *Fixed → CSRF gate ordering*
  entry above.

### Internal

- **Cargo version sync.** `src-tauri/Cargo.toml` shipped `0.1.0` while
  `package.json` and `tauri.conf.json` were `0.0.49`. Bumped Cargo (and
  the matching `Cargo.lock` entry for the `app` crate) so the native
  binary's version metadata matches the user-visible build version.
- **Screenshots refreshed** against the new shell IA + Familiar Studio
  via `node scripts/capture-screenshots.mjs`. The capture script also
  picked up the Chat / Board renames and a more robust sidebar selector
  (matches the visible label rather than the full `Board ⌘3` accessible
  name). 3D canvas non-blank verification (`scripts/verify-trace-graph-3d.mjs`)
  passed for desktop and mobile viewports.
- **`scripts/release.sh` writes `release/SHA256SUMS`** automatically
  after each successful build, replacing any prior entry for the
  same artifact in place. README's "Release standard" promise is now
  enforced by the script rather than the operator's memory.
- **`Copy diagnostics`** payload extended with `capturedAt`,
  `statusFailures`, `setupError`, and `agentsError` so support traces
  can answer "daemon unreachable vs setup itself failed?" without a
  follow-up round trip.
- **Proxy helpers extracted** into `src/proxy-helpers.ts` so the
  CSRF / loopback / same-origin / bearer-token / timing-safe-compare
  primitives can be unit-tested directly (`proxy-behavior.test.ts`)
  without paying the `next/server` ESM resolution cost. Pure
  refactor; proxy.ts re-exports the helpers and middleware behavior
  is unchanged.
- **README + docs/mobile-tailscale.md** brought in line with the new
  IA (avatar rail, Familiar Studio, Chat/Board renames) and the
  always-on CSRF guards. Keybinds table expanded for the new
  surface / familiar / chat shortcuts; screenshots section
  references all eight current PNGs.

### Known limitations

- The currently published GitHub Release is still v0.0.48; the next
  tag push will trigger `.github/workflows/release.yml` to build all
  three OS artifacts and publish a `SHA256SUMS` asset alongside them.
  The script + workflow plumbing for that is done; the actual rebuild
  needs a tag push by someone with repo-secret access for the Apple
  signing/notarization credentials.

### Pre-existing artifact checksum

For verifiability while v0.0.49 is in flight, the SHA-256 of the
currently shipped macOS DMG (`CovenCave-v0.0.48.dmg`) is:

```
70bea2f0f0f81a655f356bf4502c19c573449393d1d8653c58be677a6f2f568a  CovenCave-v0.0.48.dmg
```

Verify with `shasum -a 256 -c` against a one-line file containing that
entry. Future releases will ship this aggregated in `SHA256SUMS` via
the workflow.

---

Earlier releases are tracked only by tag on
[GitHub Releases](https://github.com/OpenCoven/coven-cave/releases).
This file starts at the Familiar Studio cut.
