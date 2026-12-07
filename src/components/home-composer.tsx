"use client";

import { NO_PROJECT_ID } from "@/lib/chat-projects";

import "@/styles/cave-composer.css";
import { ModelInventoryFeedback } from "@/components/model-inventory-feedback";
import "@/styles/home-composer.css";

/**
 * HomeComposer — universal intent surface; the Cave's cold-start view.
 *
 * The shell supplies the acting familiar for Chat and Task.
 */

import {
  type KeyboardEvent,
  type ReactNode,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { SessionRow } from "@/lib/types";
import type { ResolvedFamiliar } from "@/lib/familiar-resolve";
import type { InitialCommandControls } from "@/lib/command-controls";
import type { ModelControlFamily, ModelControlValues } from "@/lib/model-control-capabilities";
import { Icon } from "@/lib/icon";
import { Tabs } from "@/components/ui/tabs";
import { isRuntimeDefaultModelArg, resolveModelArg } from "@/lib/slash-model";
import {
  resolveSkillInvocation,
  buildComposerSkillPrompt,
  skillCarryOverText,
  skillComposerInsertion,
  type SkillOption,
} from "@/lib/slash-skill";
import {
  resolvePromptArg,
  promptInsertion,
  type PromptOption,
} from "@/lib/slash-prompt";
import { SkillDetailPreview } from "@/components/skill-detail-preview";
import { useAutogrowTextarea } from "@/lib/use-autogrow-textarea";
import { handlePlaceholderTab } from "@/lib/prompt-placeholders";
import { recordPromptRecent } from "@/lib/prompt-prefs";
import { SaveTemplateModal } from "@/components/save-template-modal";
import { HOME_DRAFT_KEY, readComposerDraft, useDraftPersistence } from "@/lib/use-composer-draft";
import { useComposerHistory } from "@/lib/use-composer-history";
import { useDictation } from "@/lib/voice/use-dictation";
import { useAttachmentStaging } from "@/lib/use-attachment-staging";
import { useHomeAttachmentDraft } from "@/components/home/home-attachment-draft";
import { ComposerAttachmentFeedback } from "@/components/composer-attachment-feedback";
import { useInlineSlashMenus } from "@/lib/use-inline-slash-menus";
import { canonicalize, inlineSlashCommandPrompt, splitSlashCommandPrompt } from "@/lib/slash-commands";
import { ComposerOptionsMenu, type ComposerOptionSection } from "@/components/composer-options-menu";
import { isOmnigentHostOptionId } from "@/lib/omnigent/ids";
import { ComposerPlusMenu } from "@/components/composer-plus-menu";
import { Button } from "@/components/ui/button";
import { requestSummonFamiliar } from "@/lib/summon-events";
import type { CaveProject } from "@/lib/cave-projects-types";
import { ComposerContextChips, type ComposerContextProps } from "@/components/composer-context-pill";
import { LOCAL_HOST_ID } from "@/lib/chat-hosts";
import { useKeySymbols } from "@/lib/platform-keys";
import { inventoryProvenanceLabel, useRuntimeModelInventory } from "@/lib/use-runtime-model-options";
import { canonicalHarnessId, COMPATIBILITY_ADAPTERS } from "@/lib/harness-adapters";
import { HomeSlashMenu } from "@/components/home/home-slash-menu";
import { useHomeModelState } from "@/components/home/use-home-model-state";
import { HomeFromTaskRow, type HomeTaskOrigin } from "@/components/home/home-from-task";
import { HomeContinue } from "@/components/home/home-continue";
import { PromptSnippetsModal } from "@/components/prompt-snippets-modal";
import { useAnnouncer } from "@/components/ui/live-region";
import {
  attachmentIcon,
  MAX_CHAT_ATTACHMENTS,
  MAX_CHAT_NON_IMAGE_ATTACHMENTS,
  type ChatAttachment,
} from "@/lib/chat-attachments";
import { usePromptEnhance } from "@/lib/use-prompt-enhance";
import { EnhanceStrip } from "@/components/composer-enhance";
import { CHAT_COMPOSER_PREFS_CHANGED_EVENT, readChatComposerPrefs } from "@/lib/chat-composer-prefs";
import { greetingForHour } from "@/lib/home-greeting";
import { DESTINATIONS, homeSubmitLabel, placeholderFor, type Destination } from "@/components/home/home-destinations";
import { publishBoardChanged } from "@/lib/board-cache-events";
import {
  cancelSystemBrowserUrlWindow,
  openSystemBrowserUrl,
  reserveSystemBrowserUrlWindow,
} from "@/lib/open-external";

// ─── Types ────────────────────────────────────────────────────────────────────

export type { Destination } from "@/components/home/home-destinations";

type Props = {
  /** D0 oversight consumes the shell's existing observations; no extra read. */
  overview?: ReactNode;
  familiars: ResolvedFamiliar[];
  /** True once the shell's roster fetch has settled successfully, so an
   *  empty `familiars` means "none exist" rather than "still loading". */
  rosterReady?: boolean;
  project: CaveProject | null;
  projectPending?: boolean;
  projects: CaveProject[];
  projectValue: string | null;
  onProjectChange: (id: string | null) => void;
  projectOpenRequest?: number;
  createProjectOrThrow?: ComposerContextProps["createProjectOrThrow"];
  /** The shell's answer to "Choose a project…" (#5982): opens the project
   *  picker, or the first-project gate when the familiar has none. */
  onRequestProject?: () => void;
  taskOrigin?: HomeTaskOrigin | null;
  actingFamiliarId: string | null;
  /** Resolve an actor before opening an aggregate draft’s project picker. */
  onRequestProjectActor: () => void;
  onRequestActingFamiliar: (
    actionLabel: string,
    authorityId: string,
    requiresProjectAccess: boolean,
  ) => Promise<{ familiarId: string; project: CaveProject | null } | null>;
  onValidateActingFamiliar: (
    familiarId: string,
    authorityId: string,
  ) => Promise<boolean>;
  sessions: SessionRow[];
  /** Open a new chat that sends `prompt` through ChatView's streaming path.
   *  Home never talks to the chat API itself — a fire-and-cancel send here
   *  aborts the request, which kills the harness before the transcript saves. */
  onStartChat: (
    prompt: string,
    familiarId: string,
    projectRoot: string | null,
    opts?: {
      initialControls?: InitialCommandControls;
      /** Files staged in the home composer; the opened chat auto-sends with them. */
      initialAttachments?: ChatAttachment[];
    },
  ) => void;
  onNavigateToBoard: () => void;
  onToast: (msg: string) => void;
  /** Submit a slash command. Mirrors the chat composer's escape hatch so
   *  `/inbox`, `/board`, `/remind …` etc. work from the home screen too. */
  onSlash?: (command: string, args: string) => boolean;
  /** Resume a recent chat from the Continue column's session cards. */
  onOpenSession?: (sessionId: string, familiarId: string | null) => void;
  /** Voice new-chat: start a live voice call in a brand-new chat with this
   *  familiar. The workspace pre-creates the session and routes to chat.
   *  May return a promise so the button can gate itself against rapid
   *  double-clicks while the mint is in flight. */
  onStartVoiceCall?: (familiarId: string, projectRoot: string | null) => void | Promise<void>;
};

// Persist the in-progress prompt so a page reload doesn't eat what you were
// typing on the home screen (mirrors the chat composer's draft persistence).
const HOME_DRAFT_WRITE_DELAY_MS = 250;
// Persisted ↑/↓ prompt-history recall stack for the home composer.
const HOME_HISTORY_KEY = "cave:home-composer-history:v1";
// Composer textarea growth cap — mirrors the chat composer (13 lines + padding).
const HOME_COMPOSER_MAX_HEIGHT = 332;

// ─── HomeComposer ─────────────────────────────────────────────────────────────

export function HomeComposer({
  overview,
  familiars,
  rosterReady = false,
  project, projectPending = false, projects, projectValue, onProjectChange, projectOpenRequest, createProjectOrThrow,
  onRequestProject,
  taskOrigin = null,
  actingFamiliarId,
  onRequestProjectActor,
  onRequestActingFamiliar,
  onValidateActingFamiliar,
  sessions,
  onStartChat,
  onNavigateToBoard,
  onToast,
  onSlash,
  onOpenSession,
  onStartVoiceCall,
}: Props) {
  const guidanceId = useId();
  const modeTabsId = useId();
  const modePanelId = `${modeTabsId}-input`;
  // Hydrate from the same empty draft SSR emitted, then restore local storage
  // before paint so textarea and Send-button state update in one React commit.
  const [text, setText] = useState("");
  const [composerCaret, setComposerCaret] = useState(0);
  const [draftRestored, setDraftRestored] = useState(false);
  useLayoutEffect(() => {
    const restored = readComposerDraft(HOME_DRAFT_KEY);
    setText(restored);
    setComposerCaret(restored.length);
    setDraftRestored(true);
  }, []);
  const [destination, setDestination] = useState<Destination>("chat");
  const [sending, setSending] = useState(false);
  // In-flight guard for the voice-call mint: onStartVoiceCall is an async
  // network round-trip with no guard of its own, so N rapid clicks would mint
  // N sessions and leak N-1 orphaned conversations into the thread rail.
  const [voiceCallPending, setVoiceCallPending] = useState(false);
  // Save-as-template (cave-jg6k): the Options menu action snapshots the draft
  // into the modal so edits while it is open don't mutate the form seed.
  const [saveTemplateSeed, setSaveTemplateSeed] = useState<string | null>(null);
  // Prompt-snippets browser (chat revamp 1a): the hearth card's "Show all…"
  // and the "+" menu both open the existing PromptSnippetsModal.
  const [snippetsBrowserOpen, setSnippetsBrowserOpen] = useState(false);
  // Composer "+" (chat revamp 1d): one resting utility button; the options
  // panel ("Model & tuning…") chains off the same anchor, caller-owned.
  const plusAnchorRef = useRef<HTMLButtonElement>(null);
  const [optionsOpen, setOptionsOpen] = useState(false);
  // Persisted ↑/↓ prompt-history recall — shared hook (use-composer-history);
  // home records slash commands in history too, so pushes stay at call sites.
  const { push: pushHistory, handleArrowKey } = useComposerHistory(HOME_HISTORY_KEY);
  // Composer dictation (voice new-chat): finals append to the draft for
  // review — never auto-sent. The mic hides when no ears engine exists.
  const dictation = useDictation(
    (finalText) => {
      setText((prev) => {
        const sep = prev && !/\s$/.test(prev) ? " " : "";
        return `${prev}${sep}${finalText}`;
      });
    },
    (code, hint) => onToast(hint ?? `Dictation stopped: ${code}`),
  );
  // Time-of-day greeting for the hero eyebrow. Sampled after mount (client
  // clock) so SSR markup stays deterministic — the eyebrow fades in once set.
  const [greeting, setGreeting] = useState<string | null>(null);
  useEffect(() => {
    setGreeting(greetingForHour(new Date().getHours()));
  }, []);
  const { announce } = useAnnouncer();
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const executionOptionsRef = useRef<HTMLButtonElement>(null);
  const completeComposerText = useCallback((nextText: string, nextCaret: number) => {
    setText(nextText);
    setComposerCaret(nextCaret);
    requestAnimationFrame(() => {
      const textarea = textareaRef.current;
      if (!textarea) return;
      textarea.focus();
      textarea.setSelectionRange(nextCaret, nextCaret);
    });
  }, []);
  // The document owns the Home draft through client navigation. A standalone
  // composer falls back to the same staging hook with its original local life.
  const sharedAttachments = useHomeAttachmentDraft();
  const localAttachments = useAttachmentStaging({
    onLimit: () => onToast(`Attachment limit reached (${MAX_CHAT_ATTACHMENTS} total, ${MAX_CHAT_NON_IMAGE_ATTACHMENTS} other files).`),
    onAdded: (count) => announce(`Attached ${count} file${count === 1 ? "" : "s"}`, "polite"),
  });
  const {
    attachments,
    addFiles: stageFiles,
    removeAttachment,
    clearAttachments,
    handlePaste,
    dropActive,
    dropHandlers,
    notice: attachmentNotice,
    dismissNotice: dismissAttachmentNotice,
    isReading: attachmentsReading,
    resetDropTarget,
  } = sharedAttachments ?? localAttachments;
  useEffect(() => () => resetDropTarget(), [resetDropTarget]);
  const addFiles = useCallback(async (files: FileList | File[] | null) => {
    const textarea = textareaRef.current;
    const focused = document.activeElement;
    await stageFiles(files);
    // A completed read must not move focus from evidence or Settings opened
    // while it was pending, even if Home has since mounted a new textarea.
    if (textarea?.isConnected && (document.activeElement === focused || document.activeElement === document.body)) {
      textarea.focus({ preventScroll: true });
    }
  }, [stageFiles]);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const selectedFamiliar = useMemo(
    () => familiars.find((familiar) => familiar.id === actingFamiliarId) ?? null,
    [actingFamiliarId, familiars],
  );
  const selectedFamiliarId = selectedFamiliar?.id ?? "";
  // Zero familiars (#5982): nothing can run a chat, so every launch path asks
  // for a familiar first — before any project check — and the hero offers the
  // Summoning Circle. Creation never routes through the onboarding wizard.
  const noFamiliars = rosterReady && familiars.length === 0;
  const projectUnavailable = Boolean(projectValue && projectValue !== NO_PROJECT_ID && !project);
  const [savedAccess, setSavedAccess] = useState(() => readChatComposerPrefs(null).permissionMode);
  useEffect(() => {
    const sync = () => setSavedAccess(readChatComposerPrefs(window.localStorage).permissionMode);
    sync();
    window.addEventListener("storage", sync);
    window.addEventListener(CHAT_COMPOSER_PREFS_CHANGED_EVENT, sync);
    return () => {
      window.removeEventListener("storage", sync);
      window.removeEventListener(CHAT_COMPOSER_PREFS_CHANGED_EVENT, sync);
    };
  }, []);
  const access = destination === "plan" || project?.access === "read" ? "read"
    : destination === "board" && project?.access === "write" ? "full" : savedAccess;
  const summonCtaRef = useRef<HTMLButtonElement>(null);
  const requireFamiliar = useCallback((): boolean => {
    if (!noFamiliars) return true;
    onToast("Summon a familiar before starting a chat.");
    summonCtaRef.current?.focus();
    return false;
  }, [noFamiliars, onToast]);
  const actionAuthoritySequenceRef = useRef(0);
  const resolveActionFamiliar = useCallback(async (
    actionLabel: string,
    requiresProjectAccess = true,
  ) => {
    const authorityId = `home-${++actionAuthoritySequenceRef.current}`;
    const context = await onRequestActingFamiliar(
      actionLabel,
      authorityId,
      requiresProjectAccess,
    );
    return context ? { ...context, authorityId } : null;
  }, [onRequestActingFamiliar]);
  const {
    modelState,
    modelCapabilities,
    pendingModelOverride,
    waitForRuntimeWrite,
    selectModel: handleSelectModel,
    selectRuntime: handleSelectRuntime,
  } =
    useHomeModelState(selectedFamiliarId);
  useEffect(() => {
    if (!selectedFamiliar) setOptionsOpen(false);
  }, [selectedFamiliar]);
  // Thinking · Speed chips (#5902): the same typed selected-model controls the
  // chat composer edits, picked before the first send. A model or familiar
  // switch can change the reported families or values; keep only explicit
  // picks that remain valid (chat-view parity).
  const [modelControls, setModelControls] = useState<ModelControlValues>({});
  useEffect(() => {
    setModelControls((current) => Object.fromEntries(
      Object.entries(current).filter(([family, value]) =>
        modelCapabilities.some((capability) =>
          capability.family === family && capability.values.some((option) => option.value === value),
        ),
      ),
    ) as ModelControlValues);
  }, [modelCapabilities]);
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
  const hasModelControls = Object.keys(modelControls).length > 0;
  // Host chip: where the opened chat should execute. Per-composer state, not a
  // sticky pref — mirrors the chat composer's Host chip (#2337/#2340).
  const [runtimeHost, setRuntimeHost] = useState<string | null>(null);
  const [runtimeOverride, setRuntimeOverride] = useState<{ familiarId: string; runtime: string } | null>(null);
  const submitLabel = homeSubmitLabel(destination, runtimeHost, text);
  // Carry an explicit Home model intent through the new-chat handoff. This is
  // needed even when the familiar-default PATCH is still in flight: Home
  // unmounts as soon as ChatView takes ownership of the first send.
  const initialModelOverride =
    pendingModelOverride !== undefined
      ? pendingModelOverride
      : modelState?.source === "runtime-default"
        ? ""
        : modelState?.source === "familiar-default" &&
            modelState.effectiveModel &&
            modelState.effectiveModel !== "unknown"
          ? modelState.effectiveModel
          : undefined;
  const initialChatControls: InitialCommandControls | undefined =
    runtimeHost || initialModelOverride !== undefined || hasModelControls
      ? {
          ...(runtimeHost ? { runtimeHost } : {}),
          ...(initialModelOverride !== undefined
            ? { modelOverride: initialModelOverride, modelOverrideScope: "next-message" as const }
            : {}),
          // Thinking · Speed picks ride the handoff so the opened chat's first
          // send and its chips start from the same selection (#5902).
          ...(hasModelControls ? { modelControls } : {}),
        }
      : undefined;
  const selectedProjectRoot = project?.root ?? "";
  const selectedRuntime = canonicalHarnessId(
    modelState?.harness ?? selectedFamiliar?.harness ?? selectedFamiliar?.defaultHarness ?? "claude",
  );
  const runtimeModelInventory = useRuntimeModelInventory(selectedRuntime, selectedFamiliarId, modelState?.runtime, runtimeHost);
  const runtimeModelOptions = runtimeModelInventory.models;
  const runtimeOwnsDefault = runtimeModelInventory.defaultOwner === "runtime";
  const effectiveModel =
    modelState?.effectiveModel && modelState.effectiveModel !== "unknown"
      ? modelState.effectiveModel
      : "";
  // Keep a safe custom or stale-but-persisted model visible even when live
  // discovery has not returned it. Hiding it as the empty default would make
  // the picker look cleared while the next send still uses that model.
  const selectedModelId = effectiveModel;
  const keys = useKeySymbols();
  const runtimeSectionOptions = useMemo(
    () =>
      COMPATIBILITY_ADAPTERS.filter((adapter) => adapter.chatSupported).map((adapter) => ({
        value: adapter.id,
        label: adapter.label,
      })),
    [],
  );
  const selectHomeModel = useCallback((id: string) => {
    if (!selectedFamiliarId) {
      onToast("Choose one familiar in the rail before changing models.");
      return false;
    }
    handleSelectModel(id);
    onToast(`Model set to ${id}.`);
    setText("");
    return true;
  }, [handleSelectModel, onToast, selectedFamiliarId]);

  // Inline slash menus (/command listbox + Skills group, /model, /skill,
  // /prompt pickers) — shared hook (use-inline-slash-menus). What a pick DOES
  // stays home's: model picks toast + clear, skill picks start a new chat
  // (invokeSkill), prompts insert-for-editing, and Enter on a command (or
  // nothing highlighted) falls through to handleSubmit. Highlighted commands
  // dispatch the active invocation directly so surrounding prose is not sent
  // to the harness.
  const modelHarness = canonicalHarnessId(
    modelState?.harness ?? selectedFamiliar?.harness ?? "claude",
  );
  const {
    skills,
    prompts,
    slashSuggestions,
    skillCommandRows,
    modelOptions,
    skillOptions,
    promptOptions,
    modelMenuActive,
    skillMenuActive,
    promptMenuActive,
    menuOpen,
    slashIdx,
    setSlashIdx,
    slashListboxId,
    completeCommand,
    handleKeyDown: handleMenuKey,
  } = useInlineSlashMenus({
    text: destination === "plan" ? "" : text,
    setText,
    caret: composerCaret,
    onCompleteText: completeComposerText,
    modelHarness,
    modelOptionsOverride: runtimeModelOptions,
    onPickModel: selectHomeModel,
    onPickSkill: (s) => invokeSkill(s),
    onInsertPrompt: (p) => insertPromptTemplate(p),
    onRunCommand: (cmd) => {
      void handleSubmit(inlineSlashCommandPrompt(text, composerCaret, cmd.name));
    },
    onNoMatchEnter: () => { void handleSubmit(); },
  });

  // Invoke a skill from home = open a new chat that asks the familiar to run
  // it. Whatever is already in the composer is CARRIED into the invocation as
  // the operator's message rather than discarded. A skill with an
  // argument-hint autofills `/skill <id> ` for argument editing instead of
  // starting immediately, but only over scaffolding; picking again on the
  // filled text (or a hint-less skill) starts the chat. Mirrors chat-view's
  // invokeSkillOption.
  const invokeSkill = useCallback(
    async (skill: SkillOption, args = "") => {
      const filled = `/skill ${skill.id}`;
      const carried = skillCarryOverText(text);
      if (
        skill.argumentHint &&
        !args &&
        !carried &&
        text.trim().toLowerCase() !== filled.toLowerCase()
      ) {
        setText(`${filled} `);
        textareaRef.current?.focus();
        return false;
      }
      if (!requireFamiliar()) return false;
      if (!project) {
        onToast("Choose a project before running a skill.");
        onRequestProject?.();
        return false;
      }
      const actionFamiliar = await resolveActionFamiliar("Run skill");
      if (!actionFamiliar) return false;
      const { familiarId: actionFamiliarId, authorityId } = actionFamiliar;
      if (!(await waitForRuntimeWrite())) {
        onToast("Runtime selection could not be saved; chat was not started.");
        return false;
      }
      if (!(await onValidateActingFamiliar(actionFamiliarId, authorityId))) return false;
      setText("");
      onStartChat(buildComposerSkillPrompt(skill, text, args), actionFamiliarId, selectedProjectRoot, {
        initialControls: initialChatControls,
      });
      return true;
    },
    [
      resolveActionFamiliar,
      onValidateActingFamiliar,
      project,
      selectedProjectRoot,
      runtimeHost,
      initialChatControls,
      onStartChat,
      onToast,
      onRequestProject,
      requireFamiliar,
      text,
    ],
  );

  // Drop a prompt template into the composer for editing — never a start.
  // When the body carries a {{placeholder}}, select the first one so typing
  // replaces it; otherwise park the caret at the end. Mirrors chat-view.
  // (Distinct from insertPrompt below — the suggestion pills' plain-string
  // insert.)
  const insertPromptTemplate = useCallback(
    (p: PromptOption) => {
      const ins = promptInsertion(p);
      recordPromptRecent(p.id);
      setText(ins.text);
      setSlashIdx(0);
      announce("Prompt inserted — edit and send.");
      requestAnimationFrame(() => {
        const el = textareaRef.current;
        if (!el) return;
        el.focus();
        if (ins.selectStart !== undefined && ins.selectEnd !== undefined) {
          el.setSelectionRange(ins.selectStart, ins.selectEnd);
        } else {
          el.setSelectionRange(ins.text.length, ins.text.length);
        }
      });
    },
    [announce],
  );

  // Persist the draft so a reload restores it; cleared when the input empties
  // (e.g. after a send), so sent prompts don't reappear. Shared hook —
  // debounce + remove-on-empty semantics live in use-composer-draft.
  // Strict Mode replays cleanup before restoration commits; do not flush the
  // empty SSR draft over the stored message during that replay.
  const { clearNow: clearDraft } = useDraftPersistence(HOME_DRAFT_KEY, text, HOME_DRAFT_WRITE_DELAY_MS, {
    enabled: draftRestored,
  });


  // Offer initial focus only while the user has not focused another control.
  // A lazy dialog may not exist yet when its search trigger is clicked; do
  // not steal that trigger before the dialog captures its return target.
  useEffect(() => {
    const timer = setTimeout(() => {
      if (document.querySelector('[role="dialog"][aria-modal="true"]')) return;
      if (document.activeElement !== document.body) return;
      textareaRef.current?.focus();
    }, 80);
    return () => clearTimeout(timer);
  }, []);

  // Maps a familiar id to its display name for the Continue column.
  const familiarNameById = useMemo(() => {
    const m = new Map<string, string>();
    for (const f of familiars) m.set(f.id, f.display_name);
    return m;
  }, [familiars]);

  const subtitle = noFamiliars ? "Summon a familiar to get started." : null;
  const projectBlocked = projectUnavailable && !(destination === "chat" && runtimeHost && isOmnigentHostOptionId(runtimeHost));
  const planRuntimeBlocked = destination === "plan" && runtimeHost !== null && isOmnigentHostOptionId(runtimeHost);
  const taskTitleMissing = destination === "board" && !text.trim() && attachments.length > 0;
  const submitStatus = taskTitleMissing ? "Add a task title."
    : !rosterReady && text.trim() ? "Checking familiars…" : null;

  // Auto-grow textarea — chat-composer sizing, shared hook (use-autogrow-textarea).
  useAutogrowTextarea(textareaRef, text, {
    fallbackMaxHeight: HOME_COMPOSER_MAX_HEIGHT,
  });


  // Prompt enhancement (cave-b6c2): the shared model-backed hook — a streamed
  // rewrite from the selected familiar (no scripted fallback; failures keep
  // the draft), plus the race-safe apply/suggest/revert state machine.
  const promptEnhance = usePromptEnhance({
    draft: text,
    setDraft: setText,
    familiarId: selectedFamiliarId || null,
    mode: destination === "board" ? "task" : "chat",
    context: {
      activeProject: project
        ? { name: project.name, root: project.root }
        : null,
      selectedFiles: attachments.map((attachment) => attachment.name),
    },
    disabled: sending,
  });

  // A suggestion pill inserts its prompt (never auto-sends) and returns focus
  // so the user can edit before sending.
  const insertPrompt = useCallback((prompt: string) => {
    setText(prompt);
    promptEnhance.reset();
    setTimeout(() => textareaRef.current?.focus(), 0);
  }, [promptEnhance.reset]);

  const handleSubmit = useCallback(async (promptOverride?: string) => {
    const prompt = (promptOverride ?? text).trim();
    // Allow an attachments-only send (chat can carry files with no text); every
    // other path still needs a prompt and is guarded per-destination below.
    if ((!prompt && attachments.length === 0) || sending || attachmentsReading) return;

    // Slash commands bypass the destination model entirely — same contract
    // as the chat composer's slash dispatch.
    if (destination !== "plan" && prompt.startsWith("/")) {
      const { token: rawCmd, args } = splitSlashCommandPrompt(prompt);
      const command = canonicalize(rawCmd) ?? rawCmd;
      if (command === "/model") {
        if (!selectedFamiliarId) {
          onToast("Choose one familiar in the rail before changing models.");
          return;
        }
        pushHistory(prompt);
        setText("");
        if (!args.trim()) {
          const current =
            modelState?.effectiveModel && modelState.effectiveModel !== "unknown"
              ? modelState.effectiveModel
              : null;
          onToast(current ? `Model: ${current}` : "Type /model <id> to pick a model.");
          return;
        }
        if (isRuntimeDefaultModelArg(args)) {
          handleSelectModel(null);
          onToast("Model reset to the runtime default.");
          return;
        }
        const id = resolveModelArg(
          args,
          modelHarness,
          runtimeModelOptions,
          runtimeModelInventory.allowCustom,
        );
        if (!id) {
          onToast(`Unknown model "${args.trim()}".`);
          return;
        }
        handleSelectModel(id);
        onToast(`Model set to ${id}.`);
        return;
      }
      if (command === "/skill" || command === "/skills") {
        if (!args.trim()) {
          pushHistory(prompt);
          setText("");
          onToast("Type /skill <name>, or pick one from the menu.");
          return;
        }
        const invocation = resolveSkillInvocation(args, skills);
        if (!invocation) {
          // Keep the text so a typo is fixable — clearing it would discard the
          // operator's message along with the command.
          pushHistory(prompt);
          onToast(`Unknown skill "${args.trim()}".`);
          return;
        }
        if (await invokeSkill(invocation.skill, invocation.args)) pushHistory(prompt);
        return;
      }
      if (command === "/prompt" || command === "/prompts") {
        pushHistory(prompt);
        if (!args.trim()) {
          setText("");
          onToast("Type /prompt <name>, or pick one from the menu.");
          return;
        }
        const template = resolvePromptArg(args, prompts);
        if (!template) {
          setText("");
          onToast(`Unknown prompt "${args.trim()}".`);
          return;
        }
        insertPromptTemplate(template);
        return;
      }
      if (command === "/new") {
        if (!requireFamiliar()) return;
        const actionFamiliar = await resolveActionFamiliar("Start new chat");
        if (!actionFamiliar) return;
        const { familiarId: actionFamiliarId, authorityId } = actionFamiliar;
        if (!(await onValidateActingFamiliar(actionFamiliarId, authorityId))) return;
        pushHistory(prompt);
        setText("");
        clearDraft();
        clearAttachments();
        onStartChat("", actionFamiliarId, actionFamiliar.project?.root ?? null, {
          initialControls: initialChatControls,
        });
        return;
      }
      const handled = onSlash?.(command, args) ?? false;
      if (handled) {
        pushHistory(prompt);
        setText("");
        return;
      }
      if (!requireFamiliar()) return;
      if (!project) {
        onToast("Choose a project before running this command.");
        onRequestProject?.();
        return;
      }
      const actionFamiliar = await resolveActionFamiliar("Run command");
      if (!actionFamiliar) return;
      const { familiarId: actionFamiliarId, authorityId } = actionFamiliar;
      if (!(await waitForRuntimeWrite())) {
        onToast("Runtime selection could not be saved; chat was not started.");
        return;
      }
      if (!(await onValidateActingFamiliar(actionFamiliarId, authorityId))) return;
      pushHistory(prompt);
      setText("");
      clearDraft();
      clearAttachments();
      onStartChat(prompt, actionFamiliarId, selectedProjectRoot, {
        initialControls: initialChatControls,
      });
      return;
    }

    if (projectBlocked) {
      if (!projectPending) onRequestProject?.();
      return;
    }
    if (destination === "board" && !prompt) {
      onToast("Add a task title.");
      return;
    }
    if (destination === "plan" && runtimeHost && isOmnigentHostOptionId(runtimeHost)) {
      onToast("Choose a local or SSH host to start a read-only planning chat.");
      return;
    }
    const actionLabel = homeSubmitLabel(destination, runtimeHost, prompt);
    const isOmnigentRun = actionLabel === "Start Omnigent run";
    if (!requireFamiliar()) return;
    const actionFamiliar = await resolveActionFamiliar(actionLabel, !isOmnigentRun);
    if (!actionFamiliar) return;
    const { familiarId: actionFamiliarId, authorityId } = actionFamiliar;
    if (destination !== "board" && !isOmnigentRun && !(await waitForRuntimeWrite())) {
      onToast("Runtime selection could not be saved; chat was not started.");
      return;
    }
    // Host chip on Omnigent fleet → create session on the control plane (not Cave chat stream).
    if (runtimeHost && prompt && isOmnigentRun) {
        const systemBrowserReservation = reserveSystemBrowserUrlWindow();
        let systemBrowserReservationConsumed = false;
        try {
          const { startOmnigentRunFromBrowser } = await import("@/lib/omnigent/browser-run");
          if (!(await onValidateActingFamiliar(actionFamiliarId, authorityId))) return;
          setSending(true);
          const result = await startOmnigentRunFromBrowser({
            prompt,
            runtimeHost,
            familiarId: actionFamiliarId,
            title: prompt.slice(0, 80),
            source: "cave-home",
          });
          if (!result.ok) {
            onToast(result.error);
            return;
          }
          pushHistory(prompt);
          setText("");
          clearDraft();
          clearAttachments();
          onToast("Omnigent session started — opening…");
          systemBrowserReservationConsumed = true;
          void openSystemBrowserUrl(result.webUrl, { reservation: systemBrowserReservation });
        } finally {
          if (!systemBrowserReservationConsumed) {
            cancelSystemBrowserUrlWindow(systemBrowserReservation);
          }
          setSending(false);
        }
        return;
    }

    try {
      switch (destination) {
        case "plan":
        case "chat": {
          if (!(await onValidateActingFamiliar(actionFamiliarId, authorityId))) break;
          pushHistory(prompt);
          setSending(true);
          // Hand the prompt to ChatView, which owns the streaming send. Doing
          // the send here and canceling on the session event aborts the
          // request server-side — the harness is killed mid-run and the
          // transcript never saves, so the opened chat 404s.
          // ComposerAttachment carries a local `id` (extra vs ChatAttachment);
          // it's harmless downstream (normalized away before persistence).
          const outgoing: ChatAttachment[] | undefined = attachments.length ? attachments : undefined;
          setText("");
          // Clear the persisted draft synchronously: onStartChat unmounts this
          // composer, which cancels the debounced draft-write effect before it
          // can flush the empty text — otherwise the sent prompt resurrects on
          // the next Home visit.
          clearDraft();
          clearAttachments();
          promptEnhance.reset();
          const planning = destination === "plan";
          const request = planning
            ? ["Draft a step-by-step plan for the request below. Identify any open questions and how to verify the result. Stop after presenting the plan.", prompt].filter(Boolean).join("\n\n")
            : prompt;
          onStartChat(request, actionFamiliarId, actionFamiliar.project?.root ?? null, {
            initialControls: { ...initialChatControls, permissionMode: planning || actionFamiliar.project?.access === "read" ? "read" : savedAccess },
            initialAttachments: outgoing,
          });
          break;
        }
        case "board": {
          if (!(await onValidateActingFamiliar(actionFamiliarId, authorityId))) break;
          pushHistory(prompt);
          setSending(true);
          const res = await fetch("/api/board", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
              title: prompt,
              // Attribute the card to the shell-authorized acting familiar.
              familiarId: actionFamiliarId,
              projectId: actionFamiliar.project?.id ?? null,
              familiarWorkspace: !actionFamiliar.project,
              // Files staged on the composer ride onto the task card. The route
              // stores them lean (metadata + text; image data URLs stripped).
              attachments: attachments.length ? attachments : undefined,
            }),
          });
          const json = (await res.json().catch(() => ({ ok: false }))) as { ok: boolean };
          if (json.ok) {
            // BoardView is normally unmounted while Home is active. Tell the
            // workspace-owned warm cache about this write before navigating so
            // the new card cannot be hidden behind a fresh warm snapshot.
            publishBoardChanged();
            setText(""); clearDraft(); clearAttachments(); promptEnhance.reset(); onNavigateToBoard();
          }
          else onToast("Task card creation failed.");
          break;
        }
      }
    } finally {
      setSending(false);
    }
  }, [
    text,
    destination,
    project,
    selectedProjectRoot,
    resolveActionFamiliar,
    projectBlocked,
    projectPending,
    savedAccess,
    onValidateActingFamiliar,
    modelState,
    modelHarness,
    runtimeModelOptions,
    runtimeModelInventory.allowCustom,
    runtimeHost,
    initialChatControls,
    waitForRuntimeWrite,
    sending,
    attachments,
    attachmentsReading,
    clearDraft,
    clearAttachments,
    pushHistory,
    handleSelectModel,
    onSlash,
    onStartChat,
    onNavigateToBoard,
    onToast,
    onRequestProject,
    requireFamiliar,
    skills,
    invokeSkill,
    prompts,
    insertPromptTemplate,
    promptEnhance.reset,
  ]);

  const handleKeyDown = useCallback(
    (e: KeyboardEvent<HTMLTextAreaElement>) => {
      // ⌘⇧A opens the attach picker — the "+" menu's Attach-file shortcut.
      if ((e.metaKey || e.ctrlKey) && e.shiftKey && (e.key === "a" || e.key === "A")) {
        e.preventDefault();
        if (!sending && attachments.length < MAX_CHAT_ATTACHMENTS) fileInputRef.current?.click();
        return;
      }
      // The inline menus (Esc-dismiss, ↑↓/Tab/Enter across all four pickers)
      // take priority over history/submit while one is open — shared hook.
      if (handleMenuKey(e)) return;
      // Tab cycles {{placeholder}} tokens left in the draft (Shift+Tab
      // reverses; Tab on a selected {{name|default}} accepts the default).
      // After the menus — they own Tab-complete while open — and only when a
      // token exists, so native focus-move survives (a11y).
      if (handlePlaceholderTab(e, textareaRef.current, setText)) return;
      // plain Enter sends; Shift+Enter inserts newline. `isComposing` is true
      // for the Enter that confirms an IME candidate (CJK/pinyin/kana) —
      // treating it as "send" would fire a half-composed prompt and destroy
      // the candidate selection, so let the IME keep it (mirrors chat-view).
      if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
        e.preventDefault();
        void handleSubmit();
        return;
      }
      if (handleArrowKey(e, text, setText)) return;
    },
    [handleMenuKey, handleSubmit, handleArrowKey, text, sending, attachments.length],
  );

  return (
    <div className="home-composer-root" data-overview={overview ? true : undefined}>
      {/* The hearth card (chat revamp 1a): one centered panel holding the
          greeting, the composer, and the resume/work/snippet sections. */}
      <div className="home-hearth-card">

      {/* Headline — presence kicker over the display face, then a one-line
          live-context subtitle (familiar · role · model). */}
      <div className="home-composer-hero">
        {!overview ? <p className={`home-composer-eyebrow${greeting ? " is-ready" : ""}`}>
          <span className="home-composer-eyebrow-dot" aria-hidden />
          {greeting ?? "\u00A0"}
        </p> : null}
        {overview ? <h2 className="home-composer-headline">{destination === "plan" ? "Draft a plan" : destination === "board" ? "Create a task" : "Start a conversation"}</h2> : <h1 className="home-composer-headline">What are we casting today?</h1>}
        {subtitle ? <p className="home-composer-guidance" id={guidanceId}>{subtitle}</p> : null}
      </div>

      {/* Composer card — wrapped so the slash menu can render above the
          card without being clipped by the card's `overflow: hidden`. */}
      <div className="home-composer-card-wrap">

        {/* Slash suggestion popover — anchored above the card so it doesn't
            push the rest of the layout when it opens. */}
        {modelMenuActive && modelOptions ? (
          <HomeSlashMenu
            listboxId={slashListboxId}
            ariaLabel="Models"
            items={modelOptions.map((m) => ({ key: m.id, name: m.label, desc: m.id }))}
            activeIndex={slashIdx}
            footer={<><ModelInventoryFeedback runtime={modelHarness} modelInventory={runtimeModelInventory} modelCount={runtimeModelOptions.length} /><span>↑↓ navigate · Enter switch · Esc cancel</span></>}
            onHover={setSlashIdx}
            onPick={(i) => {
              const m = modelOptions[i];
              if (!m) return;
              if (selectHomeModel(m.id)) textareaRef.current?.focus();
            }}
          />
        ) : skillMenuActive && skillOptions ? (
          <HomeSlashMenu
            listboxId={slashListboxId}
            ariaLabel="Skills"
            items={skillOptions.map((s) => ({ key: s.id, name: s.name, desc: s.description || s.id }))}
            activeIndex={slashIdx}
            footer="↑↓ navigate · Enter run · Tab complete · Esc cancel"
            onHover={setSlashIdx}
            onPick={(i) => {
              const s = skillOptions[i];
              if (s) invokeSkill(s);
            }}
            preview={<SkillDetailPreview skill={skillOptions[slashIdx] ?? skillOptions[0] ?? null} />}
          />
        ) : promptMenuActive && promptOptions ? (
          <HomeSlashMenu
            listboxId={slashListboxId}
            ariaLabel="Prompts"
            items={promptOptions.map((p) => ({ key: p.id, name: p.name, desc: p.description || p.id }))}
            activeIndex={slashIdx}
            footer="↑↓ navigate · Enter insert · Tab complete · Esc cancel"
            onHover={setSlashIdx}
            onPick={(i) => {
              const p = promptOptions[i];
              if (p) insertPromptTemplate(p);
            }}
          />
        ) : slashSuggestions.length > 0 || skillCommandRows.length > 0 ? (
          <HomeSlashMenu
            listboxId={slashListboxId}
            ariaLabel="Slash commands"
            items={[
              ...slashSuggestions.map((cmd) => ({
                key: cmd.name,
                name: cmd.name,
                desc: cmd.description,
                arg: cmd.argPlaceholder || undefined,
              })),
              // Matching skills ride under the commands — one list, one index.
              ...skillCommandRows.map((s) => ({
                key: `skill-${s.id}`,
                name: s.name,
                desc: `Skill · ${s.description || s.id}`,
                arg: s.argumentHint || undefined,
              })),
            ]}
            activeIndex={slashIdx}
            footer="↑↓ navigate · Enter run · Tab complete · type space to dismiss"
            onHover={setSlashIdx}
            onPick={(i) => {
              const cmd = slashSuggestions[i];
              const s = skillCommandRows[i - slashSuggestions.length];
              if (cmd) {
                completeCommand(cmd.name, Boolean(cmd.argPlaceholder));
                textareaRef.current?.focus();
              } else if (s) {
                invokeSkill(s);
              }
            }}
          />
        ) : null}

        {/* Composer actions sit below the input, with context pickers in the footer. */}
        <div
          className={`home-composer-card cave-composer-panel${dropActive ? " is-drop-active" : ""}`}
          {...dropHandlers}
          onDrop={(event) => {
            dropHandlers.onDrop(event);
            if (event.defaultPrevented) textareaRef.current?.focus({ preventScroll: true });
          }}
        >
          {dropActive ? (
            <div className="hc-drop-overlay" aria-hidden="true">
              <div className="hc-drop-overlay-inner">
                <Icon name="ph:paperclip" width={16} aria-hidden />
                <span>Drop files to attach</span>
              </div>
            </div>
          ) : null}

        {/* Staged attachments — chat-style strip above the textarea, plus a
            count + clear-all header (each chip has its own remove control). */}
        <ComposerAttachmentFeedback
          notice={attachmentNotice}
          reading={attachmentsReading}
          onDismiss={() => { dismissAttachmentNotice(); textareaRef.current?.focus(); }}
        />
        {attachments.length > 0 && (
          <div className="hc-attachments-wrap">
            <div className="hc-attachments-head">
              <span className="hc-attachments-count">{attachments.length}/{MAX_CHAT_ATTACHMENTS} attached</span>
              <button
                type="button"
                className="hc-attachments-clear focus-ring"
                onClick={() => {
                  clearAttachments();
                  announce("Attachments cleared.");
                  textareaRef.current?.focus();
                }}
                disabled={sending}
              >
                Clear all
              </button>
            </div>
          <ul className="hc-attachments" aria-label="Attachments">
            {attachments.map((att) => {
              const isImage = (att.mimeType ?? att.type)?.startsWith("image/");
              return (
              <li key={att.id} className="hc-attachment">
                {isImage && att.dataUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={att.dataUrl} alt="" aria-hidden className="hc-attachment-thumb" />
                ) : (
                  <Icon name={attachmentIcon(att)} width={12} className="hc-attachment-icon" aria-hidden />
                )}
                <span className="hc-attachment-name" title={att.name}>{att.name}</span>
                <button
                  type="button"
                  className="hc-attachment-remove composer-attachment-remove focus-ring"
                  onClick={() => {
                    removeAttachment(att.id);
                    announce(`Removed ${att.name}.`);
                    textareaRef.current?.focus();
                  }}
                  aria-label={`Remove ${att.name}`}
                  title="Remove"
                >
                  <Icon name="ph:x" width={10} aria-hidden />
                </button>
              </li>
              );
            })}
          </ul>
          </div>
        )}

        {/* Textarea */}
        <div className="cave-composer-input-wrap" role="tabpanel" id={modePanelId} aria-labelledby={`${modeTabsId}-tab-${destination}`}>
        <textarea
          ref={textareaRef}
          className="hc-textarea cave-composer-input w-full resize-none bg-transparent px-4 pt-3 pb-2 leading-6 text-[var(--text-primary)] outline-none placeholder:text-[var(--text-muted)] md:text-sm"
          placeholder={placeholderFor(destination, selectedFamiliar?.display_name ?? null)}
          rows={3}
          value={text}
          readOnly={!draftRestored}
          onChange={(e) => {
            setText(e.target.value);
            setComposerCaret(e.target.selectionStart ?? e.target.value.length);
          }}
          onSelect={(e) => setComposerCaret(e.currentTarget.selectionStart ?? e.currentTarget.value.length)}
          onClick={(e) => setComposerCaret(e.currentTarget.selectionStart ?? e.currentTarget.value.length)}
          onKeyUp={(e) => setComposerCaret(e.currentTarget.selectionStart ?? e.currentTarget.value.length)}
          onPaste={handlePaste}
          onKeyDown={handleKeyDown}
          disabled={sending}
          aria-label={destination === "board" ? "Task description" : destination === "plan" ? "Plan request" : "Chat message"}
          aria-describedby={subtitle ? guidanceId : undefined}
          aria-autocomplete="list"
          aria-haspopup="listbox"
          aria-expanded={menuOpen}
          aria-controls={menuOpen ? slashListboxId : undefined}
          aria-activedescendant={
            menuOpen ? `${slashListboxId}-opt-${slashIdx}` : undefined
          }
          inputMode="text"
          enterKeyHint="send"
        />
        </div>

        {/* Enhance status strip (shared): streaming preview, apply/dismiss
            for late arrivals, one-tap revert after an in-place apply. */}
        <EnhanceStrip
          state={promptEnhance.state}
          onApply={promptEnhance.apply}
          onDismiss={promptEnhance.dismiss}
          onRevert={promptEnhance.revert}
          onCancel={promptEnhance.cancel}
          onRetry={promptEnhance.retry}
          onFocusComposer={() => textareaRef.current?.focus()}
        />

        {dictation.listening ? (
          <div className="hc-dictation-caption">
            {dictation.partial || "Listening…"}
          </div>
        ) : null}

        {/* Controls — reference layout: `+` attach and the Chat/Task pills sit
            bottom-left inside the card; the model chip, voice, enhance, and
            send hug the right. Context pickers move to the footer band. */}
        <div className="cave-composer-controls">
          <input
            ref={fileInputRef}
            type="file"
            multiple
            className="hc-file-input"
            onChange={(e) => { void addFiles(e.target.files); e.target.value = ""; }}
            tabIndex={-1}
            aria-hidden
          />
          <div className="cave-composer-control-row">
            <div className="cave-composer-utility-row">
              {/* One resting utility button (chat revamp 1d): attach,
                  dictation, voice call, enhance, and the Model & tuning
                  panel all fold behind the "+". Item gates mirror the
                  standalone buttons they replace. */}
              <ComposerPlusMenu
                triggerRef={plusAnchorRef}
                attach={{
                  onSelect: () => fileInputRef.current?.click(),
                  disabled: sending || attachments.length >= MAX_CHAT_ATTACHMENTS,
                  hint: keys.mod === "⌘" ? "⌘⇧A" : "Ctrl+Shift+A",
                }}
                skills={{
                  onPickSkill: (skill) => {
                    // Keep whatever is already typed — it becomes the skill's
                    // arguments on send instead of being overwritten.
                    const ins = skillComposerInsertion(text, skill);
                    setText(ins.text);
                    textareaRef.current?.focus();
                    requestAnimationFrame(() =>
                      textareaRef.current?.setSelectionRange(ins.caret, ins.caret),
                    );
                  },
                }}
                connectors
                dictation={
                  dictation.available
                    ? {
                        listening: dictation.listening,
                        toggle: dictation.toggle,
                        disabled: sending && !dictation.listening,
                      }
                    : undefined
                }
                call={
                  onStartVoiceCall
                    ? {
                        onSelect: async () => {
                          if (voiceCallPending) return;
                          if (!requireFamiliar()) return;
                          if (!project) {
                            onToast("Choose a project before starting a voice call.");
                            onRequestProject?.();
                            return;
                          }
                          const actionFamiliar = await resolveActionFamiliar("Start voice call");
                          if (!actionFamiliar) return;
                          const { familiarId: actionFamiliarId, authorityId } = actionFamiliar;
                          if (!(await onValidateActingFamiliar(actionFamiliarId, authorityId))) return;
                          setVoiceCallPending(true);
                          try {
                            await onStartVoiceCall(actionFamiliarId, project?.root ?? null);
                          } finally {
                            setVoiceCallPending(false);
                          }
                        },
                        disabled: sending || voiceCallPending,
                      }
                    : undefined
                }
                enhance={{
                  onEnhance: promptEnhance.enhance,
                  disabled: sending || !text.trim(),
                  loading: promptEnhance.state.phase === "loading",
                  unavailableReason: promptEnhance.unavailableReason,
                }}
                promptSnippets={{ onSelect: () => setSnippetsBrowserOpen(true) }}
              />
              <Tabs
                variant="segment"
                size="sm"
                className="hc-modes"
                ariaLabel="Composer mode"
                idPrefix={modeTabsId}
                activateOnFocus
                items={DESTINATIONS.map(({ value, label, icon }) => ({
                  id: value, label, icon, disabled: sending, controlsId: modePanelId,
                }))}
                value={destination}
                onChange={setDestination}
              />

            </div>
            <div className="cave-composer-submit-row">
              {noFamiliars ? (
                <Button ref={summonCtaRef} variant="primary" size="sm" onClick={() => requestSummonFamiliar()}>
                  Summon a familiar
                </Button>
              ) : projectBlocked ? (
                <>
                  <span role="status" className="home-composer-recovery">
                    {projectPending ? "Checking project access…" : "Project unavailable"}
                  </span>
                  {!projectPending ? <Button variant="primary" size="sm" onClick={onRequestProject}>Choose a project</Button> : null}
                </>
              ) : planRuntimeBlocked ? (
                <>
                  <span role="status" className="home-composer-recovery">Plan needs a chat runtime.</span>
                  <Button variant="primary" size="sm" onClick={() => setOptionsOpen(true)}>Choose runtime</Button>
                </>
              ) : (<>
                {submitStatus ? <span role="status" className="home-composer-recovery">{submitStatus}</span> : null}
                <Button
                  variant="primary"
                  size="sm"
                  onClick={() => void handleSubmit()}
                  disabled={(!text.trim() && attachments.length === 0) || !rosterReady || attachmentsReading || taskTitleMissing || sending}
                  className="home-composer-send"
                  title={`${submitLabel} (${keys.enter})`}
                  aria-label={submitLabel}
                  aria-busy={sending || undefined}
                >
                  {sending ? "Starting…" : destination === "chat" && submitLabel === "Send message" ? "Send" : submitLabel}
                </Button>
              </>)}
            </div>
          </div>

          {/* Runtime and model share one Home context control. */}
          <ComposerOptionsMenu
            open={optionsOpen}
            onOpenChange={setOptionsOpen}
            anchorRef={executionOptionsRef}
            hostValue={runtimeHost ?? LOCAL_HOST_ID}
            onHostPick={setRuntimeHost}
            disabled={sending || !selectedFamiliar}
            onSaveAsTemplate={() => setSaveTemplateSeed(text)}
            saveAsTemplateDisabled={!text.trim()}
            indicator={Boolean(runtimeHost)}
            sections={[
              {
                id: "runtime",
                label: "Runtime",
                value: selectedRuntime,
                options: runtimeSectionOptions,
                onChange: (id: string) => {
                  setRuntimeOverride({ familiarId: selectedFamiliarId, runtime: id });
                  handleSelectRuntime(id);
                },
              } satisfies ComposerOptionSection,
              ...(runtimeOwnsDefault || runtimeModelOptions.length > 0 || runtimeModelInventory.loading
                ? [{
                    id: "model",
                    label: `Model · ${inventoryProvenanceLabel(runtimeModelInventory.provenance, runtimeModelInventory.loading)}`,
                    value: selectedModelId,
                    showUnlistedValue: true,
                    options: [
                      {
                        value: "",
                        label: "Runtime default",
                      },
                      ...runtimeModelOptions.map((m) => ({ value: m.id, label: m.label })),
                    ],
                    onChange: (id: string) => handleSelectModel(id || null),
                  } satisfies ComposerOptionSection]
                : []),
            ]}
          />
        </div>
        {/* Footer toolbar — a clean bottom bar inside the composer. The left
            cluster carries project + model as two SEPARATE labelled chips
            (shared ComposerContextChips grammar with the chat composer,
            cave-g21f; home passes no git root, so no branch chip). The
            segmented Chat/Task control and attach live in the control row
            above. Send hugs bottom-right, vertically aligned. */}
        <div className="cave-composer-footer-band home-composer-toolbar">
          <div className="home-composer-toolbar__left">
            <span className="home-composer-context-label">Familiar <strong>{selectedFamiliar?.display_name ?? "Choose on send"}</strong></span>
            <ComposerContextChips
              showProjectLabel
              showExecution={false}
              projects={projects}
              projectValue={projectValue ?? NO_PROJECT_ID}
              allowNoProject
              projectOpenRequest={projectOpenRequest}
              onRequestProjectActor={!sending && rosterReady && !selectedFamiliar && !noFamiliars ? onRequestProjectActor : undefined}
              createProjectOrThrow={createProjectOrThrow}
              onProjectChange={onProjectChange}
              familiarId={selectedFamiliarId || null}
              runtime={selectedRuntime}
              executionRuntime={runtimeHost && runtimeHost !== LOCAL_HOST_ID
                ? `ssh:${runtimeHost}`
                : modelState?.runtime ?? (modelState ? "local" : null)}
              modelValue={selectedModelId}
              modelOptions={runtimeModelOptions}
              modelInventory={runtimeModelInventory}
              onPickRuntime={handleSelectRuntime}
              onPickModel={handleSelectModel}
              modelCapabilities={modelCapabilities}
              modelControls={modelControls}
              onModelControlChange={handleModelControlChange}
              disabled={sending || !selectedFamiliar}
            />
            <span className="home-composer-context-label home-composer-context-access">Access <strong>{projectBlocked ? "Unavailable" : access === "read" ? "Read-only" : "Full"}</strong></span>
            <Button ref={executionOptionsRef} variant="ghost" size="xs" aria-expanded={optionsOpen}
              disabled={sending || !selectedFamiliar}
              aria-label="Runtime & model"
              onClick={() => setOptionsOpen(open => !open)}>
              {runtimeHost || pendingModelOverride || modelState?.source === "familiar-default"
                || (runtimeOverride?.familiarId === selectedFamiliarId && runtimeOverride.runtime === selectedRuntime)
                ? `${runtimeHost ?? selectedRuntime}${selectedModelId ? ` · ${selectedModelId}` : ""}`
                : "Runtime & model"}
            </Button>
          </div>
        </div>
        </div>
      </div>

      {/* From-task hand-off row — the only chip strip left under the
          composer, and only when home opened from a task. The cold-start
          suggestion pills were removed (cards-only home 2026-07-22): below
          the composer there is nothing but the centered Continue cards. */}
      {taskOrigin ? (
        <HomeFromTaskRow origin={taskOrigin} onPickSuggestion={insertPrompt} />
      ) : null}

      {overview}

      {/* "Continue where you left off" (reference parity 2026-07-22): up to
          three recent resumable sessions as horizontal cards. Only on a blank
          draft and when there is real resume history — stays out of the way
          once you start typing. */}
      {!text.trim() ? (
        <HomeContinue
          sessions={sessions}
          familiarNameById={familiarNameById}
          onOpenSession={onOpenSession}
        />
      ) : null}

      </div>{/* /.home-hearth-card */}

      <PromptSnippetsModal
        open={snippetsBrowserOpen}
        onClose={() => setSnippetsBrowserOpen(false)}
        prompts={prompts}
        onPick={(p) => {
          setSnippetsBrowserOpen(false);
          insertPromptTemplate(p);
        }}
      />
      <SaveTemplateModal
        open={saveTemplateSeed !== null}
        onClose={() => setSaveTemplateSeed(null)}
        initialBody={saveTemplateSeed ?? ""}
      />
    </div>
  );
}
