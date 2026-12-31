import { NextResponse } from "next/server";
import { bindingFor, loadConfig, loadState, saveConfig } from "@/lib/cave-config";
import {
  isSafeConversationSessionId,
  loadConversation,
  saveConversation,
  withConversationLock,
} from "@/lib/cave-conversations";
import { cleanModelId, resolveChatModelState } from "@/lib/chat-model-state";
import { canonicalHarnessId } from "@/lib/harness-adapters";
import { rejectNonLocalRequest } from "@/lib/server/api-security";
import { listRuntimeModelInventory } from "@/lib/server/runtime-model-options";
import {
  CLAUDE_EFFORT_CONTROL_PARAMETER,
  CLAUDE_FAST_MODE_CONTROL_PARAMETER,
  CODEX_REASONING_CONTROL_PARAMETER,
  COPILOT_REASONING_CONTROL_PARAMETER,
  AGY_EFFORT_CONTROL_PARAMETER,
  COVEN_SPEED_CONTROL_PARAMETER,
  CODEX_SPEED_CONTROL_PARAMETER,
  modelControlCapabilities,
  withForwardableRuntimeCliControls,
} from "@/lib/model-control-capabilities";
import { covenRunSupportsFastMode, covenRunSupportsPermission, covenRunSupportsSpeed, covenRunSupportsWriteScope } from "@/app/api/chat/send/chat-send-capabilities";
import { chatSpeedFrom, isSpeedControl } from "@/lib/chat-speed";
import { chatBuildAccessFor } from "@/lib/chat-access-escape";
import {
  NO_DIRECT_REASONING,
  directTransportReasoningGates,
} from "@/lib/server/direct-transport-reasoning-gates";
import { isModelAllowedByRuntime } from "@/lib/runtime-models";
import { harnessSpawnEnv, warmHarnessSpawnPath } from "@/lib/harness-spawn-env";
import { hermesApiConfig } from "@/lib/hermes-responses-stream";
import { isSshRuntime } from "@/lib/familiar-runtime";
import { isValidFamiliarId } from "@/lib/server/familiar-id";
import { isTrustedChatHarness } from "@/lib/harness-adapters";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type ModelStatePatchBody = {
  familiarId?: unknown;
  sessionId?: unknown;
  model?: unknown;
  scope?: unknown;
  runtime?: unknown;
};

function jsonError(error: string, status: number) {
  return NextResponse.json({ ok: false, error }, { status });
}

function cleanText(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed ? trimmed : null;
}

function runtimeForBinding(binding: ReturnType<typeof bindingFor>): string | null {
  if (binding.runtime?.kind === "ssh") {
    return `ssh:${binding.runtime.host}:${binding.runtime.cwd}`;
  }
  if (binding.runtime?.kind === "local") return "local";
  return null;
}

function modelBindingScope(
  binding: ReturnType<typeof bindingFor>,
  runtime: string | null,
): string {
  const harness = canonicalHarnessId(binding.harness);
  const hermesScope = harness === "hermes"
    ? binding.hasInvalidHermesProfileBinding
      ? "invalid-profile"
      : binding.hermesProfile
        ? `profile:${binding.hermesProfile.id}`
        : "bare"
    : "default";
  // This is a non-secret presentation identity: it intentionally excludes
  // credentials and profile home paths while still changing across local,
  // SSH, and Hermes profile bindings.
  return JSON.stringify([
    harness,
    runtimeForBinding(binding),
    runtime,
    hermesScope,
  ]);
}

function lastResponseModel(
  conversation: Awaited<ReturnType<typeof loadConversation>>,
): string | null {
  for (const turn of [...(conversation?.turns ?? [])].reverse()) {
    const model = cleanModelId(turn.responseMetadata?.model);
    if (model) return model;
  }
  return null;
}

async function currentState(
  familiarId: string,
  sessionId?: string | null,
  nextMessageModel?: string | null,
  runtimeDefaultModel?: string | null,
) {
  const config = await loadConfig();
  const binding = bindingFor(config, familiarId);
  const conversation = sessionId ? await loadConversation(sessionId) : null;
  const conversationHarness = conversation?.pendingRuntimeHandoff?.toHarness ?? conversation?.harness;
  const resolvedConversationHarness = conversationHarness
    ? canonicalHarnessId(conversationHarness)
    : null;
  return resolveChatModelState({
    familiarId,
    // Chat/send treats a persisted conversation harness as the execution
    // contract. Model state must resolve against the same harness or a
    // familiar rebind can render Hermes controls while the next turn still
    // launches the old Claude conversation (and vice versa).
    harness: resolvedConversationHarness ?? canonicalHarnessId(binding.harness),
    runtime: conversation?.runtime ?? runtimeForBinding(binding),
    globalDefaultModel: config.defaults.model,
    familiarModel: config.familiars[familiarId]?.model ?? null,
    sessionModel: conversation?.modelIntent?.model,
    nextMessageModel,
    runtimeDefaultModel,
    lastResponseModel: lastResponseModel(conversation),
  });
}

export async function GET(req: Request) {
  const url = new URL(req.url);
  // Model inventory builds spawn environments synchronously; join the server's
  // PATH warm-up off the event loop first, or a chat open that lands before it
  // finishes runs the login shell on the loop (3.1 s measured, #5621).
  await warmHarnessSpawnPath();
  const familiarId = cleanText(url.searchParams.get("familiarId"));
  const sessionId = cleanText(url.searchParams.get("sessionId"));
  const rawPreviewModel = url.searchParams.get("model");
  // A model preview is intentionally read-only. Clients use it after staging
  // a pre-first-send selection so the response controls are resolved for that
  // pending model rather than for the familiar/session model that was visible
  // before the selection.
  const previewModel = rawPreviewModel === null
    ? undefined
    : rawPreviewModel === ""
      ? ""
      : cleanModelId(rawPreviewModel);
  if (!familiarId) return jsonError("familiarId is required", 400);
  if (!isValidFamiliarId(familiarId)) return jsonError("invalid familiar id", 400);
  if (sessionId && !isSafeConversationSessionId(sessionId)) {
    return jsonError("invalid session id", 400);
  }
  if (rawPreviewModel !== null && previewModel === null) {
    return jsonError("invalid model", 400);
  }

  const conversation = sessionId ? await loadConversation(sessionId) : null;
  if (conversation && conversation.familiarId !== familiarId) {
    return jsonError("not found", 404);
  }

  let state = await currentState(familiarId, sessionId, previewModel);
  const config = await loadConfig();
  const binding = bindingFor(config, familiarId);
  // Also hand back the pickable model menu for this chat's runtime so non-web
  // clients (the iOS app) don't have to mirror runtime capability rules.
  // `allowCustom` means a free-typed id is valid.
  // OpenCode and bare Hermes inventories are derived from local authenticated
  // providers. Keep those discovery calls local-only without denying this
  // aggregate state endpoint to iOS, which still needs the selected model and
  // may free-type a model id.
  const localInventoryRequest = rejectNonLocalRequest(req) === null;
  const canReadOpenCodeInventory =
    state.harness === "opencode" && localInventoryRequest;
  const bareLocalHermes =
    state.harness === "hermes" &&
    canonicalHarnessId(binding.harness) === "hermes" &&
    !binding.hermesProfile &&
    !binding.hasInvalidHermesProfileBinding &&
    !isSshRuntime(binding.runtime) &&
    !state.runtime?.startsWith("ssh:");
  const canReadHermesInventory = bareLocalHermes && localInventoryRequest;
  // Claude and Codex discovery only opens the CLI's control protocol: no
  // thread, prompt, or tool runs, and results are capped and cached.
  // Authenticated remote callers can read the same catalog. Conversations
  // retain their own harness after rebind; discovery follows that harness.
  const canReadCliInventory =
    !isSshRuntime(binding.runtime) && !state.runtime?.startsWith("ssh:");
  const inventory = await listRuntimeModelInventory(
    state.harness,
    familiarId,
    {
      allowCliInventory: canReadCliInventory,
      inventoryRestriction: !canReadCliInventory ? "remote-runtime"
        : (state.harness === "hermes" || state.harness === "opencode") && !localInventoryRequest ? "local-only"
        : state.harness === "hermes" && !bareLocalHermes ? "profile-managed"
        : undefined,
      allowOpenCodeInventory: canReadOpenCodeInventory,
      allowHermesInventory: canReadHermesInventory,
    },
  );
  // Name the model standing in for one this runtime can't run, so the message
  // box shows what the send route will use (#7192).
  if (state.replacedModel && !state.effectiveModel && previewModel === undefined) {
    const runtimeDefault = inventory.models.find((model) => model.runtimeDefault)?.id;
    if (runtimeDefault) state = await currentState(familiarId, sessionId, previewModel, runtimeDefault);
  }
  // Native Hermes controls are available only through its configured Responses
  // API transport. Keep the state response aligned with the send boundary so
  // a client never renders a provider setting that would be rejected later.
  const hermesEnvironment = bareLocalHermes ? harnessSpawnEnv(familiarId) : null;
  const hermesApi = hermesEnvironment
    ? hermesApiConfig({
        HERMES_API_URL: hermesEnvironment.HERMES_API_URL,
        HERMES_API_KEY: hermesEnvironment.HERMES_API_KEY,
      })
    : null;
  const hermesDirect = bareLocalHermes;
  // `coven run --speed` carries Claude's thinking level when Claude Code lists
  // none. It is offered only when the send route could forward it: a local
  // Claude binding whose installed `coven run` advertises the flag. Offering it
  // anywhere else would render a chip whose pick the send route then rejects.
  const localBinding =
    canonicalHarnessId(binding.harness) === state.harness &&
    !isSshRuntime(binding.runtime) &&
    !state.runtime?.startsWith("ssh:");
  const speedForwardable =
    state.harness === "claude" &&
    localBinding &&
    (await covenRunSupportsSpeed().catch(() => false));
  const fastModeForwardable =
    state.harness === "claude" &&
    localBinding &&
    (await covenRunSupportsFastMode().catch(() => false));
  // Codex and Copilot carry Thinking on their direct transports (#5905). Ask
  // the same routing helpers the send route uses, with the native session
  // this chat would resume, so the chip is offered only when the launch can
  // forward the flag. A pending handoff starts a fresh native session.
  const resumeSessionId =
    conversation && !conversation.pendingRuntimeHandoff
      ? conversation.harnessSessionId ?? sessionId
      : null;
  const reasoningGates =
    localBinding && (state.harness === "codex" || state.harness === "copilot")
      ? await directTransportReasoningGates({ familiarId, harness: state.harness, resumeSessionId })
          .catch(() => NO_DIRECT_REASONING)
      : NO_DIRECT_REASONING;
  // Build (Full access) for a local Claude binding needs Coven's
  // `--write-scope`; the send route refuses it otherwise (#6393). Report that
  // here so Chat never offers a Build that can't run (#6445).
  const buildLocalBinding =
    !isSshRuntime(binding.runtime) && !state.runtime?.startsWith("ssh:");
  const claudeLocal = state.harness === "claude" && buildLocalBinding;
  const [writeScopeSupported, permissionForwarding] = claudeLocal
    ? await Promise.all([
        covenRunSupportsWriteScope().catch(() => false),
        covenRunSupportsPermission().catch(() => false),
      ])
    : [true, true];
  const buildAccess = chatBuildAccessFor({ harness: state.harness, localBinding: buildLocalBinding, writeScopeSupported, permissionForwarding, onMac: process.platform === "darwin" });
  const offered = withForwardableRuntimeCliControls(
    modelControlCapabilities(state.harness, state.effectiveModel, { models: inventory.models })
      .filter((capability) => capability.delivery !== "native-provider" || (hermesDirect && hermesApi !== null)),
    new Set<string>([
      // Claude's Thinking level rides CLAUDE_CODE_EFFORT_LEVEL on the local
      // `coven run` launch (the send route sets it); SSH cannot carry it.
      ...(state.harness === "claude" && localBinding ? [CLAUDE_EFFORT_CONTROL_PARAMETER] : []),
      ...(speedForwardable ? [COVEN_SPEED_CONTROL_PARAMETER] : []),
      ...(fastModeForwardable ? [CLAUDE_FAST_MODE_CONTROL_PARAMETER] : []),
      // Codex takes its speed the same way as its thinking level: `-c`.
      ...(reasoningGates.codex ? [CODEX_REASONING_CONTROL_PARAMETER, CODEX_SPEED_CONTROL_PARAMETER] : []),
      ...(reasoningGates.copilot ? [COPILOT_REASONING_CONTROL_PARAMETER] : []),
      // AGY chats launch directly on this host (#6852), which forwards --effort.
      ...(state.harness === "agy" && localBinding ? [AGY_EFFORT_CONTROL_PARAMETER] : []),
    ]),
  );
  return NextResponse.json({
    ok: true,
    state: conversation && sessionId ? {
      ...state,
      authentication: {
        sessionId,
        mode: conversation.inferenceRouteId === `chat-key:${state.harness}` ? "api-key"
          : conversation.inferenceRouteId === `native:pinned:${state.harness}` ? "runtime" : "default",
      },
    } : state,
    bindingScope: modelBindingScope(binding, state.runtime),
    controls: offered.filter((control) => !isSpeedControl(control)),
    // Apart from `controls`, which today's iPhone app draws as plain pickers: a
    // speed there would appear without what it can cost (#7104, #7168).
    speed: chatSpeedFrom(offered),
    options: inventory.models,
    inventory,
    allowCustom: inventory.allowCustom,
    access: { build: buildAccess },
  });
}

export async function PATCH(req: Request) {
  let body: ModelStatePatchBody;
  try {
    body = (await req.json()) as ModelStatePatchBody;
  } catch {
    return jsonError("invalid json body", 400);
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return jsonError("invalid json body", 400);
  }

  const familiarId = cleanText(body.familiarId);
  const sessionId = cleanText(body.sessionId);
  // Both null (older clients) and the empty string (new clients that need to
  // preserve the sentinel through JSON/config merges) mean explicit runtime
  // default intent. Whitespace is still rejected as an invalid model id.
  const clearModel = body.model === null || body.model === "";
  const model = clearModel ? null : cleanModelId(body.model);
  const scope = body.scope;

  if (!familiarId) return jsonError("familiarId is required", 400);
  if (!isValidFamiliarId(familiarId)) return jsonError("invalid familiar id", 400);
  if (sessionId && !isSafeConversationSessionId(sessionId)) {
    return jsonError("invalid session id", 400);
  }
  // A runtime handoff carries no model: the composer's runtime pick sends only
  // the familiar, session and target runtime, and the handoff below replaces
  // whatever model the previous runtime had with the target's default (#6098).
  if (scope !== "runtime-handoff" && !clearModel && !model) return jsonError("invalid model", 400);
  const config = await loadConfig();
  const binding = bindingFor(config, familiarId);
  if (scope === "next-message") {
    return jsonError("next-message scope is composer-local", 400);
  }
  if (scope !== "familiar-default" && scope !== "session" && scope !== "runtime-handoff") {
    return jsonError("unsupported scope", 400);
  }

  const sessionConversation = (scope === "session" || scope === "runtime-handoff") && sessionId
    ? await loadConversation(sessionId)
    : null;
  // A session write needs an existing conversation. A handoff does not: a chat
  // shown straight from the daemon has no Cave transcript yet, and the handoff
  // branch below persists its boundary record. Either way, a conversation
  // owned by another familiar is refused here.
  if (sessionId && (
    (scope === "session" && !sessionConversation) ||
    (sessionConversation && sessionConversation.familiarId !== familiarId)
  )) {
    return jsonError("not found", 404);
  }
  const modelValidationHarness = scope === "session"
    ? canonicalHarnessId(
      sessionConversation?.pendingRuntimeHandoff?.toHarness ??
        sessionConversation?.harness ??
        binding.harness,
    )
    : canonicalHarnessId(binding.harness);
  // The handoff never applies a request model, so there is nothing to validate
  // against the target runtime; the next explicit pick goes through "session".
  if (scope !== "runtime-handoff" && model && !isModelAllowedByRuntime(modelValidationHarness, model)) {
    return jsonError("model is not allowed by this runtime", 400);
  }

  if (scope === "familiar-default") {
    await saveConfig({
      familiars: {
        [familiarId]: {
          ...(config.familiars[familiarId] ?? {}),
          // Empty model is a durable Runtime-default intent. A null patch
          // remains accepted for old clients, but must not erase the intent
          // and expose a stale familiar/global fallback on the next send.
          model: clearModel ? "" : model,
        },
      },
    });
    const state = await currentState(familiarId, sessionId);
    return NextResponse.json({ ok: true, state });
  }

  if (scope === "runtime-handoff") {
    if (!sessionId) return jsonError("sessionId is required for runtime handoff", 400);
    const runtime = cleanText(body.runtime);
    if (!runtime || !isTrustedChatHarness(runtime)) return jsonError("invalid runtime", 400);
    const targetHarness = canonicalHarnessId(runtime);
    if (targetHarness !== canonicalHarnessId(binding.harness)) {
      return jsonError("runtime must match the familiar binding", 409);
    }
    // A session-scoped model belongs to its previous runtime. Selecting a
    // runtime is an explicit request for that runtime's default unless the
    // user makes a new model pick after the handoff.
    const handoffModelIntent = {
      model: "",
      source: "session" as const,
      applicationState: "saved" as const,
      reason: "Using the target runtime's configured default model.",
    };
    const requestedAt = new Date().toISOString();
    const updated = await withConversationLock(sessionId, async () => {
      const conversation = await loadConversation(sessionId);
      if (conversation) {
        if (conversation.familiarId !== familiarId) return false;
        conversation.pendingRuntimeHandoff = {
          fromHarness: canonicalHarnessId(conversation.harness),
          toHarness: targetHarness,
          requestedAt,
        };
        conversation.modelIntent = handoffModelIntent;
        await saveConversation(conversation);
        return true;
      }
      // Sessions displayed straight from the daemon have no Cave transcript,
      // and the send route supports that. Refusing here used to 404 *after*
      // /api/config had already rebound the familiar, leaving the thread
      // unable to send. Persist the boundary instead: without a record there
      // is no marker for the next send to honor, and both native resume paths
      // fall back to the session id (`resumeTarget`, and the OpenCode
      // `harnessSessionId` announcement), which is exactly the previous
      // runtime's session this handoff exists to leave behind.
      //
      // Ownership follows the recorded familiar when there is one; an
      // unattributed daemon session is claimed the same way a first send
      // claims it.
      const ownerFamiliarId = (await loadState()).sessionFamiliar[sessionId];
      if (ownerFamiliarId && ownerFamiliarId !== familiarId) return false;
      // The prior runtime is not recoverable — nothing server-side records a
      // daemon-only session's harness — so provenance names the target rather
      // than inventing a source. `startsFresh` is what enforces the boundary,
      // and it holds either way.
      await saveConversation({
        sessionId,
        familiarId,
        harness: targetHarness,
        pendingRuntimeHandoff: {
          fromHarness: targetHarness,
          toHarness: targetHarness,
          requestedAt,
        },
        modelIntent: handoffModelIntent,
        createdAt: requestedAt,
        updatedAt: requestedAt,
        turns: [],
      });
      return true;
    });
    if (!updated) return jsonError("not found", 404);
    const state = await currentState(familiarId, sessionId);
    return NextResponse.json({ ok: true, state });
  }

  if (!sessionId) return jsonError("sessionId is required for session scope", 400);
  const updated = await withConversationLock(sessionId, async () => {
    const conversation = await loadConversation(sessionId);
    if (!conversation || conversation.familiarId !== familiarId) return false;
    if (clearModel) {
      // Keep an explicit empty session intent. Deleting it would immediately
      // re-expose a familiar/global model and makes clear → send race-prone.
      conversation.modelIntent = {
        model: "",
        source: "session",
        applicationState: "saved",
        reason: "Using the runtime's configured default model.",
      };
    } else if (model) {
      conversation.modelIntent = {
        model,
        source: "session",
        applicationState: "saved",
        reason: "Saved for this chat.",
      };
    }
    await saveConversation(conversation);
    return true;
  });
  if (!updated) return jsonError("not found", 404);
  const state = await currentState(familiarId, sessionId);
  return NextResponse.json({ ok: true, state });
}
