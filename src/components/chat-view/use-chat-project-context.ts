"use client";

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type MutableRefObject } from "react";
import type { CodeReadingTarget } from "@/components/code-reading-inspector";
import type { CodeReading } from "@/components/message-bubble";
import { useAddProjectFlow } from "@/components/project-picker";
import { defaultFamiliarProject } from "@/lib/cave-projects-types";
import {
  readChatAccessOverride,
  writeChatAccessOverride,
  type AccessBlockerFix,
  type AccessRefusalCode,
  type ChatBuildAccess,
  type ChatGrantUndo,
} from "@/lib/chat-access-escape";
import {
  bindChatAccess,
  readChatAccess,
  readChatComposerPrefs,
  subscribeChatAccess,
} from "@/lib/chat-composer-prefs";
import { LOCAL_HOST_ID, parseConversationRuntime } from "@/lib/chat-hosts";
import type { ChatLinkedContext } from "@/lib/chat-linked-context";
import { newSessionDefaultsMatch } from "@/lib/chat-new-session-defaults";
import { NO_PROJECT_ID, resolveChatProjectSelection } from "@/lib/chat-projects";
import type { TurnRefusal } from "@/lib/chat-refusal";
import type { InspectorPin } from "@/lib/code-reading";
import {
  DEFAULT_CODE_READING_PIN,
  readCodeReadingPin,
  writeCodeReadingPin,
} from "@/lib/code-reading-pref";
import type { CommandPermissionMode, InitialCommandControls } from "@/lib/command-controls";
import { projectSetupCandidateRoot, projectSetupDismissKey } from "@/lib/project-setup-offer";
import type { Familiar, SessionRow } from "@/lib/types";
import {
  chatComposerDraftKey,
  LEGACY_HOME_DRAFT_KEY,
  readComposerDraft,
  useComposerDraft,
  writeComposerDraft,
} from "@/lib/use-composer-draft";
import { useFamiliarProjectPreferences } from "@/lib/use-familiar-project-preferences";
import { useProjects } from "@/lib/use-projects";
import {
  COMPOSER_DRAFT_WRITE_DELAY_MS,
  DEFAULT_CHAT_COMPOSER_DRAFT_KEY,
  type ComposerResponseSpeed,
  type ComposerThinkingEffort,
} from "./chat-view-helpers";

export interface UseChatProjectContextParams {
  familiar: Familiar;
  sessionId: string | null;
  session: SessionRow | null | undefined;
  projectRoot?: string;
  initialRetryRuntimeHost?: string | null;
  initialControls?: InitialCommandControls;
  composerDraftKey: string;
  linkedContext: ChatLinkedContext | null;
  currentSessionRef: MutableRefObject<string | null>;
  onComposeStarted?: () => void;
  onProjectRootChange?: (projectRoot: string | null, runtimeHost: string | null) => void;
}

export function useChatProjectContext({
  familiar,
  sessionId,
  session,
  projectRoot,
  initialRetryRuntimeHost,
  initialControls,
  composerDraftKey,
  linkedContext,
  currentSessionRef,
  onComposeStarted,
  onProjectRootChange,
}: UseChatProjectContextParams) {
  // "Save as default" (Chat.dc.html 2b): pins the current project so a
  // brand-new chat stops inferring it from the most recent chat. Project only —
  // An explicit draft choice takes precedence over this familiar’s saved default.
  const { defaultId, setDefault } = useFamiliarProjectPreferences(familiar.id);

  const [thinkingEffort, setThinkingEffort] = useState<ComposerThinkingEffort>(() =>
    readChatComposerPrefs(typeof window === "undefined" ? null : window.localStorage).thinkingEffort,
  );
  const [responseSpeed, setResponseSpeed] = useState<ComposerResponseSpeed>(() =>
    readChatComposerPrefs(typeof window === "undefined" ? null : window.localStorage).responseSpeed,
  );
  const [permissionMode, setPermissionMode] = useState<CommandPermissionMode>(() => {
    const reviewed = !sessionId ? initialControls?.permissionMode : undefined;
    return reviewed === "read" || reviewed === "full"
      ? reviewed
      : readChatAccess(typeof window === "undefined" ? null : window.localStorage, sessionId);
  });
  // Per-chat Access chosen from an in-place action (#6445). The composer's
  // Access menu stays the shared default; these override it for one chat, so
  // leaving Explore here never widens access in every other chat.
  const [draftAccessOverride, setDraftAccessOverride] = useState<CommandPermissionMode | null>(null);
  const [storedAccessOverride, setStoredAccessOverride] = useState<{ sessionId: string; mode: CommandPermissionMode } | null>(null);
  const chatAccessOverride = sessionId
    ? (storedAccessOverride?.sessionId === sessionId ? storedAccessOverride.mode : null)
    : draftAccessOverride;
  const effectivePermissionMode: CommandPermissionMode = chatAccessOverride ?? permissionMode;
  /** The server's view of Build for this chat (null = not reported; the send route decides). */
  const [buildAccess, setBuildAccess] = useState<ChatBuildAccess | null>(null);
  /** The last refusal Chat can answer with an access action. */
  const [accessRefusal, setAccessRefusal] = useState<{
    code: AccessRefusalCode;
    requested: CommandPermissionMode;
    refusal?: TurnRefusal | null;
    fix?: AccessBlockerFix | null;
    ruledOut: readonly CommandPermissionMode[];
  } | null>(null);
  /** Modes this runtime refused in this project, so neither is offered in a circle (#7104). */
  const ruledOutModesRef = useRef<{ scope: string; modes: CommandPermissionMode[] }>({ scope: "", modes: [] });
  /** A grant made from Chat that Undo can restore. */
  const [grantUndo, setGrantUndo] = useState<ChatGrantUndo | null>(null);
  const [accessActionBusy, setAccessActionBusy] = useState(false);
  /** A draft chat's access, carried onto the session its first turn mints. */
  const pendingDraftAccessRef = useRef<CommandPermissionMode | null>(null);
  /** This chat's Access before a grant from Chat switched it to Build; Undo restores it. */
  const priorChatAccessRef = useRef<CommandPermissionMode | null>(null);
  /** The session this draft's own turn just minted: the same chat, so its grant Undo stays. */
  const grantUndoCarryRef = useRef<string | null>(null);

  useEffect(() => {
    if (sessionId || !initialControls?.permissionMode) setPermissionMode(bindChatAccess(window.localStorage, sessionId));
    return subscribeChatAccess(sessionId, () => {
      setPermissionMode(readChatAccess(window.localStorage, sessionId));
      if (!sessionId) {
        setDraftAccessOverride(null);
        pendingDraftAccessRef.current = null;
      }
    });
  }, [sessionId, initialControls?.permissionMode]);

  useEffect(() => {
    setAccessRefusal(null);
    const carried = sessionId !== null && grantUndoCarryRef.current === sessionId;
    grantUndoCarryRef.current = null;
    if (!carried) setGrantUndo(null);
    if (!sessionId) {
      setDraftAccessOverride(null);
      setStoredAccessOverride(null);
      pendingDraftAccessRef.current = null;
      return;
    }
    const stored = readChatAccessOverride(typeof window === "undefined" ? null : window.localStorage, sessionId);
    setStoredAccessOverride(stored ? { sessionId, mode: stored } : null);
  }, [sessionId]);

  const [runtimeHost, setRuntimeHost] = useState<string | null>(() =>
    initialRetryRuntimeHost !== undefined ? initialRetryRuntimeHost : initialControls?.runtimeHost ?? null,
  );
  const sessionRuntimeHost = useMemo(() => {
    const parsed = parseConversationRuntime(session?.runtime);
    return parsed?.kind === "ssh" ? parsed.host : null;
  }, [session?.runtime]);
  const composerHostValue = runtimeHost ?? sessionRuntimeHost ?? LOCAL_HOST_ID;
  const [projectIdDraft, setProjectIdDraft] = useState<string | null>(null);
  const [promotedDraftSessionId, setPromotedDraftSessionId] = useState<string | null>(null);
  const draftTarget = JSON.stringify([familiar.id, sessionId, projectRoot ?? null]);
  const [previousDraftTarget, setPreviousDraftTarget] = useState(draftTarget);
  if (previousDraftTarget !== draftTarget) {
    setPreviousDraftTarget(draftTarget);
    if (!sessionId || promotedDraftSessionId !== sessionId) {
      setProjectIdDraft(null);
      setRuntimeHost(null);
    }
  }

  const {
    projects: scopedProjects,
    loading: projectsLoading,
    error: projectsError,
    loadedSuccessfully: projectsLoadedSuccessfully,
    createProject,
    createProjectOrThrow,
    confirmRoot,
    reload: reloadProjects,
  } = useProjects({ familiarId: familiar.id });
  const projects = useMemo(
    () => scopedProjects.filter((project) => project.access !== undefined),
    [scopedProjects],
  );
  const projectSelection = useMemo(
    () =>
      resolveChatProjectSelection({
        draftId: projectIdDraft,
        hasSession: Boolean(sessionId),
        sessionUsesWorkspace: session?.noProject,
        sessionProjectRoot: session?.project_root,
        fallbackProjectRoot: projectRoot,
        taskProjectId: linkedContext?.task?.projectId,
        taskCwd: linkedContext?.task?.cwd,
        defaultProjectId: defaultId,
        familiarId: familiar.id,
        projects,
      }),
    [
      defaultId,
      familiar.id,
      linkedContext?.task?.cwd,
      linkedContext?.task?.projectId,
      projectIdDraft,
      projectRoot,
      projects,
      session?.noProject,
      session?.project_root,
      sessionId,
    ],
  );
  const setupCandidateRoot = projectSetupCandidateRoot(projectSelection, projects);
  const resolvedProjectId = projectSelection.projectId;
  const selectedProject = projectSelection.project;
  const explicitNoProject = Boolean(sessionId && session?.noProject) && resolvedProjectId === NO_PROJECT_ID && !projectSelection.unregisteredRoot;
  const activeProjectRoot = explicitNoProject ? "" : projectSelection.unregisteredRoot ?? selectedProject?.root ?? session?.project_root ?? projectRoot ?? "";

  const freezeComposeContext = useCallback(() => {
    if (!sessionId && projectIdDraft === null && selectedProject && !projectSelection.unregisteredRoot) {
      setProjectIdDraft(selectedProject.id);
    }
    onComposeStarted?.();
  }, [sessionId, projectIdDraft, selectedProject, projectSelection.unregisteredRoot, onComposeStarted]);

  const scopedDraftKey = useMemo(
    () =>
      chatComposerDraftKey(composerDraftKey, {
        familiarId: familiar.id,
        sessionId,
        project: activeProjectRoot,
        host: composerHostValue,
      }),
    [activeProjectRoot, composerDraftKey, composerHostValue, familiar.id, sessionId],
  );
  const retiredRailDraftKey = useMemo(
    () =>
      composerDraftKey === DEFAULT_CHAT_COMPOSER_DRAFT_KEY
        ? chatComposerDraftKey(`cave:right-chat-composer-draft:v1:${familiar.id}`, {
            familiarId: familiar.id,
            sessionId,
            project: activeProjectRoot,
            host: composerHostValue,
          })
        : null,
    [activeProjectRoot, composerDraftKey, composerHostValue, familiar.id, sessionId],
  );
  const { value: input, setValue: setInput, clearNow: clearDraft, transferTo: transferDraft } =
    useComposerDraft(scopedDraftKey, COMPOSER_DRAFT_WRITE_DELAY_MS);

  useEffect(() => {
    if (sessionId || input || !selectedProject?.workspaceFamiliarIds?.includes(familiar.id) || !activeProjectRoot) return;
    const previousKey = chatComposerDraftKey(composerDraftKey, { familiarId: familiar.id, sessionId: null, project: "", host: composerHostValue });
    const previous = readComposerDraft(previousKey);
    if (!previous || readComposerDraft(scopedDraftKey)) return;
    writeComposerDraft(scopedDraftKey, previous);
    if (readComposerDraft(scopedDraftKey) === previous) {
      setInput(previous);
      writeComposerDraft(previousKey, "");
    }
  }, [sessionId, input, selectedProject, familiar.id, activeProjectRoot, composerDraftKey, composerHostValue, scopedDraftKey, setInput]);

  const currentDraftKeyRef = useRef(scopedDraftKey);
  useLayoutEffect(() => {
    currentDraftKeyRef.current = scopedDraftKey;
  });
  const promoteDraft = useCallback((newSessionId: string) => {
    setPromotedDraftSessionId(newSessionId);
    transferDraft(chatComposerDraftKey(composerDraftKey, {
      familiarId: familiar.id, sessionId: newSessionId, project: "", host: "",
    }));
  }, [composerDraftKey, familiar.id, transferDraft]);

  const [legacyDraft, setLegacyDraft] = useState(() => readComposerDraft(composerDraftKey));
  const [legacyHomeDraft, setLegacyHomeDraft] = useState(() => readComposerDraft(LEGACY_HOME_DRAFT_KEY));

  const currentNewSessionDefaults = {
    projectId: resolvedProjectId === NO_PROJECT_ID ? null : resolvedProjectId,
  };
  const defaultsAlreadySaved = newSessionDefaultsMatch(
    { projectId: defaultFamiliarProject(projects, familiar.id, defaultId)?.id ?? null },
    currentNewSessionDefaults,
  );
  const saveNewSessionDefaults = useCallback(() => {
    const next = { projectId: resolvedProjectId === NO_PROJECT_ID ? null : resolvedProjectId };
    setDefault(next.projectId);
  }, [resolvedProjectId, setDefault]);

  // ── Code reading (cave-f6mu9) ─────────────────────────────────────────────
  const [readingTarget, setReadingTarget] = useState<CodeReadingTarget | null>(null);
  const [readingPin, setReadingPin] = useState<InspectorPin>(DEFAULT_CODE_READING_PIN);
  useEffect(() => {
    setReadingPin(readCodeReadingPin(familiar.id));
  }, [familiar.id]);
  const changeReadingPin = useCallback(
    (pin: InspectorPin) => {
      setReadingPin(pin);
      writeCodeReadingPin(pin, familiar.id);
    },
    [familiar.id],
  );
  const codeReading = useMemo<CodeReading>(
    () => ({
      projectRoot: activeProjectRoot || null,
      onRead: (request) =>
        setReadingTarget({
          ...request,
          origin: {
            sessionTitle: session?.title ?? null,
            familiar: familiar.display_name,
            messageIndex: null,
          },
        }),
    }),
    [activeProjectRoot, familiar.display_name, session?.title],
  );

  const projectLaunchReady = explicitNoProject || (
    projectsLoadedSuccessfully &&
    !projectsLoading &&
    !projectsError &&
    selectedProject?.access !== undefined &&
    Boolean(activeProjectRoot));
  const projectLaunchMessage = projectsLoading
    ? "Checking project access…"
    : projectsError
      ? "Projects are unavailable. Retry before starting chat."
      : !projectsLoadedSuccessfully
        ? "Checking project access…"
        : projects.length === 0
          ? "Add a project this familiar can access before starting chat."
          : "Choose a project this familiar can access before starting chat.";
  const projectLaunchRef = useRef({
    ready: false,
    root: "",
    message: "Choose a project this familiar can access before starting chat.",
  });
  useLayoutEffect(() => {
    projectLaunchRef.current = {
      ready: projectLaunchReady,
      root: activeProjectRoot,
      message: projectLaunchMessage,
    };
  });
  const requestProjectRoot = projectLaunchReady ? activeProjectRoot : "";

  const overflowAddProject = useAddProjectFlow({
    familiarId: familiar?.id ?? null,
    createProject,
    createProjectOrThrow,
    projects,
    onAdded: (newProjectId) => {
      setProjectIdDraft(newProjectId);
      reloadProjects();
    },
  });

  const [projectSetupRoot, setProjectSetupRoot] = useState<string | null>(null);
  const [setupBannerDismissed, setSetupBannerDismissed] = useState(true);
  useEffect(() => {
    if (!setupCandidateRoot) {
      setSetupBannerDismissed(true);
      return;
    }
    try {
      setSetupBannerDismissed(
        localStorage.getItem(projectSetupDismissKey(setupCandidateRoot)) === "1",
      );
    } catch {
      setSetupBannerDismissed(true);
    }
  }, [setupCandidateRoot]);
  const dismissSetupBanner = () => {
    if (setupCandidateRoot) {
      try {
        localStorage.setItem(projectSetupDismissKey(setupCandidateRoot), "1");
      } catch {
        /* banner-only state — session dismissal still applies */
      }
    }
    setSetupBannerDismissed(true);
  };

  useEffect(() => {
    onProjectRootChange?.(
      activeProjectRoot || null,
      composerHostValue === LOCAL_HOST_ID ? null : composerHostValue,
    );
  }, [activeProjectRoot, composerHostValue, onProjectRootChange]);

  const setChatAccess = useCallback((mode: CommandPermissionMode | null) => {
    const target = currentSessionRef.current ?? sessionId;
    if (target) {
      writeChatAccessOverride(typeof window === "undefined" ? null : window.localStorage, target, mode);
      setStoredAccessOverride(mode ? { sessionId: target, mode } : null);
    }
    if (!sessionId) {
      setDraftAccessOverride(mode);
      pendingDraftAccessRef.current = mode;
    }
  }, [currentSessionRef, sessionId]);

  const adoptDraftAccess = useCallback((newSessionId: string, adoptChatSpeed: (id: string) => void) => {
    adoptChatSpeed(newSessionId);
    grantUndoCarryRef.current = newSessionId;
    const mode = pendingDraftAccessRef.current;
    if (!mode) return;
    writeChatAccessOverride(typeof window === "undefined" ? null : window.localStorage, newSessionId, mode);
    setStoredAccessOverride({ sessionId: newSessionId, mode });
    pendingDraftAccessRef.current = null;
  }, []);

  return {
    thinkingEffort,
    setThinkingEffort,
    responseSpeed,
    setResponseSpeed,
    permissionMode,
    setPermissionMode,
    chatAccessOverride,
    effectivePermissionMode,
    buildAccess,
    setBuildAccess,
    accessRefusal,
    setAccessRefusal,
    ruledOutModesRef,
    grantUndo,
    setGrantUndo,
    accessActionBusy,
    setAccessActionBusy,
    priorChatAccessRef,
    runtimeHost,
    setRuntimeHost,
    composerHostValue,
    projectIdDraft,
    setProjectIdDraft,
    projects,
    projectsLoading,
    projectsError,
    projectsLoadedSuccessfully,
    createProject,
    createProjectOrThrow,
    confirmRoot,
    reloadProjects,
    projectSelection,
    setupCandidateRoot,
    resolvedProjectId,
    selectedProject,
    explicitNoProject,
    activeProjectRoot,
    freezeComposeContext,
    scopedDraftKey,
    retiredRailDraftKey,
    input,
    setInput,
    clearDraft,
    currentDraftKeyRef,
    promoteDraft,
    legacyDraft,
    setLegacyDraft,
    legacyHomeDraft,
    setLegacyHomeDraft,
    defaultsAlreadySaved,
    saveNewSessionDefaults,
    readingTarget,
    setReadingTarget,
    readingPin,
    changeReadingPin,
    codeReading,
    projectLaunchReady,
    projectLaunchMessage,
    projectLaunchRef,
    requestProjectRoot,
    overflowAddProject,
    projectSetupRoot,
    setProjectSetupRoot,
    setupBannerDismissed,
    dismissSetupBanner,
    setChatAccess,
    adoptDraftAccess,
  };
}
