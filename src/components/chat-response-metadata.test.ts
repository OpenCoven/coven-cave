import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { formatRuntime, identityGapLabel, identityGapSentence, responseMetadataModel, runtimeIdentityGaps } from "../lib/chat-response-metadata.ts";

const legacyMetadata = { familiarId: "fixture", harness: "claude", model: "selected-old-model", confirmedModel: "legacy-inferred-model", runtime: "local:/fixture" };
assert.equal(responseMetadataModel(legacyMetadata), null, "legacy model intent never confirms the model that answered");
assert.equal(responseMetadataModel(undefined), null);
const nativeMetadata = { ...legacyMetadata, runtimeIdentity: { schemaVersion: 1 as const, harness: "claude", version: "2.1.288", model: "claude-opus-5-5" } };
assert.equal(responseMetadataModel(nativeMetadata), "claude-opus-5-5");
assert.equal(responseMetadataModel({ ...nativeMetadata, runtimeIdentity: { ...nativeMetadata.runtimeIdentity, model: null } }), null);
// @ts-expect-error a reply saved by a newer Cave can carry a later version
assert.equal(responseMetadataModel({ ...nativeMetadata, runtimeIdentity: { ...nativeMetadata.runtimeIdentity, schemaVersion: 99 } }), null);
assert.equal(responseMetadataModel({ ...nativeMetadata, runtimeIdentity: { ...nativeMetadata.runtimeIdentity, harness: "copilot" } }), null);

// The header compresses missing runtime identity into one "unverified" marker
// and names what is missing on hover (#5953). The honest facts stay; only the
// presentation is shorter.
assert.deepEqual(runtimeIdentityGaps(undefined), ["Runtime not recorded"]);
assert.deepEqual(
  runtimeIdentityGaps({ schemaVersion: 1, harness: "codex", version: null, model: null }),
  ["Runtime version not reported", "Model not reported"],
);
assert.deepEqual(runtimeIdentityGaps({ schemaVersion: 1, harness: "claude", version: "2.1.288", model: null }), ["Model not reported"]);
assert.deepEqual(runtimeIdentityGaps({ schemaVersion: 1, harness: "claude", version: "2.1.288", model: "claude-opus-5-5" }), []);
// The marker names what is missing instead of "unverified" (#7104).
assert.equal(identityGapLabel(["Runtime not recorded"]), "runtime not recorded");
assert.equal(identityGapLabel(["Model not reported"]), "model not reported");
assert.equal(identityGapLabel(["Runtime version not reported", "Model not reported"]), "version and model not reported");
assert.equal(identityGapSentence(["Runtime not recorded"]), "Cave has no record of which runtime version or model wrote this.");
assert.equal(identityGapSentence(["Runtime version not reported", "Model not reported"]), "The runtime didn’t report its version or model.");
assert.equal(identityGapSentence(["Model not reported"]), "The runtime didn’t report its model.");

const chatRoute = [
  await readFile(new URL("../app/api/chat/send/route.ts", import.meta.url), "utf8"),
  await readFile(new URL("../app/api/chat/send/chat-send-helpers.ts", import.meta.url), "utf8"),
  await readFile(new URL("../app/api/chat/send/chat-send-attempt.ts", import.meta.url), "utf8"),
  await readFile(new URL("../app/api/chat/send/chat-send-post-turn.ts", import.meta.url), "utf8"),
  await readFile(new URL("../app/api/chat/send/openclaw-chat-response.ts", import.meta.url), "utf8"),
].join("\n");
const conversationRoute = await readFile(new URL("../app/api/chat/conversation/[id]/route.ts", import.meta.url), "utf8");
const chatModels = await readFile(new URL("../app/api/chat/send/chat-send-models.ts", import.meta.url), "utf8");
const chatView = [
  await readFile(new URL("./chat-view.tsx", import.meta.url), "utf8"),
  await readFile(new URL("./chat-view/chat-header.tsx", import.meta.url), "utf8"),
  await readFile(new URL("./chat-view/chat-composer-dock.tsx", import.meta.url), "utf8"),
  await readFile(new URL("./chat-view/chat-view-helpers.ts", import.meta.url), "utf8"),
  await readFile(new URL("./chat-view/chat-view-meta-line.tsx", import.meta.url), "utf8"),
  await readFile(new URL("./chat-view/chat-transcript.tsx", import.meta.url), "utf8"),
  await readFile(new URL("./chat-view/chat-stream-events.ts", import.meta.url), "utf8"),
].join("\n");
const chatTurnState = await readFile(new URL("../lib/chat-turn-state.ts", import.meta.url), "utf8");
const conversations = [
  await readFile(new URL("../lib/cave-conversations.ts", import.meta.url), "utf8"),
  await readFile(new URL("../lib/cave-conversations-types.ts", import.meta.url), "utf8"),
].join("\n");
const sessionMerge = await readFile(new URL("../lib/session-list-merge.ts", import.meta.url), "utf8");
const types = await readFile(new URL("../lib/types.ts", import.meta.url), "utf8");
const streamEvents = await readFile(new URL("../lib/stream-events.ts", import.meta.url), "utf8");

assert.match(
  streamEvents,
  /type StreamEvent =[\s\S]*kind: "done";[\s\S]*responseMetadata\?: ChatResponseMetadata/,
  "Chat send done events should carry explicit response metadata",
);

assert.match(
  chatRoute,
  /const responseMetadata: ChatResponseMetadata = \{[\s\S]*familiarId: body\.familiarId,[\s\S]*harness: binding\.harness,[\s\S]*model: desiredModel,[\s\S]*runtime:/,
  "Coven harness responses should derive metadata from the desired model and actual runtime",
);

assert.match(
  chatRoute,
  /kind: "done",[\s\S]*responseMetadata,/,
  "Final done events should include response metadata in the SSE payload",
);

assert.match(
  chatRoute,
  /const assistantTurn: ChatTurn = \{[\s\S]*responseMetadata,/,
  "Persisted assistant turns should store the response metadata that produced them",
);

assert.match(
  chatRoute,
  /model: responseMetadata\.model,[\s\S]*runtime: responseMetadata\.runtime,/,
  "Saved conversations should keep session-level model and runtime metadata",
);

assert.match(
  chatRoute,
  /openClawChatResponse\(\{[\s\S]*desiredModel,[\s\S]*modelState,/,
  "OpenClaw bridge responses should receive desired model state for response metadata",
);

assert.match(
  chatRoute,
  /modelOverride\?: string/,
  "SendBody should accept a modelOverride without treating it as global config",
);
assert.match(
  chatRoute,
  /modelOverrideScope\?: "next-message" \| "session" \| "runtime-default"/,
  "SendBody should distinguish next-message and session-scoped model intent",
);
assert.match(
  chatRoute,
  /desiredModel:/,
  "Response metadata should carry desired model separately from confirmed model",
);
assert.match(
  chatModels,
  /const desiredModel = modelState\.effectiveModel === "unknown" \? args\.binding\.model : modelState\.effectiveModel;/,
  "Desired model should come from resolved model state so source and model cannot diverge",
);
assert.match(
  chatModels,
  /const sessionModel =[\s\S]*args\.body\.modelOverrideScope === "session"[\s\S]*\? requestedModel[\s\S]*: args\.existingConversation\?\.modelIntent\?\.model \?\? null;/,
  "Session-scoped send overrides should flow through the same model-state source as desiredModel",
);
assert.match(
  chatRoute,
  /modelApplicationState:/,
  "Response metadata should carry application state for honest UI rendering",
);
assert.match(
  conversationRoute,
  /provider payloads, credentials, and secret-bearing URLs/,
  "conversation writes retain only bounded response facts",
);
assert.match(conversationRoute, /function normalizeResponseMetadata\(/, "conversation writes normalize response metadata");
assert.match(
  conversationRoute,
  /const responseMetadata = value\.role === "user"[\s\S]*normalizeResponseMetadata\(value\.responseMetadata\)/,
  "conversation restore writes preserve only harness-owned model application metadata",
);
assert.doesNotMatch(
  chatRoute,
  /saveConfig\([\s\S]*modelOverride/,
  "Chat send must not mutate Cave config from a one-off or session model override",
);

assert.match(
  streamEvents,
  /type StreamEvent =[\s\S]*kind: "done";[\s\S]*responseMetadata\?: ChatResponseMetadata/,
  "ChatView should accept response metadata from done events",
);

assert.match(
  chatTurnState,
  /responseMetadata\?: ChatResponseMetadata/,
  "Chat turns should carry response metadata for per-response display",
);

assert.match(
  chatView,
  /case "done":[\s\S]*responseMetadata: ev\.responseMetadata,/,
  "Done handling should store response metadata on the settled assistant turn",
);
assert.match(
  chatView,
  /const durableAttentionRequest = attentionRequest \?\? turn\.responseMetadata\?\.attentionRequest \?\? null;/,
  "Persisted attention-only turns should recover durable attention metadata after inline marker stripping",
);

assert.match(
  chatTurnState,
  /durationMs: turn\.durationMs,[\s\S]*responseMetadata: turn\.responseMetadata,/,
  "History loading should restore persisted response metadata",
);

assert.match(
  chatView,
  /formatRuntime\(args\.runtime\)/,
  "Chat header should render the runtime honestly as a working directory (no dishonest 'model:'/'runtime:' labels)",
);
assert.doesNotMatch(
  chatView,
  /modelLabel|runtimeLabel/,
  "The misleading 'model:'/'runtime:' label helpers should be gone — openclaw-local is not a model and the runtime is a cwd",
);

const runDetails = await readFile(new URL("../lib/chat-run-details.ts", import.meta.url), "utf8");
assert.match(
  runDetails,
  /function controlLines\([\s\S]*?"Rejected"[\s\S]*?"Prompt guidance"[\s\S]*?"Applied"[\s\S]*?"Forwarded — not confirmed"[\s\S]*?"Requested — not confirmed"/,
  "Run details carry labeled requested/applied/rejected control state",
);
assert.doesNotMatch(
  chatView,
  /showEmptySuccessfulFallback[\s\S]*responseModelStatusCount|showEmptySuccessfulFallback[\s\S]*responseControlStatusCount/,
  "Routine model/control provenance metadata must not suppress empty-response treatment",
);
for (const row of ['"Model"', '"Selected model"', '"Requested model"', '"Forwarded model"', '"Recorded model"']) {
  assert.ok(runDetails.includes(row), `Run details carry the ${row} row through the shared builder`);
}
assert.match(runDetails, /"reported by the runtime"|reported by the runtime/, "a runtime-reported model is labeled as such on the one Model row (#6039)");
const runDetailsComponent = await readFile(new URL("./response-run-details.tsx", import.meta.url), "utf8");
const quickChatThread = await readFile(new URL("./quick-chat-thread.tsx", import.meta.url), "utf8");
assert.match(
  runDetailsComponent,
  /import "@\/styles\/response-run-details\.css";[\s\S]*?export function ResponseRunDetails\([\s\S]*?const details = responseRunDetails\(metadata\);[\s\S]*?<DisclosurePanel\s+className="cave-run-details"/,
  "the shared Run details component owns its stylesheet and renders one disclosure (#6026, #6034)",
);
assert.match(chatView, /<ResponseRunDetails metadata=\{turn\.responseMetadata\} \/>/, "assistant turn rows render the shared Run details disclosure");
assert.match(quickChatThread, /<ResponseRunDetails metadata=\{message\.responseMetadata\} \/>/, "Quick Chat renders the same disclosure instead of its own chip row (#6034)");
assert.doesNotMatch(quickChatThread, /quickChatResponseMetadataLines|QuickChatResponseMetadata|Response model and controls/, "Quick Chat's private metadata chip row is gone");
assert.doesNotMatch(chatView, /ResponseModelStatus|ResponseControlStatus/, "the two chip rows are gone");

// #6026: the trail is a muted disclosure, not pills. Closed, it is one line
// that fits the reading column; open, long values wrap inside the column, so
// the #6011 wrapping chip class has no caller.
assert.doesNotMatch(chatView, /cave-response-status-chip/, "no status chip class remains in the chat view");
const transcriptCss = await readFile(new URL("../styles/cave-chat/transcript.css", import.meta.url), "utf8");
assert.doesNotMatch(transcriptCss, /cave-response-status-chip|cave-run-details/, "the chip rule left with the chips; the disclosure's rules live with its component");
const runDetailsCss = await readFile(new URL("../styles/response-run-details.css", import.meta.url), "utf8");
assert.match(
  runDetailsCss,
  /\.cave-run-details \{[^}]*min-width: 0;/,
  "the closed Run details line stays inside the reading column with no native marker",
);
assert.match(
  runDetailsCss,
  /\.cave-run-details dd \{[^}]*min-width: 0;[^}]*overflow-wrap: anywhere;/,
  "an open Run details value wraps inside the column",
);

assert.doesNotMatch(
  chatView,
  /metadata\?\.confirmedModel\?\.trim\(\)/,
  "Response identity never falls back to configured or legacy inferred models",
);
assert.match(chatView, /const metaModel = identity\?\.model \?\? undefined;/);
assert.match(chatView, /const identity = responseMetadataIdentity\(turn\.responseMetadata\);/);
assert.match(chatView, /const displayResponseMetadata = activePendingTurn\s*\? activePendingTurn\.responseMetadata : lastSettledAssistantTurn\?\.responseMetadata;/,
  "a pending turn with no report cannot borrow the previous turn's identity");
assert.match(chatView, /responseMetadata=\{displayResponseMetadata\}/);
const latestResponseSelection = chatView.match(/const lastSettledAssistantTurn = useMemo\([\s\S]*?\[turns\],\s*\);/)?.[0];
assert.ok(latestResponseSelection);
assert.doesNotMatch(latestResponseSelection, /durationMs|costUsd|\.usage/, "a newer response without usage still owns the displayed identity");
assert.doesNotMatch(
  chatView,
  /openclaw-local/,
  "ChatView should not hardcode the old synthetic OpenClaw model placeholder",
);

assert.match(
  conversations,
  /model\?: string;[\s\S]*runtime\?: string;/,
  "Conversation files should persist session-level model and runtime metadata",
);

assert.match(
  conversations,
  /responseMetadata\?: ChatResponseMetadata/,
  "Conversation turns should persist response metadata",
);

assert.match(
  sessionMerge,
  /\.\.\.\(conv\.model \? \{ model: conv\.model \} : \{\}\),[\s\S]*\.\.\.\(conv\.runtime \? \{ runtime: conv\.runtime \} : \{\}\),/,
  "Local conversation session rows should expose saved model and runtime",
);

assert.match(
  types,
  /model\?: string \| null;[\s\S]*runtime\?: string \| null;/,
  "Session rows should carry optional model/runtime metadata",
);

// formatRuntime turns the opaque `runtime` value into an honest working
// directory: scheme stripped, home collapsed to ~, long paths left-truncated
// so the repo folder survives. The full path stays in the tooltip title.
{
  const local = formatRuntime("local:/Users/dev/Documents/GitHub/OpenCoven/coven-cave");
  assert.equal(local?.label, "~/…/coven-cave", "local cwd shows home-relative, repo-name-preserving");
  assert.equal(local?.title, "~/Documents/GitHub/OpenCoven/coven-cave", "tooltip keeps the full cwd");

  assert.equal(formatRuntime("local:/home/val/proj")?.label, "~/proj", "linux home collapses too");
  assert.equal(formatRuntime("local:/Users/dev")?.label, "~", "bare home is ~");
  assert.equal(formatRuntime("local:/opt/work/repo")?.label, "/opt/…/repo", "non-home absolute path keeps its root slash");

  const ssh = formatRuntime("ssh:beacon:/home/val/srv");
  assert.equal(ssh?.label, "beacon:~/srv", "ssh shows host:cwd");
  assert.match(ssh?.title ?? "", /ssh/, "ssh tooltip notes the transport");

  assert.equal(formatRuntime(""), null, "empty runtime renders nothing");
  assert.equal(formatRuntime(null), null, "missing runtime renders nothing");
  // No dishonest "model:" / "runtime:" prefixes anywhere in the label.
  assert.doesNotMatch(local?.label ?? "", /model:|runtime:/, "label carries no dishonest prefix");
}

console.log("chat-response-metadata.test.ts: ok");
