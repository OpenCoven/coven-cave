import { spawn as spawnProcess } from "node:child_process";
import { createInterface } from "node:readline";
import { sshSupervisor } from "./ssh-command-supervisor.ts";
import { createRequire } from "node:module";
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import type { IPty } from "node-pty";
import { shellQuote } from "../familiar-runtime.ts";
import { CommandReviewError, type CommandReview, type TerminalAttachment } from "./chat-command-runs.ts";

// Bash and its children can read system binaries and use their own inherited
// terminal. No network, host credentials, or additional project roots.
const projectProfile = `
(version 1)
(deny default)
(allow process-exec process-fork sysctl-read file-read-metadata)
(allow signal (target same-sandbox))
(allow file-read* (literal "/") (subpath "/bin") (subpath "/usr/bin")
  (subpath "/usr/lib") (subpath "/System/Library") (literal "/dev/null")
  (literal (param "SCRIPT")) (subpath (param "PROJECT")))
(allow file-write* (subpath (param "PROJECT")) (literal "/dev/null"))
`;

/** Loaded by its plain name from the server's own folder. A bundled import asks
 *  for a generated name the packaged app doesn't carry. */
function loadTerminal(): typeof import("node-pty") {
  return createRequire(path.join(/* turbopackIgnore: true */ process.cwd(), "package.json"))("node-pty");
}

export function launchLocalCommand(review: Readonly<CommandReview>): TerminalAttachment {
  if (review.hostKind !== "local" || process.platform !== "darwin") {
    throw new CommandReviewError(409, "A project-scoped Bash terminal is unavailable on this host.");
  }
  const root = realpathSync.native(/* turbopackIgnore: true */ review.cwd);
  if (root !== review.cwd || root === "/") throw new CommandReviewError(409, "Project folder changed.");
  const dir = mkdtempSync(path.join(/* turbopackIgnore: true */ tmpdir(), "cave-chat-bash-"));
  const script = path.join(/* turbopackIgnore: true */ realpathSync.native(/* turbopackIgnore: true */ dir), "command");
  let child: IPty;
  try {
    writeFileSync(/* turbopackIgnore: true */ script, review.script, { mode: 0o600, flag: "wx" });
    child = loadTerminal().spawn("/usr/bin/sandbox-exec", [
      "-D", `PROJECT=${root}`, "-D", `SCRIPT=${script}`, "-p", projectProfile,
      "/bin/bash", "--noprofile", "--norc", script,
    ], {
      cwd: root, name: "dumb", cols: 80, rows: 24,
      env: { PATH: "/usr/bin:/bin", HOME: root, TERM: "dumb", LANG: "en_US.UTF-8" },
    });
  } catch {
    rmSync(dir, { force: true, recursive: true });
    throw new CommandReviewError(503, "Could not start the project terminal.");
  }
  return attachTerminal(child, () => rmSync(dir, { force: true, recursive: true }));
}

function attachTerminal(child: IPty, cleanup: () => void): TerminalAttachment {
  let output = "";
  let exitCode: number | null = null;
  let exited = false;
  child.onData(data => { output = (output + data).slice(-64 * 1024); });
  child.onExit(result => {
    exited = true;
    exitCode = result.signal ? 128 + result.signal : result.exitCode;
    cleanup();
  });
  return {
    snapshot: () => ({ output, exited, exitCode }),
    write(input) {
      if (exited) throw new CommandReviewError(409, "Command has exited.");
      child.write(input);
    },
    stop() { if (!exited) child.kill("SIGKILL"); },
  };
}

const remoteBootstrap = `
set -eu
umask 077
root=$1; profile=$2; supervisor=$3
cd -- "$root"
[ "$(pwd -P)" = "$root" ] && [ "$root" != / ] || exit 125
dir=$(mktemp -d) || exit 125
dir=$(cd "$dir" && pwd -P)
trap 'rm -rf -- "$dir"' EXIT
trap 'exit 129' HUP
trap 'exit 143' TERM
script=$dir/command
platform=$(uname -s)
case "$platform" in
  Darwin) [ -x /usr/bin/sandbox-exec ] || exit 125 ;;
  Linux) [ -x /usr/bin/bwrap ] || exit 125 ;;
  *) exit 125 ;;
esac
IFS= read -r payload
case "$platform" in
  Darwin) printf '%s' "$payload" | /usr/bin/base64 -D > "$script" ;;
  Linux) printf '%s' "$payload" | /usr/bin/base64 -d > "$script" ;;
esac
unset payload
supervise() { /usr/bin/python3 -I -u -c "$supervisor" "$@"; }
case "$platform" in
  Darwin)
    supervise /usr/bin/env -i HOME="$root" PATH=/usr/bin:/bin TERM=dumb LANG=en_US.UTF-8 /usr/bin/sandbox-exec -D "PROJECT=$root" -D "SCRIPT=$script" -p "$profile" /bin/bash --noprofile --norc "$script" ;;
  Linux)
    args=(--die-with-parent --unshare-all --new-session --clearenv --ro-bind /usr /usr --proc /proc --dev /dev --tmpfs /tmp)
    for system in /bin /lib /lib64; do
      if [ -L "$system" ]; then args+=(--symlink "$(readlink "$system")" "$system")
      elif [ -d "$system" ]; then args+=(--ro-bind "$system" "$system"); fi
    done
    supervise /usr/bin/bwrap "\${args[@]}" --bind "$root" "$root" --ro-bind "$script" /command --chdir "$root" --setenv HOME "$root" --setenv PATH /usr/bin:/bin --setenv TERM dumb /bin/bash --noprofile --norc /command ;;
esac
`;

export function launchSshCommand(review: Readonly<CommandReview>, sshConfig?: string): TerminalAttachment {
  if (review.hostKind !== "ssh" || !/^[a-zA-Z0-9._:][a-zA-Z0-9._:-]*$/.test(review.host)
    || !review.cwd.startsWith("/") || review.cwd === "/") {
    throw new CommandReviewError(403, "Invalid SSH command target.");
  }

  const command = ["/bin/bash", "--noprofile", "--norc", "-c", remoteBootstrap, "bash", review.cwd, projectProfile, sshSupervisor]
    .map(shellQuote).join(" ");
  const args = [
    ...(sshConfig ? ["-F", sshConfig] : []),
    "-T", "-o", "BatchMode=yes", "-o", "StrictHostKeyChecking=yes", "-o", "ConnectTimeout=8",
    "-o", "ForwardAgent=no", "-o", "ClearAllForwardings=yes", "-o", "PermitLocalCommand=no",
    "-o", "ControlPath=none", "--", review.host, command,
  ];
  const child = spawnProcess("/usr/bin/ssh", args, {
    cwd: tmpdir(),
    env: { PATH: "/usr/bin:/bin", SSH_AUTH_SOCK: process.env.SSH_AUTH_SOCK } as unknown as NodeJS.ProcessEnv,
    stdio: ["pipe", "pipe", "pipe"],
    windowsHide: true,
  });
  let output = "";
  let exited = false;
  let exitCode: number | null = null;
  let stopping = false;
  let ready = false;
  let disconnected = false;
  const frames = createInterface({ input: child.stdout });
  frames.on("line", line => {
    if (line === "READY" && !ready && !disconnected) {
      ready = true;
      child.stdin.write(stopping ? "STOP\n" : "START\n");
    } else if (line.startsWith("DATA ")) {
      output = (output + Buffer.from(line.slice(5), "base64").toString()).slice(-64 * 1024);
    } else if (/^EXIT (0|[1-9][0-9]{0,2})$/.test(line)) {
      exitCode = Number(line.slice(5));
      exited = true;
    } else if (line === "CANCELLED") {
      exited = true;
      output += "\nCancelled before launch.";
    }
  });
  // SSH diagnostics are outside the supervisor protocol.
  child.stderr.resume();
  const disconnect = () => { disconnected = true; };
  child.on("close", disconnect);
  child.on("error", disconnect);
  child.stdin.on("error", disconnect);
  child.stdin.write(Buffer.from(review.script).toString("base64") + "\n");
  function checkConnection() {
    if (disconnected && !exited) throw new CommandReviewError(503, "The connection to that computer dropped before it confirmed the result. The command may have run, so check before you run it again.");
  }
  return {
    snapshot() { checkConnection(); return { output, exited, exitCode }; },
    write(input: string) {
      checkConnection();
      if (!ready || stopping || exited) throw new CommandReviewError(409, "Terminal input unavailable.");
      child.stdin.write("INPUT " + Buffer.from(input).toString("base64") + "\n");
    },
    stop() {
      checkConnection();
      if (exited || stopping) return;
      stopping = true;
      if (ready) child.stdin.write("STOP\n");
    },
  };
}

export function launchChatCommand(review: Readonly<CommandReview>) {
  return review.hostKind === "ssh" ? launchSshCommand(review) : launchLocalCommand(review);
}
