import { assertCurrentPinnedLaunchRootIn,pinnedProjectRoot } from "@/lib/server/project-root-pin";
import { isMetaRunOrigin } from "@/lib/chat-origins";
import { realpath } from "node:fs/promises";
import { homedir } from "node:os";
import { NextResponse } from "next/server";
import { bindingFor,loadConfig } from "@/lib/cave-config";

import {
normalizeChatAttachments,
stripPreviewOnlyAttachmentFields
} from "@/lib/chat-attachments";
import type { SessionOrigin } from "@/lib/types";
import { normalizeChatAttentionOperationId } from "@/lib/chat-attention";
import {
COVEN_WINDOWS_NOT_FOUND_DIAGNOSTIC,
covenLaunchCommand,
covenWrapperSpawnEnv,
type CovenLaunchCommand,
} from "@/lib/coven-bin";
import { harnessSpawnEnv,warmGrantedVaultRefsAsync } from "@/lib/harness-spawn-env";
import {
copilotStreamSpec,
copilotSupportsReasoningEffort
} from "@/lib/copilot-stream";
import { prepareCopilotChatRouting } from "./copilot-routing";
import {
grokShouldUseCliDefault
} from "@/lib/grok-build";
import { grokLaunchCommand } from "@/lib/grok-bin";
import {
splitAgyModelEffort
} from "@/lib/agy-chat";
import { agyLaunchCommand,agyPreflight,agyPreflightMessage,agySupportsUnrestricted } from "@/lib/agy-bin";
import { admitUnrestricted } from "@/lib/chat-unrestricted";
import { listAgyModelInventory } from "@/lib/server/agy-models";
import { lastReportedRuntimeModels,listedRuntimeDefaultModel,listRuntimeModelInventory } from "@/lib/server/runtime-model-options";
import {
probeGrokRunCapabilities,resolveGrokCompatibility
} from "@/lib/grok-compatibility";
import { openCodeAvailabilityProbe,openCodeLaunch,openCodeSpawnEnv } from "@/lib/opencode-bin";
import {
codexProbeEnv,discoverCachedCodexRuntime,
productionCodexSchemaSources
} from "@/lib/codex-compatibility";
import { codexLaunchCommand } from "@/lib/codex-bin";
import { CODEX_STANDARD_SPEED,prepareCodexChatRouting } from "./codex-routing";
import {
isCodexFamilyHarness,
isLocalCodexHarness,
localCodexBackendInfo,
type LocalCodexRefusalCode,
} from "@/lib/local-codex";
import { applyLocalCodexSpawnEnv,preflightLocalCodex } from "@/lib/server/local-codex-backends";
import { codexReasoningForwardable } from "@/lib/server/direct-transport-reasoning-gates";
import {
evaluateCovenBackedRuntimeAvailability,
evaluateRuntimeAvailability,
RUNTIME_AVAILABILITY_ERROR_CODES,
resolveHermesLaunch
} from "@/lib/runtime-availability";
import {
isModelAllowedByRuntime,runtimeModelIdForLaunch,
runtimeModelProviderMismatch
} from "@/lib/runtime-models";
import { resolveOpenCodeCompatibility } from "@/lib/opencode-compatibility";
import { resolveInstalledClaudeRuntime } from "@/lib/server/claude-runtime-compatibility";
import {
hermesApiConfig
} from "@/lib/hermes-responses-stream";
import {
tryRegisterChatRun,
blockingChatRunId
} from "@/lib/server/chat-stop-registry";
import { COMPATIBILITY_ADAPTERS } from "@/lib/harness-adapters";
import { ensureAdapterManifestScaffold } from "@/lib/server/adapter-manifest-scaffold";
import { probeCopilotCapability } from "@/lib/server/copilot-capability-probe";
import { resolveCopilotRuntimeLaunch } from "@/lib/server/copilot-runtime-launch";
import { probeReadyLocalRuntimeCapability,probeReadyLocalRuntimeCapabilityOutcome } from "@/lib/server/local-runtime-capability-gate";
import { resolveRuntimeCompatibility } from "@/lib/server/runtime-compatibility-registry";
import { resolveInferenceLaunchPlan } from "@/lib/server/inference-launch-plan";
import { loadProjects } from "@/lib/cave-projects";
import { chatProjectAccessId,resumeRootIsRegisteredProject,taskWorktreeProjectAccessId } from "@/lib/chat-project-access";
import {
authorizeChatProjectLaunch,
PROJECT_ACCESS_REVOKED_MESSAGE,
ChatProjectLaunchError,
chatProjectLaunchRefusalBody,
projectlessGenerationLaunch,
projectRootPinIn,
assertUntaggedWorkspace,
exactFamiliarWorkspaceProject,
} from "@/lib/server/chat-project-launch";
import { projectsIncludingFamiliarWorkspace } from "@/lib/server/familiar-workspace-projects";
import { overlapsCavePrivateState } from "@/lib/cave-private-state";
import { validateCaveProjectRoot } from "@/lib/server/project-paths";
import { resolveBundledCopilotPluginDirs } from "@/lib/server/bundled-copilot-plugins";


import { isTrustedChatHarness,canonicalHarnessId } from "@/lib/harness-adapters";
import { covenHome } from "@/lib/coven-paths";
import { type RefusalContext } from "@/lib/server/classify-refusal";
import { resolveRuntimeHandoff } from "@/lib/chat-runtime-handoff";
import {
isSafeConversationSessionId,
loadConversation
} from "@/lib/cave-conversations";
import { flowSessionReferenceFor,isUnstartedFlowDiscussion } from "@/lib/flow-session";
import { loadFlowSessionState } from "@/lib/server/flow-store";
import { cleanModelId } from "@/lib/chat-model-state";
import {
RuntimeScopeError,resolveLocalRuntimeCwd
} from "@/lib/chat-runtime-scope";
import {
ProjectAccessDeniedError,
assertProjectAccess,listAccessibleProjects
} from "@/lib/project-permissions";
import type { ProjectAccessLevel } from "@/lib/project-access-levels";
import { taskCardForSession } from "@/lib/task-chat-context";
import { isSshRuntime } from "@/lib/familiar-runtime";
import { resolveRequestedRuntime,sshHostRegistry } from "@/lib/chat-hosts";
import { hasGitHubTokenInEnv, parseConnectorIds, prepareTurnConnectors } from "@/lib/connectors";
import { parseWorkflowBuilderContext } from "@/lib/flow/flow-builder-context";
import { hasGhStoredLogin } from "@/lib/server/gh-login-status";


import {
  persistChatAttachments,
} from "./chat-send-attachments";
import {
covenRunSupportsAddDir,
covenRunModelFlagOutcome,
hermesChatSupportsModel,
covenRunSupportsPermission,covenRunSupportsFastMode,
covenRunSupportsSpeed,
openCodeRunCapabilities
} from "./chat-send-capabilities";
import {
isModelOverrideScope,
isValidModelOverrideIntent,
modelRuntimeMismatchMessage,
needsClaudeOpus5Routability,resolveSendModelMetadata,
savedModelSelectionRejection
} from "./chat-send-models";
import { claudeOpus5Routability } from "@/lib/server/claude-models";
import {
appliedModelControls,
CLAUDE_EFFORT_CONTROL_PARAMETER,
CLAUDE_FAST_MODE_CONTROL_PARAMETER,
CODEX_REASONING_CONTROL_PARAMETER,
COPILOT_REASONING_CONTROL_PARAMETER,
AGY_EFFORT_CONTROL_PARAMETER,
COVEN_SPEED_CONTROL_PARAMETER,
CODEX_SPEED_CONTROL_PARAMETER,
covenSpeedForLevel,
modelControlCapabilities,
withForwardableRuntimeCliControls,
modelControlInputWithLegacy,
promptOnlyModelControls,
validateModelControlValues,
} from "@/lib/model-control-capabilities";
import {
  daemonSessionCwd,
  filterUsableLocalDirectories,
  resolveFamiliarWorkspace,
} from "./chat-send-runtime";
import {
claimGroupReply,
GroupChatStoreError,revalidateGroupReplyLaunch
} from "@/lib/server/group-chat-store";
import { isLocalOrigin } from "@/lib/server/local-origin";

import {
  createLocalRuntimePlan,
  type ChatRunAdmission,
  type LocalRuntimePlan,
  type SendBody,
} from "./chat-send-helpers";

// One copy for both refusals: the onboarding access review (#6462) must
// match admission on every local runtime, including Codex workspace-write.
export const PROJECT_WRITE_ACCESS_REQUIRED_MESSAGE =
  "This project's access is read-only. Choose Read-only mode or request write access, then retry.";

export interface ChatSendAdmissionRejected {
  ok: false;
  response: Response;
}

function rejectAdmission(response: Response): ChatSendAdmissionRejected {
  return { ok: false, response };
}

export async function prepareChatSendAdmission(
  req: Request,
  admission: ChatRunAdmission,
  surfaceOrigin?: SessionOrigin,
) {
  let body: SendBody;
  try {
    body = (await req.json()) as SendBody;
  } catch {
    return rejectAdmission(new Response(
      JSON.stringify({ ok: false, error: "invalid json body" }),
      {
        status: 400,
        headers: { "content-type": "application/json" },
      },
    ));
  }
  // `req.json()` happily returns a top-level string/number/boolean/null/array
  // for valid-but-non-object JSON. `SendBody` assumes an object, so the very
  // next line used to mutate it (`body.runId = ...`) — which throws a
  // TypeError on a primitive (strict-mode property assignment) instead of the
  // normal 400 below. Reject any non-object root before any mutation.
  if (body === null || typeof body !== "object" || Array.isArray(body)) {
    return rejectAdmission(new Response(
      JSON.stringify({ ok: false, error: "invalid json body" }),
      {
        status: 400,
        headers: { "content-type": "application/json" },
      },
    ));
  }
  // Reject unsupported access requests before a non-read value can become Full.
  const unrestricted = body.permissionMode === "unrestricted";
  if (!unrestricted && body.permissionMode != null && body.permissionMode !== "read" && body.permissionMode !== "full") {
    return rejectAdmission(Response.json({
      ok: false, code: "unsupported_permission_mode",
      error: "Cave doesn’t know that access level. Choose Explore or Build, then send again.",
    }, { status: 400 }));
  }
  body.runId = normalizeChatAttentionOperationId(
    (body as { runId?: unknown }).runId,
  ) ?? undefined;
  // Server-owned provenance (cave-cst0g): a brand-new conversation's origin is
  // minted by the authenticated surface — the route that received the request —
  // never by the request body. /api/chat/send is the chat surface: it mints no
  // projectless origin, so a caller cannot label a new conversation as a hidden
  // generation (canvas/journal/enhance) to suppress the knowledge vault or keep
  // it out of the chat lists. The dedicated generation surface
  // (/api/chat/generate/<origin>) is the only route allowed to mint a
  // projectless origin, and it stamps the origin from its own path. Persisted
  // conversations still own their provenance: every downstream read prefers
  // existingConversation.origin over this value, so a resume never relabels.
  body.origin = surfaceOrigin;
  const attachments = normalizeChatAttachments(body.attachments);
  const promptText = body.prompt?.trim() ?? "";
  if (!body.familiarId || (!promptText && attachments.length === 0)) {
    return rejectAdmission(new Response(
      JSON.stringify({
        ok: false,
        error: "familiarId and prompt or attachments are required",
      }),
      { status: 400, headers: { "content-type": "application/json" } },
    ));
  }
  // Model ids are untrusted input. Reject malformed or flag-shaped values at
  // the send boundary before capability probes or any runtime can spawn. The
  // empty string is the explicit runtime-default sentinel, not a model id.
  const hasModelOverride = Object.prototype.hasOwnProperty.call(body, "modelOverride");
  const requestedModel = body.modelOverride === ""
    ? ""
    : cleanModelId(body.modelOverride) ?? undefined;
  if (hasModelOverride && body.modelOverride !== "" && !requestedModel) {
    return rejectAdmission(new Response(
      JSON.stringify({
        ok: false,
        code: "invalid_model_override",
        error: "modelOverride must be a safe model id",
        modelApplicationState: "rejected",
        modelApplicationReason: "The selected model id failed launch-boundary validation.",
      }),
      { status: 400, headers: { "content-type": "application/json" } },
    ));
  }
  const rawModelOverrideScope = (body as { modelOverrideScope?: unknown }).modelOverrideScope;
  if (!isModelOverrideScope(rawModelOverrideScope)) {
    return rejectAdmission(new Response(
      JSON.stringify({
        ok: false,
        code: "invalid_model_scope",
        error: "modelOverrideScope is not supported",
        modelApplicationState: "rejected",
        modelApplicationReason: "The model override scope must be next-message, session, or runtime-default.",
      }),
      { status: 400, headers: { "content-type": "application/json" } },
    ));
  }
  if (
    body.modelOverrideScope === "runtime-default" &&
    body.modelOverride !== undefined &&
    body.modelOverride !== ""
  ) {
    return rejectAdmission(new Response(
      JSON.stringify({
        ok: false,
        code: "invalid_model_scope",
        error: "runtime-default scope cannot carry a model id",
        modelApplicationState: "rejected",
        modelApplicationReason: "Runtime-owned defaults are represented by omitting the model id.",
      }),
      { status: 400, headers: { "content-type": "application/json" } },
    ));
  }
  if (!isValidModelOverrideIntent(body)) {
    return rejectAdmission(new Response(
      JSON.stringify({
        ok: false,
        code: "invalid_model_scope",
        error: "modelOverride and modelOverrideScope must describe one complete intent",
        modelApplicationState: "rejected",
        modelApplicationReason: "Explicit model ids require session or next-message scope; clearing requires a runtime-default scope.",
      }),
      { status: 400, headers: { "content-type": "application/json" } },
    ));
  }
  if (unrestricted && (body.groupRoomId !== undefined || surfaceOrigin || !isLocalOrigin(req))) {
    return rejectAdmission(Response.json({ ok: false, error: "Unrestricted works only in a chat on this computer. Choose Explore or Build, then send again." }, { status: 403 }));
  }
  let groupAdmission = false;
  let groupLaunch: { roomId: string; runId: string; projectRoot: string; permissionMode: "read" | "full" } | null = null;
  if (body.groupRoomId !== undefined) {
    if (!isLocalOrigin(req) || surfaceOrigin) {
      return rejectAdmission(Response.json({ ok: false, error: "Group Chat reply is unavailable." }, { status: 403 }));
    }
    if (typeof body.groupRoomId !== "string" || !body.runId) {
      return rejectAdmission(Response.json({ ok: false, error: "Invalid Group Chat reply." }, { status: 400 }));
    }
    try {
      const reserved = await claimGroupReply(body.groupRoomId, body.runId, body.familiarId, {
        prompt: typeof body.prompt === "string" ? body.prompt : "",
        attachmentCount: attachments.length,
      });
      body.sessionId = reserved.sessionId;
      body.projectRoot = reserved.project.root;
      body.permissionMode = reserved.permissionMode;
      body.startNewConversation = true;
      body.noProject = false;
      groupAdmission = true;
      groupLaunch = {
        roomId: body.groupRoomId, runId: body.runId,
        projectRoot: reserved.project.root, permissionMode: reserved.permissionMode,
      };
      admission.groupReply = { roomId: body.groupRoomId, runId: body.runId };
    } catch (error) {
      if (error instanceof GroupChatStoreError) {
        return rejectAdmission(Response.json({ ok: false, error: error.message }, { status: error.status }));
      }
      console.warn("[group-chat] reply reservation unavailable", error);
      return rejectAdmission(Response.json({ ok: false, error: "Reload the room and check this reply." }, { status: 503 }));
    }
  }
  if (body.sessionId != null &&
      (typeof body.sessionId !== "string" || !isSafeConversationSessionId(body.sessionId))) {
    return rejectAdmission(Response.json({ ok: false, error: "invalid session id" }, { status: 400 }));
  }
  const existingConversation = body.sessionId ? await loadConversation(body.sessionId) : null;
  if (existingConversation && existingConversation.familiarId !== body.familiarId) {
    return rejectAdmission(new Response(
      JSON.stringify({ ok: false, error: "not found" }),
      { status: 404, headers: { "content-type": "application/json" } },
    ));
  }
  // A persisted conversation owns its provenance. Never let a request relabel
  // an existing user chat as a hidden generator to bypass project checks.
  const generationOrigin = existingConversation?.origin ?? body.origin;
  if (unrestricted && generationOrigin !== undefined && generationOrigin !== "chat") {
    return rejectAdmission(Response.json({ ok: false, error: "Unrestricted works only in a direct chat with one familiar. Choose Explore or Build, then send again." }, { status: 403 }));
  }
  // Classify before capability checks so unsupported runtimes fail closed.
  const metaRun = isMetaRunOrigin(generationOrigin);
  if (metaRun) body.permissionMode = "read";
  const flowDiscussionStartsFresh = isUnstartedFlowDiscussion(existingConversation);
  if (body.sessionId && (
    existingConversation?.origin === "flow" ||
    flowSessionReferenceFor((await loadFlowSessionState(false)).sessionFlow, body.sessionId)
  )) {
    return rejectAdmission(Response.json({
      ok: false,
      code: "flow_session_read_only",
      error: "Flow executions are read-only in Chat. Use Discuss in Chat to start a linked conversation.",
    }, { status: 409 }));
  }
  // One live turn per conversation. A client that lost its stream (reload,
  // thread switch, another device) can still send while this server runs the
  // earlier turn. Launching again would put two harnesses on one native
  // session, and the new registration would hide the earlier run from Stop
  // and the sessions list. Refuse before any attachment, queue or spawn work.
  if (body.sessionId) {
    admission.handle = tryRegisterChatRun([body.runId, body.sessionId], { runId: body.runId });
  }
  if (body.sessionId && !admission.handle) {
    return rejectAdmission(Response.json({
      ok: false,
      code: "chat_run_active",
      blockingRunId: blockingChatRunId(body.sessionId),
      error: "This chat is still running an earlier turn. Wait for it to finish, or stop it, then send again.",
    }, { status: 409 }));
  }
  if (existingConversation && !surfaceOrigin && !metaRun) admission.sentToChat = body.sessionId;
  // Persisted transcripts keep metadata plus a durable store id; base64
  // payloads stay out of the conversation JSON. Reloads and retries can then
  // render images/media or rematerialize source files for a local harness.
  const persistedAttachments = await persistChatAttachments(
    stripPreviewOnlyAttachmentFields(attachments),
    attachments,
  );

  const config = await loadConfig();
  const binding = bindingFor(config, body.familiarId);
  // Canonicalize the bound harness id up front so a familiar carrying a
  // package/alias id (e.g. "hermes-agent" for Hermes) is recognized as the
  // trusted "hermes" adapter — otherwise the trust gate below 403s and `coven
  // run` is invoked with an unknown harness name. Every downstream check and
  // the spawn use this canonical id.
  binding.harness = canonicalHarnessId(binding.harness);
  const configuredRoute = binding.hasInvalidInferenceRouteBinding || Boolean(
    binding.inferenceRouteId && binding.inferenceRouteId !== `native:${binding.harness}`,
  );
  const runtimeHandoff = existingConversation
    ? resolveRuntimeHandoff(existingConversation)
    : null;
  // On resume, the persisted conversation is the execution contract: a later
  // familiar edit must not silently move an in-progress OpenClaw (or other
  // runtime) conversation to a different harness. The trust gate below still
  // rejects any malformed legacy value.
  if (existingConversation) {
    binding.harness = runtimeHandoff!.harness;
    if (
      runtimeHandoff!.startsFresh &&
      binding.inferenceRouteId?.startsWith("native:") &&
      binding.inferenceRouteId !== `native:${binding.harness}`
    ) {
      binding.inferenceRouteId = `native:${binding.harness}`;
      delete binding.hasInvalidInferenceRouteBinding;
    }
    if (
      !runtimeHandoff!.startsFresh &&
      binding.inferenceRouteId?.startsWith("native:") &&
      binding.inferenceRouteId !== `native:${binding.harness}`
    ) {
      binding.inferenceRouteId =
        existingConversation.inferenceRouteId ?? `native:${binding.harness}`;
      delete binding.hasInvalidInferenceRouteBinding;
    }
  }
  if (body.credentialMode !== undefined && body.credentialMode !== "api-key" && body.credentialMode !== "runtime") {
    return rejectAdmission(NextResponse.json({ ok: false, error: "Choose a supported authentication mode." }, { status: 400 }));
  }
  const supportsCredentialMode = binding.harness === "codex" || binding.harness === "claude";
  const previousRoute = existingConversation?.inferenceRouteId;
  const wasExplicit = previousRoute?.startsWith("chat-key:") || previousRoute?.startsWith("native:pinned:");
  if (body.credentialMode !== undefined && !supportsCredentialMode) {
    return rejectAdmission(NextResponse.json({ ok: false, error: "This harness does not support credential selection." }, { status: 400 }));
  }
  const sameHarness = previousRoute === `chat-key:${binding.harness}`
    || previousRoute === `native:pinned:${binding.harness}`;
  if (supportsCredentialMode && wasExplicit && !sameHarness && !body.credentialMode) {
    return rejectAdmission(NextResponse.json({ ok: false, error: "Choose authentication for the new harness in Response options." }, { status: 409 }));
  }
  const previousMode = previousRoute?.startsWith("chat-key:") ? "api-key" : "runtime";
  const selectedMode = body.credentialMode ?? (sameHarness ? previousMode : undefined);
  if (selectedMode) {
    if (configuredRoute || !supportsCredentialMode) {
      return rejectAdmission(NextResponse.json({ ok: false, error: "Check this familiar’s inference route before selecting authentication." }, { status: 409 }));
    }
    binding.inferenceRouteId = selectedMode === "api-key"
      ? `chat-key:${binding.harness}`
      : `native:pinned:${binding.harness}`;
  }
  // Native Board handoffs reserve Cave's conversation id before the harness
  // writes its transcript. Bind that pre-transcript id to the server-owned
  // task card now, so a caller cannot use another familiar's reserved task.
  const taskCard = await taskCardForSession(body.sessionId);
  if (taskCard && taskCard.familiarId !== body.familiarId) {
    return rejectAdmission(new Response(
      JSON.stringify({ ok: false, error: "not found" }),
      { status: 404, headers: { "content-type": "application/json" } },
    ));
  }
  // A submitted stable id is resume provenance even when its transcript still
  // exists only in the daemon. A server-owned Board or Group Chat
  // reservation can own a fresh turn on its preassigned Cave id.
  const ownsFirstExchangeTitle =
    body.sessionId == null ||
    (
      body.startNewConversation === true &&
      existingConversation == null &&
      (taskCard != null || groupAdmission)
    );
  // Host picker: an explicit allowed host wins; with no request, a conversation
  // recorded on an allowed ssh host stays pinned there; only then does the
  // familiar's own runtime binding decide. Unregistered hosts are rejected
  // fail-closed — inherited familiar runtimes are scoped to the current
  // familiar so one familiar cannot borrow another familiar's SSH binding.
  const runtimeSelection = resolveRequestedRuntime({
    requestedHost: body.runtimeHost,
    conversationRuntime: existingConversation?.runtime,
    registry: sshHostRegistry({
      remoteHosts: config.remoteHosts,
      familiarRuntimes: [config.defaults?.runtime, binding.runtime],
    }),
    currentRuntime: binding.runtime,
  });
  if (!runtimeSelection.ok) {
    return rejectAdmission(new Response(
      JSON.stringify({ ok: false, error: runtimeSelection.error }),
      { status: 400, headers: { "content-type": "application/json" } },
    ));
  }
  const effectiveRuntime = runtimeSelection.runtime ?? binding.runtime;
  const sshRuntime = isSshRuntime(effectiveRuntime) ? effectiveRuntime : null;
  if (unrestricted && !admitUnrestricted({
    local: isLocalOrigin(req), confirmation: req.headers.get("x-cave-unrestricted"),
    group: body.groupRoomId !== undefined, origin: generationOrigin,
    remote: Boolean(sshRuntime), harness: binding.harness,
  })) {
    return rejectAdmission(Response.json({ ok: false, error: "Turn on Unrestricted again for this chat, then send your message." }, { status: 403 }));
  }
  if (binding.hasInvalidHermesProfileBinding) {
    return rejectAdmission(new Response(
      JSON.stringify({
        ok: false,
        error: "This familiar's Hermes profile binding is invalid. Choose a saved Hermes profile again before starting a chat.",
      }),
      { status: 409, headers: { "content-type": "application/json" } },
    ));
  }
  if (binding.hermesProfile && (binding.harness !== "hermes" || sshRuntime)) {
    return rejectAdmission(new Response(
      JSON.stringify({
        ok: false,
        error: "This Hermes profile is local-only. Choose the local runtime so Cave can launch it with its explicit profile target.",
      }),
      { status: 409, headers: { "content-type": "application/json" } },
    ));
  }
  // Grok Build is a direct local integration. Do not silently send it through
  // `coven run --stream-json` on SSH: its native JSONL/session protocol is
  // different and Cave does not yet have an equivalent direct SSH bridge.
  if (binding.harness === "grok" && sshRuntime) {
    return rejectAdmission(new Response(
      JSON.stringify({
        ok: false,
        error: "Grok Build chats currently run on this Cave host. Select a local runtime; SSH Grok is not routed through coven run.",
      }),
      { status: 501, headers: { "content-type": "application/json" } },
    ));
  }
  // The Antigravity CLI is direct and local too (#6852): Cave owns its argv,
  // permission mapping and stream parser, and has no SSH bridge for it.
  if (binding.harness === "agy" && sshRuntime) {
    return rejectAdmission(new Response(
      JSON.stringify({
        ok: false,
        error: "Antigravity CLI chats run on this Cave host. Select a local runtime; SSH is not supported for it yet.",
      }),
      { status: 501, headers: { "content-type": "application/json" } },
    ));
  }
  // Hermes, Grok Build, OpenCode, and compatible Copilot clients run directly.
  // Resolve their passive launch vehicles before asking any of those binaries
  // (or the generic Coven transport) about optional capabilities.
  // OpenClaw's bridge has no CLI model passthrough; every other bundled
  // harness uses coven run's capability probe.
  const hermesDirect = !sshRuntime && binding.harness === "hermes";
  const openCodeDirect = !sshRuntime && binding.harness === "opencode";
  const grokDirect = !sshRuntime && binding.harness === "grok";
  const agyDirect = !sshRuntime && binding.harness === "agy";
  const copilotDirect = !sshRuntime && binding.harness === "copilot";
  const copilotPluginDirs = copilotDirect
    ? await resolveBundledCopilotPluginDirs()
    : [];
  // Cave's Read-only control is a security promise, not a prompt hint.
  // OpenCode's one-shot CLI exposes no read-only/sandbox flag, so do not even
  // run its capability probes with the familiar-scoped credentials here.
  if (openCodeDirect && body.permissionMode === "read") {
    return rejectAdmission(new Response(
      JSON.stringify({
        ok: false,
        // The code gives Chat its "Use Build and retry" (#7104).
        code: "read_only_unavailable",
        error: "OpenCode does not support Cave's Read-only mode yet. Switch Access to Full access to run it.",
      }),
      { status: 501, headers: { "content-type": "application/json" } },
    ));
  }

  // Pre-warm any granted Vault CLI refs (`op://`, `dl://`) asynchronously before
  // synchronous `harnessSpawnEnv` calls so CLI waits never freeze the event loop.
  if (!sshRuntime) {
    await warmGrantedVaultRefsAsync(body.familiarId);
  }

  // Tool activity from Hermes is only reliable over its documented structured
  // API. The quiet CLI mode intentionally hides terminal tool previews, so it
  // remains an explicit plain-text fallback when no API server is configured.
  // Build its environment once: API configuration and any CLI fallback must
  // observe the same familiar-scoped values.
  const hermesSpawnEnvironment = hermesDirect
    ? harnessSpawnEnv(body.familiarId)
    : null;
  // Hermes's documented `-p` flag scopes the CLI process before its modules
  // load, which sets the profile's HERMES_HOME without mutating `profile use`.
  // A configured Responses endpoint has no equivalent profile selector, so a
  // profile-bound familiar deliberately uses the CLI rather than risk talking
  // to an API server for the sticky/default profile.
  const hermesApi = !binding.hermesProfile && hermesSpawnEnvironment
    ? hermesApiConfig(hermesSpawnEnvironment as {
        HERMES_API_URL?: string;
        HERMES_API_KEY?: string;
      })
    : null;

  // Resolve the direct plan in the exact familiar-scoped environment passed to
  // the child. The resolver owns bounded PATH discovery so a cold desktop
  // login-shell lookup cannot consume the launch-plan verification budget.
  // The capability probe scrubs credentials only for `--version`; it must never
  // discover a different launcher than the model spawn uses.
  const copilotManifestStream = copilotDirect ? copilotStreamSpec() : null;
  const copilotRuntimeLaunch = copilotManifestStream
    ? await resolveCopilotRuntimeLaunch(copilotManifestStream.executable, {
        spawnEnv: (discoveryDeadline) =>
          harnessSpawnEnv(body.familiarId, { discoveryDeadline }),
      })
    : null;
  const copilotCapability = copilotManifestStream && copilotRuntimeLaunch
    ? copilotRuntimeLaunch.availability.state === "ready"
      ? await probeCopilotCapability(copilotManifestStream.executable, {
          resolveRuntimeLaunch: async () => copilotRuntimeLaunch,
        })
      : {
          version: null,
          availability: copilotRuntimeLaunch.availability,
        }
    : null;
  const copilotRouting = await prepareCopilotChatRouting({
    harness: binding.harness,
    isSshRuntime: Boolean(sshRuntime),
    probe: async () => copilotCapability,
    resolveCompatibility: () => resolveRuntimeCompatibility("copilot"),
  });
  const copilotStream = copilotRouting.spec;

  // Codex tool activity (cave-53iko.1): a verified local Codex CLI streams
  // its native `codex exec --json` JSONL directly, so tool lifecycles reach
  // the chat as structured events. Every unverified, remote, prerelease, or
  // resume-incapable combination retains the existing filtered
  // `coven run codex` transport unchanged.
  const codexResumeTarget =
    isCodexFamilyHarness(binding.harness) &&
    body.sessionId &&
    !flowDiscussionStartsFresh &&
    // A handoff never resumes the previous runtime's native session. Without
    // this, a conversation moved Codex -> elsewhere -> Codex resumes the
    // original Codex session id instead of opening the fresh one the boundary
    // promised.
    !runtimeHandoff?.startsFresh &&
    !(body.startNewConversation && !existingConversation)
      ? existingConversation?.harnessSessionId ?? body.sessionId
      : null;
  const codexSpawnEnv =
    !sshRuntime && isCodexFamilyHarness(binding.harness) ? harnessSpawnEnv(body.familiarId) : null;
  const codexDirectLaunch = codexSpawnEnv
    ? (() => {
        try {
          return codexLaunchCommand();
        } catch {
          // A missing Windows CLI has no safe bare-name fallback. Preserve the
          // existing Coven-backed route, whose adapter preflight reports the
          // actionable missing-runtime diagnostic without spawning from cwd.
          return null;
        }
      })()
    : null;
  // The same passive availability contract every direct runner uses. The
  // bounded capability probe below only runs against a launch-ready plan,
  // mirroring how Copilot gates its capability probe on launch readiness.
  const codexLaunchAvailability =
    codexDirectLaunch && codexSpawnEnv
      ? evaluateRuntimeAvailability({
          runner: "codex",
          command: codexDirectLaunch.command,
          env: codexSpawnEnv,
          unresolvedWindowsShim: codexDirectLaunch.unresolvedWindowsShim === true,
        })
      : null;
  const codexRouting = await prepareCodexChatRouting({
    harness: binding.harness,
    isSshRuntime: Boolean(sshRuntime),
    resumeSessionId: codexResumeTarget,
    // TTL-cached, single-flight discovery in the scrubbed probe environment:
    // provider/vault secrets never reach `codex --version` / `--help`.
    probe: async () =>
      codexDirectLaunch && codexSpawnEnv && codexLaunchAvailability?.state === "ready"
        ? discoverCachedCodexRuntime(
            { command: codexDirectLaunch.command, fixedArgs: codexDirectLaunch.fixedArgs },
            undefined,
            codexProbeEnv(codexSpawnEnv),
          )
        : null,
    resolveSources: () => productionCodexSchemaSources(),
  });
  const codexDirect = codexRouting.mode === "direct";
  const codexSchema = codexRouting.mode === "direct" ? codexRouting.schema : null;
  const codexDirectCapabilities =
    codexRouting.mode === "direct" ? codexRouting.report.capabilities : null;

  let localRuntimePlan: LocalRuntimePlan | null = null;
  if (!sshRuntime && binding.harness !== "openclaw" && !(hermesDirect && hermesApi)) {
    if (
      copilotRuntimeLaunch &&
      (
        copilotRuntimeLaunch.availability.state !== "ready"
        || copilotStream
        || copilotRouting.mode === "blocked"
      )
    ) {
      localRuntimePlan = createLocalRuntimePlan({
        runner: "copilot",
        launch: copilotRuntimeLaunch,
        env: copilotRuntimeLaunch.env,
        availability: copilotRouting.mode === "blocked"
          ? copilotRouting.failure
          : copilotRuntimeLaunch.availability,
      });
    } else if (openCodeDirect) {
      const env = openCodeSpawnEnv(body.familiarId);
      const launch = openCodeLaunch([], process.platform, env);
      const availabilityProbe = openCodeAvailabilityProbe(launch, env);
      localRuntimePlan = createLocalRuntimePlan({
        runner: "opencode",
        launch: {
          command: launch.command,
          fixedArgs: launch.args,
          unresolvedWindowsShim: launch.unresolvedWindowsShim,
        },
        env,
        availability: evaluateRuntimeAvailability(availabilityProbe),
      });
    } else if (grokDirect) {
      const env = harnessSpawnEnv(body.familiarId);
      localRuntimePlan = createLocalRuntimePlan({
        runner: "grok",
        launch: grokLaunchCommand(),
        env,
      });
    } else if (agyDirect) {
      const env = harnessSpawnEnv(body.familiarId);
      localRuntimePlan = createLocalRuntimePlan({
        runner: "agy",
        launch: agyLaunchCommand(env),
        env,
      });
    } else if (codexDirect && codexDirectLaunch && codexSpawnEnv) {
      // The direct plan reuses the exact launch command and availability the
      // capability probe was gated on, so preflight, probe, and spawn cannot
      // diverge onto different executables.
      localRuntimePlan = createLocalRuntimePlan({
        runner: "codex",
        launch: codexDirectLaunch,
        env: codexSpawnEnv,
        ...(codexLaunchAvailability ? { availability: codexLaunchAvailability } : {}),
      });
    } else if (!hermesDirect) {
      const env = covenWrapperSpawnEnv(harnessSpawnEnv(body.familiarId));
      let launch: CovenLaunchCommand;
      try {
        launch = covenLaunchCommand();
      } catch {
        return rejectAdmission(new Response(
          JSON.stringify({
            ok: false,
            error: COVEN_WINDOWS_NOT_FOUND_DIAGNOSTIC,
            code: RUNTIME_AVAILABILITY_ERROR_CODES.coven_missing,
          }),
          { status: 409, headers: { "content-type": "application/json" } },
        ));
      }
      localRuntimePlan = createLocalRuntimePlan({
        runner: "coven",
        launch,
        env,
        availability:
          binding.harness === "claude"
            ? evaluateCovenBackedRuntimeAvailability({
                runner: "claude",
                covenCommand: launch.command,
                env,
                unresolvedCovenWindowsShim:
                  launch.unresolvedWindowsShim === true,
              })
            : undefined,
        // The Coven-backed check verifies the outer `coven` AND the Claude it
        // resolves, and tags its record with the backed runner. Declare that
        // so the capability gate reads it as a wrapper launch rather than as a
        // plan whose readiness belongs to some other runner — the latter
        // silently skipped every `coven run` probe on a Claude turn, which
        // then surfaced to users as "the saved model cannot be applied".
        ...(binding.harness === "claude"
          ? { availabilityRunner: "claude" as const }
          : {}),
      });
    }
  }
  // A signed-out AGY turn waits 60 seconds for a browser sign-in before it
  // fails, and an old AGY lacks flags this integration needs. Check both with
  // `agy --version` and `agy usage --json` (no model turn) before spawning.
  let agyVersion: string | null = null;
  if (agyDirect && localRuntimePlan?.availability?.state === "ready") {
    const preflight = await agyPreflight({
      launch: { command: localRuntimePlan.command, fixedArgs: localRuntimePlan.fixedArgs },
      env: localRuntimePlan.env,
      cacheKey: body.familiarId,
    });
    agyVersion = preflight.version;
    const message = agyPreflightMessage(preflight);
    if (message) {
      return rejectAdmission(new Response(
        JSON.stringify({
          ok: false,
          code: preflight.state === "signed_out" ? "runtime_signed_out" : "runtime_outdated",
          // The runtime, so Chat can offer its own update or sign-in (#7104).
          harness: "agy",
          error: message,
        }),
        { status: 409, headers: { "content-type": "application/json" } },
      ));
    }
  }
  const openCodeCapabilities = openCodeDirect
    ? await probeReadyLocalRuntimeCapability({
        plan: localRuntimePlan,
        runner: "opencode",
        probe: () => openCodeRunCapabilities(body.familiarId, undefined, localRuntimePlan?.env),
      })
    : null;
  const openCodeCompatibility = openCodeCapabilities
    ? await resolveOpenCodeCompatibility(openCodeCapabilities)
    : null;
  // Native Cave chat can drive Coven harnesses that resolve through
  // `coven run <harness> --stream-json`, including external adapter manifests.
  // Bundled adapters may opt out when they require a bridge instead of the
  // generic local runner.
  const adapter = COMPATIBILITY_ADAPTERS.find((h) => h.id === binding.harness);
  if (adapter && !adapter.chatSupported) {
    return rejectAdmission(new Response(
      JSON.stringify({
        ok: false,
        error: `${adapter.label} is not supported by native Cave chat. Use its bridge integration instead.`,
      }),
      { status: 501, headers: { "content-type": "application/json" } },
    ));
  }
  if (!isTrustedChatHarness(binding.harness)) {
    return rejectAdmission(new Response(
      JSON.stringify({
        ok: false,
        error: `Harness '${binding.harness}' is not trusted for native Cave chat.`,
      }),
      { status: 403, headers: { "content-type": "application/json" } },
    ));
  }
  // Claude's stream envelope is versioned independently of Cave. Resolve a
  // trusted local capability profile before streaming; an unknown client still
  // receives normal chat text, but never silently receives misleading tool
  // bubbles from an unverified envelope shape.
  const claudeRuntime =
    !sshRuntime && binding.harness === "claude"
      ? await resolveInstalledClaudeRuntime()
      : null;
  const claudeCompatibility = claudeRuntime?.compatibility ?? null;
  await ensureAdapterManifestScaffold(binding.harness);
  // Neither the Responses API nor the direct CLI exposes a documented,
  // enforceable equivalent of Cave's read-only sandbox. Reject both transports
  // rather than silently launching Hermes with full local access.
  if ((hermesDirect || hermesApi) && body.permissionMode === "read") {
    return rejectAdmission(new Response(
      JSON.stringify({
        ok: false,
        // The code gives Chat its "Use Build and retry" (#7104).
        code: "read_only_unavailable",
        error: "Hermes does not support Cave's Read-only mode yet. Switch Access to Full access to run it.",
      }),
      { status: 501, headers: { "content-type": "application/json" } },
    ));
  }
  if (sshRuntime && binding.harness === "openclaw") {
    return rejectAdmission(new Response(
      JSON.stringify({
        ok: false,
        error:
          "OpenClaw SSH runtime is not supported yet. Use a local OpenClaw familiar or connect the remote agent through a future OpenClaw node bridge.",
      }),
      { status: 501, headers: { "content-type": "application/json" } },
    ));
  }
  // The saved conversation carries everything resume needs: the cwd it
  // started in (harness session stores are cwd-scoped) and the harness's
  // CURRENT session id (harnesses mint a new id on every resume, so the
  // client-held conversation id quickly stops matching any harness session).
  // Continued turns don't carry projectRoot — resume must run in the
  // directory the conversation started in, not homedir or the familiar
  // workspace, or `--continue <id>` misses (and the transparent retry forks
  // the chat into a fresh session).
  const conversationResumeCwd =
    !sshRuntime && !body.projectRoot && existingConversation?.runtime?.startsWith("local:")
      ? existingConversation.runtime.slice("local:".length).trim() || undefined
      : undefined;
  // Threads opened from Familiar analytics (`/#chat-<id>`) can predate any
  // Cave conversation record — the daemon spawned them, so only IT knows the
  // cwd. Its session record is the trust anchor (see daemonSessionCwd);
  // without this fallback those chats died on the 400 "projectRoot is
  // required" refusal with nowhere to go (cave-yjnr). Conversations that
  // recorded a runtime keep it authoritative (never cross an ssh: runtime
  // onto a local root).
  const resumeCwd =
    conversationResumeCwd ??
    (!sshRuntime && !body.projectRoot && existingConversation?.runtime == null
      ? await daemonSessionCwd(body.sessionId)
      : undefined);
  const freshWorkspaceChat = body.noProject !== true && !body.projectRoot && !body.sessionId && !existingConversation && !sshRuntime && !surfaceOrigin && !taskCard;
  const projects = freshWorkspaceChat ? await projectsIncludingFamiliarWorkspace(body.familiarId) : await loadProjects();
  const projectRootForLaunch = body.projectRoot ?? resumeCwd ?? (freshWorkspaceChat
    ? projects.find(project => project.workspaceFamiliarIds?.includes(body.familiarId))?.root : undefined);
  const resolvedFamiliarWorkspace = !sshRuntime
    ? await resolveFamiliarWorkspace(body.familiarId)
    : undefined;
  // A hidden generation is exempt from the launch gate only for the familiar's
  // OWN workspace. A resume root — the conversation's persisted runtime, or a
  // daemon session's project_root (cave-yjnr) — names a real project and is
  // gated like every other root, because the daemon's session list is global
  // and its rows carry no familiar id to scope it by (cave-o3nq7).
  // Resolve symlinks before the containment test. The spawn below realpaths the
  // root and enforces only "inside $HOME", so a lexical check on the raw string
  // would let a symlink inside the familiar's own workspace — a directory the
  // familiar can write to — resolve into another project with the gate skipped.
  // An unresolvable root yields undefined, which the helper treats as gated.
  const resumeCwdResolved = resumeCwd
    ? await realpath(resumeCwd).catch(() => undefined)
    : undefined;
  // The workspace exemption assumes a workspace directory is not a registered
  // project. A user can register one whose root lives under the familiar's
  // workspace, so ask the registry rather than trusting containment: a resume
  // root that names a registered project — through any spelling, and even when
  // two records make its grant ambiguous — is gated like any other project
  // root (cave-g8fqc, #6210).
  const resumeCwdIsRegisteredProject = resumeCwd
    ? resumeRootIsRegisteredProject({
        projects,
        resumeCwd,
        resolvedCwd: resumeCwdResolved ?? resumeCwd,
      })
    : false;
  const untaggedChat = body.noProject === true && surfaceOrigin === undefined;
  if (untaggedChat && (body.projectRoot != null || sshRuntime || (taskCard?.cwd && taskCard.cwd !== resolvedFamiliarWorkspace) || taskCard?.projectId ||
      !resolvedFamiliarWorkspace || resolvedFamiliarWorkspace === homedir() || overlapsCavePrivateState(resolvedFamiliarWorkspace) ||
      (body.sessionId && (!existingConversation || resumeCwdResolved !== resolvedFamiliarWorkspace)))) {
    return rejectAdmission(Response.json({ ok: false, code: "project_root_required", error: "Use the conversation’s original project or choose a local familiar workspace." }, { status: 400 }));
  }
  const workspaceProject = untaggedChat && resolvedFamiliarWorkspace
    ? exactFamiliarWorkspaceProject(resolvedFamiliarWorkspace, projects) : undefined;
  const projectlessLaunch = untaggedChat && resolvedFamiliarWorkspace && !workspaceProject
    ? { kind: "workspace" as const, root: resolvedFamiliarWorkspace }
    : projectlessGenerationLaunch({
        origin: generationOrigin,
        hasRequestedProjectRoot: Boolean(body.projectRoot || workspaceProject),
        sshRuntime: Boolean(sshRuntime),
        sshHome: homedir(),
        resumeCwd,
        resumeCwdResolved,
        familiarWorkspace: resolvedFamiliarWorkspace,
        resumeCwdIsRegisteredProject,
      });
  // A Board task may be isolated in a worktree below its registered project.
  // The worktree itself is intentionally not a separate project record, so
  // its first native-chat turn must authorize against the card's server-owned
  // project instead of failing as an arbitrary unregistered directory. This
  // narrow exception applies only to the fresh reserved handoff, only when
  // the browser submits the exact CWD persisted on that task card, and only
  // when the symlink-resolved runtime cwd remains inside the task project.
  let authorizedProjectRoot: string;
  let authorizedProjectId: string | null = null;
  try {
    if (projectlessLaunch.kind === "unavailable") {
      throw new ChatProjectLaunchError(
        "project_root_required",
        400,
        "This hidden generation has no safe familiar workspace.",
      );
    }
    if (projectlessLaunch.kind === "workspace") {
      if (untaggedChat) assertUntaggedWorkspace(projectlessLaunch.root, projects);
      authorizedProjectRoot = projectlessLaunch.root;
    } else {
      const authorized = await authorizeChatProjectLaunch(
        {
          validateProjectRoot: validateCaveProjectRoot,
          resolveProjectId: (requestedRoot, resolvedRoot) =>
            taskWorktreeProjectAccessId({
              projects,
              startNewConversation: Boolean(body.startNewConversation),
              hasExistingConversation: Boolean(existingConversation),
              taskProjectId: taskCard?.projectId,
              taskCwd: taskCard?.cwd,
              requestedProjectRoot: requestedRoot,
              resolvedCwd: resolvedRoot,
            }) ??
            chatProjectAccessId({
              projects,
              requestedProjectRoot: requestedRoot,
              resolvedCwd: resolvedRoot,
            }),
          isProjectRegistered: (projectId) =>
            projects.some((project) => project.id === projectId),
          hasProjectAccess: async (requestedFamiliarId, projectId, surface) => {
            try {
              await assertProjectAccess({ familiarId: requestedFamiliarId }, projectId, surface);
              return true;
            } catch (error) {
              if (error instanceof ProjectAccessDeniedError) return false;
              throw error;
            }
          },
          projectRootPin: projectRootPinIn(projects),
        },
        {
          familiarId: body.familiarId,
          projectRoot: workspaceProject?.root ?? projectRootForLaunch,
          surface: "chat",
        },
      );
      authorizedProjectRoot = authorized.root;
      authorizedProjectId = authorized.projectId;
    }
  } catch (error) {
    if (error instanceof ChatProjectLaunchError) {
      return rejectAdmission(new Response(
        JSON.stringify(chatProjectLaunchRefusalBody(error)),
        { status: error.status, headers: { "content-type": "application/json" } },
      ));
    }
    throw error;
  }
  let cwd: string;
  try {
    cwd = sshRuntime
      ? homedir()
      : await resolveLocalRuntimeCwd(authorizedProjectRoot, {
          rootAuthority: "authorized-project",
        });
  } catch (error) {
    if (error instanceof RuntimeScopeError) {
      return rejectAdmission(new Response(
        JSON.stringify({ ok: false, error: error.message, code: error.code }),
        { status: error.status, headers: { "content-type": "application/json" } },
      ));
    }
    throw error;
  }
  const assertProjectFoldersUnchanged = (currentProjects: Awaited<ReturnType<typeof loadProjects>>) => {
    if (sshRuntime) return;
    if (untaggedChat) {
      if (cwd !== authorizedProjectRoot) throw new ChatProjectLaunchError("project_root_moved", 409, "The familiar workspace moved. Retry this chat.");
      if (workspaceProject && (
        cwd !== resolvedFamiliarWorkspace ||
        authorizedProjectId !== workspaceProject.id ||
        exactFamiliarWorkspaceProject(cwd, currentProjects)?.id !== workspaceProject.id
      )) {
        throw new ChatProjectLaunchError("project_root_moved", 409, "The workspace registration changed. Retry this chat.");
      }
      assertUntaggedWorkspace(cwd, currentProjects, workspaceProject?.id);
    }
    if (authorizedProjectId) {
      const primary = currentProjects.find((project) => project.id === authorizedProjectId);
      if (cwd !== authorizedProjectRoot) {
        throw new ChatProjectLaunchError("project_root_moved", 409,
          "The project folder changed while preparing this turn. Confirm its folder in project settings and retry.");
      }
      assertCurrentPinnedLaunchRootIn(currentProjects, authorizedProjectId, cwd, primary?.name);
    }
  };
  try {
    assertProjectFoldersUnchanged(await loadProjects());
  } catch (error) {
    if (error instanceof ChatProjectLaunchError) {
      return rejectAdmission(Response.json(chatProjectLaunchRefusalBody(error), { status: error.status }));
    }
    throw error;
  }
  // Hermes's direct plan cannot be constructed until the spawn cwd is known:
  // a scoped PATH may deliberately contain workspace-relative entries. Keep
  // the resolver's command, env, and cwd intact for help probing and spawn.
  if (hermesDirect && hermesApi === null) {
    const launch = resolveHermesLaunch({
      familiarId: body.familiarId,
      env: hermesSpawnEnvironment!,
      cwd,
    });
    localRuntimePlan = createLocalRuntimePlan({
      runner: "hermes",
      launch: {
        command: launch.state === "ready" ? launch.command : process.platform === "win32" ? "hermes.exe" : "hermes",
        fixedArgs: [],
      },
      env: launch.state === "ready" ? launch.env : hermesSpawnEnvironment!,
      cwd: launch.state === "ready" ? launch.cwd : cwd,
      availability: launch,
    });
  }
  // Connectors use credentials already granted to this familiar's spawn
  // env. Only a local launch has that env; ssh hosts, the Hermes API, and
  // OpenClaw report the connector unavailable rather than pretend it is on.
  // With no GitHub token in that env, the desktop's stored gh login counts
  // (#5845); only `gh auth status` is asked, no token is read or injected.
  const requestedConnectors = parseConnectorIds(body.connectors);
  const workflowBuilder = parseWorkflowBuilderContext(body.workflowBuilder);
  const connectorEnv = !sshRuntime && localRuntimePlan ? localRuntimePlan.env : null;
  const githubStoredLogin =
    connectorEnv !== null &&
    requestedConnectors.includes("github") &&
    !hasGitHubTokenInEnv(connectorEnv)
      ? await hasGhStoredLogin(connectorEnv)
      : false;
  const turnConnectors = prepareTurnConnectors(requestedConnectors, connectorEnv, {
    githubStoredLogin,
  });
  const grokCapabilities = grokDirect
    ? await probeReadyLocalRuntimeCapability({
        plan: localRuntimePlan,
        runner: "grok",
        probe: () => probeGrokRunCapabilities(
          { command: localRuntimePlan!.command, fixedArgs: localRuntimePlan!.fixedArgs },
          localRuntimePlan!.env,
        ),
      })
    : null;
  const grokCompatibility = grokCapabilities
    ? await resolveGrokCompatibility(grokCapabilities)
    : null;
  const hermesModelCapability =
    hermesDirect && hermesApi === null && localRuntimePlan?.runner === "hermes"
      ? await probeReadyLocalRuntimeCapability({
          plan: localRuntimePlan,
          runner: "hermes",
          probe: () => hermesChatSupportsModel({
            command: localRuntimePlan!.command,
            env: localRuntimePlan!.env,
            cwd: localRuntimePlan!.cwd ?? cwd,
          }),
        })
      : null;
  // SSH retains its existing remote routing semantics through the only
  // no-local-plan bypass. Every local Coven probe requires the exact ready
  // Coven plan.
  const probeCovenCapability = <T,>(probe: () => Promise<T>) =>
    probeReadyLocalRuntimeCapability({
      plan: localRuntimePlan,
      runner: "coven",
      probe,
      allowWithoutLocalPlan: Boolean(sshRuntime),
    });
  const probeCovenCapabilityOutcome = <T,>(probe: () => Promise<T>) =>
    probeReadyLocalRuntimeCapabilityOutcome({
      plan: localRuntimePlan,
      runner: "coven",
      probe,
      allowWithoutLocalPlan: Boolean(sshRuntime),
    });
  // The Coven probe decides model forwarding only when no direct transport
  // owns this turn. Running it unconditionally would let an unrelated runtime's
  // turn report a Coven probe failure it never depended on.
  const covenModelProbeDecides =
    !hermesDirect &&
    !openCodeDirect &&
    !copilotStream &&
    !codexDirect &&
    binding.harness !== "grok" &&
    binding.harness !== "agy" &&
    binding.harness !== "openclaw";
  const covenModelForwarding = covenModelProbeDecides
    ? await probeCovenCapabilityOutcome(covenRunModelFlagOutcome)
    : null;
  // Three outcomes, kept apart on purpose: the CLI answered and advertises
  // `--model`; the CLI answered and does not; or we never got an answer. Only
  // the middle one is a statement about the runtime's capabilities. Folding
  // the third into it is what told users their model was unsupported when the
  // probe had simply not run.
  const modelForwardingProbeFailure: { code: string; reason: string } | null =
    covenModelForwarding === null
      ? null
      : covenModelForwarding.ran === false
        ? { code: covenModelForwarding.code, reason: covenModelForwarding.reason }
        : covenModelForwarding.value.ok === false
          ? {
              code: RUNTIME_AVAILABILITY_ERROR_CODES.probe_failed,
              reason: covenModelForwarding.value.reason,
            }
          : null;
  const covenModelForwardingSupported =
    covenModelForwarding !== null &&
    covenModelForwarding.ran === true &&
    covenModelForwarding.value.ok === true &&
    covenModelForwarding.value.matched === true;
  const modelForwardingEnabled =
    hermesDirect
      ? hermesApi !== null || (hermesModelCapability ?? false)
      : openCodeDirect
        ? openCodeCompatibility?.capabilities.model ?? false
        : copilotStream
          ? true
          : codexDirect
            ? codexDirectCapabilities?.model === true
            : binding.harness === "grok" || binding.harness === "agy" || covenModelForwardingSupported;
  const explicitModelSelection = body.modelOverride !== undefined && body.modelOverride !== "";
  if (explicitModelSelection && requestedModel && runtimeModelProviderMismatch(binding.harness, requestedModel)) {
    // A fresh pick from another provider is refused with the same specific
    // copy as a saved one: the runtime would launch and the provider would
    // reject the model seconds later as an opaque exit-1 process failure.
    return rejectAdmission(new Response(
      JSON.stringify({
        ok: false,
        code: "model_runtime_mismatch",
        harness: binding.harness,
        error: modelRuntimeMismatchMessage({ harness: binding.harness, desiredModel: requestedModel }),
        requestedModel,
        modelApplicationState: "rejected",
        modelApplicationReason: "The selected runtime cannot run a model from this provider.",
      }),
      { status: 400, headers: { "content-type": "application/json" } },
    ));
  }
  if (explicitModelSelection && (!requestedModel || !isModelAllowedByRuntime(binding.harness, requestedModel))) {
    return rejectAdmission(new Response(
      JSON.stringify({
        ok: false,
        code: "unsupported_model_override",
        harness: binding.harness,
        error: "The selected model is not allowed by this runtime.",
        requestedModel,
        modelApplicationState: "rejected",
        modelApplicationReason: "The selected runtime does not allow this model id.",
      }),
      { status: 400, headers: { "content-type": "application/json" } },
    ));
  }
  if (explicitModelSelection && !modelForwardingEnabled) {
    if (modelForwardingProbeFailure) {
      return rejectAdmission(new Response(
        JSON.stringify({
          ok: false,
          code: "model_forwarding_probe_failed",
          error: "Could not check whether this runtime accepts a model override, so the turn was not run.",
          requestedModel,
          modelApplicationState: "rejected",
          modelApplicationReason: modelForwardingProbeFailure.reason,
          probeFailureCode: modelForwardingProbeFailure.code,
        }),
        { status: 400, headers: { "content-type": "application/json" } },
      ));
    }
    return rejectAdmission(new Response(
      JSON.stringify({
        ok: false,
        code: "unsupported_model_override",
        harness: binding.harness,
        error: "The selected runtime cannot accept a model override.",
        requestedModel,
        modelApplicationState: "rejected",
        modelApplicationReason: "Model forwarding is unavailable for this runtime binding.",
      }),
      { status: 400, headers: { "content-type": "application/json" } },
    ));
  }
  const permissionForwardingEnabled =
    !openCodeDirect &&
    binding.harness !== "openclaw" &&
    binding.harness !== "grok" &&
    binding.harness !== "agy" &&
    binding.harness !== "hermes" &&
    ((await probeCovenCapability(covenRunSupportsPermission)) ?? false);
  if (unrestricted && agyDirect && (!localRuntimePlan || !await agySupportsUnrestricted(
    { command: localRuntimePlan.command, fixedArgs: localRuntimePlan.fixedArgs }, localRuntimePlan.env,
  ))) {
    return rejectAdmission(Response.json({ ok: false, code: "unrestricted_unavailable",
      error: "This version of the Antigravity CLI has no unrestricted mode. Update it, or return to Build." }, { status: 409 }));
  }
  if (unrestricted && !(agyDirect || grokDirect || openCodeDirect || (hermesDirect && !hermesApi) ||
      copilotStream?.sandboxFullArgs.includes("--allow-all") ||
      (codexDirect && codexDirectCapabilities?.unrestricted) ||
      (permissionForwardingEnabled && (binding.harness === "claude" || (binding.harness === "codex" && !codexDirect))))) {
    return rejectAdmission(Response.json({ ok: false, code: "unrestricted_unavailable",
      error: "Cave can’t confirm that this runtime has an unrestricted mode. Update it, or return to Build." }, { status: 409 }));
  }
  // Honor the requested access level. Unsupported Full access is refused at
  // launch admission; never turn a Build request into Claude's native plan mode.
  const directReadOnlyEnforcement =
    !sshRuntime &&
    (Boolean(copilotStream) || grokDirect || agyDirect || (codexDirect && codexDirectCapabilities?.sandbox === true));
  // Read-only is a security boundary, not a best-effort preference. Refuse the
  // turn unless the selected direct transport enforces it itself or the local
  // Coven transport can forward its native read-only flag. In particular, an
  // absent/failed capability probe must never downgrade a read-only request to
  // an unrestricted generic run, and the SSH builder cannot forward the flag.
  if (
    body.permissionMode === "read" &&
    (!directReadOnlyEnforcement && (!permissionForwardingEnabled || Boolean(sshRuntime)))
  ) {
    return rejectAdmission(new Response(
      JSON.stringify({
        ok: false,
        code: "read_only_unavailable",
        error:
          "This runtime cannot enforce Cave's Read-only mode. Switch Access to Full access or update the runtime before running it.",
      }),
      { status: 501, headers: { "content-type": "application/json" } },
    ));
  }
  const addDirForwardingEnabled =
    !openCodeDirect &&
    binding.harness !== "openclaw" &&
    binding.harness !== "grok" &&
    binding.harness !== "agy" &&
    binding.harness !== "hermes" &&
    ((await probeCovenCapability(covenRunSupportsAddDir)) ?? false);
  // Where Claude Code lists no levels, Thinking rides `coven run --speed`, which
  // the daemon maps onto Claude's `--effort`. Gate it on the CLI advertising it,
  // exactly like --permission and --add-dir; the SSH builder cannot forward
  // it, and no other harness launches through this argv with a verified
  // mapping. The model-state route offers the control on the same probe.
  const speedForwardingEnabled =
    !sshRuntime &&
    binding.harness === "claude" &&
    ((await probeCovenCapability(covenRunSupportsSpeed)) ?? false);
  // Claude's Fast speed, gated the same way on `coven run --fast-mode`.
  const fastModeForwardingEnabled =
    !sshRuntime &&
    binding.harness === "claude" &&
    ((await probeCovenCapability(covenRunSupportsFastMode)) ?? false);
  // The Thinking control for Codex and Copilot rides their direct transports
  // (`codex exec -c model_reasoning_effort=…`, `copilot --reasoning-effort`),
  // so it is forwardable exactly when that transport was selected above with
  // the flag in its probed contract (#5905). The model-state route asks the
  // same routing helpers, so the chips it offers match what lands here.
  // Reasoning effort is a cloud Codex control; a local model never receives it.
  const codexReasoningForwardingEnabled =
    codexDirect && !isLocalCodexHarness(binding.harness) &&
    codexReasoningForwardable(codexDirectCapabilities, Boolean(codexResumeTarget));
  const copilotReasoningForwardingEnabled =
    Boolean(copilotStream) && copilotSupportsReasoningEffort(copilotCapability?.version ?? null);
  // Claude's Thinking level rides CLAUDE_CODE_EFFORT_LEVEL on the local
  // `coven run` launch, which passes its environment through to Claude Code.
  // The SSH builder starts a remote process with its own environment.
  const claudeEffortForwardingEnabled =
    !sshRuntime && binding.harness === "claude" && localRuntimePlan?.runner === "coven";
  const forwardableControlParameters = new Set<string>([
    ...(claudeEffortForwardingEnabled ? [CLAUDE_EFFORT_CONTROL_PARAMETER] : []),
    ...(speedForwardingEnabled ? [COVEN_SPEED_CONTROL_PARAMETER] : []),
    ...(fastModeForwardingEnabled ? [CLAUDE_FAST_MODE_CONTROL_PARAMETER] : []),
    ...(codexReasoningForwardingEnabled ? [CODEX_REASONING_CONTROL_PARAMETER, CODEX_SPEED_CONTROL_PARAMETER] : []),
    ...(copilotReasoningForwardingEnabled ? [COPILOT_REASONING_CONTROL_PARAMETER] : []),
    ...(agyDirect ? [AGY_EFFORT_CONTROL_PARAMETER] : []),
  ]);
  const modelResolution = { body, config, binding, existingConversation, modelForwardingEnabled };
  let resolvedModel = resolveSendModelMetadata(modelResolution);
  // A saved model this runtime can't run is replaced by the runtime's listed
  // default, by name, so the turn runs the model the message box shows (#7192).
  if (resolvedModel.modelState.replacedModel && !resolvedModel.desiredModel && body.modelOverride == null && !sshRuntime) {
    resolvedModel = resolveSendModelMetadata({
      ...modelResolution,
      runtimeDefaultModel: await listedRuntimeDefaultModel(binding.harness, body.familiarId),
    });
  }
  const { desiredModel, modelState } = resolvedModel;
  const inferenceLaunch = resolveInferenceLaunchPlan({
    routes: config.inferenceRoutes,
    binding,
    requestedModel: cleanModelId(desiredModel),
    existingConversation,
  });
  if (!inferenceLaunch.ok) {
    return rejectAdmission(NextResponse.json({
      ok: false,
      code: "inference_route_unavailable",
      error: inferenceLaunch.message,
    }, { status: 400 }));
  }
  const inferencePlan = inferenceLaunch.plan;
  const chatKeyRoute = inferencePlan.route.id === `chat-key:${binding.harness}`;
  const wrappedCodexKey = chatKeyRoute && process.platform === "darwin" && !sshRuntime
    && codexRouting.mode === "fallback" && codexRouting.diagnosticCode === "unsupported-version"
    && codexRouting.report?.version === "0.177.0" && codexLaunchAvailability?.state === "ready"
    && localRuntimePlan?.runner === "coven" && !!codexDirectLaunch
    && inferencePlan.route.supportTier === "native-byok" && inferencePlan.route.harness === "codex"
    && inferencePlan.route.credentialRef === "vault:OPENAI_API_KEY";
  const directCodexKey = chatKeyRoute && inferencePlan.route.supportTier === "native-byok"
    && inferencePlan.route.harness === "codex"
    && inferencePlan.route.credentialRef === "vault:OPENAI_API_KEY"
    && !sshRuntime && codexDirect && localRuntimePlan?.runner === "codex";
  const localCodexKey = directCodexKey || wrappedCodexKey;
  const localClaudeKey = chatKeyRoute && inferencePlan.route.supportTier === "native-byok"
    && inferencePlan.route.harness === "claude"
    && inferencePlan.route.credentialRef === "vault:ANTHROPIC_API_KEY"
    && !sshRuntime && localRuntimePlan?.runner === "coven";
  if (inferencePlan.route.supportTier === "native-byok" && !localCodexKey && !localClaudeKey) {
    return rejectAdmission(NextResponse.json({
      ok: false,
      code: "inference_route_unavailable",
      error: inferencePlan.route.harness === "codex"
        ? "The selected OpenAI key requires a local Codex CLI with direct Chat support. Choose a supported runtime or change the authentication mode."
        : "The selected Anthropic key requires a local Claude Code runtime. Choose a supported runtime or change the authentication mode.",
    }, { status: 409 }));
  }
  if (!inferencePlan.route.id.startsWith("native:") && !localCodexKey && !localClaudeKey) {
    return rejectAdmission(NextResponse.json({
      ok: false,
      code: "inference_route_not_implemented",
      error: "This inference route is configured but its harness adapter is not available yet.",
    }, { status: 501 }));
  }
  const savedModelRejection = savedModelSelectionRejection({
    desiredModel,
    modelState,
    harness: binding.harness,
    modelForwardingEnabled,
  });
  // Codex local mode (#6049): the server, the model and its tool support are
  // checked before anything spawns. A session that cannot run locally stops
  // here with what to do; it never falls back to cloud Codex. Both transports
  // pin the local provider: `-c` overrides on the direct one, Cave's
  // scaffolded adapter manifest on `coven run`.
  let localCodexConfigArgs: string[] | undefined;
  if (isLocalCodexHarness(binding.harness)) {
    const info = localCodexBackendInfo(binding.harness)!;
    if (sshRuntime) {
      return rejectAdmission(NextResponse.json({
        ok: false,
        code: "local_codex_remote_host" satisfies LocalCodexRefusalCode,
        error: `${info.label} runs on this computer with its own ${info.product} server. Switch the host to this computer to use it.`,
      }, { status: 409 }));
    }
    const preflight = await preflightLocalCodex(binding.harness, cleanModelId(desiredModel));
    if (preflight && !preflight.ok) {
      return rejectAdmission(NextResponse.json({
        ok: false,
        code: preflight.code,
        error: preflight.message,
        desiredModel,
        modelApplicationState: "rejected",
        modelApplicationReason: preflight.message,
      }, { status: 409 }));
    }
    // Off the direct transport the turn runs `coven run <harness>` with
    // Cave's scaffolded manifest; a custom endpoint reaches Codex through
    // the spawn environment. Continuity there is by replay: Coven cannot
    // capture an external Codex adapter's thread id for a native resume.
    if (preflight?.ok) {
      localCodexConfigArgs = preflight.configArgs;
      if (localRuntimePlan) applyLocalCodexSpawnEnv(localRuntimePlan.env, preflight, codexDirect ? "direct" : "coven");
    }
  }
  if (savedModelRejection === "provider-mismatch") {
    // Refused before any process starts: forwarding this id would launch the
    // runtime and have the provider reject it seconds later, which used to
    // surface only as an opaque exit-1 "process failure".
    return rejectAdmission(NextResponse.json({
      ok: false,
      code: "model_runtime_mismatch",
      harness: binding.harness,
      error: modelRuntimeMismatchMessage({ harness: binding.harness, desiredModel }),
      desiredModel,
      modelApplicationState: "rejected",
      modelApplicationReason: "The selected runtime cannot run a model from this provider.",
    }, { status: 400 }));
  }
  if (savedModelRejection === "unsupported") {
    return rejectAdmission(NextResponse.json({
      ok: false,
      code: "unsupported_saved_model",
      harness: binding.harness,
      error: "The saved model selection is not allowed by this runtime.",
      desiredModel,
      modelApplicationState: "rejected",
      modelApplicationReason: "The selected runtime does not allow this model id.",
    }, { status: 400 }));
  }
  if (savedModelRejection === "forwarding") {
    // A probe that never ran, or that failed to run, is not evidence about the
    // saved model. Say what actually went wrong instead of blaming the model —
    // "unsupported model" sends people editing a setting that was never the
    // problem.
    if (modelForwardingProbeFailure) {
      return rejectAdmission(NextResponse.json({
        ok: false,
        code: "model_forwarding_probe_failed",
        error: "Could not check whether this runtime accepts the saved model, so the turn was not run.",
        desiredModel,
        modelApplicationState: "rejected",
        modelApplicationReason: modelForwardingProbeFailure.reason,
        probeFailureCode: modelForwardingProbeFailure.code,
      }, { status: 400 }));
    }
    return rejectAdmission(NextResponse.json({
      ok: false,
      code: "unsupported_saved_model",
      harness: binding.harness,
      error: "The saved model selection cannot be applied by this runtime.",
      desiredModel,
      modelApplicationState: "rejected",
      modelApplicationReason: "Model forwarding is unavailable for this runtime binding.",
    }, { status: 400 }));
  }
  // Opus 5 is the one selection whose launch value is an alias: it is forwarded
  // as `anthropic/opus` and the echo is mapped back to the Cave id. That is
  // only truthful while the probe that gated the picker still holds, and a
  // selection persisted to a conversation or familiar default outlives it. Ask
  // again here rather than reporting a model this install can no longer route.
  // `unknown` proceeds unchanged — a probe that could not run is not evidence
  // about the model, the same reasoning the forwarding probe applies above.
  if (needsClaudeOpus5Routability({ harness: binding.harness, desiredModel })) {
    const routability = await claudeOpus5Routability(body.familiarId);
    if (routability === "unavailable") {
      return rejectAdmission(NextResponse.json({
        ok: false,
        code: "unroutable_opus5_selection",
        harness: binding.harness,
        error: "This Claude Code install can no longer route Claude Opus 5, so the turn was not run.",
        desiredModel,
        modelApplicationState: "rejected",
        modelApplicationReason:
          "Claude Opus 5 is selected, but this install no longer resolves the Opus alias to it. Pick another model or restore the Claude Code version and provider configuration that offered it.",
      }, { status: 400 }));
    }
  }
  const grokForwardModel = grokShouldUseCliDefault({
    modelSource: modelState.source,
    globalDefaultModel: config.defaults.model,
  }) ? null : cleanModelId(desiredModel);
  const grokLaunchModel = grokDirect
    ? runtimeModelIdForLaunch("grok", grokForwardModel)
    : null;
  // An AGY familiar never inherits Cave's global default model: it names
  // another provider's model, which AGY would reject. A selected AGY model is
  // launched as its family plus `--effort` (Val's decision on #6850): AGY
  // rejects a suffixed id with a different effort.
  const agySelectedModel = agyDirect && modelState.source !== "global-default"
    ? cleanModelId(desiredModel)?.replace(/^google\//i, "") || null
    : null;
  const agyModelLaunch = agySelectedModel ? splitAgyModelEffort(agySelectedModel) : null;
  // The effort choices are the selected family's own (#6851). A turn uses
  // the last good list and runs `agy models` only when there has never been
  // one; with no list there is no effort control.
  const agyInventoryModels = agySelectedModel
    ? (await listAgyModelInventory(body.familiarId, { staleOk: true }).catch(() => null))?.models
    : undefined;
  // Claude Code, Codex and Copilot report each model's own reasoning levels.
  // A turn validates against the list the composer was offered (the model
  // state route records it); only a turn that asks for a level before any list
  // exists runs discovery here, and a failure leaves the fixed fallbacks.
  const effortReportingHarness = !sshRuntime &&
    (binding.harness === "claude" || binding.harness === "codex" || binding.harness === "copilot");
  const requestsReasoningLevel = Boolean(
    typeof body.reasoningEffort === "string" ||
    (body.modelControls && typeof body.modelControls === "object" &&
      ("reasoning" in body.modelControls || "performance" in body.modelControls)),
  );
  const effortInventoryModels = effortReportingHarness
    ? lastReportedRuntimeModels(binding.harness, body.familiarId) ??
      (requestsReasoningLevel
        ? (await listRuntimeModelInventory(binding.harness, body.familiarId).catch(() => null))?.models
        : undefined)
    : undefined;
  // Controls are negotiated after model resolution and before any prompt or
  // argv is built. A native Hermes control is available only for its verified
  // Responses API transport; the CLI path must fail closed rather than quietly
  // turning a provider setting into prompt prose.
  const controlCapabilities = withForwardableRuntimeCliControls(
    modelControlCapabilities(binding.harness, desiredModel, { models: agyInventoryModels ?? effortInventoryModels })
      .filter((capability) => capability.delivery !== "native-provider" || (hermesDirect && hermesApi !== null)),
    forwardableControlParameters,
  );
  const controlValidation = validateModelControlValues(
    controlCapabilities,
    modelControlInputWithLegacy(
      controlCapabilities,
      {
        reasoningEffort: body.reasoningEffort,
        responseSpeed: body.responseSpeed,
      },
      body.modelControls,
    ),
  );
  if (controlValidation.rejected.length > 0) {
    return rejectAdmission(NextResponse.json({
      ok: false,
      code: "model_control_unsupported",
      error: `The selected model cannot apply: ${controlValidation.rejected.join(", ")}.`,
      rejectedControlFamilies: controlValidation.rejected,
    }, { status: 400 }));
  }
  body.modelControls = controlValidation.values;
  const forwardSpeed = speedForwardingEnabled && controlCapabilities.some(
    (capability) => capability.parameter === COVEN_SPEED_CONTROL_PARAMETER,
  ) ? covenSpeedForLevel(controlValidation.values.reasoning) : null;
  // Only an explicit, validated pick turns fast mode on: it costs more.
  const forwardFastMode = controlValidation.values.performance !== undefined && controlCapabilities.some(
    (capability) => capability.parameter === CLAUDE_FAST_MODE_CONTROL_PARAMETER,
  );
  // Standard is sent by name wherever the model has another speed. Left out,
  // Codex uses its own default for the model, which can be a faster one, or
  // keeps the last turn's speed in a warm worker (#7104).
  const forwardCodexSpeed = controlCapabilities.some(
    (capability) => capability.parameter === CODEX_SPEED_CONTROL_PARAMETER,
  ) ? controlValidation.values.performance ?? CODEX_STANDARD_SPEED : null;
  const forwardReasoning =
    codexReasoningForwardingEnabled || copilotReasoningForwardingEnabled
      ? controlValidation.values.reasoning ?? null
      : null;
  const forwardClaudeEffort = controlCapabilities.some(
    (capability) => capability.parameter === CLAUDE_EFFORT_CONTROL_PARAMETER,
  ) ? controlValidation.values.reasoning ?? null : null;
  // Set on the launch environment only for an explicit, validated pick; Auto
  // leaves Claude Code on its own setting (including one the person exported).
  if (forwardClaudeEffort && claudeEffortForwardingEnabled && localRuntimePlan) {
    localRuntimePlan.env[CLAUDE_EFFORT_CONTROL_PARAMETER] = forwardClaudeEffort;
  }
  const promptModelControls = promptOnlyModelControls(controlCapabilities, controlValidation.values);
  const appliedModelControlValues = appliedModelControls(controlCapabilities, controlValidation.values);
  const hermesReasoningEffort = controlCapabilities.some(
    (capability) => capability.parameter === "reasoning.effort",
  ) ? controlValidation.values.reasoning : undefined;
  const hermesVerbosity = controlCapabilities.some(
    (capability) => capability.parameter === "text.verbosity",
  ) ? controlValidation.values.verbosity : undefined;
  // listAccessibleProjects (not just filterProjectsForFamiliar) so the
  // per-root read/write level survives into the runtime-scope preamble
  // below instead of collapsing to "has any access".
  const accessibleProjects = sshRuntime
    ? []
    : await listAccessibleProjects(projects, body.familiarId);
  const usableProjectRoots = new Set(
    await filterUsableLocalDirectories(
      accessibleProjects.map((entry) => entry.project.root),
    ),
  );
  const effectiveAccessibleProjects = accessibleProjects.flatMap((entry) => {
    if (!usableProjectRoots.has(entry.project.root.trim())) return [];
    const pin = pinnedProjectRoot(entry.project);
    return pin ? [{ ...entry, project: { ...entry.project, root: pin } }] : [];
  });
  const omittedGrantCount = accessibleProjects.length - effectiveAccessibleProjects.length;
  // What a refused action fell in, and this familiar's access there (#7104).
  const refusalContext = (runtime: { runsCommands: boolean } = { runsCommands: true }): RefusalContext => ({
    permissionMode: body.permissionMode === "read" ? "read" : "full",
    runsCommands: runtime.runsCommands,
    cwd,
    covenRoot: covenHome(),
    projects: projects.map((project) => ({
      id: project.id,
      name: project.name,
      root: project.root,
      access: accessibleProjects.find((entry) => entry.project.id === project.id)?.access ?? null,
      // Grants refuse Write here, so a refusal never offers it (#7104).
      privateState: overlapsCavePrivateState(project.root),
    })),
  });
  const assertLaunchFoldersUnchanged = async () => {
    // A Group Chat reply re-checks its room grants at the spawn boundary (#6700):
    // access lost or narrowed to Read since the claim refuses this start.
    if (groupLaunch) {
      const refusal = await revalidateGroupReplyLaunch(groupLaunch.roomId, groupLaunch.runId, body.familiarId, {
        projectRoot: groupLaunch.projectRoot,
        permissionMode: body.permissionMode === "read" ? "read" : groupLaunch.permissionMode,
      });
      if (refusal) throw new ChatProjectLaunchError("project_access_denied", 403, refusal);
    }
    if (sshRuntime) return;
    const currentProjects = await loadProjects();
    assertProjectFoldersUnchanged(currentProjects);
    for (const entry of effectiveAccessibleProjects) {
      assertCurrentPinnedLaunchRootIn(
        currentProjects,
        entry.project.id,
        entry.project.root,
        entry.project.name,
      );
    }
  };
  const grantedProjectRoots = effectiveAccessibleProjects.map((entry) => entry.project.root.trim());
  const grantedProjectRootAccess: Record<string, ProjectAccessLevel> = Object.fromEntries(
    effectiveAccessibleProjects.map((entry) => [entry.project.root.trim(), entry.access]),
  );
  // A read-only project grant bounds Build on every local harness, not only
  // Claude's scoped write (#6445). Codex, OpenCode, Hermes and the others run
  // Build inside their own sandbox, which can be writable, so the grant is
  // admitted here before any launch. Cave narrows a harness sandbox this way
  // but never widens one (#3297, #6096). SSH runtimes have no local grants.

  // Canonical pins can collapse alias registrations onto one root. Preserve
  // #6216's most-permissive merge; a later read grant cannot erase a write grant.
  for (const entry of effectiveAccessibleProjects) {
    if (entry.access === "write") grantedProjectRootAccess[entry.project.root.trim()] = "write";
  }
  const primaryProjectAccess = authorizedProjectId
    ? accessibleProjects.find((entry) => entry.project.id === authorizedProjectId)?.access
    : undefined;
  // The project was authorized above from an earlier read of the grants.
  // Projects can revoke it in between, so a project with no grant in this
  // snapshot is refused the way authorization refuses it: nothing launches
  // in a project the familiar can no longer open, in any mode.
  if (!sshRuntime && authorizedProjectId && !primaryProjectAccess) {
    return rejectAdmission(Response.json({ ok: false, code: "project_access_denied",
      error: PROJECT_ACCESS_REVOKED_MESSAGE }, { status: 403 }));
  }
  if (!sshRuntime && body.permissionMode !== "read" && primaryProjectAccess === "read") {
    return rejectAdmission(Response.json({ ok: false, code: "project_write_access_required",
      error: PROJECT_WRITE_ACCESS_REQUIRED_MESSAGE }, { status: 403 }));

  }

  return {
    ok: true as const,
    body,
    attachments,
    promptText,
    requestedModel,
    existingConversation,
    generationOrigin,
    metaRun,
    flowDiscussionStartsFresh,
    persistedAttachments,
    config,
    binding,
    runtimeHandoff,
    taskCard,
    ownsFirstExchangeTitle,
    sshRuntime,
    hermesDirect,
    openCodeDirect,
    grokDirect,
    agyDirect,
    copilotDirect,
    copilotPluginDirs,
    hermesApi,
    copilotCapability,
    copilotStream,
    codexDirectLaunch,
    codexLaunchAvailability,
    codexRouting,
    codexDirect,
    codexSchema,
    codexDirectCapabilities,
    localRuntimePlan,
    agyVersion,
    openCodeCapabilities,
    openCodeCompatibility,
    claudeRuntime,
    claudeCompatibility,
    projects,
    resolvedFamiliarWorkspace,
    untaggedChat,
    projectlessLaunch,
    authorizedProjectId,
    cwd,
    workflowBuilder,
    turnConnectors,
    grokCapabilities,
    grokCompatibility,
    probeCovenCapability,
    modelForwardingEnabled,
    permissionForwardingEnabled,
    addDirForwardingEnabled,
    desiredModel,
    modelState,
    inferencePlan,
    wrappedCodexKey,
    directCodexKey,
    localCodexKey,
    localClaudeKey,
    localCodexConfigArgs,
    grokForwardModel,
    grokLaunchModel,
    agySelectedModel,
    agyModelLaunch,
    controlValidation,
    forwardSpeed,
    forwardFastMode,
    forwardCodexSpeed,
    forwardReasoning,
    promptModelControls,
    appliedModelControlValues,
    hermesReasoningEffort,
    hermesVerbosity,
    effectiveAccessibleProjects,
    omittedGrantCount,
    refusalContext,
    assertLaunchFoldersUnchanged,
    grantedProjectRoots,
    grantedProjectRootAccess,
    primaryProjectAccess,
  };
}

export type ChatSendAdmittedContext = Extract<
  Awaited<ReturnType<typeof prepareChatSendAdmission>>,
  { ok: true }
>;
