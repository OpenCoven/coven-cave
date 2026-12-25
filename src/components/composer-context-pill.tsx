"use client";

import "@/styles/cave-composer.css";
import "@/styles/composer-context-controls.css";

// Primary context stays in view. Branch/worktree and capability-reported
// Thinking/Speed controls live in a quiet disclosure, retaining their own
// labelled pickers, values and focus-return anchors on every composer.

import { useId, useLayoutEffect, useMemo, useRef, useState, type RefObject } from "react";
import dynamic from "next/dynamic";
import { Button } from "@opencoven/ui/components/ui/button";
import { speedPickFor, type ChatSpeed } from "@/lib/chat-speed";
import { Icon } from "@/lib/icon";
import { chatProjectName, NO_PROJECT_ID } from "@/lib/chat-projects";
import { ProjectAvatar } from "@/components/project-avatar";
import { ProjectPickerPopover, useAddProjectFlow } from "@/components/project-picker";
import { ProjectRootWorkspaceNotice } from "@/components/project-root-workspace-notice";
import {
  ComposerModelPopover,
  ComposerRuntimePopover,
  ComposerTuningPopover,
  selectedModelMissingFromInventory,
  controlDeliveryNote,
  controlValueLabel,
  runtimeModelLabel,
  thinkingControl,
} from "@/components/composer-runtime-chip";
import { chatSpeedLabel } from "@/components/chat-speed-switch";
import { ThinkingMeter } from "@/components/thinking-level-control";
import { GitBranchMenuPopover, useBranchPr } from "@/components/composer-git-chip";
import { ComposerEnvironmentPopover } from "@/components/composer-environment-popover";
import { localCodexBackendInfo } from "@/lib/local-codex";
import { RuntimeLogo, runtimeDisplayName } from "@/components/runtime-logo";
import { useChangesSummary } from "@/lib/use-changes-summary";
import { sortProjectsAlphabetically, type CaveProject } from "@/lib/cave-projects-types";
import type { CreateProjectOptions } from "@/lib/chat-add-project";
import { projectAccessLabel } from "@/lib/project-access-levels";
import {
  type RuntimeModelOption,
} from "@/lib/runtime-models";
import type {
  ModelControlCapability,
  ModelControlFamily,
  ModelControlValues,
} from "@/lib/model-control-capabilities";

export type ComposerContextView =
  | null
  | "project"
  | "runtime"
  | "model"
  | "branch"
  | "worktree"
  // The branch chip's Environment popover chains into the branch list on the
  // same anchor (#5958) — a sibling view, never a nested popover.
  | "branch-list"
  | "tuning";

import type { RuntimeModelInventoryResult } from "@/lib/use-runtime-model-options";

const ChatCommitSheet = dynamic(() => import("@/components/chat-commit-sheet").then((module) => module.ChatCommitSheet), { ssr: false });

export type ComposerContextProps = {
  projects: CaveProject[];
  /** Project id or an empty selection. */
  projectValue: string | null;
  onProjectChange: (id: string) => void;
  showProject?: boolean;
  allowNoProject?: boolean;
  projectOpenRequest?: number;
  /** A new object opens the Model menu from another control in the chat. The
   *  menu sits by that control when the model chip is folded away. With
   *  `menu: "runtime"` it opens the runtime menu, which leads into it. */
  modelMenuRequest?: { from: HTMLElement; menu?: "runtime" } | null;
  onRequestProjectActor?: () => void;
  familiarId?: string | null;
  /** From the caller's useProjects(); either creator enables the "Add project…" row. */
  createProject?: (
    name: string,
    root: string,
    options?: CreateProjectOptions,
  ) => Promise<CaveProject | null>;
  /** Throwing creator from the caller's useProjects(); preserves server guidance. */
  createProjectOrThrow?: (
    name: string,
    root: string,
    options?: CreateProjectOptions,
  ) => Promise<CaveProject>;
  runtime: string;
  neutralRuntimeIcon?: boolean;
  modelValue: string;
  modelOptions: RuntimeModelOption[];
  modelInventory?: RuntimeModelInventoryResult;
  onPickRuntime: (runtime: string) => void;
  onPickModel: (id: string | null) => void;
  /** cave-pkapw: the session's current model when it differs from the
   *  familiar's default — null when there is nothing to promote. */
  promotableModel?: string | null;
  onPromoteModelToDefault?: () => void;
  /** Selected-model controls reported by /api/chat/model-state (#5896). The
   *  thinking control and the model's speeds share one chip, shown only while
   *  the active runtime/model reports either. Callers without capability
   *  resolution (Home) omit these and render no chip. */
  modelCapabilities?: readonly ModelControlCapability[];
  modelControls?: ModelControlValues;
  onModelControlChange?: (family: ModelControlFamily, value: string | null) => void;
  /** The speeds the chat's model lists, and the one in use (null: Standard). */
  speed?: ChatSpeed | null;
  speedValue?: string | null;
  onSpeedChange?: (value: string | null) => void;
  /** Chat disables model switching while streaming (runtime-chip parity). */
  modelDisabled?: boolean;
  /** Enables the branch chip for repo-rooted chats (undefined/non-repo
   *  roots elide it, git-chip parity). */
  projectRoot?: string;
  /** Opens the branch PR in the app's browser pane; falls back to window.open. */
  onOpenUrl?: (url: string) => void;
  /** The conversation's recorded EXECUTION runtime ("local:<cwd>" |
   *  "ssh:<host>:<cwd>") for the Environment popover's Local/ssh row (#5958).
   *  Distinct from `runtime`, which is the model harness. */
  executionRuntime?: string | null;
  /** Ad-hoc root the chat runs in — enables the picker's in-place
   *  "Register this folder" row (spec 2026-07-24). */
  registerCurrentRoot?: string;
  onRegisterCurrentRoot?: () => void;
  /** New-session composers sit near the top of the page, so their menus should
   *  prefer opening below. Docked composers keep each picker's existing side. */
  popoverPlacement?: "bottom-start" | "top-start";
  disabled?: boolean;
  ariaLabel?: string;
};

export type ComposerContextController = ReturnType<typeof useComposerContextActions>;

export function useComposerContextActions(config: ComposerContextProps) {
  const sortedProjects = useMemo(
   () => sortProjectsAlphabetically(config.projects),
   [config.projects],
  );
  const selectedProject = sortedProjects.find(project => project.id === config.projectValue) ?? null;
  const emptyProjectLabel = config.projectValue && config.projectValue !== NO_PROJECT_ID
    ? "Project unavailable"
    : config.projectRoot && config.projectValue === NO_PROJECT_ID
      ? chatProjectName(config.projectRoot, config.projects)
      : "Choose project";
  const selectedProjectLabel = selectedProject
    ? `${selectedProject.name}${
        selectedProject.access ? ` · ${projectAccessLabel(selectedProject.access)}` : ""
      }`
    : emptyProjectLabel;

  const addFlow = useAddProjectFlow({
   familiarId: config.familiarId ?? null,
   createProject: config.createProject ?? (async () => null),
   createProjectOrThrow: config.createProjectOrThrow,
   projects: config.projects,
   onAdded: config.onProjectChange,
  });
  const canAddProject = Boolean(config.createProject || config.createProjectOrThrow);

  const runtimeName = runtimeDisplayName(config.runtime);
  const reportedModel = runtimeModelLabel(config.modelValue, config.modelOptions);
  const modelLabel = reportedModel ?? (localCodexBackendInfo(config.runtime) ? "Choose model" : "Harness default");
  const thinking = useMemo(
    () => thinkingControl(config.modelCapabilities ?? []),
    [config.modelCapabilities],
  );

  const root = config.projectRoot?.trim() ? config.projectRoot : undefined;
  const { loaded, notARepo, branch, count, totals, worktree, reload } = useChangesSummary(
    root,
    Boolean(root),
  );
  const pr = useBranchPr(root, branch);
  const hasGit = Boolean(root && loaded && !notARepo && branch);

  const dirtyLabel =
    count > 0 ? `${count} uncommitted change${count === 1 ? "" : "s"}` : "clean";
  const summary = [
    selectedProjectLabel,
    modelLabel ?? runtimeName,
  ].join(" · ");

  return {
   config,
   sortedProjects,
   selectedProject,
   emptyProjectLabel,
   selectedProjectLabel,
   addFlow,
   canAddProject,
    runtimeName,
    modelLabel,
    modelReported: Boolean(reportedModel),
    thinking,
    root,
    loaded,
    notARepo,
    branch,
    count,
    totals,
    worktree,
    reload,
    pr,
    hasGit,
    dirtyLabel,
    summary,
  };
}

// The branch menu's footer rows (PR · Git changes) — shared by the footer's
// branch chip and the actions-menu "Branch…" flow so both keep parity with
// the retired hub's git section.
function branchPopoverExtras(context: ComposerContextController) {
  return {
    pr: context.pr,
    onOpenPr: (url: string) => {
      if (context.config.onOpenUrl) context.config.onOpenUrl(url);
      else window.open(url, "_blank", "noopener,noreferrer");
    },
    onOpenChanges: () => window.dispatchEvent(new CustomEvent("cave:changes-open")),
  };
}

export function ComposerContextPickers({
  view,
  onViewChange,
  anchorRef,
  context,
}: {
  view: ComposerContextView;
  onViewChange: (view: ComposerContextView) => void;
  anchorRef: RefObject<HTMLElement | null>;
  context: ComposerContextController;
}) {
  return (
    <>
      <ProjectPickerPopover
        open={view === "project"}
        onOpenChange={(open) => onViewChange(open ? "project" : null)}
        anchorRef={anchorRef}
        projects={context.config.projects}
        value={context.config.projectValue}
        onChange={context.config.onProjectChange}
        defaultToFirst={false}
        allowNoProject={context.config.allowNoProject}
        preferenceFamiliarId={context.config.familiarId}
        onAddProject={context.canAddProject ? context.addFlow.beginAddProject : undefined}
        addingProject={context.addFlow.adding}
        registerCurrentRoot={context.config.registerCurrentRoot}
        onRegisterCurrentRoot={context.config.onRegisterCurrentRoot}
        placement={context.config.popoverPlacement === "bottom-start" ? "bottom-start" : undefined}
        ariaLabel="Choose project"
      />
      <ComposerRuntimePopover
        open={view === "runtime"}
        onOpenChange={(open) => onViewChange(open ? "runtime" : null)}
        anchorRef={anchorRef}
        placement={context.config.popoverPlacement}
        runtime={context.config.runtime}
        executionRuntime={context.config.executionRuntime}
        neutralRuntimeIcon={context.config.neutralRuntimeIcon}
        disabled={context.config.disabled || context.config.modelDisabled}
        onPickRuntime={(runtime) => {
          context.config.onPickRuntime(runtime);
          // A runtime switch completes with a model pick (cave-bfwk): chain
          // straight into the Model menu on the same anchor.
          onViewChange("model");
        }}
      />
      <ComposerModelPopover
        open={view === "model"}
        onOpenChange={(open) => onViewChange(open ? "model" : null)}
        anchorRef={anchorRef}
        placement={context.config.popoverPlacement}
        runtime={context.config.runtime}
        modelValue={context.config.modelValue}
        modelOptions={context.config.modelOptions}
        modelInventory={context.config.modelInventory}
        onPickModel={context.config.onPickModel}
        promotableModel={context.config.promotableModel ?? null}
        onPromoteModelToDefault={context.config.onPromoteModelToDefault}
      />
      <GitBranchMenuPopover
        open={view === "branch" || view === "worktree"}
        onOpenChange={(open) => onViewChange(open ? view : null)}
        anchorRef={anchorRef}
        placement={context.config.popoverPlacement}
        projectRoot={context.root}
        onSwitched={context.reload}
        ariaLabel={view === "worktree" ? "Worktree actions" : undefined}
        menuLabel={view === "worktree" ? "Worktree actions" : undefined}
        {...branchPopoverExtras(context)}
      />
      {context.addFlow.addError ? (
        <ProjectRootWorkspaceNotice
          as="span"
          className="cave-project-picker__error"
          code={context.addFlow.addErrorCode}
          error={context.addFlow.addError}
        />
      ) : null}
      {context.canAddProject ? context.addFlow.addProjectModal : null}
    </>
  );
}

export function ComposerContextChips(props: ComposerContextProps) {
  const [optionsOpen, setOptionsOpen] = useState(false);
  const optionsId = useId();
  const optionsRef = useRef<HTMLButtonElement | null>(null);
  useLayoutEffect(() => {
    const trigger = optionsRef.current;
    // Collapsing reflows the phone row after focus has returned. Keep the
    // focused trigger visible in that row without scrolling to an unfocused one.
    if (!optionsOpen && trigger && document.activeElement === trigger) {
      trigger.scrollIntoView({ block: "nearest", inline: "nearest" });
    }
  }, [optionsOpen]);
  const [menu, setMenu] = useState<ComposerContextView>(null);
  // Keyboard activation of the branch chip (Enter / Space → click.detail 0)
  // moves focus into the Environment popover; a pointer leaves it on the chip.
  const [branchOpenedWithKeyboard, setBranchOpenedWithKeyboard] = useState(false);
  const showProject = props.showProject ?? true;
  const projectRef = useRef<HTMLButtonElement | null>(null);
  const worktreeRef = useRef<HTMLButtonElement | null>(null);
  const branchRef = useRef<HTMLButtonElement | null>(null);
  // Null until first asked for, so a chat loads the sheet only when it commits.
  const [commitOpen, setCommitOpen] = useState<boolean | null>(null);
  const runtimeRef = useRef<HTMLButtonElement | null>(null);
  const modelRef = useRef<HTMLButtonElement | null>(null);
  const modelMenuFromRef = useRef<HTMLElement | null>(null);
  const [modelMenuRequested, setModelMenuRequested] = useState(false);
  const tuningRef = useRef<HTMLButtonElement | null>(null);
  const context = useComposerContextActions(props);
  const { thinking } = context;
  const speed = props.speed ?? null;
  const thinkingValue = thinking ? props.modelControls?.[thinking.family] : undefined;
  const speedLabel = chatSpeedLabel(speed, props.speedValue);
  const fasterLabel = speedPickFor(speed, props.speedValue)?.label ?? null;
  const tuning = thinking
    ? {
        text: ["Thinking", controlValueLabel(thinking, thinkingValue), ...(fasterLabel ? [fasterLabel] : [])].join(" · "),
        name: `Thinking: ${controlValueLabel(thinking, thinkingValue)}${speedLabel ? `, Speed: ${speedLabel}` : ""} — change thinking${speed ? " and speed" : ""}`,
        title: `Thinking: ${controlValueLabel(thinking, thinkingValue)} · ${controlDeliveryNote(thinking)}${speedLabel ? ` · Speed: ${speedLabel}` : ""}`,
      }
    : speed
      ? { text: `Speed · ${speedLabel}`, name: `Speed: ${speedLabel} — change speed`, title: `Speed: ${speedLabel}` }
      : null;
  useLayoutEffect(() => {
    if (props.projectOpenRequest) {
      projectRef.current?.focus();
      setMenu("project");
    }
  }, [props.projectOpenRequest]);
  useLayoutEffect(() => {
    const from = props.modelMenuRequest?.from;
    if (!from) return;
    const runtimeMenu = props.modelMenuRequest?.menu === "runtime";
    const chip = runtimeMenu ? runtimeRef.current : modelRef.current;
    if (chip?.getClientRects().length) chip.focus();
    modelMenuFromRef.current = chip?.getClientRects().length ? chip : from;
    setModelMenuRequested(true);
    setMenu(runtimeMenu ? "runtime" : "model");
  }, [props.modelMenuRequest]);
  const projectLabel = context.selectedProjectLabel;
  const projectAccess = context.selectedProject?.access
    ? projectAccessLabel(context.selectedProject.access)
    : null;
  const modelLabel = context.modelLabel ?? context.runtimeName;
  const savedModelMissing = selectedModelMissingFromInventory(props.modelValue, props.modelOptions, props.modelInventory);
  const modelWarning = savedModelMissing ? `${modelLabel} is still selected for the next message but is no longer listed by this harness.` : undefined;
  const modelWarningId = useId();

  return (
    <div
      className="cave-context-controls cave-context-controls--minimal"
      role="group"
      aria-label={props.ariaLabel ?? "Chat context"}
      onKeyDown={(event) => {
        // Picker portals and the commit sheet own their first Escape. A second
        // Escape folds the row.
        if (event.key === "Escape" && optionsOpen && !menu && !commitOpen && !event.defaultPrevented) {
          event.preventDefault();
          event.stopPropagation();
          setOptionsOpen(false);
          optionsRef.current?.focus();
        }
      }}
    >
      {showProject ? (
        <Button
          variant="ghost"
          density="compact"
          ref={projectRef}
          type="button"
          className="cave-context-chip text-muted-foreground"
          disabled={props.disabled && !props.onRequestProjectActor}
          aria-haspopup="dialog"
          aria-expanded={menu === "project"}
          aria-label={`Project: ${projectLabel} — change project`}
          title={
            context.selectedProject
              ? `${context.selectedProject.root}${projectAccess ? ` · ${projectAccess} access` : ""}`
              : context.emptyProjectLabel
          }
          onClick={(event) => {
            event.currentTarget.focus();
            if (props.onRequestProjectActor) props.onRequestProjectActor();
            else setMenu(current => current === "project" ? null : "project");
          }}
        >
          <span className="cave-context-chip__lead" aria-hidden>
            {context.selectedProject ? (
              <ProjectAvatar
                name={context.selectedProject.name}
                root={context.selectedProject.root}
                color={context.selectedProject.color}
                size="sm"
              />
            ) : (
              <Icon name="ph:folder" width={13} aria-hidden />
            )}
          </span>
          <span className="cave-context-chip__text">{projectLabel}</span>
          <Icon name="ph:caret-down" width={9} aria-hidden className="cave-context-chip__chevron" />
        </Button>
      ) : null}
      <Button
        variant="ghost"
        density="compact"
        ref={runtimeRef}
        type="button"
        className="cave-context-chip cave-context-chip--runtime text-muted-foreground"
        disabled={props.disabled || context.config.modelDisabled}
        aria-haspopup="menu"
        aria-expanded={menu === "runtime"}
        aria-label={`Choose harness, current selection ${context.runtimeName}`}
        title={`Choose harness, current selection ${context.runtimeName}`}
        onClick={(event) => { event.currentTarget.focus(); setMenu((c) => (c === "runtime" ? null : "runtime")); }}
      >
        <span className="cave-context-chip__lead cave-runtime-chip__logo" aria-hidden>
          <RuntimeLogo runtime={context.config.runtime} size={13} neutral={props.neutralRuntimeIcon} />
        </span>
        <span className="cave-context-chip__text">{context.runtimeName}</span>
        <Icon name="ph:caret-down" width={9} aria-hidden className="cave-context-chip__chevron" />
      </Button>
      <Button
        variant="ghost"
        density="compact"
        ref={modelRef}
        type="button"
        className="cave-context-chip cave-context-chip--model text-muted-foreground"
        disabled={props.disabled || context.config.modelDisabled}
        aria-haspopup="menu"
        aria-expanded={menu === "model"}
        aria-label={!context.modelReported ? `Selected model: ${modelLabel} (not reported yet) — change model` : `Selected model: ${modelLabel} — change model`}
        aria-describedby={modelWarning ? modelWarningId : undefined}
        title={modelWarning ?? (!context.modelReported ? "The harness has not reported a model yet" : `Selected for the next message: ${modelLabel}`)}
        onClick={(event) => { event.currentTarget.focus(); setMenu((c) => (c === "model" ? null : "model")); }}
      >
        <span className="cave-context-chip__lead" aria-hidden>
          <Icon name={savedModelMissing ? "ph:warning-circle" : "ph:cube"} width={13} aria-hidden />
        </span>
        <span className="cave-context-chip__text">{modelLabel}</span>
        <Icon name="ph:caret-down" width={9} aria-hidden className="cave-context-chip__chevron" />
      </Button>
      {modelWarning ? <span id={modelWarningId} className="sr-only">{modelWarning}</span> : null}
      {(context.hasGit || tuning) ? (
        <Button
          variant="ghost"
          density="compact"
          ref={optionsRef}
          type="button"
          className="cave-context-chip cave-context-chip--options text-muted-foreground"
          aria-label="More composer options"
          title="Branch, thinking and speed"
          aria-expanded={optionsOpen}
          aria-controls={optionsId}
          onClick={(event) => { event.currentTarget.focus(); setMenu(null); setOptionsOpen((open) => !open); }}
        >
          <Icon name="ph:sliders-horizontal" width={14} aria-hidden />
        </Button>
      ) : null}
      <div id={optionsId} className="cave-context-controls__secondary" hidden={!optionsOpen}>
      {context.hasGit && context.worktree ? (
        <Button
          variant="ghost"
          density="compact"
          ref={worktreeRef}
          type="button"
          className="cave-context-chip text-muted-foreground"
          disabled={props.disabled}
          aria-haspopup="menu"
          aria-expanded={menu === "worktree"}
          aria-label={`Worktree: ${context.worktree} — open worktree actions`}
          title={`Worktree: ${context.worktree} · ${context.dirtyLabel}`}
          onClick={(event) => { event.currentTarget.focus(); setMenu((c) => (c === "worktree" ? null : "worktree")); }}
        >
          <span className="cave-context-chip__lead" aria-hidden>
            <Icon name="ph:tree-structure" width={13} aria-hidden />
          </span>
          <span className="cave-context-chip__text">{context.worktree}</span>
          <Icon name="ph:caret-down" width={9} aria-hidden className="cave-context-chip__chevron" />
        </Button>
      ) : null}
      {context.hasGit ? (
        <Button
          variant="ghost"
          density="compact"
          ref={branchRef}
          type="button"
          className="cave-context-chip text-muted-foreground"
          disabled={props.disabled}
          aria-haspopup="dialog"
          aria-expanded={menu === "branch"}
          aria-label={`Branch: ${context.branch} — open environment`}
          title={`Branch: ${context.branch} · ${context.dirtyLabel}`}
          onClick={(event) => {
            event.currentTarget.focus();
            setBranchOpenedWithKeyboard(event.detail === 0);
            setMenu((c) => (c === "branch" ? null : "branch"));
          }}
        >
          <span className="cave-context-chip__lead" aria-hidden>
            <Icon name="ph:git-branch" width={13} aria-hidden />
          </span>
          <span className="cave-context-chip__text">
            {context.branch}
            {context.count > 0 ? ` · +${context.count}` : ""}
          </span>
          <Icon name="ph:caret-down" width={9} aria-hidden className="cave-context-chip__chevron" />
        </Button>
      ) : null}
      {/* Thinking and speed share a chip (#7104). It comes and goes with the
          capability report, and names the speed only when it isn't Standard. */}
      {tuning ? (
        <Button
          variant="ghost"
          density="compact"
          ref={tuningRef}
          type="button"
          className="cave-context-chip cave-context-chip--control text-muted-foreground"
          data-control={thinking ? "reasoning" : "performance"}
          disabled={props.disabled || context.config.modelDisabled}
          aria-haspopup="dialog"
          aria-expanded={menu === "tuning"}
          aria-label={tuning.name}
          title={tuning.title}
          onClick={(event) => { event.currentTarget.focus(); setMenu((c) => (c === "tuning" ? null : "tuning")); }}
        >
          <span className="cave-context-chip__lead" aria-hidden>
            {thinking && !fasterLabel
              ? <ThinkingMeter capability={thinking} value={thinkingValue} />
              : <Icon name="ph:lightning-fill" width={13} aria-hidden />}
          </span>
          <span className="cave-context-chip__text">{tuning.text}</span>
          <Icon name="ph:caret-down" width={9} aria-hidden className="cave-context-chip__chevron" />
        </Button>
      ) : null}

      </div>

      {showProject ? (
        <ProjectPickerPopover
          open={menu === "project"}
          onOpenChange={(open) => setMenu(open ? "project" : null)}
          anchorRef={projectRef}
          projects={context.config.projects}
          value={context.config.projectValue}
          onChange={context.config.onProjectChange}
          defaultToFirst={false}
          allowNoProject={context.config.allowNoProject}
          preferenceFamiliarId={context.config.familiarId}
          onAddProject={context.canAddProject ? context.addFlow.beginAddProject : undefined}
          addingProject={context.addFlow.adding}
          registerCurrentRoot={context.config.registerCurrentRoot}
          onRegisterCurrentRoot={context.config.onRegisterCurrentRoot}
          placement={context.config.popoverPlacement === "bottom-start" ? "bottom-start" : undefined}
          ariaLabel="Choose project"
        />
      ) : null}
      <ComposerRuntimePopover
        open={menu === "runtime"}
        onOpenChange={(open) => {
          setMenu(open ? "runtime" : null);
          if (!open) setModelMenuRequested(false);
        }}
        anchorRef={modelMenuRequested ? modelMenuFromRef : runtimeRef}
        placement={context.config.popoverPlacement}
        runtime={context.config.runtime}
        executionRuntime={context.config.executionRuntime}
        neutralRuntimeIcon={context.config.neutralRuntimeIcon}
        disabled={context.config.disabled || context.config.modelDisabled}
        onPickRuntime={(runtime) => {
          context.config.onPickRuntime(runtime);
          // The switch completes with a model pick (cave-bfwk): open the
          // Model chip's menu so the new runtime's inventory is one step away.
          setMenu("model");
          // Opened from a card while the chips are folded away: stay by it.
          if (modelMenuFromRef.current?.isConnected && !modelRef.current?.getClientRects().length) setModelMenuRequested(true);
        }}
      />
      <ComposerModelPopover
        open={menu === "model"}
        onOpenChange={(open) => {
          setMenu(open ? "model" : null);
          if (!open) setModelMenuRequested(false);
        }}
        anchorRef={modelMenuRequested ? modelMenuFromRef : modelRef}
        placement={context.config.popoverPlacement}
        runtime={context.config.runtime}
        modelValue={context.config.modelValue}
        modelOptions={context.config.modelOptions}
        modelInventory={context.config.modelInventory}
        onPickModel={context.config.onPickModel}
        promotableModel={context.config.promotableModel ?? null}
        onPromoteModelToDefault={context.config.onPromoteModelToDefault}
      />
      {tuning ? (
        <ComposerTuningPopover
          open={menu === "tuning"}
          onOpenChange={(open) => setMenu(open ? "tuning" : null)}
          anchorRef={tuningRef}
          placement={context.config.popoverPlacement}
          thinking={thinking}
          thinkingValue={thinkingValue}
          onThinkingChange={(value) => props.onModelControlChange?.("reasoning", value)}
          speed={speed}
          speedValue={props.speedValue}
          onSpeedChange={props.onSpeedChange}
        />
      ) : null}
      {context.hasGit && context.worktree ? (
        <GitBranchMenuPopover
          open={menu === "worktree"}
          onOpenChange={(open) => setMenu(open ? "worktree" : null)}
          anchorRef={worktreeRef}
          placement={context.config.popoverPlacement}
          projectRoot={context.root}
          onSwitched={context.reload}
          ariaLabel="Worktree actions"
          menuLabel="Worktree actions"
          {...branchPopoverExtras(context)}
        />
      ) : null}
      {context.hasGit ? (
        <ComposerEnvironmentPopover
          open={menu === "branch"}
          onOpenChange={(open) => setMenu(open ? "branch" : null)}
          anchorRef={branchRef}
          placement={context.config.popoverPlacement}
          openedWithKeyboard={branchOpenedWithKeyboard}
          executionRuntime={context.config.executionRuntime}
          summary={{
            totals: context.totals,
            count: context.count,
            branch: context.branch,
            worktree: context.worktree,
            loaded: context.loaded,
            notARepo: context.notARepo,
          }}
          onReload={context.reload}
          // The Branch row chains into the branch list on the SAME anchor
          // (runtime → model parity): the row closes this popover, then the
          // list's open state wins the batch.
          onOpenBranchMenu={() => setMenu("branch-list")}
          onOpenCommit={() => setCommitOpen(true)}
          {...branchPopoverExtras(context)}
        />
      ) : null}
      {context.hasGit ? (
        <GitBranchMenuPopover
          open={menu === "branch-list"}
          onOpenChange={(open) => setMenu(open ? "branch-list" : null)}
          anchorRef={branchRef}
          placement={context.config.popoverPlacement}
          projectRoot={context.root}
          onSwitched={context.reload}
          {...branchPopoverExtras(context)}
        />
      ) : null}
      {commitOpen !== null && context.root ? (
        <ChatCommitSheet
          key={context.root}
          open={commitOpen}
          onClose={() => {
            setCommitOpen(false);
            context.reload();
          }}
          projectRoot={context.root}
          familiarId={context.config.familiarId ?? null}
          returnFocusTo={branchRef}
        />
      ) : null}
      {context.addFlow.addError ? (
        <ProjectRootWorkspaceNotice
          as="span"
          className="cave-project-picker__error"
          code={context.addFlow.addErrorCode}
          error={context.addFlow.addError}
        />
      ) : null}
      {context.canAddProject ? context.addFlow.addProjectModal : null}
    </div>
  );
}
