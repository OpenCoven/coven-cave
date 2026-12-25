import { runtimeDisplayLabel } from "./harness-adapters.ts";

/**
 * What a turn says when the runtime ended without a reply (#7104): what
 * happened, whether it reported something Cave keeps private, and what to do.
 * It names the runtime the way the rest of Chat does, never by its internal id.
 */
export function emptyReplyText(harness: string, input: { errored?: boolean; diagnosticWithheld?: boolean } = {}): string {
  const runtime = runtimeDisplayLabel(harness);
  return [
    input.errored ? `${runtime} stopped with an error and sent no reply.` : `${runtime} finished without sending a reply.`,
    ...(input.diagnosticWithheld ? ["It reported a problem, but Cave keeps that text private because it can contain file paths or keys."] : []),
    "Retry, or type `/doctor` to check its setup.",
  ].join("\n\n");
}
