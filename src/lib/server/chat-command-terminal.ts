import { randomUUID } from "node:crypto";
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { spawn, type IPty } from "node-pty";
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

export function launchLocalCommand(review: Readonly<CommandReview>): TerminalAttachment {
  if (review.hostKind !== "local" || process.platform !== "darwin") {
    throw new CommandReviewError(409, "A project-scoped Bash terminal is unavailable on this host.");
  }
  const root = realpathSync.native(review.cwd);
  if (root !== review.cwd || root === "/") throw new CommandReviewError(409, "Project folder changed.");
  const dir = mkdtempSync(path.join(tmpdir(), "cave-chat-bash-"));
  const script = path.join(realpathSync.native(dir), "command");
  let child: ReturnType<typeof spawn>;
  try {
    writeFileSync(script, review.script, { mode: 0o600, flag: "wx" });
    child = spawn("/usr/bin/sandbox-exec", [
      "-D", `PROJECT=${root}`, "-D", `SCRIPT=${script}`, "-p", projectProfile,
      "/bin/bash", "--noprofile", "--norc", script,
    ], {
      cwd: root, name: "xterm-256color", cols: 80, rows: 24,
      env: { PATH: "/usr/bin:/bin", HOME: root, TERM: "xterm-256color", LANG: "en_US.UTF-8" },
    });
  } catch {
    rmSync(dir, { force: true, recursive: true });
    throw new CommandReviewError(503, "Could not start the project terminal.");
  }
  return attachTerminal(child, () => rmSync(dir, { force: true, recursive: true }));
}

function attachTerminal(child: IPty, cleanup: () => void, handshake?: { marker: string; payload: string }): TerminalAttachment {
  let output = "";
  let exitCode: number | null = null;
  let exited = false;
  let prefix = "";
  let pendingInput = "";
  let ready = handshake === undefined;
  child.onData((data) => {
    if (!ready && handshake) {
      prefix = (prefix + data).slice(-128 * 1024);
      const offset = prefix.indexOf(handshake.marker);
      if (offset < 0) return;
      data = prefix.slice(offset + handshake.marker.length);
      prefix = "";
      child.write(handshake.payload + "\n");
      if (pendingInput) child.write(pendingInput);
      pendingInput = "";
      ready = true;
    }
    output = (output + data).slice(-64 * 1024);
  });
  child.onExit((result) => {
    exited = true;
    exitCode = result.signal ? 128 + result.signal : result.exitCode;
    if (!ready) output = "The SSH terminal could not be established.";
    pendingInput = "";
    cleanup();
  });
  return {
    snapshot: () => ({ output, exited, exitCode }),
    write: (input) => {
      if (exited) throw new CommandReviewError(409, "Command has exited.");
      if (ready) child.write(input);
      else if (pendingInput.length + input.length <= 64 * 1024) pendingInput += input;
      else throw new CommandReviewError(429, "Wait for the SSH terminal to connect.");
    },
    stop: () => { if (!exited) child.kill("SIGKILL"); },
  };
}

// Only the fixed bootstrap and server-resolved context go on the SSH command
// line. Transfer script bytes after echo is off; Bash keeps its PTY for input.
const remoteBootstrap = `
set -eu
umask 077
root=$1; marker=$2; profile=$3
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
tty_state=$(stty -g)
stty -echo -icanon min 1 time 0
printf '%s' "$marker"
IFS= read -r payload
case "$platform" in
  Darwin) printf '%s' "$payload" | /usr/bin/base64 -D > "$script" ;;
  Linux) printf '%s' "$payload" | /usr/bin/base64 -d > "$script" ;;
esac
unset payload
stty "$tty_state"
case "$platform" in
  Darwin)
    /usr/bin/env -i HOME="$root" PATH=/usr/bin:/bin TERM=xterm-256color LANG=en_US.UTF-8 /usr/bin/sandbox-exec -D "PROJECT=$root" -D "SCRIPT=$script" -p "$profile" /bin/bash --noprofile --norc "$script" ;;
  Linux)
    args=(--die-with-parent --unshare-all --new-session --clearenv --ro-bind /usr /usr --proc /proc --dev /dev --tmpfs /tmp)
    for system in /bin /lib /lib64; do
      if [ -L "$system" ]; then args+=(--symlink "$(readlink "$system")" "$system")
      elif [ -d "$system" ]; then args+=(--ro-bind "$system" "$system"); fi
    done
    /usr/bin/bwrap "\${args[@]}" --bind "$root" "$root" --ro-bind "$script" /command --chdir "$root" --setenv HOME "$root" --setenv PATH /usr/bin:/bin --setenv TERM xterm-256color /bin/bash --noprofile --norc /command ;;
esac
`;

export function launchSshCommand(review: Readonly<CommandReview>, sshConfig?: string): TerminalAttachment {
  if (review.hostKind !== "ssh" || !/^[a-zA-Z0-9._:][a-zA-Z0-9._:-]*$/.test(review.host)
    || !review.cwd.startsWith("/") || review.cwd === "/") {
    throw new CommandReviewError(403, "Invalid SSH command target.");
  }
  const marker = "CAVE-PTY-" + randomUUID();
  const command = ["/bin/bash", "--noprofile", "--norc", "-c", remoteBootstrap, "bash", review.cwd, marker, projectProfile]
    .map(shellQuote).join(" ");
  const args = [
    ...(sshConfig ? ["-F", sshConfig] : []),
    "-tt", "-o", "BatchMode=yes", "-o", "StrictHostKeyChecking=yes", "-o", "ConnectTimeout=8",
    "-o", "ForwardAgent=no", "-o", "ClearAllForwardings=yes", "-o", "PermitLocalCommand=no",
    "-o", "ControlPath=none", "--", review.host, command,
  ];
  const child = spawn("/usr/bin/ssh", args, {
    name: "xterm-256color", cols: 80, rows: 24, cwd: tmpdir(),
    env: { PATH: "/usr/bin:/bin", TERM: "xterm-256color", SSH_AUTH_SOCK: process.env.SSH_AUTH_SOCK },
  });
  return attachTerminal(child, () => {}, { marker, payload: Buffer.from(review.script).toString("base64") });
}

export function launchChatCommand(review: Readonly<CommandReview>) {
  return review.hostKind === "ssh" ? launchSshCommand(review) : launchLocalCommand(review);
}
