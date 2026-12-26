import { execFile } from "node:child_process";
import { statSync } from "node:fs";
import { createRequire } from "node:module";

import { WebSocket, type RawData } from "ws";

import { managedNodeSpawnEnv } from "./managed-node-toolchain.ts";

const require = createRequire(import.meta.url);
const pty: typeof import("node-pty") = require("node-pty");

export type PtySession = {
  pty: import("node-pty").IPty;
  /** Currently-attached socket; null while detached (client dropped). */
  ws: WebSocket | null;
  /** Bounded ring of recent output, replayed on (re)attach so a returning
   *  client repaints the screen instead of staring at a blank pane. */
  scrollback: Buffer[];
  scrollbackBytes: number;
  /** Absolute byte cursor at the front of the retained scrollback ring. */
  scrollbackStart: number;
  /** Absolute cursor immediately after the newest PTY byte. */
  streamEnd: number;
  /** Coalesced output waiting for one bounded WebSocket frame. */
  pendingOutput: Buffer[];
  pendingOutputBytes: number;
  flushTimer: NodeJS.Timeout | null;
  /** Pending kill while detached — cleared when a client reattaches. */
  detachTimer: NodeJS.Timeout | null;
};

const sessions = new Map<string, PtySession>();

function activePtySessionCount(): number {
  return sessions.size;
}

function terminatePtySessions(): void {
  for (const session of sessions.values()) {
    try {
      session.pty.kill();
    } catch {
      // The PTY may already have exited.
    }
  }
  sessions.clear();
}

// Recent-output ring replayed to a (re)attaching client so it repaints the
// screen instead of staring at a blank pane. Matches the Rust desktop PTY's
// 256KB ring (src-tauri/src/pty.rs).
const SCROLLBACK_LIMIT_BYTES = 256 * 1024;
// PTYs often emit a write-sized chunk for every line. Coalesce a short burst
// before framing it, but cap the userland queue and every individual frame.
const PTY_FRAME_COALESCE_MS = 8;
const PTY_FRAME_MAX_BYTES = 16 * 1024;
// `ws` otherwise retains arbitrary output for a client whose TCP receive
// window stopped advancing. This is deliberately larger than one legacy
// scrollback replay, so a healthy reattach is never evicted for the replay.
const PTY_WS_BUFFERED_AMOUNT_LIMIT = 512 * 1024;
const PTY_SLOW_CONSUMER_CLOSE_CODE = 1013;
const PTY_SLOW_CONSUMER_CLOSE_REASON = "slow terminal consumer; reconnect";
// How long a shell survives after its socket drops before being reaped. A
// terminal pane remounts whenever the Comux layout restructures (split,
// drag-reorganize, tab switch) or the page reloads; killing the shell the
// instant the old socket closes turned every one of those into a dead/blank
// pane with a brand-new shell. Detach instead of kill, and let the timer reap
// only genuinely-abandoned shells. The default is sized for the iOS app too:
// backgrounding the phone kills its socket, and a 60s window meant stepping
// away for two minutes came back to a dead shell — 5 minutes keeps a quick
// app-switch/lock survivable while still bounding abandoned shells.
const DETACH_GRACE_MS = (() => {
  const env = Number.parseInt(process.env.COVEN_CAVE_PTY_DETACH_GRACE_MS ?? "", 10);
  return Number.isFinite(env) && env > 0 ? env : 300_000;
})();

function appendScrollback(session: PtySession, data: Buffer): void {
  const nextEnd = session.streamEnd + data.length;
  // Retain the tail even if one node-pty callback is larger than the entire
  // ring. The old `length > 1` loop kept that one large callback forever.
  if (data.length >= SCROLLBACK_LIMIT_BYTES) {
    // `subarray` alone would retain the oversized callback's entire backing
    // allocation. Copy the bounded tail so retained memory matches the ring.
    session.scrollback = [Buffer.from(data.subarray(data.length - SCROLLBACK_LIMIT_BYTES))];
    session.scrollbackBytes = SCROLLBACK_LIMIT_BYTES;
    session.scrollbackStart = nextEnd - SCROLLBACK_LIMIT_BYTES;
    session.streamEnd = nextEnd;
    return;
  }

  session.scrollback.push(data);
  session.scrollbackBytes += data.length;
  session.streamEnd = nextEnd;
  while (
    session.scrollbackBytes > SCROLLBACK_LIMIT_BYTES &&
    session.scrollback.length > 1
  ) {
    const dropped = session.scrollback.shift();
    if (dropped) {
      session.scrollbackBytes -= dropped.length;
      session.scrollbackStart += dropped.length;
    }
  }
}

/** Return retained output beginning at an absolute stream cursor. */
function scrollbackFrom(session: PtySession, cursor: number): Buffer[] {
  const output: Buffer[] = [];
  let remaining = cursor - session.scrollbackStart;
  for (const chunk of session.scrollback) {
    if (remaining >= chunk.length) {
      remaining -= chunk.length;
      continue;
    }
    output.push(remaining > 0 ? chunk.subarray(remaining) : chunk);
    remaining = 0;
  }
  return output;
}

function defaultShell(): string {
  if (process.platform === "darwin") return "/bin/zsh";
  if (process.platform === "win32") {
    return "C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe";
  }
  return process.env.SHELL ?? "/bin/bash";
}

function defaultShellArgs(): string[] {
  if (process.platform === "win32") return ["-NoLogo"];
  return ["-l"];
}

function augmentedPath(): string {
  const inherited = process.env.PATH ?? "";
  const sep = process.platform === "win32" ? ";" : ":";
  const extras =
    process.platform === "win32"
      ? [
          "C:\\Windows\\System32",
          "C:\\Windows",
          "C:\\Program Files\\Git\\cmd",
          "C:\\Program Files\\nodejs",
        ]
      : [
          "/opt/homebrew/bin",
          "/opt/homebrew/sbin",
          "/usr/local/bin",
          "/usr/local/sbin",
          "/usr/bin",
          "/bin",
          "/usr/sbin",
          "/sbin",
        ];

  const seen = new Set<string>();
  const out: string[] = [];
  for (const part of inherited.split(sep).concat(extras)) {
    if (!part || seen.has(part)) continue;
    seen.add(part);
    out.push(part);
  }
  return out.join(sep);
}

function validateCwd(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  const stat = statSync(raw);
  if (!stat.isDirectory()) {
    throw new Error("projectRoot must be a directory");
  }
  return raw;
}

// The server is usually launched by pnpm (dev) or as a bundled sidecar, and
// pnpm exports its whole config to children as npm_config_* env vars. A
// shell that inherits them gets "npm warn Unknown env config …" on every
// npm command, and npm/pnpm/yarn invoked there read pnpm's settings as if
// the user had set them. Strip the package-manager lifecycle namespace —
// and the server's own NODE_ENV — before handing the env to a user shell.
// Mirrors scrubInheritedProcessModeEnv in src/lib/child-spawn-env.ts, which
// applies the same list to the harness/daemon spawn baseline (#5731); a test
// there pins the two lists equal.
const PTY_ENV_DROPPED = new Set(["NODE_ENV", "INIT_CWD", "PNPM_SCRIPT_SRC_DIR"]);
// Sidecar-internal namespaces (cave-o01k): the packaged app's serialized Next
// config breaks builds run from the terminal, and the sidecar auth tokens are
// secrets that would 401-gate a dev server inheriting them. Mirrors
// scrubSidecarInternalEnv in src/lib/coven-bin.ts (this module stays
// import-free of heavyweight src/ runtime modules for the standalone sidecar).
const PTY_ENV_DROPPED_PREFIXES = ["COVEN_CAVE_", "__NEXT_PRIVATE_"];

function sanitizedEnv(): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (value === undefined) continue;
    if (/^npm_/i.test(key)) continue;
    if (PTY_ENV_DROPPED.has(key)) continue;
    if (PTY_ENV_DROPPED_PREFIXES.some((prefix) => key.startsWith(prefix))) continue;
    env[key] = value;
  }
  return env;
}

function sendPtyData(ws: WebSocket, data: Buffer): boolean {
  if (ws.readyState !== WebSocket.OPEN) return false;
  const frame = Buffer.allocUnsafe(1 + data.length);
  frame[0] = 0x01;
  data.copy(frame, 1);
  try {
    ws.send(frame);
    return true;
  } catch {
    return false;
  }
}

/** Cursor control frames are opt-in (`ptyReplayCursor` query parameter), so
 * legacy clients continue to receive the original 0x01 + terminal bytes wire
 * format unchanged. The cursor is a safe integer stored as Float64 LE; that
 * covers many petabytes while working in every supported WebView. */
function sendPtyReplayCursor(ws: WebSocket, cursor: number, reset: boolean): boolean {
  if (ws.readyState !== WebSocket.OPEN) return false;
  const frame = Buffer.allocUnsafe(10);
  frame[0] = 0x06;
  frame.writeDoubleLE(cursor, 1);
  frame[9] = reset ? 1 : 0;
  try {
    ws.send(frame);
    return true;
  } catch {
    return false;
  }
}

function clearPendingPtyOutput(session: PtySession): void {
  if (session.flushTimer) {
    clearTimeout(session.flushTimer);
    session.flushTimer = null;
  }
  session.pendingOutput = [];
  session.pendingOutputBytes = 0;
}

/** Shells that belong to a chat session, by the thread ids their hosts use.
 *  Temporary ones (a sign-in, say) are not here: they keep the plain bound. */
const SESSION_SHELL_PREFIXES = ["cave.rail.", "cave.pane.", "cave.code."];

function listParentPids(): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile("ps", ["-A", "-o", "ppid="], { windowsHide: true, timeout: 5_000, maxBuffer: 4 * 1024 * 1024 }, (error, stdout) => {
      if (error) reject(error);
      else resolve(stdout);
    });
  });
}

/** Whether a shell has a command under it, in front or in the background.
 *  "unknown" when this computer can't say (Windows has no `ps`). */
async function shellActivity(
  pid: number,
  parents: () => Promise<string> = listParentPids,
): Promise<"running" | "idle" | "unknown"> {
  try {
    const wanted = String(pid);
    return (await parents()).split("\n").some((line) => line.trim() === wanted) ? "running" : "idle";
  } catch {
    return "unknown";
  }
}

function armPtyDetach(threadId: string, session: PtySession): void {
  if (session.detachTimer) clearTimeout(session.detachTimer);
  const timer = setTimeout(async () => {
    // Leaving a chat must not end what runs in its terminal (#7104): look
    // again after another window, and end the shell once it is idle.
    if (SESSION_SHELL_PREFIXES.some((prefix) => threadId.startsWith(prefix))) {
      const activity = await shellActivity(session.pty.pid);
      // Reattached (or left again, with a timer of its own) while asking.
      if (session.detachTimer !== timer) return;
      if (activity !== "idle") {
        if (sessions.get(threadId) === session && !session.ws) armPtyDetach(threadId, session);
        return;
      }
    }
    const current = sessions.get(threadId);
    if (current !== session || current.ws) return;
    sessions.delete(threadId);
    try {
      session.pty.kill();
    } catch {
      // Already gone.
    }
  }, DETACH_GRACE_MS);
  session.detachTimer = timer;
}

function detachPtyConsumer(threadId: string, session: PtySession, ws: WebSocket): void {
  if (session.ws !== ws) return;
  session.ws = null;
  clearPendingPtyOutput(session);
  armPtyDetach(threadId, session);
}

function evictSlowPtyConsumer(threadId: string, session: PtySession, ws: WebSocket): void {
  if (session.ws !== ws) return;
  // Closing only the transport is intentional: output remains in the bounded
  // ring and the live PTY gets the normal reconnect grace window.
  detachPtyConsumer(threadId, session, ws);
  try {
    ws.close(PTY_SLOW_CONSUMER_CLOSE_CODE, PTY_SLOW_CONSUMER_CLOSE_REASON);
  } catch {
    // The close handler is only cleanup; the session is already detached.
  }
}

function flushPtyOutput(threadId: string, session: PtySession): void {
  session.flushTimer = null;
  const ws = session.ws;
  if (!ws || session.pendingOutputBytes === 0) return;

  const chunks = session.pendingOutput;
  clearPendingPtyOutput(session);
  const payload = Buffer.concat(chunks);
  if (ws.readyState !== WebSocket.OPEN || session.ws !== ws) return;
  if (ws.bufferedAmount + payload.length + 1 > PTY_WS_BUFFERED_AMOUNT_LIMIT) {
    evictSlowPtyConsumer(threadId, session, ws);
    return;
  }
  if (!sendPtyData(ws, payload)) {
    detachPtyConsumer(threadId, session, ws);
  }
}

function queuePtyOutput(threadId: string, session: PtySession, data: Buffer): void {
  if (!session.ws || data.length === 0) return;
  let offset = 0;
  while (offset < data.length && session.ws) {
    const room = PTY_FRAME_MAX_BYTES - session.pendingOutputBytes;
    const take = Math.min(room, data.length - offset);
    const chunk = data.subarray(offset, offset + take);
    // Full frames flush synchronously. A short final slice survives until the
    // coalescing timer, so give it a bounded backing allocation instead of
    // pinning an arbitrarily large node-pty callback through a Buffer view.
    if (session.pendingOutputBytes + take === PTY_FRAME_MAX_BYTES) {
      session.pendingOutput.push(chunk);
    } else {
      const boundedChunk = Buffer.allocUnsafeSlow(chunk.length);
      chunk.copy(boundedChunk);
      session.pendingOutput.push(boundedChunk);
    }
    session.pendingOutputBytes += take;
    offset += take;
    if (session.pendingOutputBytes === PTY_FRAME_MAX_BYTES) {
      flushPtyOutput(threadId, session);
    }
  }
  if (session.ws && session.pendingOutputBytes > 0 && !session.flushTimer) {
    session.flushTimer = setTimeout(
      () => flushPtyOutput(threadId, session),
      PTY_FRAME_COALESCE_MS,
    );
  }
}

/** Queue either the missed suffix (cursor clients) or the bounded complete
 * ring (legacy clients). Sending the cursor control frame first means every
 * following 0x01 payload advances the client cursor byte-for-byte. */
function replayPtyOutput(
  threadId: string,
  session: PtySession,
  replayCursor: number | undefined,
): void {
  if (!session.ws || session.scrollbackBytes === 0) {
    if (session.ws && replayCursor !== undefined) {
      sendPtyReplayCursor(
        session.ws,
        session.streamEnd,
        replayCursor !== -1 && replayCursor !== session.streamEnd,
      );
    }
    return;
  }

  if (replayCursor === undefined) {
    for (const chunk of session.scrollback) queuePtyOutput(threadId, session, chunk);
    return;
  }

  const validCursor =
    replayCursor >= session.scrollbackStart && replayCursor <= session.streamEnd;
  const start = validCursor && replayCursor !== -1 ? replayCursor : session.scrollbackStart;
  const reset = replayCursor !== -1 && !validCursor;
  const ws = session.ws;
  if (
    !ws ||
    ws.bufferedAmount + 10 > PTY_WS_BUFFERED_AMOUNT_LIMIT ||
    !sendPtyReplayCursor(ws, start, reset)
  ) {
    if (ws) evictSlowPtyConsumer(threadId, session, ws);
    return;
  }
  for (const chunk of scrollbackFrom(session, start)) queuePtyOutput(threadId, session, chunk);
}

function sendPtyExit(ws: WebSocket, exitCode: number): void {
  if (ws.readyState !== WebSocket.OPEN) return;
  const frame = Buffer.allocUnsafe(5);
  frame[0] = 0x02;
  frame.writeInt32LE(exitCode, 1);
  ws.send(frame);
}

function spawnPty(
  threadId: string,
  ws: WebSocket,
  cols: number,
  rows: number,
  cwd: string | undefined,
  replayCursor: number | undefined,
): void {
  const shellPath = augmentedPath();
  // Auth terminals must resolve the same managed CLI and Node as local chat.
  const authPath = threadId.startsWith("cave.auth.")
    ? managedNodeSpawnEnv({ ...process.env, PATH: shellPath })?.PATH
    : undefined;
  const shell = pty.spawn(defaultShell(), defaultShellArgs(), {
    name: "xterm-256color",
    cols: cols > 0 ? cols : 120,
    rows: rows > 0 ? rows : 40,
    cwd: cwd ?? process.env.HOME ?? process.cwd(),
    env: {
      ...sanitizedEnv(),
      PATH: authPath ?? shellPath,
      TERM: "xterm-256color",
      COLORTERM: "truecolor",
      COVENCAVE: "1",
      LANG: process.env.LANG ?? "en_US.UTF-8",
      LC_ALL: process.env.LC_ALL ?? "en_US.UTF-8",
    },
  });

  const session: PtySession = {
    pty: shell,
    ws: null,
    scrollback: [],
    scrollbackBytes: 0,
    scrollbackStart: 0,
    streamEnd: 0,
    pendingOutput: [],
    pendingOutputBytes: 0,
    flushTimer: null,
    detachTimer: null,
  };
  sessions.set(threadId, session);

  shell.onData((data: string) => {
    // Keep the ring filling even while detached so a client that reattaches
    // (split/reorg remount, reload, sleep/wake) sees what happened while it
    // was away. Route live output to the CURRENTLY-attached socket, not the
    // spawn-time one — adoptSession swaps session.ws on reattach.
    const bytes = Buffer.from(data, "utf8");
    appendScrollback(session, bytes);
    queuePtyOutput(threadId, session, bytes);
  });
  shell.onExit(({ exitCode }: { exitCode?: number | null }) => {
    const current = sessions.get(threadId);
    // Ensure all bytes observed before onExit stay ahead of the exit frame.
    if (session.ws) flushPtyOutput(threadId, session);
    if (current?.pty === shell) {
      if (current.detachTimer) clearTimeout(current.detachTimer);
      clearPendingPtyOutput(current);
      sessions.delete(threadId);
    }
    if (session.ws) {
      sendPtyExit(session.ws, exitCode ?? 0);
      session.ws.close(1000, "pty exit");
    }
  });

  adoptSession(threadId, session, ws, cols, rows, replayCursor);
}

function rawDataToBuffer(data: RawData): Buffer {
  if (Buffer.isBuffer(data)) return data;
  if (Array.isArray(data)) return Buffer.concat(data);
  return Buffer.from(data);
}

function onWsMessage(threadId: string, data: RawData): void {
  const session = sessions.get(threadId);
  if (!session) return;

  const frame = rawDataToBuffer(data);
  const tag = frame[0];
  if (tag === 0x03) {
    session.pty.write(frame.subarray(1).toString("utf8"));
  } else if (tag === 0x04 && frame.length >= 5) {
    const cols = frame.readUInt16LE(1);
    const rows = frame.readUInt16LE(3);
    if (cols > 0 && rows > 0) {
      session.pty.resize(cols, rows);
    }
  } else if (tag === 0x05) {
    // Explicit tab-close (client sent a kill frame): reap the shell NOW rather
    // than detaching with a grace window. Without this, a WS-transport tab close
    // just drops the socket, which the close handler treats as a transient
    // detach — leaking the shell (and its foreground job) for DETACH_GRACE_MS.
    if (session.detachTimer) clearTimeout(session.detachTimer);
    clearPendingPtyOutput(session);
    sessions.delete(threadId);
    try {
      session.pty.kill();
    } catch {
      // Already gone.
    }
  }
}

/** Attach a (re)connecting client to an already-running PTY: the previous
 *  socket (if any) is told it was replaced, the pending detach-kill is
 *  cancelled, and the scrollback ring is replayed so the client repaints. */
function adoptSession(
  threadId: string,
  session: PtySession,
  ws: WebSocket,
  cols: number,
  rows: number,
  replayCursor: number | undefined,
): void {
  if (session.detachTimer) {
    clearTimeout(session.detachTimer);
    session.detachTimer = null;
  }
  const previous = session.ws;
  clearPendingPtyOutput(session);
  session.ws = ws;
  if (previous && previous !== ws) {
    try {
      previous.close(1000, "replaced");
    } catch {
      // Already closed.
    }
  }
  if (cols > 0 && rows > 0) {
    try {
      session.pty.resize(cols, rows);
    } catch {
      // Exited between adopt and resize; onExit handles the rest.
    }
  }
  replayPtyOutput(threadId, session, replayCursor);
}

function handlePtyConnection(
  ws: WebSocket,
  threadId: string,
  cols: number,
  rows: number,
  cwd?: string,
  replayCursor?: number,
): void {
  // Same threadId while the shell is alive (tab switch, page reload, network
  // blip, second window) → adopt the running PTY instead of killing it.
  // Killing here was the old behavior, and it cost the user their shell on
  // every reconnect.
  const existing = sessions.get(threadId);
  if (existing) {
    adoptSession(threadId, existing, ws, cols, rows, replayCursor);
  } else {
    spawnPty(threadId, ws, cols, rows, cwd, replayCursor);
  }

  ws.on("message", (data: RawData) => onWsMessage(threadId, data));
  ws.on("close", () => {
    const session = sessions.get(threadId);
    // A newer socket already adopted this shell (adoptSession swapped ws and
    // closed us as "replaced") — nothing to reap.
    if (!session || session.ws !== ws) return;
    // Detach, don't kill: give the client a grace window to come back
    // (layout restructure remount, reload, sleep/wake). The ring keeps
    // collecting output; the timer reaps only truly-abandoned shells.
    detachPtyConsumer(threadId, session, ws);
  });
}

export {
  activePtySessionCount,
  appendScrollback,
  handlePtyConnection,
  PTY_ENV_DROPPED,
  PTY_ENV_DROPPED_PREFIXES,
  PTY_FRAME_COALESCE_MS,
  PTY_FRAME_MAX_BYTES,
  PTY_SLOW_CONSUMER_CLOSE_CODE,
  PTY_SLOW_CONSUMER_CLOSE_REASON,
  PTY_WS_BUFFERED_AMOUNT_LIMIT,
  sanitizedEnv,
  SCROLLBACK_LIMIT_BYTES,
  scrollbackFrom,
  shellActivity,
  terminatePtySessions,
  validateCwd,
};
