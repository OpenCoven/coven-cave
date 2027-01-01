/**
 * Coven's Windows pipe, opened only if this account owns it (#7256).
 *
 * The check itself is native: src-tauri/coven-pipe opens the pipe, looks at the
 * open connection, and returns that same connection. macOS and Linux don't use
 * any of this; file permissions protect the socket there.
 */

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

export type PipeModule = { openOwnedPipe(path: string): number };
export const loadPipeModule = (_options: object): PipeModule | null => null;
