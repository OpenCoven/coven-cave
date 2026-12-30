import { isCodexFamilyHarness } from "./local-codex.ts";

/** The runtimes whose own CLI has a mode without approvals or folder limits. */
const UNRESTRICTED_HARNESSES = new Set(["claude", "agy", "copilot", "hermes", "opencode", "grok"]);

export function harnessHasUnrestricted(harness: string | null | undefined): boolean {
  return Boolean(harness) && (isCodexFamilyHarness(harness) || UNRESTRICTED_HARNESSES.has(harness ?? ""));
}

/** Only direct local chat requests can acknowledge the composer warning.
 * Server provenance and transport checks remain mandatory. */
export function admitUnrestricted(input: {
  local: boolean;
  confirmation: string | null;
  group: boolean;
  origin?: string;
  remote: boolean;
  harness: string;
}) {
  return input.local && !input.remote && !input.group &&
    (input.origin === undefined || input.origin === "chat") &&
    input.confirmation === input.harness && input.harness.length > 0;
}
