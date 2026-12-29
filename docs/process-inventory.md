# Programs Cave starts, and connections it opens

Cave runs other programs: Git, `coven`, the runtimes, Tailscale. It also opens
sockets, for its own server and the Coven daemon.
`scripts/process-inventory.mjs` lists every file that does either, and what
could reach it. `scripts/process-inventory.test.mjs` reads the source on every
pull request and fails when the two differ (#6303).

## When the check fails

You added, moved or removed a place that starts a program or opens a
connection. The message names the file and the lines.

1. **Look for an existing helper first.** `src/lib/process-execution.ts` caps
   the output and stops the whole process tree. `src/lib/child-spawn-env.ts`
   and `src/lib/harness-spawn-env.ts` keep Cave's own secrets out of the child.
2. **Decide what could reach it**, and list the file with that kind.
3. **If the kind is `input` or `listens`, write a test that runs the code** and
   name it in the entry. Reading the source text is not enough.

| Kind | Meaning | Needs a test |
|---|---|---|
| `fixed` | Cave's own command and arguments. At most, a project decides the folder | |
| `known` | Also passes an id, a path or a setting Cave or Coven wrote or checked | |
| `input` | Passes on something from a request, a message, a project or the internet | Yes |
| `listens` | Takes connections from another program or device | Yes |
| `connects` | Opens a connection to an address Cave or a saved setting chose | |
| `fixture` | Only tests load it | |

Files in `scripts/` build, check and release Cave. People who use Cave never
run them, so they are listed with counts only.

## Rules for a place that takes input

- Pass arguments as a list. Never build a shell command from input.
- Put input after `--` where the program supports it, or refuse a value that
  starts with `-`. Otherwise it becomes an option.
- Set a time limit and an output limit.

`src/app/api/request-to-program.integration.test.ts` runs the real routes
against stand-in programs that record what they receive. Add a case there for a
new route. `src/server-connections.integration.test.ts` starts the real server
and checks who may open its terminal and live-update connections.

## What the check can't see

- A new caller of a place that is already listed. The helper's own test covers
  what it accepts.
- `fetch` and the browser's own `WebSocket`. `src/lib/server/upstream-fetch.ts`
  and its registry cover calls to services on the internet.
- Shell, PowerShell and Python scripts, and the iPhone app, which starts no
  programs.
- Code inside packages Cave installs.
- Who owns a connected Windows pipe. That is #7256.
