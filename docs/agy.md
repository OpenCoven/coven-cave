# Antigravity CLI (`agy`)

Google's Antigravity CLI is a familiar runtime in Cave, next to Codex, Claude
Code, Copilot and Grok Build. Cave launches `agy` itself for chat, one process
per turn. This page says what works, how Cave installs and updates it, and
every limit that remains.

Cave was qualified against `agy` 1.5.27 from the Homebrew cask
`antigravity-cli` on macOS. The scrubbed captures behind it, and the places
where the binary disagrees with AGY's documentation, are in
[`src/lib/fixtures/agy/README.md`](../src/lib/fixtures/agy/README.md). The
design decisions are on #6850. The work is tracked on #6848.

## Install, update and sign in

Open **Settings → Antigravity CLI**. It shows how `agy` was installed, its
version against Cave's minimum (1.5.22), and whether it is signed in.

| Installed with | Cave finds it at | What Cave offers |
| --- | --- | --- |
| Homebrew cask `antigravity-cli` (macOS 12 or later) | `/opt/homebrew/bin/agy` or `/usr/local/bin/agy`, linked into `Caskroom/antigravity-cli/` | **Update with Homebrew**, which runs `brew upgrade --cask antigravity-cli` |
| Not installed, on a Mac with Homebrew | — | **Install with Homebrew**, which runs `brew install --cask antigravity-cli` |
| AGY's `install.sh` | `~/.local/bin/agy` | Instructions only. That installer keeps AGY's own updater |
| AGY's `install.ps1` | `%LOCALAPPDATA%\agy\bin\agy.exe` | Instructions only |
| Anything else | wherever `PATH` finds it | "Update it the way it was installed." |

Cave never runs `agy update` or `agy install`. The cask's wrapper turns off
AGY's self-update, so Homebrew is the only way to update a cask install.
Homebrew runs one at a time, with a fixed command and no shell, for up to ten
minutes.

To sign in, choose **Sign in to Antigravity CLI**. Cave runs `agy` in a
terminal. Open the sign-in address it prints, then paste the authorization
code back. Cave never reads AGY's credentials or settings files. The
terminal is a login shell, and Cave adds Homebrew's folders to its `PATH`. An
`install.sh` install needs `~/.local/bin` on your shell profile's `PATH`,
which AGY's installer sets up.

The desktop app gives Cave's server only the system `PATH`. Cave finds `agy`
in the install folders above, and runs Homebrew by its full path. This was
checked against a packaged sidecar on #6858.

Cave checks readiness with `agy --version` and `agy usage --json`. Neither
starts a model turn or spends quota. A signed-out chat turn shows the sign-in
row and a **Retry** that resends the same message. It never waits for AGY's
60-second browser sign-in. A version below 1.5.22 asks you to update.

## Familiars

You can summon a familiar onto the Antigravity CLI on the Cave host. It is
not offered for a familiar on an SSH host, because Cave runs `agy` only on
the computer it runs on.

## Chat

Chat streams AGY's text, thinking and tool steps. Stop cancels the turn. A
later turn resumes AGY's own conversation. If AGY no longer has that
conversation, Cave starts a new one with recent context and says so.

**Models.** The model menu comes from the installed `agy models`, so new AGY
models appear without a Cave release. Cave rereads the list when it is more
than ten minutes old, and keeps the last good one on disk for when AGY can't
answer. Cave offers each model family with an
effort control (`none`, `low`, `medium`, `high`, `xhigh`, `max`). It launches
`--model <family> --effort <effort>`.

**Usage.** The usage chip shows AGY's own quota from `agy usage --json`: the
model group, the percentage left, and the tightest window (weekly or five
hours). It is read at most once a minute and costs no quota.

## Access

| Cave access | What AGY gets |
| --- | --- |
| **Read only** | `--settings` that deny every file write (`write_file(*)`) and every shell command (`command(*)`), for that turn only. Nothing is saved to AGY's settings. |
| **Full access** | `--mode accept-edits` with one `--add-dir` for each folder the familiar can write to. Direct grants and group grants both count; Read grants never do. |

Cave refuses Full access before AGY starts in two cases:

- in a folder the familiar can only read (403 `project_write_access_required`);
- when a write grant reaches Cave's private state folder (409
  `scoped_write_unavailable`). The refusal names the group that grants it.

When AGY itself refuses an action, chat shows "Antigravity CLI refused …:
<why>. Other actions requested at the same time may not have run."

## Where AGY runs

| Surface | AGY |
| --- | --- |
| Chat, including Build (Full access) | Yes |
| Board tasks | Yes. The task opens in Chat. Over SSH, refused with "The Antigravity CLI runs on this Cave host." |
| Settings → Antigravity CLI | Yes |
| First-use setup | Yes. If AGY isn't ready, setup links to Settings → Antigravity CLI |
| Workflows and flows | With a Coven that runs AGY. Refused before anything starts otherwise |
| Research missions | With a Coven that runs AGY. Refused before anything starts otherwise |
| Enhance (board) | With a Coven that runs AGY. Refused otherwise, with the reason in the inspector |
| Step suggestions (board) | With a Coven that runs AGY. An AGY familiar's tasks are skipped otherwise |
| Rewrite (reader) | With a Coven that runs AGY. The control is hidden otherwise |
| Routines | Not offered. A routine runs on the runtime it names, Coven Code by default |

Workflows, flows, research missions, Enhance, step suggestions and Rewrite
start their work through the Coven daemon or `coven run`. Coven runs AGY from
the release after 0.5.2, which carries the `agy` recipe. Cave writes AGY's
adapter manifest from its entry in the runtime registry (#6860), byte for byte
the recipe Coven trusts. Before each run,
Cave reads `coven adapter --help` and `coven adapter list --json`, at most
once a minute:

- **`coven adapter models` exists and `agy` is listed as available.** The
  surface runs on AGY.
- **No `coven adapter models`** (Coven 0.5.2 or earlier). Coven 0.5.2 lists
  AGY from Cave's manifest and runs a daemon session, but sends a streamed
  run's prompt in a form AGY rejects, so Cave doesn't use it. The refusal
  reads "<Surface> needs a newer Coven to use the Antigravity CLI. Update
  Coven, then try again. Chat and board tasks already run on it."
- **`coven adapter models` exists, but `agy` isn't listed as available**
  (for example, Coven can't find `agy`). The refusal reads "<Surface> can't
  reach the Antigravity CLI through Coven. Check Settings → Antigravity CLI,
  then try again."

These surfaces run AGY with Coven's recipe, not Cave's direct runner. Coven
maps access the same way: Full access is `--mode accept-edits` with no shell
commands, and read only denies file writes and commands. Chat's permission
notices and quota chip do not appear there, and each run starts a new AGY
session.

## Limitations

- **No shell commands.** In Cave, AGY edits files only in folders the familiar
  can write to, and runs no shell commands, even with Full access. AGY's
  `--sandbox` retries a failed sandboxed command outside the sandbox and
  approves it itself, so it is not containment. Leaving shell commands out is
  the only setting that keeps AGY's commands inside the granted folders.
- **A refused action ends the turn.** When AGY refuses a tool call headlessly,
  it ends the turn, often with no reply. Chat then shows the permission
  notice, and in place of a reply: "Antigravity CLI stopped after Cave refused
  one of its actions, so it sent no reply. The notice above names the action.
  Grant the folder, or ask for something else." Calls AGY made in parallel
  with the refused one report done, but never ran.
- **The context meter is an estimate.** AGY does not report a model's context
  window.
- **This host only.** Familiars on an SSH host cannot use AGY, and the usage
  chip shows AGY's quota only for a local familiar.
- **Daemon surfaces need a newer Coven.** With Coven 0.5.2 or earlier,
  workflows, flows, research missions, Enhance, step suggestions and Rewrite
  refuse AGY, as above.
- **Windows.** Cave finds an `install.ps1` install and gives instructions, but
  it has not been qualified on Windows.
