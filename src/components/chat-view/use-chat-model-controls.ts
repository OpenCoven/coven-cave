"use client";

import { useCallback, useEffect, useRef, useState, type Dispatch, type SetStateAction } from "react";
import type { Familiar, SessionRow } from "@/lib/types";
import type { FeedbackContext } from "@/lib/message-feedback";
import type { ComposerOptionSection } from "@/components/composer-options-menu";
import { parseChatBuildAccess, type ChatBuildAccess } from "@/lib/chat-access-escape";
import { chooseChatAccess, writeChatComposerPrefs } from "@/lib/chat-composer-prefs";
import { LOCAL_HOST_ID } from "@/lib/chat-hosts";
import type { ChatModelState } from "@/lib/chat-model-state";
import { parseChatSpeed } from "@/lib/chat-speed";
import { forgetFailedSendModel, type Turn } from "@/lib/chat-turn-state";
import { type ChatUsagePlanSnapshot } from "@/lib/chat-usage-plan";
import type { CommandPermissionMode } from "@/lib/command-controls";
import { canonicalHarnessId } from "@/lib/harness-adapters";
import { localCodexBackendInfo } from "@/lib/local-codex";
import {
  carryModelControlValues,
  type ModelControlCapability,
  type ModelControlFamily,
  type ModelControlValues,
} from "@/lib/model-control-capabilities";
import { createModelSelectionMutationQueue } from "@/lib/model-selection-mutation-queue";
import { modelForRuntimeSwitch } from "@/lib/runtime-models";
import { sharedJsonFetch } from "@/lib/shared-json-fetch";
import { thinkingLevelLabel } from "@/lib/thinking-levels";
import { useChatSpeed } from "@/lib/use-chat-speed";
import { inventoryProvenanceLabel, useRuntimeModelInventory } from "@/lib/use-runtime-model-options";
import { visibleModelId } from "../chat-view-mobile-chrome";
import {
  runWithCatch,
  USAGE_PLAN_REUSE_MS,
  type ComposerResponseSpeed,
  type ComposerThinkingEffort,
  type FailedSend,
} from "./chat-view-helpers";

export interface UseChatModelStateParams {
  familiar: Familiar;
  sessionId: string | null;
  session: SessionRow | null | undefined;
  turns: Turn[];
  runtimeHost: string | null;
  composerHostValue: string;
  thinkingEffort: ComposerThinkingEffort;
  responseSpeed: ComposerResponseSpeed;
  permissionMode: CommandPermissionMode;
  effectivePermissionMode: CommandPermissionMode;
  buildAccess: ChatBuildAccess | null;
  setBuildAccess: Dispatch<SetStateAction<ChatBuildAccess | null>>;
  setPermissionMode: Dispatch<SetStateAction<CommandPermissionMode>>;
  setChatAccess: (mode: CommandPermissionMode | null) => void;
  setLastFailedSend: Dispatch<SetStateAction<FailedSend | null>>;
  announce: (message: string, politeness?: "polite" | "assertive") => void;
}

export function useChatModelState({
  familiar,
  sessionId,
  session,
  turns,
  runtimeHost,
  composerHostValue,
  thinkingEffort,
  responseSpeed,
  permissionMode,
  effectivePermissionMode,
  buildAccess,
  setBuildAccess,
  setPermissionMode,
  setChatAccess,
  setLastFailedSend,
  announce,
}: UseChatModelStateParams) {
  const [modelState, setModelState] = useState<ChatModelState | null>(null);
  const [modelCapabilities, setModelCapabilities] = useState<readonly ModelControlCapability[]>([]);
  const [modelControls, setModelControls] = useState<ModelControlValues>({});
  const chatSpeed = useChatSpeed(familiar.id, sessionId);
  const { report: reportChatSpeed } = chatSpeed;
  // Picks made before a model or harness switch, re-applied (to the nearest
  // offered level) once the new model's capability report arrives.
  const carriedModelControlsRef = useRef<ModelControlValues | null>(null);
  const latestModelControlsRef = useRef<ModelControlValues>({});
  useEffect(() => {
    latestModelControlsRef.current = modelControls;
  }, [modelControls]);
  // Send paths need the model selection synchronously. React state alone can
  // still expose the previous render between a picker action and its PATCH.
  const modelStateRef = useRef<ChatModelState | null>(null);
  const modelStateRequestRef = useRef(0);
  const modelSelectionRevisionRef = useRef(0);
  const modelMutationQueueRef = useRef(createModelSelectionMutationQueue());
  const pendingModelOverrideRef = useRef<string | undefined>(undefined);
  const [pendingModelOverrideState, setPendingModelOverrideState] = useState<string | undefined>(undefined);
  const setPendingModelOverride = useCallback((next: string | undefined) => {
    pendingModelOverrideRef.current = next;
    setPendingModelOverrideState(next);
  }, []);
  const pendingModelScopeRef = useRef<"next-message" | "session" | "runtime-default" | undefined>(undefined);
  const runtimeMutationRef = useRef<Promise<boolean> | null>(null);
  useEffect(() => {
    setPendingModelOverride(undefined);
    pendingModelScopeRef.current = undefined;
    runtimeMutationRef.current = null;
  }, [familiar.id, sessionId, setPendingModelOverride]);
  const [usagePlan, setUsagePlan] = useState<ChatUsagePlanSnapshot | null>(null);

  // `shouldApply` lets a caller (the effect below) veto the setState after the
  // await — a fetch that resolves after a thread switch must not overwrite the
  // new thread's model. Non-effect callers omit it and always apply.
  const refreshModelState = useCallback(async (
    shouldApply: () => boolean = () => true,
    expectedSelectionRevisionArg?: number,
  ): Promise<ChatModelState | null> => {
    const expectedSelectionRevision = expectedSelectionRevisionArg ?? modelSelectionRevisionRef.current;
    const requestId = ++modelStateRequestRef.current;
    const params = new URLSearchParams({ familiarId: familiar.id });
    if (sessionId) params.set("sessionId", sessionId);
    const canApply = () =>
      requestId === modelStateRequestRef.current &&
      expectedSelectionRevision === modelSelectionRevisionRef.current &&
      shouldApply();
    let result: ChatModelState | null = null;
    await runWithCatch(async () => {
      const res = await fetch(`/api/chat/model-state?${params.toString()}`, { cache: "no-store" });
      const json = (await res.json()) as {
        ok?: boolean;
        state?: ChatModelState;
        controls?: ModelControlCapability[];
        access?: unknown;
      };
      const next = json.ok && json.state ? json.state : null;
      if (canApply()) {
        modelStateRef.current = next;
        setModelState(next);
        setModelCapabilities(json.ok && Array.isArray(json.controls) ? json.controls : []);
        reportChatSpeed(next ? parseChatSpeed(json) : undefined);
        setBuildAccess(json.ok ? parseChatBuildAccess(json) : null);
      }
      result = next;
    }, () => {
      if (canApply()) {
        modelStateRef.current = null;
        setModelState(null);
        setModelCapabilities([]);
        reportChatSpeed(undefined);
        setBuildAccess(null);
      }
      result = null;
    });
    return result;
  }, [familiar.id, reportChatSpeed, sessionId, setBuildAccess]);

  const resolvedUsageModel =
    modelState?.effectiveModel && modelState.effectiveModel !== "unknown"
      ? modelState.effectiveModel
      : visibleModelId(session?.model ?? familiar.model ?? undefined, familiar.harness ?? undefined);

  const refreshUsagePlan = useCallback(
    async (modelOverride?: string | null, shouldApply: () => boolean = () => true): Promise<ChatUsagePlanSnapshot | null> => {
      const params = new URLSearchParams({ familiarId: familiar.id });
      if (sessionId) params.set("sessionId", sessionId);
      const model = modelOverride ?? resolvedUsageModel;
      if (model) params.set("model", model);
      let result: ChatUsagePlanSnapshot | null = null;
      await runWithCatch(async () => {
        // A switch re-runs the effect below as familiar and session fields
        // settle, with identical parameters; those join one request (#5668).
        // An explicit refresh (a reply completed, with its confirmed model)
        // always asks live.
        const { data } = await sharedJsonFetch<{ ok?: boolean; snapshot?: ChatUsagePlanSnapshot }>(
          `/api/chat/usage?${params.toString()}`,
          { force: modelOverride !== undefined, freshMs: USAGE_PLAN_REUSE_MS },
        );
        const json = data ?? {};
        const next = json.ok && json.snapshot ? json.snapshot : null;
        if (shouldApply()) setUsagePlan(next);
        result = next;
      }, () => {
        if (shouldApply()) setUsagePlan(null);
        result = null;
      });
      return result;
    },
    [familiar.id, resolvedUsageModel, sessionId],
  );

  useEffect(() => {
    let cancelled = false;
    // Gate the setState on !cancelled so a fetch resolving after a thread switch
    // (refreshModelState is memoized on [familiar.id, sessionId]) can't overwrite
    // the new thread's model with the previous one's.
    void refreshModelState(() => !cancelled);
    return () => {
      cancelled = true;
    };
  }, [refreshModelState]);

  // A model switch can change the available families or values. A pick the
  // new report still offers stays; a Thinking level the new model lacks moves
  // to its nearest level (never a costlier one on a tie) and says so; any
  // other value is dropped. Nothing is substituted for a family left on Auto.
  useEffect(() => {
    const carried = carriedModelControlsRef.current;
    if (carried && modelCapabilities.length > 0) {
      carriedModelControlsRef.current = null;
      const { values, moved } = carryModelControlValues(modelCapabilities, carried);
      setModelControls(values);
      const thinking = modelCapabilities.find((capability) => capability.family === "reasoning");
      if (moved.reasoning && thinking) {
        const { from, to } = moved.reasoning;
        const chosen = thinking.values.find((option) => option.value === to)?.label ?? to;
        // This model's own list can't name the level it lacks.
        announce(`Thinking set to ${chosen}. This model does not offer ${thinkingLevelLabel(from)}.`);
      }
      return;
    }
    setModelControls((current) => carryModelControlValues(modelCapabilities, current).values);
  }, [announce, modelCapabilities]);

  // The Thinking · Speed chips and the Tools → Response options sections edit
  // the same selection: an explicit value per family, or nothing (Auto), which
  // leaves the runtime and model on their own default.
  const handleModelControlChange = useCallback(
    (family: ModelControlFamily, value: string | null) => {
      setModelControls((current) => {
        const next = { ...current };
        if (value) next[family] = value;
        else delete next[family];
        return next;
      });
    },
    [],
  );

  useEffect(() => {
    let cancelled = false;
    void refreshUsagePlan(undefined, () => !cancelled);
    return () => {
      cancelled = true;
    };
  }, [refreshUsagePlan]);

  useEffect(() => {
    writeChatComposerPrefs(typeof window === "undefined" ? null : window.localStorage, { thinkingEffort, responseSpeed, permissionMode }, "automatic");
  }, [thinkingEffort, responseSpeed, permissionMode]);

  // Persist a model choice through the existing channels: session scope when a
  // chat exists (writes the conversation's modelIntent), else familiar-default.
  // No new persistence path — the picker reuses /api/chat/model-state.
  const handleSelectModel = useCallback(
    (modelId: string | null) => {
      const selectionRevision = ++modelSelectionRevisionRef.current;
      setLastFailedSend((failed) => failed && forgetFailedSendModel(failed));
      const stagedModel = modelId ?? "";
      setPendingModelOverride(stagedModel);
      pendingModelScopeRef.current = modelId
        ? sessionId ? "session" : "next-message"
        : sessionId ? "runtime-default" : "next-message";
      // A staged model switch invalidates every prior model's controls until
      // the scoped capability response arrives; never render/send stale native values.
      if (Object.keys(latestModelControlsRef.current).length > 0) {
        carriedModelControlsRef.current = { ...latestModelControlsRef.current };
      }
      setModelCapabilities([]);
      setModelControls({});
      reportChatSpeed(undefined);
      const current = modelStateRef.current;
      const optimistic: ChatModelState = {
        familiarId: familiar.id,
        harness: current?.harness ?? canonicalHarnessId(familiar.harness ?? "claude"),
        runtime: current?.runtime ?? session?.runtime ?? null,
        effectiveModel: stagedModel,
        source: modelId ? (sessionId ? "session" : "familiar-default") : "runtime-default",
        familiarDefaultModel: sessionId ? current?.familiarDefaultModel ?? null : stagedModel || null,
        applicationState: "pending",
        reason: modelId
          ? "Applying the selected model."
          : "Using the runtime's configured default model.",
      };
      modelStateRef.current = optimistic;
      setModelState(optimistic);
      void modelMutationQueueRef.current.enqueue(async () => {
        const res = await fetch("/api/chat/model-state", {
          method: "PATCH",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            familiarId: familiar.id,
            sessionId: sessionId ?? undefined,
            // Empty is the durable Runtime-default sentinel. Do not turn a
            // clear into a missing field that can re-expose an old default.
            model: modelId ?? "",
            scope: sessionId ? "session" : "familiar-default",
          }),
        });
        return (await res.json()) as { ok?: boolean; state?: ChatModelState };
      }).then(async (json) => {
        if (selectionRevision !== modelSelectionRevisionRef.current) return;
        if (json.ok && json.state) {
          modelStateRef.current = json.state;
          setModelState(json.state);
        }
        if (selectionRevision === modelSelectionRevisionRef.current) {
          setPendingModelOverride(undefined);
          pendingModelScopeRef.current = undefined;
        }
        await refreshModelState(
          () => selectionRevision === modelSelectionRevisionRef.current,
          selectionRevision,
        );
      }).catch(async () => {
        if (selectionRevision === modelSelectionRevisionRef.current) {
          setPendingModelOverride(undefined);
          pendingModelScopeRef.current = undefined;
          await refreshModelState(
            () => selectionRevision === modelSelectionRevisionRef.current,
            selectionRevision,
          );
        }
      });
    },
    [familiar.harness, familiar.id, refreshModelState, reportChatSpeed, session?.runtime, sessionId, setLastFailedSend, setPendingModelOverride],
  );

  // cave-pkapw: inside a session, picking a model writes SESSION scope, so the
  // familiar's own default is untouched and "use this for every new chat" has
  // no path from here — you had to go to Home or the Familiar studio. This
  // promotes the session's current model to that default using the SAME
  // server-side mechanism a brand-new chat's pick already uses: PATCH with
  // scope "familiar-default" and no sessionId.
  const promotableModel =
    modelState?.source === "session" &&
    modelState.effectiveModel !== "unknown" &&
    modelState.effectiveModel !== modelState.familiarDefaultModel
      ? modelState.effectiveModel
      : null;

  const handlePromoteModelToDefault = useCallback(() => {
    if (!promotableModel) return;
    const selectionRevision = ++modelSelectionRevisionRef.current;
    void modelMutationQueueRef.current.enqueue(async () => {
      await fetch("/api/chat/model-state", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          familiarId: familiar.id,
          model: promotableModel,
          scope: "familiar-default",
        }),
      });
    }).catch(() => undefined).finally(() => {
      if (selectionRevision === modelSelectionRevisionRef.current) {
        // Re-read either way: the chip must reflect what the server actually
        // holds, not what we hoped it would.
        void refreshModelState(
          () => selectionRevision === modelSelectionRevisionRef.current,
          selectionRevision,
        );
      }
    });
  }, [familiar.id, promotableModel, refreshModelState]);

  // `keepFamiliar` moves only this chat: the familiar already uses `runtime`,
  // and writing it again would clear the familiar's default model.
  const handleSelectRuntime = useCallback(
    (runtime: string, options?: { keepFamiliar?: boolean }) => {
      const selectionRevision = ++modelSelectionRevisionRef.current;
      // The saved failure belongs to the old runtime, as in handleUseHarnessFix.
      setLastFailedSend((failed) => failed && forgetFailedSendModel(failed));
      const nextModel = modelForRuntimeSwitch(runtime);
      setPendingModelOverride(nextModel);
      pendingModelScopeRef.current = "next-message";
      // A runtime switch invalidates the previous runtime's controls before
      // the async scoped capability refresh returns. The Thinking level is
      // carried: every harness shares one scale of level names.
      if (Object.keys(latestModelControlsRef.current).length > 0) {
        carriedModelControlsRef.current = { ...latestModelControlsRef.current };
      }
      setModelCapabilities([]);
      setModelControls({});
      reportChatSpeed(undefined);
      // Optimistic: the chip flips immediately; the refetch reconciles.
      const current = modelStateRef.current;
      const optimistic: ChatModelState = {
        familiarId: familiar.id,
        harness: runtime,
        runtime: current?.runtime ?? session?.runtime ?? null,
        effectiveModel: nextModel,
        source: nextModel ? "familiar-default" : "runtime-default",
        familiarDefaultModel: nextModel || null,
        applicationState: "pending",
        reason: nextModel
          ? "Selected from the chat composer."
          : "Using the runtime's configured default model.",
      };
      modelStateRef.current = optimistic;
      setModelState(optimistic);
      const runtimeMutation = modelMutationQueueRef.current.enqueue(async () => {
        const res = options?.keepFamiliar ? null : await fetch("/api/config", {
          method: "PATCH",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            familiars: {
              [familiar.id]: {
                harness: runtime,
                model: nextModel,
              },
            },
          }),
        });
        if (res && !res.ok) return false;
        if (sessionId) {
          const handoff = await fetch("/api/chat/model-state", {
            method: "PATCH",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
              familiarId: familiar.id,
              sessionId,
              scope: "runtime-handoff",
              runtime,
            }),
          });
          if (!handoff.ok) return false;
        }
        // The roster's familiar.harness feeds the empty-state identity line
        // (and anything else reading the familiars list) — refresh it now
        // rather than waiting out the next natural reload.
        if (res?.ok) window.dispatchEvent(new Event("cave:familiars-refresh"));
        return true;
      }).finally(async () => {
        if (selectionRevision === modelSelectionRevisionRef.current) {
          await refreshModelState(
            () => selectionRevision === modelSelectionRevisionRef.current,
            selectionRevision,
          );
        }
      }).then(
        (ok) => {
          const saved = ok === true;
          if (selectionRevision === modelSelectionRevisionRef.current) {
            if (saved) {
              setPendingModelOverride(undefined);
              pendingModelScopeRef.current = undefined;
            }
          }
          return saved;
        },
        () => false,
      );
      runtimeMutationRef.current = runtimeMutation;
    },
    [familiar.id, refreshModelState, reportChatSpeed, session?.runtime, sessionId, setLastFailedSend, setPendingModelOverride],
  );

  // Before model-state answers, a chat stays on its own saved runtime rather
  // than borrowing the familiar's current one (#5954: cody rebound to Claude
  // while this chat still runs Codex).
  const modelHarness = canonicalHarnessId(modelState?.harness ?? session?.harness ?? familiar.harness ?? "claude");
  // Stable model menu for the composer chip (independent of the /model
  // autocomplete below, which is null outside `/model <arg>` position).
  const credentialScope = JSON.stringify([familiar.id, sessionId ?? null, modelHarness]);
  const [credentialPick, setCredentialPick] = useState<{
    scope: string;
    mode: "api-key" | "runtime";
  } | null>(null);
  const credentialMode = credentialPick?.scope === credentialScope ? credentialPick.mode : undefined;
  const lastCredentialRoute = turns.findLast((turn) => turn.responseMetadata?.inferenceRouteId)?.responseMetadata?.inferenceRouteId;
  const savedMode = sessionId && modelState?.authentication?.sessionId === sessionId
    ? modelState.authentication.mode
    : undefined;
  const inferredMode = lastCredentialRoute === `chat-key:${modelHarness}` ? "api-key"
    : lastCredentialRoute === `native:pinned:${modelHarness}` ? "runtime" : "default";
  const effectiveCredentialMode = credentialMode ?? savedMode ?? inferredMode;
  const composerModelInventory = useRuntimeModelInventory(modelHarness ?? "claude", familiar.id, modelState?.runtime ?? session?.runtime, runtimeHost, effectiveCredentialMode === "api-key" ? "api-key" : "runtime");
  const composerModelOptions = composerModelInventory.models;
  const composerRuntimeOwnsDefault = composerModelInventory.defaultOwner === "runtime";
  const composerModelValue =
      pendingModelOverrideState !== undefined
      ? pendingModelOverrideState
      : modelState?.effectiveModel && modelState.effectiveModel !== "unknown"
      ? modelState.effectiveModel
      : "";

  const composerResponseSections: ComposerOptionSection[] = [
    ...(modelHarness === "claude" || modelHarness === "codex" ? [{
      id: "authentication",
      label: "Authentication",
      value: effectiveCredentialMode,
      ...(effectiveCredentialMode === "api-key" ? {
        note: `Manage ${modelHarness === "codex" ? "OPENAI_API_KEY" : "ANTHROPIC_API_KEY"} in this familiar’s Vault.`,
      } : {}),
      options: [
        ...(effectiveCredentialMode === "default" ? [{ value: "default", label: "Familiar default", disabled: true }] : []),
        { value: "runtime", label: "Runtime sign-in" },
        { value: "api-key", label: modelHarness === "codex" ? "OpenAI API key" : "Anthropic API key", disabled: composerHostValue !== LOCAL_HOST_ID },
      ],
      onChange: (mode: string) => {
        if (mode === "api-key" || mode === "runtime") setCredentialPick({ scope: credentialScope, mode });
      },
    }] : []),
    {
      id: "access",
      label: "Access",
      value: effectivePermissionMode,
      options: [
        { value: "read", label: "Explore · read only" },
        // The same capability report as the access bar: a Build this runtime
        // refuses is shown, with its reason, but can't be chosen (#6445).
        { value: "full", label: "Build · full access", disabled: buildAccess?.available === false },
      ],
      ...(buildAccess?.available === false ? { note: `Build isn't available here: ${buildAccess.message}` } : {}),
      onChange: (value: string) => {
        if (value !== "read" && value !== "full") return;
        if (value === "full" && buildAccess?.available === false) return;
        // The menu keeps its own meaning; a pick here also ends this chat's
        // in-place override so the two never disagree (#6445).
        chooseChatAccess(sessionId, value);
        setPermissionMode(value);
        setChatAccess(null);
      },
    },
    ...(composerRuntimeOwnsDefault || composerModelOptions.length > 0 || composerModelInventory.loading
      ? [{
          id: "model",
          label: `Model · ${inventoryProvenanceLabel(composerModelInventory.provenance, composerModelInventory.loading)}`,
          value: composerModelValue,
          showUnlistedValue: true,
          options: [
            ...(localCodexBackendInfo(modelHarness ?? "") ? [] : [{ value: "", label: "Harness default" }]),
            ...composerModelOptions.map((m) => ({ value: m.id, label: m.label })),
          ],
          onChange: (id: string) => handleSelectModel(id || null),
        }]
      : []),
    ...modelCapabilities.map((capability) => ({
      id: `model-control-${capability.family}`,
      label: `${capability.label} — ${capability.delivery === "prompt-only" ? "Prompt guidance" : "Native"}`,
      value: modelControls[capability.family] ?? "",
      options: [
        { value: "", label: "Not set" },
        ...capability.values.map((option) => ({ value: option.value, label: option.label })),
      ],
      onChange: (value: string) => setModelControls((current) => {
        const next = { ...current };
        if (value) next[capability.family] = value;
        else delete next[capability.family];
        return next;
      }),
    })),
  ];

  // Thumbs votes are stamped with what produced the response (user-requested)
  // so the familiar analytics can aggregate per-model / per-runtime quality —
  // see /api/feedback/message GET + message-feedback-rollup.ts.
  const feedbackContext: FeedbackContext = (() => {
    const effective = modelState?.effectiveModel;
    const rawModel = session?.model ?? familiar.model ?? undefined;
    const fallbackModel = visibleModelId(rawModel, familiar.harness ?? undefined) ?? undefined;
    const model = effective && effective !== "unknown" ? effective : fallbackModel;
    return {
      familiarId: familiar.id,
      model,
      runtime: modelHarness,
      ...(sessionId ? { sessionId } : {}),
    };
  })();

  return {
    modelState,
    setModelState,
    modelCapabilities,
    modelControls,
    setModelControls,
    chatSpeed,
    modelStateRef,
    modelSelectionRevisionRef,
    modelMutationQueueRef,
    pendingModelOverrideRef,
    pendingModelOverrideState,
    pendingModelScopeRef,
    runtimeMutationRef,
    setPendingModelOverride,
    usagePlan,
    refreshModelState,
    refreshUsagePlan,
    handleModelControlChange,
    handleSelectModel,
    promotableModel,
    handlePromoteModelToDefault,
    handleSelectRuntime,
    modelHarness,
    credentialMode,
    effectiveCredentialMode,
    composerModelInventory,
    composerModelOptions,
    composerRuntimeOwnsDefault,
    composerModelValue,
    composerResponseSections,
    feedbackContext,
  };
}
