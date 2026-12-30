
import {
buildCopilotStreamArgs,
copilotIdentityPreamble,isSafeCopilotResumeSessionId
} from "@/lib/copilot-stream";
import {
buildGrokBuildArgs,
grokIdentityRules,
grokResumeNeedsNewSandboxSession,
grokSandboxProfileForPermission
} from "@/lib/grok-build";
import {
agyAccessNote,agyIdentityPreamble,
buildAgyChatArgs,
isAgyEffort
} from "@/lib/agy-chat";
import {
buildCodexExecArgs
} from "./codex-routing";
import {
prepareClaudeWriteScopeFile
} from "@/lib/claude-write-scope";


import { buildResumeRetryPrompt } from "@/lib/chat-history-fallback";
import { cleanModelId } from "@/lib/chat-model-state";
import { buildSshSpawnArgs } from "@/lib/familiar-runtime";



import type { ChatSendAdmittedContext } from "./chat-send-admission";

export interface ChatSendArgvContext {
  admitted: ChatSendAdmittedContext;
  harnessPrompt: string;
  runtimeHandoffReplay: { prompt: string } | null;
  flowDiscussionReplay: { prompt: string } | null;
  forwardModel: string | null;
  hermesLaunchModel: string | null;
  openCodeLaunchModel: string | null;
  codexDirectLaunchModel: string | null;
  writeScopeFile: ReturnType<typeof prepareClaudeWriteScopeFile> | undefined;
  retainReply: boolean | null | undefined;
  forwardPermission: string | null;
  grantDirs: string[];
  forwardAddDirs: string[];
  runtimeAccessFingerprint: string;
}

export function createChatSendArgvPlan(ctx: ChatSendArgvContext) {
  const {
    body,
    existingConversation,
    flowDiscussionStartsFresh,
    binding,
    runtimeHandoff,
    sshRuntime,
    hermesDirect,
    openCodeDirect,
    grokDirect,
    agyDirect,
    copilotPluginDirs,
    copilotStream,
    codexDirect,
    codexDirectCapabilities,
    openCodeCompatibility,
    grokCompatibility,
    desiredModel,
    inferencePlan,
    localCodexConfigArgs,
    grokForwardModel,
    agyModelLaunch,
    controlValidation,
    forwardSpeed,
    forwardFastMode,
    forwardCodexSpeed,
    forwardReasoning,
  } = ctx.admitted;
  const {
    harnessPrompt,
    runtimeHandoffReplay,
    flowDiscussionReplay,
    forwardModel,
    hermesLaunchModel,
    openCodeLaunchModel,
    codexDirectLaunchModel,
    writeScopeFile,
    retainReply,
    forwardPermission,
    grantDirs,
    forwardAddDirs,
    runtimeAccessFingerprint,
  } = ctx;
  const unrestricted = body.permissionMode === "unrestricted";
  const grokSandboxProfile = grokSandboxProfileForPermission(body.permissionMode);
  // The copilot session id Cave chose for the CURRENT attempt: the resume
  // target, or a pre-assigned fresh id (copilot events don't echo the id
  // until the final result frame, so the stream handler announces this one).
  let copilotSessionHint: string | null = null;
  // Grok only emits its native session id in the final JSONL event. Assign a
  // UUID for new native sessions so a stopped first turn can still be saved
  // and resumed instead of disappearing with the unreceived end frame.
  let grokSessionHint: string | null = null;
  // Set only when the current OpenCode attempt forwards a native token.
  // Fresh compatibility fallback must not retain a prior session by accident.
  let openCodeNativeResumeUsed = false;
  // `promptOverride` lets the transparent resume-retry (below) prime a fresh
  // harness session with replayed conversation history — without it the retry
  // forks a context-free session and the familiar loses the thread.
  const buildArgs = (
    resumeSessionId: string | null,
    promptOverride?: string,
  ): string[] => {
    const prompt = promptOverride ?? harnessPrompt;
    if (sshRuntime) {
      return buildSshSpawnArgs({
        runtime: sshRuntime,
        harness: binding.harness,
        familiarId: body.familiarId,
        prompt,
        sessionId: resumeSessionId,
        model: forwardModel,
      });
    }
    if (copilotStream) {
      // A rejected resume token must start a named fresh native session. If
      // argv silently omits it, retaining the invalid token here would make
      // Cave announce/persist an id the CLI never used.
      const safeResumeSessionId = isSafeCopilotResumeSessionId(resumeSessionId)
        ? resumeSessionId
        : null;
      copilotSessionHint = safeResumeSessionId ?? crypto.randomUUID();
      // The direct spawn bypasses `coven run --familiar`, so mirror coven's
      // identity preamble here — without it the familiar answers as the
      // generic Copilot CLI.
      const identity = copilotIdentityPreamble(
        body.familiarId,
        binding.display_name,
        binding.role,
      );
      return buildCopilotStreamArgs({
        spec: copilotStream,
        prompt: identity ? `${identity}\n\n${prompt}` : prompt,
        resumeSessionId: safeResumeSessionId,
        newSessionId: safeResumeSessionId ? null : copilotSessionHint,
        model: cleanModelId(desiredModel),
        permissionMode: unrestricted ? "unrestricted" : body.permissionMode === "read" ? "read" : "full",
        // Ungated grant list (cave-n1yc): the direct spawn never goes through
        // `coven run`, so the coven CLI's --add-dir probe must not mask it.
        // Copilot's native repeatable --add-dir ships in every CLI version
        // this stream path supports, same trust basis as the manifest's
        // session/sandbox flags above.
        addDirs: grantDirs,
        pluginDirs: copilotPluginDirs,
        // Thinking pick (#5905), gated on the probed CLI version above.
        reasoningEffort: forwardReasoning,
      });
    }
    if (hermesDirect) {
      const a = binding.hermesProfile
        ? ["-p", binding.hermesProfile.id, "chat", "--source", "coven", "-Q"]
        : ["chat", "--source", "coven", "-Q"];
      if (resumeSessionId) a.push("--resume", resumeSessionId);
      if (hermesLaunchModel) a.push("--model", hermesLaunchModel);
      a.push("--query", prompt);
      return a;
    }
    if (agyDirect) {
      // AGY has no system-prompt flag; the identity rides the prompt.
      const identity = agyIdentityPreamble(
        body.familiarId,
        binding.display_name,
        binding.role,
      );
      const thinking = controlValidation.values.reasoning;
      const agyPermission = unrestricted ? "unrestricted" : body.permissionMode === "read" ? "read" : "full";
      const preamble = [identity, agyAccessNote(agyPermission)].filter(Boolean).join("\n");
      return buildAgyChatArgs({
        prompt: `${preamble}\n\n${prompt}`,
        resumeConversationId: resumeSessionId,
        model: agyModelLaunch?.family ?? null,
        effort: isAgyEffort(thinking) ? thinking : agyModelLaunch?.effort ?? null,
        permissionMode: agyPermission,
        writeGrantDirs: grantDirs,
      });
    }
    if (grokDirect) {
      grokSessionHint = resumeSessionId ? null : crypto.randomUUID();
      return buildGrokBuildArgs({
        prompt,
        resumeSessionId,
        newSessionId: grokSessionHint,
        model: grokForwardModel,
        permissionMode: body.permissionMode === "read" ? "read" : "full",
        grantDirs,
        identityRules: grokIdentityRules(
          body.familiarId,
          binding.display_name,
          binding.role,
        ),
        outputFormat: grokCompatibility?.mode === "structured" ? "streaming-json" : null,
      });
    }
    if (openCodeDirect) {
      // Reset for each attempt: a later fresh-session retry must not preserve
      // the native token from an earlier failed compatibility launch.
      openCodeNativeResumeUsed = false;
      // The selected schema is capability based, never a version threshold.
      // If JSON is unavailable, preserve plain chat instead of launching with
      // an unsupported flag and losing the whole reply.
      const a = ["run"];
      if (openCodeCompatibility?.mode === "structured") {
        const launch = openCodeCompatibility.schema!.launch;
        a.push(
          launch.structuredOutput.option,
          ...(launch.structuredOutput.value === undefined ? [] : [launch.structuredOutput.value]),
          ...launch.requiredFlags,
        );
        if (resumeSessionId && launch.sessionOption) {
          a.push(launch.sessionOption, resumeSessionId);
          openCodeNativeResumeUsed = true;
        }
      } else if (resumeSessionId) {
        // Plain output can still resume a native session. Forward only the
        // exact argument-taking option confirmed by `run --help`; never guess
        // `--session` or feed an ID to a valueless "resume latest" switch.
        const options = openCodeCompatibility?.capabilities.options ?? [];
        const valueOptions = openCodeCompatibility?.capabilities.valueOptions ?? [];
        const sessionOption = options.includes("--session") && valueOptions.includes("--session")
          ? "--session"
          : options.includes("--resume") && valueOptions.includes("--resume")
            ? "--resume"
            : null;
        if (sessionOption) {
          a.push(sessionOption, resumeSessionId);
          openCodeNativeResumeUsed = true;
        }
      }
      if (openCodeLaunchModel) a.push("--model", openCodeLaunchModel);
      // OpenCode reads non-TTY stdin verbatim. Keep the full Cave prompt out
      // of argv so Windows' command-line ceiling and positional-message
      // quoting cannot truncate or rewrite it. runAttempt() writes the exact
      // per-attempt prompt after spawning this option-only launch plan.
      return a;
    }
    if (codexDirect && codexDirectCapabilities) {
      // Direct `codex exec --json`: every flag is gated on the exact probed
      // CLI contract (fresh and resume help are distinct), and the prompt is
      // a positional behind `--` so it can never be parsed as an option. The
      // routing gate already forced this turn onto the Coven path when a
      // resume was requested without JSON resume support.
      return buildCodexExecArgs({
        prompt,
        resumeSessionId,
        capabilities: codexDirectCapabilities,
        model: codexDirectLaunchModel,
        unrestricted,
        readOnly: body.permissionMode === "read",
        addDirs: grantDirs,
        // Thinking pick (#5905): `-c model_reasoning_effort=…`, gated on the
        // probed `--config` capability for this launch shape.
        reasoningEffort: forwardReasoning,
        // Speed pick (#7104), carried by the same `-c` flag.
        serviceTier: forwardCodexSpeed,
        // Codex local mode: keep this turn on its server, fresh or resumed.
        localConfigArgs: localCodexConfigArgs,
      });
    }
    const a = ["run", binding.harness, "--stream-json"];
    if (retainReply) a.push("--retain-final-reply");
    if (resumeSessionId) a.push("--continue", resumeSessionId);
    if (forwardModel) a.push("--model", forwardModel);
    // Enforce Read-only by mapping to the harness's native sandbox flag via
    // `coven run --permission read-only` (codex --sandbox read-only / claude
    // --permission-mode plan). Gated on the CLI advertising the flag.
    if (writeScopeFile) a.push("--write-scope", writeScopeFile.path);
    else if (forwardPermission) a.push("--permission", forwardPermission);
    // Claude's thinking level: `coven run --speed fast|balanced|thorough`,
    // mapped by the daemon onto Claude's `--effort`. Only an explicit, validated pick is
    // forwarded; an unset control leaves the runtime's own default in place.
    if (forwardSpeed) a.push("--speed", forwardSpeed);
    if (forwardFastMode) a.push("--fast-mode");
    // Trust each granted root at the harness level; repeatable flag.
    if (!writeScopeFile) for (const dir of forwardAddDirs) a.push("--add-dir", dir);
    // Inject identity preamble. coven-cli renders this through the best
    // available identity channel for the chosen harness. Without this, the
    // harness answers as its generic CLI identity instead of as the familiar.
    if (/^[a-z0-9_-]+$/i.test(body.familiarId)) {
      a.push("--familiar", body.familiarId);
    }
    a.push("--", prompt);
    return a;
  };
  // Resume the harness's latest session id, not the stable conversation id —
  // after the first resume those diverge permanently.
  const resumeTarget = flowDiscussionStartsFresh || runtimeHandoff?.startsFresh || (body.startNewConversation && !existingConversation)
    ? null
    : body.sessionId
      ? openCodeDirect
        // If the Cave transcript was removed, the submitted token may still be
        // a valid native OpenCode session. Preserve it for a help-confirmed
        // resume rather than silently creating a context-free chat.
        ? existingConversation?.harnessSessionId ?? body.sessionId
        : existingConversation?.harnessSessionId ?? body.sessionId
      : null;
  // Runtime grant changes are process-boundary changes, not prompt changes.
  // Rebuilding the boundary preamble and passing new --add-dir flags cannot
  // reliably widen a native session whose sandbox was created on an earlier
  // turn. Replace it atomically and replay the bounded active transcript.
  // Legacy conversations have no fingerprint, so their first resumed turn
  // after this upgrade also refreshes once instead of guessing that stale
  // process authority matches the live grant store.
  const runtimeAccessRefreshNeeded = Boolean(
    !sshRuntime &&
    existingConversation &&
    resumeTarget &&
    (existingConversation.runtimeAccessFingerprint !== runtimeAccessFingerprint ||
      (unrestricted && codexDirect && !codexDirectCapabilities?.resumeUnrestricted)),
  );
  const runtimeAccessRetry = runtimeAccessRefreshNeeded
    ? buildResumeRetryPrompt(harnessPrompt, existingConversation)
    : null;
  const inferenceRouteRefreshNeeded = Boolean(
    existingConversation &&
    resumeTarget &&
    !inferencePlan.resumeSafe
  );
  const inferenceRouteRetry = inferenceRouteRefreshNeeded
    ? buildResumeRetryPrompt(harnessPrompt, existingConversation)
    : null;
  // Grok deliberately refuses to change a resumed session's sandbox. Persist
  // the profile used for the previous native session and transparently start a
  // fresh one (with recent context replayed) when the access chip changed. An
  // older conversation without this metadata also starts fresh, rather than
  // risking a read-only request inheriting an unrestricted old session.
  const grokFreshSessionForSandbox = grokDirect && grokResumeNeedsNewSandboxSession({
    resumeSessionId: resumeTarget,
    savedProfile: existingConversation?.grokSandboxProfile,
    requestedProfile: grokSandboxProfile,
  });
  const grokSandboxRetry = grokFreshSessionForSandbox
    ? buildResumeRetryPrompt(harnessPrompt, existingConversation)
    : null;
  const openCodeNativeResumeSupported = openCodeCompatibility?.mode === "structured"
    ? Boolean(openCodeCompatibility.schema?.launch.sessionOption)
    : Boolean(
      openCodeCompatibility?.capabilities.valueOptions?.includes("--session")
      || openCodeCompatibility?.capabilities.valueOptions?.includes("--resume"),
    );
  const openCodeUnrecordedResume = Boolean(
    openCodeDirect && body.sessionId && !existingConversation && !openCodeNativeResumeSupported,
  );
  // A client which no longer advertises a native resume option, or a prior
  // turn which never received a native OpenCode id, must start fresh with
  // bounded Cave transcript replay. Plain output can still safely resume when
  // its exact option was confirmed by the capability probe.
  const openCodeFreshSessionForCompatibility = Boolean(
    openCodeDirect && body.sessionId && (
      openCodeUnrecordedResume
      || Boolean(existingConversation && (
        !openCodeNativeResumeSupported
        || !existingConversation.harnessSessionId
      ))
    ),
  );
  const openCodeSessionUnavailable = !openCodeNativeResumeSupported;
  const openCodeCompatibilityRetry = openCodeFreshSessionForCompatibility
    ? buildResumeRetryPrompt(harnessPrompt, existingConversation)
    : null;
  const freshNativeSessionRequired =
    (unrestricted && !existingConversation) ||
    flowDiscussionStartsFresh ||
    Boolean(runtimeHandoff?.startsFresh) ||
    runtimeAccessRefreshNeeded ||
    inferenceRouteRefreshNeeded ||
    grokFreshSessionForSandbox ||
    openCodeFreshSessionForCompatibility;
  const args = buildArgs(
    freshNativeSessionRequired ? null : resumeTarget,
    runtimeHandoffReplay?.prompt ??
      flowDiscussionReplay?.prompt ??
      runtimeAccessRetry?.prompt ??
      inferenceRouteRetry?.prompt ??
      grokSandboxRetry?.prompt ??
      openCodeCompatibilityRetry?.prompt,
  );

  // Resume failures from common harnesses. Codex emits
  // "thread/resume failed: no rollout found ... (code -32600)" when the
  // rollout DB no longer has the thread. Claude Code emits
  // "Session ID <uuid> is already in use" when --resume hits a session
  // that is locked by another live process, and
  // "No conversation found with session ID: <uuid>" when the requested
  // conversation vanished from Claude's local store. Coven itself emits
  // "session <uuid> not found in local store" when the requested --continue
  // id exists only in Cave's local transcript store. Copilot emits "No
  // session, task, or name matched '<id>'" on `--resume` misses — including
  // every conversation recorded before the direct-stream path existed, whose
  // harnessSessionId lives only in coven's store. Hermes and OpenCode emit
  // "Session not found" when their local session is gone. In these cases we
  // retry once without the resume flag so the chat starts fresh instead of
  // erroring.
  const RESUME_ERR_RE =
    /thread\/resume failed|no rollout found|code\s*-32600|Session ID \S+ is already in use|No conversation found with session ID|session\s+\S+\s+not found in local store|No session, task, or name matched|Session not found\b/i;
  return {
    grokSandboxProfile,
    get copilotSessionHint() { return copilotSessionHint; },
    get grokSessionHint() { return grokSessionHint; },
    get openCodeNativeResumeUsed() { return openCodeNativeResumeUsed; },
    buildArgs,
    resumeTarget,
    runtimeAccessRefreshNeeded,
    runtimeAccessRetry,
    inferenceRouteRefreshNeeded,
    inferenceRouteRetry,
    grokFreshSessionForSandbox,
    openCodeUnrecordedResume,
    openCodeFreshSessionForCompatibility,
    openCodeSessionUnavailable,
    openCodeCompatibilityRetry,
    freshNativeSessionRequired,
    args,
    RESUME_ERR_RE,
  };
}

export type ChatSendArgvPlan = ReturnType<typeof createChatSendArgvPlan>;
