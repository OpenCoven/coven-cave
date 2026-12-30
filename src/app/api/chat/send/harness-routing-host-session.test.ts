// @ts-nocheck
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import {
  buildPromptWithAttachments,
  IMAGE_ATTACHMENTS_UNSUPPORTED_NOTE,
  MAX_ATTACHMENT_IMAGE_BYTES,
  normalizeChatAttachments,
} from "../../../../lib/chat-attachments.ts";
import {
  flattenToolResultContent,
  formatToolInputValue,
  formatToolPayload,
  ToolCallTracker,
  toPersistedTools,
} from "../../../../lib/chat-tool-events.ts";

const chatRoute = [
  await readFile(new URL("./route.ts", import.meta.url), "utf8"),
  await readFile(new URL("./chat-send-line-parsers.ts", import.meta.url), "utf8"),
  await readFile(new URL("./chat-send-helpers.ts", import.meta.url), "utf8"),
  await readFile(new URL("./chat-send-attempt.ts", import.meta.url), "utf8"),
  await readFile(new URL("./chat-send-post-turn.ts", import.meta.url), "utf8"),
  await readFile(new URL("./openclaw-chat-response.ts", import.meta.url), "utf8"),
].join("\n");
const modelHelpers = await readFile(
  new URL("./chat-send-models.ts", import.meta.url),
  "utf8",
);
const streamEvents = await readFile(
  new URL("../../../../lib/stream-events.ts", import.meta.url),
  "utf8",
);
const openclawBridge = await readFile(
  new URL("../../../../lib/openclaw-bridge.ts", import.meta.url),
  "utf8",
);
const boardRoute = await readFile(
  new URL("../../board/enrich-steps/route.ts", import.meta.url),
  "utf8",
);
const chatView = [
  await readFile(new URL("../../../../components/chat-view.tsx", import.meta.url), "utf8"),
  await readFile(new URL("../../../../components/chat-view/chat-send-controller.ts", import.meta.url), "utf8"),
].join("\n");
assert.match(
  chatRoute,
  /isTrustedChatHarness\(binding\.harness\)/,
  "Native chat should enforce the trusted Coven harness gate before spawning coven run",
);

assert.match(
  chatRoute,
  /binding\.harness = canonicalHarnessId\(binding\.harness\)/,
  "Native chat must canonicalize the bound harness id (e.g. hermes-agent → hermes) before the trust gate, so an aliased familiar isn't 403'd",
);

assert.match(
  chatRoute,
  /const adapter = COMPATIBILITY_ADAPTERS\.find\(\(h\) => h\.id === binding\.harness\);/,
  "Native chat should consult bundled adapter metadata before spawning a harness",
);

assert.match(
  chatRoute,
  /if \(adapter && !adapter\.chatSupported\)/,
  "Native chat should reject bundled adapters that opt out of native chat",
);

assert.match(
  chatRoute,
  /const hermesDirect = !sshRuntime && binding\.harness === "hermes"/,
  "local Hermes chats should use its documented direct one-shot command instead of a POSIX-only Coven shim",
);

assert.match(
  chatRoute,
  /const a = binding\.hermesProfile[\s\S]*?: \["chat", "--source", "coven", "-Q"\];[\s\S]*a\.push\("--query", prompt\)/,
  "Hermes direct chat must use quiet query mode so stdout contains the actual reply",
);

assert.match(
  chatRoute,
  /const hermesModelCapability\s*=[\s\S]*?probe:\s*(?:\(\)\s*=>\s*)?hermesChatSupportsModel[\s\S]*?const modelForwardingEnabled\s*=\s*hermesDirect[\s\S]*?\(hermesModelCapability \?\? false\)/,
  "Hermes model forwarding must consume its ready-plan-gated direct CLI probe instead of assuming the coven-run capability applies",
);

assert.match(
  chatRoute,
  /if \(hermesDirect\) \{[\s\S]*?if \(hermesLaunchModel\) a\.push\("--model", hermesLaunchModel\);[\s\S]*?a\.push\("--query", prompt\)/,
  "An advertised Hermes --model flag must receive the registry-transformed launch id before the query",
);
assert.match(
  chatRoute,
  /binding\.hermesProfile[\s\S]*?\["-p", binding\.hermesProfile\.id, "chat", "--source", "coven", "-Q"\]/,
  "a profile-bound Hermes familiar receives the documented per-command profile flag",
);
assert.match(
  chatRoute,
  /binding\.hermesProfile && \(binding\.harness !== "hermes" \|\| sshRuntime\)[\s\S]*?Hermes profile is local-only/,
  "a persisted but unsupported Hermes profile binding fails instead of launching the wrong runtime",
);
assert.match(
  chatRoute,
  /if \(binding\.hasInvalidHermesProfileBinding\)[\s\S]*?Hermes profile binding is invalid/,
  "a malformed persisted Hermes profile binding fails closed instead of falling back to Hermes's sticky profile",
);

assert.match(
  chatRoute,
  /captureHermesSessionFromStderr[\s\S]*session_id:\\s\*\(\\S\+\)/,
  "Hermes quiet mode must capture its resumable session id from stderr",
);

assert.match(
  chatRoute,
  /const launch = resolveHermesLaunch\([\s\S]*?command: launch\.state === "ready" \? launch\.command : process\.platform === "win32" \? "hermes\.exe" : "hermes"/,
  "Hermes direct chat must retain the resolved native executable on Windows",
);

assert.doesNotMatch(
  chatRoute,
  /const a = \["run", binding\.harness, "--stream-json"\];[\s\S]*binding\.harness === "openclaw"/,
  "OpenClaw should not be special-cased inside the generic coven run argv builder",
);

// Permission enforcement: Read-only forwards `coven run --permission read-only`
// (mapped to the harness's native sandbox flag) only when advertised, and
// fails closed when neither the direct runtime nor Coven can enforce it.
assert.match(
  chatRoute,
  /probeCovenCapability\(covenRunSupportsPermission\)/,
  "route capability-probes coven run --permission through the ready-plan gate before forwarding",
);
assert.match(
  chatRoute,
  /body\.permissionMode === "read" \? "read-only" : null/,
  "only Read-only is forwarded; Full access stays implicit (harness default sandbox)",
);
assert.match(
  chatRoute,
  /a\.push\("--permission", forwardPermission\)/,
  "coven run argv forwards --permission when enabled",
);

// Speed control (#5896): `coven run --speed fast|balanced|thorough` is mapped by
// the daemon onto Claude's `--effort`. It is forwarded only for a local Claude
// binding whose installed CLI advertises the flag, and only from an explicit,
// validated `performance` pick — never from the legacy responseSpeed default.
const modelStateRoute = await readFile(
  new URL("../model-state/route.ts", import.meta.url),
  "utf8",
);
const capabilityProbes = await readFile(
  new URL("./chat-send-capabilities.ts", import.meta.url),
  "utf8",
);
const harnessAdapters = await readFile(
  new URL("../../../../lib/harness-adapters.ts", import.meta.url),
  "utf8",
);
assert.match(
  harnessAdapters,
  /export function covenRunSupportsSpeedFlag\(helpText: string\): boolean \{[\s\S]*?--speed\(\?!\[\\w-\]\)/,
  "the --speed probe parses coven run --help like the --permission and --add-dir probes",
);
assert.match(
  capabilityProbes,
  /export const covenRunSupportsSpeed = cachedCovenRunHelpProbe\(covenRunSupportsSpeedFlag\)/,
  "the Speed probe is a cached coven run --help probe",
);
assert.match(
  harnessAdapters,
  /export function covenRunSupportsFastModeFlag\(helpText: string\): boolean \{[\s\S]*?--fast-mode\(\?!\[\\w-\]\)/,
  "the --fast-mode probe parses coven run --help the same way",
);
assert.match(
  chatRoute,
  /const speedForwardingEnabled =\s*\n\s*!sshRuntime &&\s*\n\s*binding\.harness === "claude" &&\s*\n\s*\(\(await probeCovenCapability\(covenRunSupportsSpeed\)\) \?\? false\);/,
  "Speed forwarding is gated on a local Claude binding and the ready-plan coven run --speed probe",
);
assert.match(
  chatRoute,
  /withForwardableRuntimeCliControls\(\s*\n\s*modelControlCapabilities\(binding\.harness, desiredModel, \{ models: agyInventoryModels \?\? effortInventoryModels \}\)[\s\S]*?forwardableControlParameters,\s*\n\s*\);/,
  "the send route drops the Speed control when it cannot forward it, so a pick is rejected rather than silently ignored",
);
assert.match(
  chatRoute,
  /const effortInventoryModels = effortReportingHarness\s*\n\s*\? lastReportedRuntimeModels\(binding\.harness, body\.familiarId\)/,
  "the send route validates Thinking against the per-model levels the composer was offered",
);
assert.match(
  chatRoute,
  /if \(forwardClaudeEffort && claudeEffortForwardingEnabled && localRuntimePlan\) \{\s*\n\s*localRuntimePlan\.env\[CLAUDE_EFFORT_CONTROL_PARAMETER\] = forwardClaudeEffort;/,
  "Claude's Thinking level rides CLAUDE_CODE_EFFORT_LEVEL on the local coven run launch, only for an explicit pick",
);
assert.match(
  modelStateRoute,
  /withForwardableRuntimeCliControls\([\s\S]*?speedForwardable \? \[COVEN_SPEED_CONTROL_PARAMETER\] : \[\]/,
  "the model-state route offers the Speed control on the same probe, so a client never renders a chip the send route would reject",
);
assert.match(
  modelStateRoute,
  /const localBinding =\s*\n\s*canonicalHarnessId\(binding\.harness\) === state\.harness &&\s*\n\s*!isSshRuntime\(binding\.runtime\) &&[\s\S]*?const speedForwardable =\s*\n\s*state\.harness === "claude" &&\s*\n\s*localBinding &&/,
  "the model-state Speed gate matches the send route's local Claude binding condition",
);
assert.match(
  chatRoute,
  /const forwardSpeed = speedForwardingEnabled && controlCapabilities\.some\(\s*\n\s*\(capability\) => capability\.parameter === COVEN_SPEED_CONTROL_PARAMETER,\s*\n\s*\) \? covenSpeedForLevel\(controlValidation\.values\.reasoning\) : null;/,
  "only a validated explicit thinking level is forwarded, and only when coven run's flag is what carries it",
);
assert.match(
  chatRoute,
  /if \(forwardSpeed\) a\.push\("--speed", forwardSpeed\);/,
  "coven run argv forwards --speed when enabled",
);

// Thinking for Codex and Copilot (#5905): forwardable exactly when the direct
// transport was selected with the flag in its probed contract; the model-state
// route asks the same routing helpers through direct-transport-reasoning-gates.
assert.match(
  chatRoute,
  /const codexReasoningForwardingEnabled =\s*\n\s*codexDirect && !isLocalCodexHarness\(binding\.harness\) &&\s*\n\s*codexReasoningForwardable\(codexDirectCapabilities, Boolean\(codexResumeTarget\)\);/,
  "Codex Thinking forwarding follows the direct routing decision and the launch shape's --config capability, and never reaches a local model (#6049)",
);
assert.match(
  chatRoute,
  /const copilotReasoningForwardingEnabled =\s*\n\s*Boolean\(copilotStream\) && copilotSupportsReasoningEffort\(copilotCapability\?\.version \?\? null\);/,
  "Copilot Thinking forwarding follows the direct JSONL routing decision and the probed CLI version",
);
assert.match(
  chatRoute,
  /const forwardableControlParameters = new Set<string>\(\[[\s\S]*?COVEN_SPEED_CONTROL_PARAMETER[\s\S]*?CODEX_REASONING_CONTROL_PARAMETER[\s\S]*?COPILOT_REASONING_CONTROL_PARAMETER[\s\S]*?\]\);/,
  "every runtime-cli control is gated by its own wire flag",
);
assert.match(
  chatRoute,
  /buildCodexExecArgs\(\{[\s\S]*?reasoningEffort: forwardReasoning,[\s\S]*?\}\);/,
  "the direct Codex argv carries the validated Thinking pick",
);
assert.match(
  chatRoute,
  /buildCopilotStreamArgs\(\{[\s\S]*?reasoningEffort: forwardReasoning,[\s\S]*?\}\);/,
  "the direct Copilot argv carries the validated Thinking pick",
);
assert.match(
  modelStateRoute,
  /directTransportReasoningGates\(\{ familiarId, harness: state\.harness, resumeSessionId \}\)/,
  "the model-state route offers Codex/Copilot Thinking only when the direct transport could forward it",
);
assert.match(
  chatRoute,
  /body\.permissionMode === "read"[\s\S]*?!directReadOnlyEnforcement && \(!permissionForwardingEnabled \|\| Boolean\(sshRuntime\)\)[\s\S]*?code: "read_only_unavailable"[\s\S]*?status: 501/,
  "read-only requests fail closed before launch when the selected runtime cannot enforce the boundary",
);
assert.match(
  chatRoute,
  /if \(\(hermesDirect \|\| hermesApi\) && body\.permissionMode === "read"\)/,
  "Hermes read-only guard must cover both the API and direct CLI transports",
);
assert.match(
  chatRoute,
  /error: "Hermes does not support Cave[\s\S]*?status: 501/,
  "Hermes must return HTTP 501 with a Hermes-specific error before either transport runs",
);

assert.match(
  chatRoute,
  /if \(binding\.harness === "openclaw" && !sshRuntime\)/,
  "OpenClaw native chat should use its agent CLI bridge instead of coven run",
);

assert.match(
  chatRoute,
  /if \(sshRuntime && binding\.harness === "openclaw"\)[\s\S]*OpenClaw SSH runtime is not supported yet/,
  "OpenClaw over SSH should fail clearly until Cave has a dedicated remote OpenClaw bridge",
);

assert.match(
  chatRoute,
  /const sshRuntime = isSshRuntime\(effectiveRuntime\) \? effectiveRuntime : null;[\s\S]*buildSshSpawnArgs/,
  "SSH runtime chats should build SSH argv before local process spawning",
);

// ── Host picker (composer Host chip) ─────────────────────────────────────────
// An explicit allowed host wins; with no request, a conversation recorded on
// an allowed ssh host stays pinned there; only then does the familiar's own
// runtime binding decide. Unregistered hosts are rejected fail-closed and the
// remote command comes from the registry, never the body.
assert.match(
  chatRoute,
  /const runtimeSelection = resolveRequestedRuntime\(\{\s*requestedHost: body\.runtimeHost,\s*conversationRuntime: existingConversation\?\.runtime,/,
  "the requested host resolves against the server-side registry with the conversation runtime as fallback",
);
assert.match(
  chatRoute,
  /if \(!runtimeSelection\.ok\) \{[\s\S]{0,220}status: 400/,
  "an unregistered host is rejected with a 400, never improvised",
);
assert.match(
  chatRoute,
  /const effectiveRuntime = runtimeSelection\.runtime \?\? binding\.runtime;/,
  "the familiar's own runtime binding stays the final fallback",
);
assert.match(
  chatRoute,
  /remoteHosts: config\.remoteHosts,/,
  "registered remote hosts feed the registry",
);
assert.match(
  chatRoute,
  /familiarRuntimes: \[config\.defaults\?\.runtime, binding\.runtime\]/,
  "inherited familiar SSH runtimes are scoped to the current familiar instead of every familiar",
);
assert.match(
  chatRoute,
  /currentRuntime: binding\.runtime,/,
  "requested local execution is authorized against the current familiar runtime",
);
assert.doesNotMatch(
  chatRoute,
  /Object\.values\(config\.familiars \?\? \{\}\)\.map\(\(entry\) => entry\?\.runtime\)/,
  "send must not expose every familiar's SSH runtime as a selectable chat host",
);

assert.match(
  chatRoute,
  /spawn\("ssh", sshArgs/,
  "SSH runtime chat should spawn the local ssh binary with prebuilt argv instead of shell-concatenating locally",
);

assert.match(
  chatRoute,
  /resolveOpenClawAgentBinding\(args\.body\.familiarId\)/,
  "OpenClaw native chat should resolve Cave familiar ids to typed OpenClaw agent bindings",
);

assert.match(
  chatRoute,
  /import \{ openClawLaunchCommand, openClawSpawnEnv \} from "@\/lib\/openclaw-bin";/,
  "OpenClaw native chat should use the spawn-safe Windows-aware launcher",
);
assert.match(
  chatRoute,
  /const openclawLaunch = openClawLaunchCommand\(\);[\s\S]*requiredFiles:\s*openclawLaunch\.requiredFiles,[\s\S]*openclawAvailability\.state !== "ready"/,
  "OpenClaw chat should fail closed when the launch plan is not ready",
);
assert.match(
  chatRoute,
  /const openclawLaunch = openClawLaunchCommand\(\);[\s\S]*unresolvedWindowsShim: openclawLaunch\.unresolvedWindowsShim === true/,
  "OpenClaw chat should classify an unresolved Windows npm shim through the shared availability contract",
);
assert.match(
  chatRoute,
  /const openclawAvailability = evaluateRuntimeAvailability\(\{[\s\S]*runner: "openclaw"[\s\S]*command: openclawLaunch\.command[\s\S]*requiredFiles: openclawLaunch\.requiredFiles[\s\S]*\}\);[\s\S]*if \(openclawAvailability\.state !== "ready"\)[\s\S]*return;[\s\S]*spawn\((?:\/\* turbopackIgnore: true \*\/ )?openclawLaunch\.command/,
  "OpenClaw chat should use the shared passive availability gate before spawning",
);

assert.match(
  openclawBridge,
  /export interface RuntimeBridge[\s\S]*id: "openclaw";[\s\S]*resolveAgent\(familiarId: string\): Promise<OpenClawAgentBinding>;/,
  "OpenClaw native chat should expose a typed runtime bridge contract separate from adapter manifests",
);

assert.match(
  openclawBridge,
  /type OpenClawBridgeRequest = \{[\s\S]*familiarId: string;[\s\S]*conversationId\?: string;[\s\S]*controls\?:/,
  "OpenClaw bridge requests should capture Cave conversation ids, attachments, and response controls",
);

assert.match(
  openclawBridge,
  /export type OpenClawBridgeCapabilities = \{[\s\S]*stableSessionKey: boolean;[\s\S]*localFileAttachments: false;[\s\S]*nativeMemory: true;/,
  "OpenClaw bridge should expose first-class capability flags for UI/runtime code",
);

assert.match(
  openclawBridge,
  /executionMode === "local" \? \["--local"\] : \[\]/,
  "OpenClaw native chat should keep the CLI Gateway route by default and select embedded mode explicitly",
);

assert.match(
  openclawBridge,
  /spawn\(openClawBin\(\), openClawSpawnArgs\(\["agents", "list", "--json"\]\)[\s\S]*env: openClawSpawnEnv\(\),[\s\S]*shell: openClawNeedsShell\(\)/,
  "OpenClaw agent listing should launch Windows npm .cmd shims correctly",
);

const malformedOpenClawIndex = chatRoute.indexOf('assistantText = "The OpenClaw bridge emitted an invalid response."');
const openClawFinalizationIndex = chatRoute.indexOf('if (sessionId) push({ kind: "session", sessionId });', malformedOpenClawIndex);
assert.ok(
  malformedOpenClawIndex >= 0 && openClawFinalizationIndex > malformedOpenClawIndex,
  "malformed OpenClaw stdout records a fixed diagnostic and continues through normal stream finalization",
);
const openClawMalformedWindow = chatRoute.slice(malformedOpenClawIndex, openClawFinalizationIndex);
assert.doesNotMatch(
  openClawMalformedWindow,
  /copilotProtocolDiagnosticCodes|return;/,
  "OpenClaw malformed-output handling is isolated from Copilot diagnostics and cannot abandon completion",
);

assert.match(
  chatRoute,
  /const spawnChild = async \(mode: "gateway" \| "local"\) => \{[\s\S]*?await args\.assertLaunchFoldersUnchanged\(\);[\s\S]*?openClawAgentArgs\(args\.harnessPrompt, agentId, conversationId, mode, gatewaySessionKey\)[\s\S]*?spawn\((?:\/\* turbopackIgnore: true \*\/ )?openclawLaunch\.command, \[\.\.\.openclawLaunch\.fixedArgs, \.\.\.argv\],[\s\S]*?env: openclawEnv,[\s\S]*?shell: false/,
  "OpenClaw chat should invoke resolved npm shims through Node without shell parsing untrusted prompts, carrying the handoff session key into the CLI fallback",
);

// Session persistence contract (regression: chats forked into new sessions
// every time OpenClaw rotated its internal session id):
// 1. every turn pins the conversation to a cave-owned explicit session id/key — values are
//    OpenClaw's durable identity; internally generated session ids rotate on reset/compaction;
// 2. the gateway's session id is never adopted as the conversation key.
// A runtime handoff overrides the key with a cave-minted fresh one, so the
// per-conversation key is the default rather than a literal at the call. Both
// halves are cave-owned; neither is the gateway's rotating id.
assert.match(
  openclawBridge,
  /sessionKey = openClawSessionKey\(conversationId\),[\s\S]*?"--session-id",\s*\n?\s*sessionKey,/,
  "OpenClaw native chat must pin a per-conversation explicit session id/key",
);
assert.match(
  chatRoute,
  /const conversationId = args\.body\.sessionId \?\? crypto\.randomUUID\(\)/,
  "Continuing chats reuse the cave conversation id; new chats mint one",
);
assert.match(
  chatRoute,
  /const sessionId: string = conversationId/,
  "Conversation identity stays cave-owned across turns",
);
assert.match(
  chatRoute,
  /openclawAgentId: agentBinding\.openclawAgentId,[\s\S]*caveSessionId: conversationId,[\s\S]*gatewaySessionId: undefined,[\s\S]*sessionKey: gatewaySessionKey/,
  "OpenClaw transcript metadata should persist the selected safe gateway key separately from Cave identity",
);
assert.match(
  chatRoute,
  /`key \$\{gatewaySessionKey\} · id \$\{gatewaySessionId\}`/,
  "OpenClaw gateway diagnostics should report the isolated handoff key",
);
assert.match(
  chatRoute,
  /responseMetadata\.gatewaySessionId = gatewaySessionId;/,
  "OpenClaw gateway session ids should be surfaced only as response diagnostics",
);
assert.doesNotMatch(
  chatRoute,
  /sessionId = extractOpenClawSessionId/,
  "The gateway's rotating session id must never become the conversation key",
);
assert.match(
  chatRoute,
  /error instanceof OpenClawAgentResolutionError[\s\S]*pushProgress\("openclaw-resolve", "OpenClaw agent resolution failed", "error", error\.message\)/,
  "Missing OpenClaw agents should stream a clear bridge error before spawning",
);
assert.doesNotMatch(
  chatRoute,
  /"--session-key"/,
  "OpenClaw chat route must not emit the removed --session-key flag",
);
// Model parity superseded the old "never emit --model" guard: --model is now
// forwarded, but ONLY behind the coven run capability probe (see the gated
// forwarding assertions at the end of this file). Guard against an UNGATED
// emission sneaking back in.
assert.doesNotMatch(
  chatRoute,
  /a\.push\("--model"\)(?!.*forwardModel)/,
  "Cave chat must never emit --model except behind the forwardModel gate",
);
assert.match(
  chatRoute,
  /modelApplicationState: modelState\.applicationState/,
  "Response metadata should expose unsupported/saved state instead of claiming application",
);
assert.match(
  chatRoute,
  /savedModelSelectionRejection\(\{[\s\S]*?desiredModel,[\s\S]*?modelState,[\s\S]*?harness: binding\.harness,[\s\S]*?modelForwardingEnabled,\s*\}\)/,
  "Saved model selections must fail closed when the runtime cannot accept or forward them",
);
assert.match(
  modelHelpers,
  /const sessionModel =[\s\S]*modelOverrideScope === "session"[\s\S]*\? requestedModel[\s\S]*: args\.existingConversation\?\.modelIntent\?\.model \?\? null/,
  "Session-scoped model overrides should feed the response model state, not only desiredModel",
);
assert.match(
  chatRoute,
  /if \(existingConversation && existingConversation\.familiarId !== body\.familiarId\)/,
  "Send must reject session ids owned by a different familiar before reading model intent",
);
assert.match(
  chatRoute,
  /persistSendModelIntent\(\s*conv,\s*args\.body,\s*args\.modelState,\s*args\.initialModelIntent,\s*\)/,
  "OpenClaw transcript persistence should guard session model intent against a newer mid-stream PATCH",
);
assert.match(
  chatRoute,
  /persistSendModelIntent\(\s*conv,\s*body,\s*modelState,\s*existingConversation\?\.modelIntent\?\.model \?\? null,\s*\)/,
  "Native transcript persistence should guard session model intent against a newer mid-stream PATCH",
);
assert.match(
  chatRoute,
  /const push = \(incoming: StreamEvent\) => \{\s*for \(const e of displayProjection\.project\(incoming\)\) \{[\s\S]*?if \(closed \|\| req\.signal\.aborted\) continue;[\s\S]*?controller\.enqueue\(chatSse\(e, seq\)\);[\s\S]*?catch/,
  "Native stream pushes should be ignored after close/abort so late child output cannot enqueue into a closed stream",
);
assert.match(
  chatRoute,
  /catch \(error\) \{[\s\S]*?closed = true;[\s\S]*?if \(!req\.signal\.aborted\) console\.warn/,
  "Native stream enqueue failures should mark the stream closed and avoid noisy abort-path errors",
);
assert.match(
  chatRoute,
  /const push = \(incoming: StreamEvent\) => \{\s*for \(const event of displayProjection\.project\(incoming\)\) \{[\s\S]*?if \(closed \|\| args\.req\.signal\.aborted\) continue;[\s\S]*?controller\.enqueue\(chatSse\(event, seq\)\);[\s\S]*?catch/,
  "OpenClaw stream pushes should be ignored after close/abort so late child close/error output cannot enqueue into a cancelled stream",
);
assert.doesNotMatch(
  chatRoute,
  /saveConfig\([\s\S]*modelOverride/,
  "A chat send must not persist one-off model overrides into Cave config",
);

assert.match(
  chatView,
  /const outgoingModelControls = sendSpeedControls\(\s*\n\s*controlsOverride\?\.modelControls \?\? modelControls, chatSpeed\.current\(\)[\s\S]*fetch\("\/api\/chat\/send"[\s\S]*body: JSON\.stringify\(\{[\s\S]*modelControls: outgoingModelControls/,
  "ChatView should send the selected-model capability map through the chat send body",
);
assert.match(
  chatRoute,
  /type OfflineChatQueuePayload = Pick<[\s\S]*\|\s*"modelControls"/,
  "Offline queued sends should preserve selected-model controls",
);
assert.match(
  chatRoute,
  /const payload: OfflineChatQueuePayload = \{[\s\S]*modelControls: args\.body\.modelControls/,
  "The send route should carry selected-model controls through offline queue payloads",
);
assert.match(
  modelHelpers,
  /function buildPromptWithResponseControls/,
  "Chat send model helpers should turn composer controls into harness-visible instructions",
);
assert.match(
  chatRoute,
  /promptOnlyModelControls/,
  "Chat send route should only turn explicitly prompt-only capabilities into prompt guidance",
);
assert.match(
  modelHelpers,
  /export function persistedTurnControls\([\s\S]*body\.modelControls[\s\S]*modelControls: body\.modelControls[\s\S]*cleanModelId\(retryModel\)[\s\S]*modelOverrideScope === "runtime-default"/,
  "Completed user turns should retain selected controls, a confirmed retry model, or model-less runtime-default intent",
);
assert.equal(
  (
    chatRoute.match(
      /\.\.\.persistedTurnControls\((?:args\.body|body), responseMetadata\.retryModel\)/g,
    ) ?? []
  ).length,
  6,
  "OpenClaw, native stubs, and transcript writers should persist retry controls",
);
assert.match(
  chatRoute,
  /buildPromptWithResponseControls\([\s\S]*buildPromptWithAttachments\(promptText/,
  "Response controls should wrap the user prompt before the normal harness prompt pipeline",
);

// Native (coven) path: same stable-identity contract.
assert.match(
  chatRoute,
  /const resumeTarget = flowDiscussionStartsFresh \|\| runtimeHandoff\?\.startsFresh \|\| \(body\.startNewConversation && !existingConversation\)[\s\S]*?body\.sessionId[\s\S]*?openCodeDirect[\s\S]*?existingConversation\?\.harnessSessionId \?\? body\.sessionId/,
  "OpenCode preserves a submitted native session token when no Cave transcript is recorded",
);
assert.match(
  chatRoute,
  /const finalSessionId = body\.sessionId && !openCodeUnrecordedResume\s*\? body\.sessionId\s*:\s*sessionId/,
  "An unrecorded native OpenCode resume is persisted under a new stable Cave id",
);
assert.match(
  chatRoute,
  /const announcedId = body\.sessionId && !openCodeUnrecordedResume\s*\? body\.sessionId\s*:\s*sessionId/,
  "The client is told a new stable Cave id when it resumes an unrecorded native session",
);
assert.match(
  chatRoute,
  /conv\.harnessSessionId = harnessSessionId/,
  "The harness's rotating id is tracked on the conversation for the next resume",
);
assert.match(
  chatRoute,
  /existingConversation\?\.runtime\?\.startsWith\("local:"\)/,
  "Resumed turns reuse the conversation's recorded cwd — harness stores are cwd-scoped",
);

// cave-yjnr: threads opened from Familiar analytics (`/#chat-<id>`) can
// predate any Cave conversation record — only the daemon knows their cwd.
// Its session record is the trust anchor (session-project-roots.ts), so the
// resume falls back to it instead of dying on the 400 project_root_required
// refusal. A conversation that DID record a runtime stays authoritative
// (never cross an ssh: runtime onto a local root).
assert.match(
  chatRoute,
  /const resumeCwd =\s*conversationResumeCwd \?\?\s*\(!sshRuntime && !body\.projectRoot && existingConversation\?\.runtime == null\s*\? await daemonSessionCwd\(body\.sessionId\)\s*: undefined\);/,
  "Rootless sessions without a conversation-recorded runtime resume in the daemon session's project_root",
);
assert.match(
  chatRoute,
  /import \{[\s\S]{0,200}daemonSessionCwd,[\s\S]{0,200}filterUsableLocalDirectories,[\s\S]{0,200}resolveFamiliarWorkspace,[\s\S]{0,50}\} from "\.\/chat-send-runtime";/,
  "The daemon-session resume fallback comes from the shared chat-send-runtime helper",
);
const sendRuntimeHelpers = await readFile(
  new URL("./chat-send-runtime.ts", import.meta.url),
  "utf8",
);
assert.match(
  sendRuntimeHelpers,
  /export async function daemonSessionCwd\(sessionId\?: string\): Promise<string \| undefined> \{[\s\S]*?callDaemon<DaemonSessionRow\[\]>\(\{ path: "\/api\/v1\/sessions" \}\)[\s\S]*?path\.isAbsolute\(root\)[\s\S]*?\n\}/,
  "daemonSessionCwd resolves the session's project_root from the daemon's own session list and only trusts absolute paths",
);
assert.doesNotMatch(
  chatRoute,
  /args\.body\.projectRoot \?\?\s*\(await conversationCwd\(args\.body\.sessionId\)\) \?\?\s*\(await daemonSessionCwd\(args\.body\.sessionId\)\)/,
  "The OpenClaw bridge must not bypass the shared project launch gate by resolving its own raw root",
);
assert.match(
  chatRoute,
  /openClawChatResponse\(\{[\s\S]*?attachments: persistedAttachments,[\s\S]*?\bcwd,[\s\S]*?desiredModel,/,
  "The OpenClaw bridge receives the same authorized runtime cwd as every other local harness",
);

assert.match(
  chatRoute,
  /await resolveLocalRuntimeCwd\(authorizedProjectRoot,\s*\{\s*rootAuthority: "authorized-project",\s*\}\)/,
  "Local Cave chat should resolve only the root accepted by the shared launch gate, without reapplying the obsolete home-only boundary",
);

assert.match(
  chatRoute,
  /authorizeChatProjectLaunch/,
  "typed chat should use the shared project launch gate",
);
assert.match(
  chatRoute,
  /const projectRootForLaunch = body\.projectRoot \?\? resumeCwd/,
  "typed chat should only derive launch context from an explicit or trusted persisted project root",
);
assert.doesNotMatch(
  chatRoute,
  /projectRootForLaunch\s*=\s*body\.projectRoot \?\? resumeCwd \?\? resolvedFamiliarWorkspace/,
  "typed chat must not fall back to an unregistered familiar workspace",
);
assert.match(
  chatRoute,
  /const generationOrigin = existingConversation\?\.origin \?\? body\.origin/,
  "a request must not relabel an existing user chat as a projectless hidden generation",
);
// cave-o3nq7: the hidden-generation exemption must be decided by the shared
// helper, which admits only the familiar's own workspace. The old inline
// `resumeCwd ?? resolvedFamiliarWorkspace` adopted a daemon session's
// project_root — from a list that is global and carries no familiar id — with
// authorizeChatProjectLaunch skipped entirely.
assert.match(
  chatRoute,
  /const projectlessLaunch = untaggedChat && resolvedFamiliarWorkspace[\s\S]*?: projectlessGenerationLaunch\(\{[\s\S]*?origin: generationOrigin,[\s\S]*?resumeCwd,[\s\S]*?familiarWorkspace: resolvedFamiliarWorkspace,[\s\S]*?\}\)/,
  "the projectless branch should delegate to the shared launch decision",
);
assert.doesNotMatch(
  chatRoute,
  /generationRoot = sshRuntime \? homedir\(\) : \(resumeCwd \?\? resolvedFamiliarWorkspace\)/,
  "a hidden generation must not adopt a resume cwd without the launch gate",
);
const projectlessDecisionIndex = chatRoute.indexOf('projectlessLaunch.kind === "workspace"');
const projectlessGateIndex = chatRoute.indexOf("await authorizeChatProjectLaunch");
assert.ok(
  projectlessDecisionIndex >= 0 && projectlessDecisionIndex < projectlessGateIndex,
  "the auth-free workspace case must be the only branch that skips the launch gate",
);

const authorizeLaunchIndex = chatRoute.indexOf("await authorizeChatProjectLaunch");
const offlineLaunchIndex = chatRoute.indexOf("const offlineChatResponse = await maybeQueueOfflineChat");
const openClawLaunchIndex = chatRoute.indexOf("return openClawChatResponse");
assert.ok(authorizeLaunchIndex >= 0, "typed route should await project authorization");
assert.ok(
  offlineLaunchIndex > authorizeLaunchIndex,
  "project authorization must run before an offline chat is queued",
);
assert.ok(
  openClawLaunchIndex > authorizeLaunchIndex,
  "project authorization must run before the OpenClaw bridge can spawn",
);

assert.match(
  chatRoute,
  /error instanceof RuntimeScopeError[\s\S]*code: error\.code/,
  "Runtime scope errors should return structured JSON before spawning a harness",
);

assert.match(
  chatRoute,
  /const runtimeScope: RuntimeScope = sshRuntime[\s\S]*kind: "ssh"[\s\S]*kind: "local"/,
  "The prompt boundary should describe the actual local or SSH runtime root",
);

assert.match(
  chatRoute,
  /listAccessibleProjects\(projects, body\.familiarId\)/,
  "Local Cave chat should derive grant-aware project roots (with each root's access level) for the familiar before building the runtime prompt",
);

assert.match(
  chatRoute,
  /allowedProjectRoots: grantedProjectRoots/,
  "The runtime prompt should include every project root the familiar is granted, not only the spawn cwd",
);

assert.match(
  chatRoute,
  /projectRootAccess: grantedProjectRootAccess/,
  "The runtime prompt should carry each granted root's read/write access level so the boundary preamble can annotate it",
);

assert.match(
  chatRoute,
  /import \{[\s\S]*ProjectAccessDeniedError,[\s\S]*assertProjectAccess,[\s\S]*\} from "@\/lib\/project-permissions";/,
  "Chat send should import the shared project-permission chokepoint",
);

assert.match(
  chatRoute,
  /import \{[^}]*\bchatProjectAccessId,[^}]*\bresumeRootIsRegisteredProject,[^}]*\btaskWorktreeProjectAccessId,?[^}]*\} from "@\/lib\/chat-project-access";/,
  "Chat send should resolve exact, worktree, and Board handoff roots, and the workspace exemption's registry check, through the shared chat-project-access helpers",
);

assert.match(
  chatRoute,
  /authorizeChatProjectLaunch\([\s\S]*chatProjectAccessId\(\{[\s\S]*requestedProjectRoot: requestedRoot,[\s\S]*resolvedCwd: resolvedRoot,[\s\S]*\}\)[\s\S]*await assertProjectAccess\(\{ familiarId: requestedFamiliarId \}, projectId, surface\)/,
  "typed chat should resolve registration and assert familiar access inside the shared launch gate",
);

assert.match(
  chatRoute,
  /taskCardForSession\(body\.sessionId\)[\s\S]*taskCard\.familiarId !== body\.familiarId[\s\S]*status: 404/,
  "A reserved task conversation must remain bound to its server-owned familiar before its first transcript exists",
);

assert.match(
  chatRoute,
  /authorizeChatProjectLaunch\([\s\S]*resolveProjectId: \(requestedRoot, resolvedRoot\) =>[\s\S]*taskWorktreeProjectAccessId\(\{[\s\S]*startNewConversation: Boolean\(body\.startNewConversation\),[\s\S]*hasExistingConversation: Boolean\(existingConversation\),[\s\S]*taskProjectId: taskCard\?\.projectId,[\s\S]*taskCwd: taskCard\?\.cwd,[\s\S]*requestedProjectRoot: requestedRoot,[\s\S]*resolvedCwd: resolvedRoot,[\s\S]*\}\) \?\?[\s\S]*chatProjectAccessId/,
  "A fresh Board worktree handoff should authorize through its persisted task project only after checking the resolved cwd remains inside that project",
);

assert.doesNotMatch(
  chatRoute,
  /bootstrapConfiguredFamiliarProjectGrants/,
  "Chat send must not grant configured familiars project access before enforcing the chokepoint",
);

assert.match(
  chatRoute,
  /error instanceof ProjectAccessDeniedError[\s\S]*status: error\.status/,
  "Project access denials should return structured JSON 403 responses before spawning a harness",
);

assert.match(
  chatRoute,
  /const scopedPrompt = buildPromptWithRuntimeScope\(/,
  "Every chat harness prompt should carry the runtime filesystem boundary",
);

assert.match(
  chatRoute,
  /const harnessPrompt = buildPromptWithBoundaryReminder\(scopedPrompt, body\.sessionId\)/,
  "The harness prompt should carry the corrective boundary reminder when the previous turn went out of bounds",
);

assert.match(
  chatRoute,
  /const runtimeAccessFingerprint = buildRuntimeAccessFingerprint\(/,
  "Every local turn should fingerprint the effective project grants handed to the harness",
);

assert.match(
  chatRoute,
  /existingConversation[\s\S]*runtimeAccessFingerprint !== runtimeAccessFingerprint[\s\S]*buildResumeRetryPrompt\(harnessPrompt, existingConversation\)/,
  "A resumed conversation whose live grant set changed should start a fresh sandbox with bounded transcript replay",
);

assert.match(
  chatRoute,
  /conv\.runtimeAccessFingerprint = runtimeAccessFingerprint/,
  "Successful turns should persist the grant fingerprint used by their native harness session",
);

assert.match(
  chatRoute,
  /pushProgress\([\s\S]*?"runtime-access-refresh"[\s\S]*?"Filesystem access refreshed"[\s\S]*?"done"/,
  "A grant-triggered sandbox refresh should be observable in the turn timeline",
);

assert.match(
  chatRoute,
  /parseClaudeMessageEnvelope\(ev, claudeCompatibility\.profile\)[\s\S]*?boundarySentinel\?\.observe\(claudeEvent\.name, claudeEvent\.input\)/,
  "Profile-selected envelope tool_use blocks should feed the boundary sentinel",
);

assert.match(
  chatRoute,
  /binding\.harness === "claude" && sshRuntime[\s\S]*?tool activity cannot be verified on an SSH host/,
  "SSH Claude sessions should preserve text-only chat and surface an honest compatibility diagnostic",
);

assert.match(
  chatRoute,
  /const claudeDiagnostic =[\s\S]*?if \(claudeDiagnostic\) \{[\s\S]*?pushProgress\("claude-runtime-compatibility", claudeDiagnostic, "notice"\)/,
  "Claude compatibility diagnostics should be emitted as neutral notices before stdout so an immediately failing CLI still explains the text-only fallback",
);

assert.match(
  chatRoute,
  /if \(!isPost && \(binding\.harness !== "claude" \|\| (?:state\.)?claudeEnvelopeToolsEnabled\)\) \{\s*boundarySentinel\?\.observe\(name, rest\);/,
  "pre_tool_use hooks should feed the boundary sentinel only while their Claude envelope profile remains verified",
);

assert.match(
  chatRoute,
  /recordBoundaryViolations\(boundarySessionId, boundaryViolations\)/,
  "Boundary violations should be recorded to steer the conversation's next turn",
);

assert.match(
  streamEvents,
  /\|\s*\{\s*kind: "progress";\s*id\?: string;\s*label: string;\s*detail\?: string;\s*status\?: "running" \| "done" \| "notice" \| "error";\s*durationMs\?: number;\s*\}/,
  "Native chat streams should expose progress SSE events for quiet phases",
);

assert.match(
  chatRoute,
  /pushProgress\("openclaw-resolve", "Resolving OpenClaw agent", "running"[\s\S]*pushProgress\("openclaw-resolve", "OpenClaw agent resolved", "done"/,
  "OpenClaw bridge should show agent resolution progress before the JSON response returns",
);

assert.match(
  chatRoute,
  /pushProgress\(\s*"harness-start",\s*`Starting \$\{binding\.harness\}`,\s*"running"[\s\S]*pushProgress\(\s*"harness-start",\s*`\$\{binding\.harness\} exited`,\s*(?:hermesAttemptFailed \? "error" : )?"done"/,
  "Coven harness streams should show process start and exit progress",
);

assert.match(
  chatRoute,
  /pushProgress\(\s*"resume-retry",[\s\S]*?"Resume failed; starting a fresh chat",\s*"running",?\s*\)[\s\S]*?pushProgress\(\s*"resume-retry",[\s\S]*?"Fresh chat started",\s*"done",?\s*\)[\s\S]*?await runAttempt\(buildArgs\(null, retry\.prompt\), retry\.prompt\)/,
  "Transparent resume fallback should be visible in the progress timeline and settle BEFORE the fresh attempt runs — left running until the attempt ended, 'Resume failed…' headlined the activity strip for the whole reply",
);

assert.match(
  chatRoute,
  /const retry = buildResumeRetryPrompt\(harnessPrompt, existingConversation\)[\s\S]*?retry\.replayedHistory[\s\S]*?await runAttempt\(buildArgs\(null, retry\.prompt\), retry\.prompt\)/,
  "Fresh-session retry should replay recent conversation history so the familiar keeps context",
);

assert.match(
  chatRoute,
  /session\\s\+\\S\+\\s\+not found in local store/,
  "Transparent resume fallback should also handle Coven local-store misses from stale session ids",
);

assert.match(
  chatRoute,
  /No conversation found with session ID/,
  "Transparent resume fallback should also handle Claude conversation-store misses from stale session ids",
);

assert.match(
  chatRoute,
  /Session not found\\b/,
  "Transparent resume fallback should also handle Hermes and OpenCode session-store misses",
);

assert.match(
  chatRoute,
  /stderrTail\.length = 0;[\s\S]*stdoutErrTail\.length = 0;[\s\S]*await runAttempt\(buildArgs\(null, retry\.prompt\), retry\.prompt\)/,
  "Fresh-chat retry should clear stale diagnostic tails before the retry attempt",
);

assert.match(
  chatRoute,
  /pushProgress\("save-transcript", "Saving transcript", "running"[\s\S]*await saveConversation\(conv\)[\s\S]*pushProgress\("save-transcript", "Transcript saved", "done"/,
  "Conversation persistence should be visible before the final done event",
);

assert.match(
  chatRoute,
  /defaultChatTitleForSession\(finalSessionId\)/,
  "Fresh persisted chats should use a neutral New Session title instead of the first user prompt",
);

assert.match(
  chatRoute,
  /await setDefaultStubTitleAuto\(finalSessionId, chatTitle\)/,
  "Fresh chats should store a Cave-side title override so daemon prompt-derived titles do not win in the session list",
);

assert.match(
  chatRoute,
  /async function setDefaultStubTitleAuto[\s\S]{0,400}setSessionTitleAutoIfOwned/,
  "The default title override helper must use the atomic auto-owned write (setSessionTitleAutoIfOwned)",
);

assert.match(
  boardRoute,
  /isTrustedChatHarness\(binding\.harness\)/,
  "Board step enrichment should enforce the same trusted Coven harness gate",
);

// cave-o3nq7 review (#4582): the exemption's containment test must run on a
// symlink-RESOLVED resume root. resolveLocalRuntimeCwd realpaths the root it is
// handed and enforces only "inside $HOME", so a lexical check on the raw string
// would let a symlink inside the familiar's own workspace resolve into another
// project with authorizeChatProjectLaunch skipped.
assert.match(
  chatRoute,
  /const resumeCwdResolved = resumeCwd\s*\?\s*await realpath\(resumeCwd\)\.catch\(\(\) => undefined\)\s*:\s*undefined/,
  "the resume root is symlink-resolved, and an unresolvable root yields undefined",
);
assert.match(
  chatRoute,
  /projectlessGenerationLaunch\(\{[\s\S]*?resumeCwdResolved,[\s\S]*?\}\)/,
  "the launch decision receives the resolved resume root",
);
