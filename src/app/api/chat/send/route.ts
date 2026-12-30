import { runtimeIdentityForLaunch } from "@/lib/chat-runtime-identity";
import { runtimeActivityForAdapter,schemaSupportsToolCalls } from "@/lib/chat-runtime-activity";
import { recordChatSendLocal } from "@/lib/cave-config";

import {
buildPromptWithAttachments
} from "@/lib/chat-attachments";
import type { SessionOrigin } from "@/lib/types";
import {
codexSchemaSupportsReasoning
} from "@/lib/codex-compatibility";
import {
isCodexFamilyHarness
} from "@/lib/local-codex";
import {
modelForRuntimeLaunch,
runtimeModelIdForLaunch
} from "@/lib/runtime-models";
import {
hermesApiCanAccessLocalFiles
} from "@/lib/hermes-responses-stream";
import { buildPromptWithCovenIdentityCanon } from "@/lib/coven-identity-canon";
import { buildPromptWithDeliveryEvidenceContract } from "@/lib/delivery-evidence-contract";
import { buildFamiliarContractContext,buildPromptWithFamiliarContract } from "@/lib/server/familiar-contract-context";
import { buildPromptWithKnowledgeVault,listCollections,readKnowledgeVaultForPrompt } from "@/lib/server/knowledge-vault";
import { buildPromptWithProjectSources,canUseProjectSources } from "@/lib/project-sources";
import { listProjectSources } from "@/lib/server/project-sources-store";
import {
unregisterChatRun
} from "@/lib/server/chat-stop-registry";
import {
ChatProjectLaunchError,
chatProjectLaunchRefusalBody
} from "@/lib/server/chat-project-launch";
import { resolveRuntimeResourceRoots } from "@/lib/server/skill-scan";
import {
CLAUDE_SANDBOX_BOUNDARY,
buildClaudeWriteScope,
ClaudeAuthorityRootError,
loadClaudeFamiliarMcpServers,
prepareClaudeWriteScopeFile,
} from "@/lib/claude-write-scope";

import { openClawSessionKey } from "@/lib/openclaw-bridge";

import { CODEX_SANDBOX_BOUNDARY } from "@/lib/chat-refusal";
import { buildResumeRetryPrompt } from "@/lib/chat-history-fallback";
import { cleanModelId } from "@/lib/chat-model-state";
import {
buildRuntimeAccessFingerprint,
buildPromptWithRuntimeScope,
lockedRootsWithin,runtimeGrantDirs,
type RuntimeScope
} from "@/lib/chat-runtime-scope";
import {
buildPromptWithBoundaryReminder,
createBoundarySentinel,
} from "@/lib/chat-boundary-sentinel";
import {
describePrivateStateWriteOverlap
} from "@/lib/project-permissions";
import { buildTaskContext,buildTaskAwarePrompt } from "@/lib/task-chat-context";
import { buildPromptWithFamiliarStartupContext,readFamiliarDailyMemoryStartupContext,buildOperatorProfileContext } from "@/lib/server/familiar-startup-context";
import type { ChatResponseMetadata } from "@/lib/chat-response-metadata";


import {
appendMentionedFilesBlock,resolveMentionedFiles,
writeAttachmentsToRuntime
} from "./chat-send-attachments";
import {
codexSupportsAppServerStdio,covenRunSupportsStreamJsonInput,
covenRunSupportsWriteScope,
covenRunSupportsReplyRetention
} from "./chat-send-capabilities";
import {
warmCodexAppServerEnabled
} from "@/lib/server/codex-app-server-pool";
import {
isWarmStreamInputHarness,
warmHarnessWorkersEnabled
} from "@/lib/server/harness-worker-pool";
import {
buildPromptWithResponseControls,turnRetryModel
} from "./chat-send-models";
import {
recordGroupReplyRejection
} from "@/lib/server/group-chat-store";
import { releaseHandoffDelivery } from "@/lib/server/handoff-delivery-store";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

import {
maybeQueueOfflineChat,
type ChatRunAdmission,
type ChatSendRouteDependencies,
} from "./chat-send-helpers";
import { openClawChatResponse } from "./openclaw-chat-response";
import {
prepareChatSendAdmission,
PROJECT_WRITE_ACCESS_REQUIRED_MESSAGE,
} from "./chat-send-admission";
import { createChatSendArgvPlan } from "./chat-send-argv";
import { createChatSendStreamResponse } from "./chat-send-stream";

export async function POST(req: Request) {
  return postChat(req);
}

export async function __postChatForTests(
  req: Request,
  dependencies: ChatSendRouteDependencies,
) {
  return postChat(req, dependencies);
}

/**
 * Entry point for the dedicated generation surface (/api/chat/generate/<origin>,
 * cave-cst0g). The route's path names the origin and the server stamps it —
 * the request body's origin claim is never trusted. This is the ONLY path that
 * may mint a projectless generation origin (canvas/journal/enhance) on a new
 * conversation; /api/chat/send mints none.
 */
export async function postChatForGeneration(req: Request, origin: SessionOrigin) {
  return postChat(req, {}, origin);
}

async function postChat(
  req: Request,
  dependencies: ChatSendRouteDependencies = {},
  surfaceOrigin?: SessionOrigin,
) {
  const admission: ChatRunAdmission = {
    handle: null, streamOwnsAdmission: false, transportRegistered: false,
  };
  try {
    const response = await postAdmittedChat(req, dependencies, admission, surfaceOrigin);
    if (!response.ok && admission.groupReply) {
      const { roomId, runId } = admission.groupReply;
      const failure = await response.clone().json().catch(() => null);
      const message = typeof failure?.error === "string" ? failure.error.slice(0, 1_024) : "This reply could not start.";
      try {
        await recordGroupReplyRejection(roomId, runId, message);
      } catch (error) {
        console.warn("[group-chat] could not record reply refusal", error);
      }
    }
    if (!response.ok && admission.handoffChat) await returnHandoff(admission.handoffChat);
    // An accepted message makes the chat active again (#7104). A failure here
    // must not cost the person the reply that is already running.
    if (response.ok && admission.sentToChat) {
      await recordChatSendLocal(admission.sentToChat).catch((error) => {
        console.warn("[chat] could not mark the chat active again", error);
      });
    }
    return response;
  } finally {
    if (!admission.streamOwnsAdmission && admission.handle) unregisterChatRun(admission.handle);
  }
}

/** A refused handoff delivered nothing, so it can be sent again. */
async function returnHandoff(sessionId: string) {
  await releaseHandoffDelivery(sessionId).catch((error) => {
    console.warn("[handoff] could not give back the reserved chat", error);
  });
}

async function postAdmittedChat(
  req: Request,
  dependencies: ChatSendRouteDependencies,
  admission: ChatRunAdmission,
  /** Server-minted origin for a brand-new conversation (cave-cst0g). The
   *  dedicated generation surface passes the origin from its own route path;
   *  the chat surface (/api/chat/send) passes nothing. */
  surfaceOrigin?: SessionOrigin,
) {
  const admitted = await prepareChatSendAdmission(req, admission, surfaceOrigin);
  if (!admitted.ok) return admitted.response;
  const {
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
    hermesApi,
    copilotCapability,
    copilotStream,
    codexRouting,
    codexDirect,
    codexSchema,
    localRuntimePlan,
    agyVersion,
    openCodeCapabilities,
    openCodeCompatibility,
    claudeRuntime,
    claudeCompatibility,
    projects,
    resolvedFamiliarWorkspace,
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
    grokLaunchModel,
    agySelectedModel,
    controlValidation,
    promptModelControls,
    effectiveAccessibleProjects,
    assertLaunchFoldersUnchanged,
    grantedProjectRoots,
    grantedProjectRootAccess,
    primaryProjectAccess,
  } = admitted;
  const runtimeResourceRoots = sshRuntime
    ? []
    : await resolveRuntimeResourceRoots({
        coveredRoots: [
          cwd,
          ...grantedProjectRoots,
          ...(resolvedFamiliarWorkspace ? [resolvedFamiliarWorkspace] : []),
        ],
      });
  // Claude's Build launch locks every runtime resource folder, including the
  // ones a grant covers, which the list above leaves out as already readable.
  const claudeScopedWrite = !sshRuntime && binding.harness === "claude" && body.permissionMode !== "read";
  const protectedRuntimeRoots = claudeScopedWrite ? await resolveRuntimeResourceRoots() : runtimeResourceRoots;
  // The selected project is always the runtime root. Familiar identity files
  // are injected separately and remain an allowed side directory below.
  const runtimeScope: RuntimeScope = sshRuntime
    ? { kind: "ssh", host: sshRuntime.host, root: sshRuntime.cwd }
    : {
        kind: "local",
        root: cwd,
        permissionMode: body.permissionMode === "read" ? "read" : "full",
        allowedProjectRoots: grantedProjectRoots,
        projectRootAccess: grantedProjectRootAccess,
        readOnlyResourceRoots: runtimeResourceRoots,
        ...(claudeScopedWrite
          ? {
              lockedRoots: lockedRootsWithin(protectedRuntimeRoots, [
                cwd,
                ...grantedProjectRoots.filter((root) => grantedProjectRootAccess[root] === "write"),
                ...(resolvedFamiliarWorkspace ? [resolvedFamiliarWorkspace] : []),
              ]),
              runtimeLimits: [CLAUDE_SANDBOX_BOUNDARY],
            }
          : {}),
        // Full access passes no sandbox to Codex, so Codex keeps its own and
        // the familiar is told so (#6824). Nothing passed to Codex changes.
        ...(isCodexFamilyHarness(binding.harness) && body.permissionMode !== "read"
          ? { runtimeLimits: [CODEX_SANDBOX_BOUNDARY] }
          : {}),
      };
  // Boundary sentinel: watches the harness's streamed tool calls for paths
  // outside the granted roots. Never blocks the stream — violations surface
  // as a progress notice at turn end and steer the NEXT turn via a prompt
  // reminder (see chat-boundary-sentinel.ts). SSH runtimes stream remote
  // paths that can't be classified against local roots, so they skip it.
  const boundarySentinel = sshRuntime
    ? null
    : createBoundarySentinel({
        allowedRoots: [
          cwd,
          ...grantedProjectRoots,
          ...(resolvedFamiliarWorkspace ? [resolvedFamiliarWorkspace] : []),
          ...runtimeResourceRoots,
        ],
      });
  // Describe this selected Cave adapter, never a provider's latent abilities.
  // An SSH/unknown relay cannot borrow a local schema or local hook contract.
  const launchActivity = runtimeActivityForAdapter(
    sshRuntime ? "ssh" : hermesApi ? "api"
      : codexDirect || copilotDirect || openCodeDirect || grokDirect || agyDirect || hermesDirect ? "direct" : "coven",
    sshRuntime ? undefined : codexSchema ? codexSchema.toolItemTypes.length > 0
      : binding.harness === "claude" ? claudeCompatibility?.kind === "compatible" && !claudeCompatibility.stale
      : copilotStream ? true : openCodeDirect ? openCodeCompatibility?.mode === "structured" && schemaSupportsToolCalls(openCodeCompatibility.schema)
      : grokDirect ? grokCompatibility?.mode === "structured" && schemaSupportsToolCalls(grokCompatibility.schema)
      : agyDirect ? true
      : hermesDirect ? Boolean(hermesApi) : undefined,
    sshRuntime ? undefined : codexSchema ? codexSchemaSupportsReasoning(codexSchema)
      : hermesDirect ? Boolean(hermesApi) : copilotStream || openCodeDirect || grokDirect || agyDirect ? false : undefined,
    !sshRuntime && binding.harness === "claude",
  );
  const responseMetadata: ChatResponseMetadata = {
    familiarId: body.familiarId,
    harness: binding.harness,
    runtimeIdentity: runtimeIdentityForLaunch(binding.harness,
      sshRuntime ? null : codexRouting.mode === "direct" ? codexRouting.report.version
        : claudeRuntime?.version ?? copilotCapability?.version ?? openCodeCapabilities?.version ?? grokCapabilities?.version ?? agyVersion ?? null, launchActivity),
    inferenceRouteId: inferencePlan.route.id,
    inferenceRouteFingerprint: inferencePlan.fingerprint,
    inferenceProvider: inferencePlan.route.provider,
    inferenceProtocol: inferencePlan.route.protocol,
    inferenceSupportTier: inferencePlan.route.supportTier,
    model: desiredModel,
    runtime: sshRuntime
      ? `ssh:${sshRuntime.host}:${sshRuntime.cwd}`
      : `local:${cwd}`,
    requestedModel,
    desiredModel,
    confirmedModel: undefined,
    retryModel: turnRetryModel({ requestedModel: body.modelOverride }),
    modelSource: modelState.source,
    modelApplicationState: modelState.applicationState,
    modelApplicationReason: modelState.reason,
    requestedControls: controlValidation.values,
    forwardedControls: controlValidation.values,
    promptGuidanceControls: promptModelControls,
  };
  const offlineChatResponse = await maybeQueueOfflineChat({
    body,
    config,
    promptText,
    persistedAttachments,
    responseMetadata,
  });
  if (offlineChatResponse) return offlineChatResponse;

  // Image delivery channel: only harnesses that can read a local granted root
  // may receive image paths. Remote Hermes Responses endpoints cannot,
  // so they receive the same explicit unsupported notice as bridge/SSH runs.
  const imagesSupported = !sshRuntime && binding.harness !== "openclaw" &&
    !(hermesApi && !hermesApiCanAccessLocalFiles(hermesApi));
  const attachmentStagingRoot = resolvedFamiliarWorkspace ?? cwd;
  const attachmentFilePaths = imagesSupported
    ? await writeAttachmentsToRuntime(attachments, attachmentStagingRoot)
    : new Map<number, string>();
  // @-mentioned files share the image-delivery constraint: only local
  // coven-run harnesses can Read this machine's filesystem, so bridges and
  // SSH runtimes never get a block of unreachable absolute paths.
  const mentionedFiles = imagesSupported
    ? await resolveMentionedFiles(
        body.mentionedFiles,
        cwd,
        body.mentionedFilesRoot,
      )
    : [];
  const skipKnowledgeVault = body.origin === "enhance";
  const dailyMemoryPromise = metaRun
    ? Promise.resolve(null)
    : readFamiliarDailyMemoryStartupContext(
        resolvedFamiliarWorkspace,
      );
  const knowledgeVaultEntriesPromise = skipKnowledgeVault
    ? Promise.resolve([])
    : readKnowledgeVaultForPrompt(body.familiarId);
  const knowledgeVaultCollectionsPromise = skipKnowledgeVault
    ? Promise.resolve([])
    : listCollections();
  // Project sources — the project's shared familiar knowledge base. Only a
  // familiar holding Full (write) access to this chat's project receives
  // them; Read access or no grant gets nothing, matching the API route's
  // "project-sources" surface. Skipped for `enhance` like the vault.
  const projectSourcesProject = authorizedProjectId
    ? projects.find((project) => project.id === authorizedProjectId)
    : undefined;
  const projectSourcesPromise =
    skipKnowledgeVault || !projectSourcesProject || !canUseProjectSources(primaryProjectAccess)
      ? Promise.resolve([])
      : listProjectSources(projectSourcesProject.id).catch((error) => {
          console.warn("[chat/send] could not read project sources:", error instanceof Error ? error.message : error);
          return [];
        });
  const familiarContract =
    body.sessionId || body.origin === "enhance"
      ? { block: null, loaded: [], clamped: [] }
      : await buildFamiliarContractContext(body.familiarId);
  const [
    dailyMemoryContext,
    knowledgeVaultEntries,
    knowledgeVaultCollections,
    projectSourcesForPrompt,
  ] = await Promise.all([
    dailyMemoryPromise,
    knowledgeVaultEntriesPromise,
    knowledgeVaultCollectionsPromise,
    projectSourcesPromise,
  ]);
  // Operator profile — who the human is. New sessions only: resumed sessions
  // already carry the block in their transcript.
  const operatorProfileContext = body.sessionId
    ? null
    : buildOperatorProfileContext(config.profile);
  const familiarContractBlock = familiarContract.block;

  // Reuse the task card already loaded to authorize this reserved handoff.
  // Besides avoiding a second board-store read on every chat turn, this keeps
  // the permission decision and prompt context on the same task snapshot.
  const taskContext = taskCard ? buildTaskContext(taskCard) : null;
  const scopedPrompt = buildPromptWithRuntimeScope(
    buildPromptWithDeliveryEvidenceContract(
      buildPromptWithCovenIdentityCanon(
        // Sits directly inside the canon so the files land next to the rule that
        // names them, and ahead of the vault/task/memory data blocks so persona
        // frames how the familiar reads them. The genuine runtime boundary is
        // applied outermost and therefore still leads the assembled prompt.
        buildPromptWithFamiliarContract(
          buildTaskAwarePrompt(
            buildPromptWithProjectSources(
              buildPromptWithKnowledgeVault(
                buildPromptWithFamiliarStartupContext(
                  appendMentionedFilesBlock(
                    buildPromptWithResponseControls(
                      buildPromptWithAttachments(promptText, attachments, {
                        imagesSupported,
                        filesSupported: imagesSupported,
                        attachmentFilePaths,
                      }),
                      { modelControls: promptModelControls, connectors: turnConnectors, workflowBuilder },
                      { origin: generationOrigin },
                    ),
                    mentionedFiles,
                  ),
                  [operatorProfileContext, dailyMemoryContext],
                ),
                knowledgeVaultEntries,
                knowledgeVaultCollections,
              ),
              {
                projectName: projectSourcesProject?.name ?? "",
                access: primaryProjectAccess,
                sources: projectSourcesForPrompt,
              },
            ),
            taskContext,
          ),
          familiarContractBlock,
        ),
        body.familiarId,
      ),
    ),
    runtimeScope,
  );
  // The boundary reminder rides OUTSIDE the runtime-scope wrapper: it refers
  // back to the boundary block ("listed above") and only exists when the
  // conversation's previous turn strayed out of the granted roots.
  const harnessPrompt = buildPromptWithBoundaryReminder(scopedPrompt, body.sessionId);
  // A discussion has a Cave transcript but no native history. All live
  // transports, including the early OpenClaw bridge, receive the same replay.
  // Offline sends replay their saved history at dequeue time instead.
  const runtimeHandoffReplay = runtimeHandoff?.startsFresh
    ? buildResumeRetryPrompt(harnessPrompt, existingConversation)
    : null;
  const flowDiscussionReplay = flowDiscussionStartsFresh
    ? buildResumeRetryPrompt(harnessPrompt, existingConversation)
    : null;

  if (binding.harness === "openclaw" && !sshRuntime) {
    try {
      await assertLaunchFoldersUnchanged();
    } catch (error) {
      if (error instanceof ChatProjectLaunchError) return Response.json(
        chatProjectLaunchRefusalBody(error), { status: error.status });
      throw error;
    }
    return openClawChatResponse({
      assertLaunchFoldersUnchanged,
      admission,
      req,
      body,
      promptText,
      harnessPrompt: runtimeHandoffReplay?.prompt ?? flowDiscussionReplay?.prompt ?? harnessPrompt,
      attachments: persistedAttachments,
      cwd,
      desiredModel,
      modelState,
      initialModelIntent: existingConversation?.modelIntent?.model ?? null,
      ownsFirstExchangeTitle,
      runtimeHandoffEpoch: runtimeHandoff?.handoffEpoch ?? null,
      gatewaySessionKey: runtimeHandoff?.startsFresh
        ? openClawSessionKey(`${body.sessionId ?? crypto.randomUUID()}:handoff:${crypto.randomUUID()}`)
        : existingConversation?.harness === "openclaw"
          ? existingConversation.harnessSessionId
          : undefined,
      openClawGatewayCredentialStore: dependencies.openClawGatewayCredentialStore,
      openClawBridgeDiscovery: dependencies.openClawBridgeDiscovery,
      openClawRegistryBundle: dependencies.openClawRegistryBundle,
      openClawRegistryBundleSource: dependencies.openClawRegistryBundleSource,
      openClawRegistryPublicKeys: dependencies.openClawRegistryPublicKeys,
      openClawRegistryCheckpoint: dependencies.openClawRegistryCheckpoint,
    });
  }

  // Build coven run argv.
  // Important: pass every flag BEFORE the prompt and add a `--` separator,
  // because `<PROMPT>...` is a variadic positional in coven's clap definition
  // and otherwise swallows trailing flags like `--stream-json` as raw text.
  // Model parity: forward the resolved model only when forwarding is enabled
  // (the installed `coven run` advertises `--model`) and the id is well-formed.
  // Emitted BEFORE the `--` separator for the same reason every other flag is.
  const selectedModel = cleanModelId(desiredModel);
  const forwardModel =
    modelForwardingEnabled && selectedModel
      ? modelForRuntimeLaunch(binding.harness, selectedModel)
      : null;
  // Direct native transports apply the same registry-owned model transform as
  // Coven. Keep `forwardModel` provider-qualified for SSH/generic delegation
  // and for persisted requested/confirmed/retry metadata below.
  const hermesLaunchModel = hermesDirect
    ? runtimeModelIdForLaunch("hermes", forwardModel)
    : null;
  const openCodeLaunchModel = openCodeDirect
    ? runtimeModelIdForLaunch("opencode", forwardModel)
    : null;
  const codexDirectLaunchModel = codexDirect
    ? runtimeModelIdForLaunch("codex", forwardModel)
    : null;
  responseMetadata.forwardedModel = (hermesDirect
    ? hermesLaunchModel
    : openCodeDirect
      ? openCodeLaunchModel
      : codexDirect
        ? codexDirectLaunchModel
        : grokDirect
          ? grokLaunchModel
          : agyDirect
            ? agySelectedModel
            : forwardModel) ?? undefined;
  const claudeWriteScopeSupported = claudeScopedWrite
    ? ((await probeCovenCapability(covenRunSupportsWriteScope)) ?? false) : false;
  let writeScopeFile: ReturnType<typeof prepareClaudeWriteScopeFile> | undefined;
  if (claudeScopedWrite) {
    const primaryAccess = authorizedProjectId
      ? effectiveAccessibleProjects.find(entry => entry.project.id === authorizedProjectId)?.access
      : projectlessLaunch.kind === "workspace" ? "write" : undefined;
    if (primaryAccess !== "write") {
      return Response.json({ ok: false, code: "project_write_access_required",
        error: PROJECT_WRITE_ACCESS_REQUIRED_MESSAGE }, { status: 403 });
    }
    try {
      const writeScope = buildClaudeWriteScope({
        primaryRoot: cwd, primaryAccess, grantedProjectRoots,
        projectRootAccess: grantedProjectRootAccess,
        familiarWorkspace: resolvedFamiliarWorkspace, protectedRoots: protectedRuntimeRoots,
      });
      // A Coven without the flag refuses this launch below, so credentials never reach disk for it.
      if (claudeWriteScopeSupported) {
        // Name the folder and the grant behind an overlap, so the person can
        // narrow the right one. prepareClaudeWriteScopeFile still refuses it.
        const overlap = await describePrivateStateWriteOverlap({
          familiarId: body.familiarId,
          familiarName: binding.display_name?.trim() || body.familiarId,
          writableProjects: effectiveAccessibleProjects
            .filter(entry => entry.access === "write")
            .map(entry => entry.project),
          primaryProjectId: authorizedProjectId,
          familiarWorkspace: resolvedFamiliarWorkspace,
          primaryRoot: cwd,
        });
        if (overlap) {
          return Response.json({ ok: false, code: "scoped_write_unavailable",
            reason: "cave_private_state_overlap", overlap, error: overlap.message }, { status: 409 });
        }
        writeScopeFile = prepareClaudeWriteScopeFile(writeScope, await loadClaudeFamiliarMcpServers({
          familiarWorkspace: resolvedFamiliarWorkspace,
          projectRoots: grantedProjectRoots,
          writableRoots: writeScope.writableRoots,
        }), { env: localRuntimePlan?.env });
      }
    } catch (error) {
      return Response.json({ ok: false, code: "scoped_write_unavailable",
        error: error instanceof ClaudeAuthorityRootError
          ? error.message
          : "A granted folder is unavailable. Review project access and retry before writing." }, { status: 409 });
    }
  }
  const consent = existingConversation?.replyRetention;
  const retainReply = !sshRuntime && !metaRun && localRuntimePlan?.runner === "coven" &&
    !!body.sessionId && consent?.sessionId === body.sessionId && consent.familiarId === body.familiarId &&
    await probeCovenCapability(covenRunSupportsReplyRetention);
  const warmCovenStreamEligible =
    warmHarnessWorkersEnabled() &&
    !sshRuntime &&
    !metaRun &&
    !retainReply &&
    localRuntimePlan?.runner === "coven" &&
    isWarmStreamInputHarness(binding.harness) &&
    await probeCovenCapability(covenRunSupportsStreamJsonInput);
  const warmCodexAppServerEligible =
    warmCodexAppServerEnabled() &&
    codexDirect &&
    !sshRuntime &&
    !metaRun &&
    localRuntimePlan?.runner === "codex" &&
    await codexSupportsAppServerStdio({
      command: localRuntimePlan.command,
      fixedArgs: localRuntimePlan.fixedArgs,
      env: localRuntimePlan.env,
    });
  const forwardPermission =
    permissionForwardingEnabled && body.permissionMode === "read" ? "read-only" : null;
  // Directory grants are writable in full-permission harness modes. Forward
  // only writable project roots and the familiar workspace; runtime skill
  // roots are advertised as read-only and must never be promoted through an
  // `--add-dir` grant. The spawn cwd is already trusted implicitly, so it is
  // excluded, by canonical identity (#6210). Generic forwarding remains gated
  // on the `--add-dir` probe and local runtimes only (SSH runtimes own their
  // remote filesystem).
  const grantDirs = !sshRuntime
    ? runtimeGrantDirs({
        spawnRoot: cwd,
        grantedProjectRoots,
        projectRootAccess: grantedProjectRootAccess,
        familiarWorkspace: resolvedFamiliarWorkspace,
      })
    : [];
  const forwardAddDirs = addDirForwardingEnabled && !sshRuntime ? grantDirs : [];
  // AGY edits every `--add-dir` root and its working directory in Full access,
  // so a write grant over Cave's private state (often a group grant) is refused
  // the way Claude's scoped write refuses it, naming the grant (#6853).
  if (agyDirect && body.permissionMode !== "read") {
    const overlap = await describePrivateStateWriteOverlap({
      familiarId: body.familiarId,
      familiarName: binding.display_name?.trim() || body.familiarId,
      writableProjects: effectiveAccessibleProjects
        .filter(entry => entry.access === "write")
        .map(entry => entry.project),
      primaryProjectId: authorizedProjectId,
      familiarWorkspace: resolvedFamiliarWorkspace,
      primaryRoot: cwd,
    });
    if (overlap) {
      return Response.json({ ok: false, code: "scoped_write_unavailable",
        reason: "cave_private_state_overlap", overlap, error: overlap.message }, { status: 409 });
    }
  }
  const runtimeAccessFingerprint = buildRuntimeAccessFingerprint({
    primaryRoot: cwd,
    permissionMode: body.permissionMode === "read" ? "read" : "full",
    readOnlyResourceRoots: protectedRuntimeRoots,
    grantedProjectRoots,
    projectRootAccess: grantedProjectRootAccess,
    additionalRoots: resolvedFamiliarWorkspace ? [resolvedFamiliarWorkspace] : [],
  });
  // The accepted Hermes 1.0.3 adapter binds prompts natively with `--query`.
  // Cave still spawns Hermes directly for local chats because this path owns
  // richer local streaming, session, and optional API behavior than the
  // generic Coven transport. SSH runtimes remain on their remote Coven path.
  // Grok Build has a documented streaming-json headless protocol. It is a
  // direct local integration, deliberately independent of coven's generic
  // `run --stream-json` adapter protocol.
  const argvPlan = createChatSendArgvPlan({
    admitted,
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
  });
  try {
    await assertLaunchFoldersUnchanged();
  } catch (error) {
    if (error instanceof ChatProjectLaunchError) return Response.json(
      { ok: false, code: error.code, error: error.message }, { status: error.status });
    throw error;
  }
  return createChatSendStreamResponse({
    req,
    admission,
    admitted,
    argvPlan,
    claudeScopedWrite,
    boundarySentinel,
    launchActivity,
    responseMetadata,
    attachmentFilePaths,
    familiarContract,
    harnessPrompt,
    flowDiscussionReplay,
    selectedModel,
    forwardModel,
    hermesLaunchModel,
    openCodeLaunchModel,
    codexDirectLaunchModel,
    claudeWriteScopeSupported,
    writeScopeFile,
    warmCovenStreamEligible,
    warmCodexAppServerEligible,
    forwardPermission,
    grantDirs,
    forwardAddDirs,
    runtimeAccessFingerprint,
  });
}
