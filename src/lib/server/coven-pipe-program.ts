/**
 * Which program answers on Coven's Windows pipe (#7256).
 *
 * Recorded, not refused, for one release: the right account running a program
 * Cave doesn't know can be honest, such as a Coven built from source or one
 * updated while it ran. Diagnostics say how often that happens, without paths.
 */
import { realpath as realpathFile } from "node:fs/promises";
import { createDaemonDiagnosticContext, recordDaemonDiagnosticEvent } from "./daemon-diagnostics.ts";

async function installedCoven(): Promise<string> {
  const { resolveCovenProcessSupervisorCommand } = await import("./coven-process-supervisor.ts");
  return (await resolveCovenProcessSupervisorCommand()).command;
}

const MESSAGES = {
  "pipe-program-different": "Coven's connection is served by a different program from the Coven that Cave found",
  "pipe-program-unknown": "Cave could not tell which program serves Coven's connection",
} as const;

function record(classification: keyof typeof MESSAGES): void {
  recordDaemonDiagnosticEvent(createDaemonDiagnosticContext(), {
    component: "daemon",
    severity: "warn",
    operation: "pipe-program",
    phase: "check",
    outcome: "succeeded",
    endpoint: { kind: "local-socket", classification },
    error: { classification, message: MESSAGES[classification] },
  });
}

/** Checks a program only when it changes: finding Cave's own Coven starts a process. */
export function pipeProgramRecorder({
  expected = installedCoven,
  realpath = realpathFile,
}: {
  expected?: () => Promise<string>;
  realpath?: (file: string) => Promise<string>;
} = {}): (program: string | null) => Promise<void> {
  let last: string | null | undefined;
  return async (program) => {
    if (program === last) return;
    last = program;
    if (program === null) return record("pipe-program-unknown");
    try {
      const actual = await realpath(program);
      const known = await realpath(await expected());
      // Windows paths ignore case.
      if (actual.toLowerCase() !== known.toLowerCase()) record("pipe-program-different");
    } catch {
      record("pipe-program-unknown");
    }
  };
}

export const recordPipeProgram = pipeProgramRecorder();
