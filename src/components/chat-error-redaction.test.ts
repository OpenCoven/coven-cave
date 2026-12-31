// @ts-nocheck
// The chat error strip is a support boundary. Raw tool I/O may include local
// paths, project content, or credentials, so it must not reach rendered or
// copied diagnostics even though the recovery classifier may inspect it.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const source = [
  await readFile(new URL("./chat-view.tsx", import.meta.url), "utf8"),
  await readFile(new URL("./chat-view/chat-overlays.tsx", import.meta.url), "utf8"),
  await readFile(new URL("./chat-view/chat-send-controller.ts", import.meta.url), "utf8"),
  await readFile(new URL("./chat-view/chat-stream-events.ts", import.meta.url), "utf8"),
  await readFile(new URL("./chat-view-error-strip.tsx", import.meta.url), "utf8"),
  await readFile(new URL("../lib/chat-failure-card.ts", import.meta.url), "utf8"),
].join("\n");

assert.match(source, /const recoveryText = useMemo/, "raw context is isolated for recovery classification");
assert.match(source, /const detailText = useMemo[\s\S]{0,700}Chat request did not complete/, "copied detail uses a fixed safe summary");
assert.match(source, /onClick=\{\(\) => copy\(detailText\)\}/, "copy only receives the safe detail summary");
assert.match(source, /parseHarnessFailure\(recoveryText\)/, "recovery can classify raw failures without rendering them");
assert.match(source, /harnessId=\{authRecoveryHarness\(debugError\?\.harness, session\?\.harness, familiar\.harness\)\}/, "a failed send uses the server-selected harness before the familiar default");
assert.match(source, /raiseDebugError\(\{ turnId: assistantId, code: ev\.code, harness: ev\.harness, model: ev\.model \}\)/, "auth and usage-limit errors keep the selected harness and model with their failure");
assert.match(source, /authFamiliarId=\{familiar\.id\}/, "key recovery targets the failing familiar");
assert.match(source, /<HarnessAuthVaultButton familiarId=\{authFamiliarId\}/, "key recovery keeps the mounted Chat retry request");
assert.doesNotMatch(source, /openFamiliarStudioSettingsTab/, "auth recovery must not hard-navigate away from Chat");
assert.match(source, /Cave hides what failed steps read and wrote because it can contain project files or keys\./, "hidden tool I/O and step detail are explained in the UI");
assert.match(
  source,
  /function safeRuntimeProcessDetail[\s\S]*?runtime diagnostic output was withheld to protect local data/,
  "the fixed runtime-process exit-code diagnostic remains safe to disclose",
);
assert.match(
  source,
  /step\.id !== "runtime-launch-diagnostics"[\s\S]*?JSON\.parse\(step\.detail\)/,
  "the launch record is parsed and validated before it can be disclosed",
);
assert.match(source, /value\.privacy !== "paths-and-environment-values-redacted"/, "the fixed privacy contract is required");
assert.match(source, /value\.failure\.kind !== "process-exit"/, "incomplete failure records fail closed");
assert.match(source, /typeof value\.failure\.emittedDiagnostic !== "boolean"/, "failure evidence has a strict boolean contract");
assert.match(source, /Number\(entry\.pathEntryIndex\) >= 512/, "PATH indexes are bounded to the server resolution cap");
assert.match(source, /"coven-adapter"/, "the actual Coven adapter preflight provenance is rendered safely");
assert.match(
  source,
  /const safeSteps = erroredSteps\.flatMap\(\(p\) => safeRuntimeProcessDetail\(p\) \?\? \[\]\);/,
  "only a validated launch record is shown; every unrecognized step detail is counted, not rendered",
);

const errorStrip = source.slice(source.indexOf("function ChatErrorStrip"), source.indexOf("function AuthFixRow"));
assert.doesNotMatch(errorStrip, /<pre className=\{pre\}>\{t\.(?:input|output)\}<\/pre>/, "raw tool I/O is not rendered");
assert.doesNotMatch(errorStrip, /<pre className=\{pre\}>\{p\.(?:detail|label)\}<\/pre>/, "raw progress detail is not rendered");

// #6095: a send refused for a local session before anything ran says so,
// instead of claiming withheld detail. Only that one step changes.
assert.match(
  source,
  /const refusal = res\.status === 409[\s\S]{0,300}?\{ blockingRunId\?: unknown; code\?: unknown(?:; projectId\?: unknown)?(?:; error\?: unknown)?(?:; harness\?: unknown)? \}[\s\S]*?\.\.\.\(isLocalCodexRefusalCode\(refusal\?\.code\) \? \{ localRefusal: refusal\.code \} : \{\}\)/,
  "the refusal code comes from the 409 body and only a listed local code is passed on",
);
// #7104: the refusal's runtime goes on only for a runtime preflight refusal,
// so the card offers that runtime's own update or sign-in.
assert.match(
  source,
  /\.\.\.\(\(refusal\?\.code === "runtime_outdated" \|\| refusal\?\.code === "runtime_signed_out"\) && typeof refusal\.harness === "string" \? \{ harness: refusal\.harness \} : \{\}\)/,
  "only a runtime preflight refusal names its runtime",
);
// #6857: only a runtime preflight refusal (AGY signed out or below its floor)
// replaces the bridge message, with the route's own fixed copy.
assert.match(
  source,
  /if \(\(refusal\?\.code === "runtime_signed_out" \|\| refusal\?\.code === "runtime_outdated"\)\s*&& typeof refusal\.error === "string" && refusal\.error\.trim\(\)\) \{\s*surfacedMessage = refusal\.error\.trim\(\);/,
  "only the runtime preflight codes show the route's own copy",
);
assert.match(
  errorStrip,
  /const refusalShown = Boolean\(localRefusal && message\.includes\(localRefusal\)\);/,
  "the step defers to the message only while the message still names the refusal",
);
assert.match(errorStrip, /nothingRan: refusalShown,/, "the refused step only says that nothing ran");
assert.match(source, /if \(input\.nothingRan\) add\("What ran", "Nothing\. The reason is above\."\);/, "and it points at the message with no dynamic text");
assert.match(
  errorStrip,
  /const hiddenFailures = erroredTools\.length \+ erroredSteps\.length - safeSteps\.length - \(refusalShown \? 1 : 0\);/,
  "every other step, and every other refusal, is still reported as hidden",
);
// Details render only the facts, and the facts get counts, validated lines, the
// code and fixed copy: nothing from the failed turn itself (#7205).
const given = errorStrip.slice(errorStrip.indexOf("const facts = failureFacts({"), errorStrip.indexOf("const note = modelFix"));
assert.ok(given.length > 150, "the facts are found");
const details = errorStrip.slice(errorStrip.indexOf("<div id={detailsId}"), errorStrip.indexOf(">View activity<"));
assert.ok(details.length > 200, "the details block is found");
assert.match(details, /facts\.map\(/, "details list the facts");
for (const block of [given, details]) {
  assert.doesNotMatch(block, /\b(?:recoveryText|message|failingTurn|erroredTools|erroredSteps|input|output)\b/, "details render nothing from the failed turn itself");
}
