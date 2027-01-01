/**
 * Coven's Windows pipe, opened only if this account owns it (#7256).
 *
 * The check itself is native: src-tauri/coven-pipe opens the pipe, looks at the
 * open connection, and returns that same connection. macOS and Linux don't use
 * any of this; file permissions protect the socket there.
 */
import type { RequestOptions } from "node:http";
import { Socket } from "node:net";
import path from "node:path";
import { recordPipeProgram } from "./coven-pipe-program.ts";

const IN_USE = "another program is using Coven's connection";
const NOT_CHECKED = "Cave could not check who owns Coven's connection";

/** Codes come from the native module, except NO_CHECK: the module is missing. */
const REFUSALS = {
  COVEN_PIPE_WRONG_OWNER: IN_USE,
  COVEN_PIPE_OPEN_TO_OTHERS: IN_USE,
  COVEN_PIPE_UNCHECKED: NOT_CHECKED,
  COVEN_PIPE_NOT_LOCAL: NOT_CHECKED,
  COVEN_PIPE_NO_CHECK: NOT_CHECKED,
} as const;

export type CovenPipeRefusalCode = keyof typeof REFUSALS;

/** Cave chose not to connect. Trying again won't change that. */
export class CovenPipeError extends Error {
  readonly code: CovenPipeRefusalCode;

  constructor(code: CovenPipeRefusalCode, options?: ErrorOptions) {
    super(REFUSALS[code], options);
    this.name = "CovenPipeError";
    this.code = code;
  }
}

/** The refusal behind an error, or null for an ordinary connection failure. */
export function pipeRefusal(error: unknown): CovenPipeError | null {
  if (error instanceof CovenPipeError) return error;
  const code = (error as { code?: unknown } | null)?.code;
  return typeof code === "string" && Object.hasOwn(REFUSALS, code)
    ? new CovenPipeError(code as CovenPipeRefusalCode, { cause: error })
    : null;
}

/** What src-tauri/coven-pipe exports. */
export type PipeModule = {
  /** A file descriptor for the checked connection. */
  openOwnedPipe(path: string): number;
  /** The path of the program serving that descriptor, or null. */
  pipeServerProgram(fd: number): string | null;
};

function loadNative(file: string): unknown {
  const native: { exports: unknown } = { exports: {} };
  process.dlopen(native, file);
  return native.exports;
}

/** The native module, or null when it is missing or won't load. */
export function loadPipeModule({
  packaged = process.env.COVEN_CAVE_BUNDLE === "1",
  root = process.cwd(),
  load = loadNative,
}: {
  packaged?: boolean;
  root?: string;
  load?: (file: string) => unknown;
} = {}): PipeModule | null {
  const file = packaged
    ? path.join(/* turbopackIgnore: true */ root, "native", "coven-pipe.node")
    : path.join(/* turbopackIgnore: true */ root, "src-tauri", "coven-pipe", "target", "release", "coven_pipe.dll");
  try {
    const native = load(file) as Partial<PipeModule> | null;
    return typeof native?.openOwnedPipe === "function" && typeof native.pipeServerProgram === "function"
      ? (native as PipeModule)
      : null;
  } catch {
    return null;
  }
}

/** Keeps the first answer, even when that answer is "no module". */
export function loadOnce<T>(load: () => T): () => T {
  let loaded: { value: T } | undefined;
  return () => (loaded ??= { value: load() }).value;
}

const installedModule = loadOnce(() => loadPipeModule());

type Connector = NonNullable<RequestOptions["createConnection"]>;

/** Node owns the descriptor from here and closes it with the socket. */
const socketFromDescriptor = (fd: number): Socket => new Socket({ fd, readable: true, writable: true });

/**
 * How `http.request` should connect to Coven, or undefined where the ordinary
 * `socketPath` is right.
 */
export function ownedPipeConnector(socketPath: string, {
  platform = process.platform,
  packaged = process.env.COVEN_CAVE_BUNDLE === "1",
  loadModule = installedModule,
  makeSocket = socketFromDescriptor,
  noteProgram = recordPipeProgram,
  warn = console.warn,
  signal,
  busyMs = 2_000,
}: {
  platform?: NodeJS.Platform;
  packaged?: boolean;
  loadModule?: () => PipeModule | null;
  makeSocket?: (fd: number) => Socket;
  /** Only records for now, so the request never waits for it. */
  noteProgram?: (program: string | null) => Promise<void>;
  warn?: (text: string) => void;
  signal?: AbortSignal;
  /** How long to keep asking a busy pipe. */
  busyMs?: number;
} = {}): Connector | undefined {
  if (platform !== "win32") return undefined;
  const pipeModule = loadModule();
  if (!pipeModule) {
    // A check that can be skipped protects nobody, so the app never skips it.
    if (packaged) return (_options, done) => { fail(done, new CovenPipeError("COVEN_PIPE_NO_CHECK")); return undefined; };
    warnUnchecked(warn);
    return undefined;
  }
  return ({ timeout }, done) => {
    const giveUpAt = Date.now() + busyMs;
    const attempt = () => {
      if (signal?.aborted) return fail(done, signal.reason);
      try {
        const fd = pipeModule.openOwnedPipe(socketPath);
        // Before the socket takes the descriptor and may close it.
        void noteProgram(programServing(pipeModule, fd));
        const socket = makeSocket(fd);
        // Node sets this only on connections it makes itself.
        if (timeout) socket.setTimeout(timeout);
        done(null, socket);
      } catch (error) {
        // The native call never waits, so the waiting happens here.
        if ((error as { code?: unknown }).code === "EBUSY" && Date.now() < giveUpAt) {
          setTimeout(attempt, BUSY_RETRY_MS);
        } else {
          fail(done, pipeRefusal(error) ?? error);
        }
      }
    };
    attempt();
    return undefined;
  };
}

const BUSY_RETRY_MS = 10;

function programServing(pipeModule: PipeModule, fd: number): string | null {
  try {
    return pipeModule.pipeServerProgram(fd);
  } catch {
    return null;
  }
}

let warned = false;

function warnUnchecked(warn: (text: string) => void): void {
  if (warned) return;
  warned = true;
  warn("[coven-pipe] Connecting to Coven without checking who owns the pipe. To check it, run: cargo build --release --manifest-path src-tauri/coven-pipe/Cargo.toml");
}

/** Node's types want a socket even when there is only an error to report. */
function fail(done: Parameters<Connector>[1], error: unknown): void {
  (done as (error: unknown) => void)(error);
}
