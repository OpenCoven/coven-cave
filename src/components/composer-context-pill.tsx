"use client";

import "@/styles/cave-composer.css";
import "@/styles/composer-context-controls.css";

// One button names the project, access level and model. Its menu holds every
// other choice (harness, thinking, speed, worktree, branch) and each row opens
// its own picker on that button, which gets focus back (#7312).

import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type RefObject } from "react";
import dynamic from "next/dynamic";
import { Button } from "@opencoven/ui/components/ui/button";
import type { ChatSpeed } from "@/lib/chat-speed";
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
import { AddMenuRow } from "@/components/composer-add-menu";
import { focusChosenRow, Popover, PopoverBody, usePopoverInitialFocus } from "@/components/ui/popover";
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
  | "menu"
  | "project"
  | "runtime"
  | "model"
  | "branch"
  | "worktree"
  // Its Branch row chains into "branch" on the same anchor (#5958): a sibling
  // view, never a nested popover.
  | "environment"
  | "tuning";

import type { RuntimeModelInventoryResult } from "@/lib/use-runtime-model-options";

const ChatCommitSheet = dynamic(() => import("@/components/chat-commit-sheet").then((module) => module.ChatCommitSheet), { ssr: false });

export type ComposerContextProps = {
  projects: CaveProject[];
  /** Project id or an empty selection. */
  projectValue: string | null;
  onProjectChange: (id: string) => void;
  allowNoProject?: boolean;
  /** A new object opens the Model menu from another control in the chat. The
   *  menu sits by that control when the context button is folded away. With
   *  `menu: "runtime"` it opens the runtime menu, which leads into it. */
  modelMenuRequest?: { from: HTMLElement; menu?: "runtime" } | null;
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
   *  thinking control and the model's speeds share one menu row, shown only
   *  while the active runtime/model reports either. */
  modelCapabilities?: readonly ModelControlCapability[];
  modelControls?: ModelControlValues;
  onModelControlChange?: (family: ModelControlFamily, value: string | null) => void;
  /** The speeds the chat's model lists, and the one in use (null: Standard). */
  speed?: ChatSpeed | null;
  speedValue?: string | null;
  onSpeedChange?: (value: string | null) => void;
  /** Chat disables model switching while streaming (runtime-chip parity). */
  modelDisabled?: boolean;
  /** Enables the branch row for repo-rooted chats (undefined/non-repo
   *  roots elide it). */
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
  // These open from a menu row that has just gone, so focus moves in with them,
  // to the current choice where it can be chosen.
  // The project picker focuses its own filter, the branch list its own rows.
  useEffect(() => {
    if (view !== "runtime" && view !== "model") return;
    const frame = requestAnimationFrame(() => focusChosenRow(document.querySelector(".ui-popover")));
    return () => cancelAnimationFrame(frame);
  }, [view]);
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

/** Requests already answered. The button is drawn in another place on a phone,
 *  so turning a phone draws it anew: an old request must not open the menu. */
const answeredRequests = new WeakSet<object>();

/** One button for where a message goes: the project and access level, then the
 *  harness and model. Its menu opens each picker on the same button. */
export function ComposerContextMenu(props: ComposerContextProps) {
  const [view, setView] = useState<ComposerContextView>(null);
  const buttonRef = useRef<HTMLButtonElement | null>(null);
  // Another control can ask for the model menu while this button is folded away
  // on a phone. The menus then stay beside that control.
  const requestedFromRef = useRef<HTMLElement | null>(null);
  const [requested, setRequested] = useState(false);
  const anchorRef = requested ? requestedFromRef : buttonRef;
  // Null until first asked for, so a chat loads the sheet only when it commits.
  const [commitOpen, setCommitOpen] = useState<boolean | null>(null);
  const context = useComposerContextActions(props);
  const { thinking } = context;
  usePopoverInitialFocus(view === "menu", ".cave-context-menu");
  useLayoutEffect(() => {
    const request = props.modelMenuRequest;
    if (!request || answeredRequests.has(request)) return;
    answeredRequests.add(request);
    const button = buttonRef.current;
    const shown = Boolean(button?.getClientRects().length);
    if (shown) button?.focus();
    requestedFromRef.current = shown ? button : request.from;
    setRequested(true);
    setView(request.menu ?? "model");
  }, [props.modelMenuRequest]);

  const speed = props.speed ?? null;
  const thinkingValue = thinking ? props.modelControls?.[thinking.family] : undefined;
  const speedLabel = chatSpeedLabel(speed, props.speedValue);
  const tuning = thinking
    ? {
        label: speedLabel ? "Thinking and speed" : "Thinking",
        value: [controlValueLabel(thinking, thinkingValue), speedLabel].filter(Boolean).join(" · "),
        title: controlDeliveryNote(thinking),
      }
    : speed
      ? { label: "Speed", value: speedLabel ?? "", title: undefined }
      : null;
  // A picker whose row has gone is closed, and stays closed if the row returns.
  if ((view === "tuning" && !tuning) || (view === "environment" && !context.hasGit)) setView(null);
  const { modelLabel, runtimeName, selectedProject, selectedProjectLabel } = context;
  const modelMissing = selectedModelMissingFromInventory(props.modelValue, props.modelOptions, props.modelInventory);
  const modelWarning = modelMissing ? `${modelLabel} is still selected for the next message but is no longer listed by this harness.` : undefined;
  const modelWarningId = useId();
  const modelLocked = props.disabled || props.modelDisabled;

  return (
    <div className="cave-context-controls" role="group" aria-label={props.ariaLabel ?? "Chat context"}>
      <Button
        variant="ghost"
        density="compact"
        ref={buttonRef}
        type="button"
        className="cave-context-button text-muted-foreground"
        disabled={props.disabled}
        aria-haspopup="menu"
        aria-expanded={view !== null}
        aria-label={`Project and model: ${selectedProjectLabel}, ${runtimeName}, ${modelLabel}`}
        aria-describedby={modelWarning ? modelWarningId : undefined}
        title={modelWarning ?? `${selectedProjectLabel} · ${runtimeName} · ${modelLabel}`}
        onClick={(event) => {
          event.currentTarget.focus();
          setRequested(false);
          setView((current) => (current === null ? "menu" : null));
        }}
      >
        <span className="cave-context-button__mark" aria-hidden>
          {selectedProject
            ? <ProjectAvatar name={selectedProject.name} root={selectedProject.root} color={selectedProject.color} size="sm" />
            : <Icon name="ph:folder" width={13} aria-hidden />}
        </span>
        <span className="cave-context-button__project">{selectedProject?.name ?? context.emptyProjectLabel}</span>
        {selectedProject?.access ? <span className="cave-context-button__access">{projectAccessLabel(selectedProject.access)}</span> : null}
        <span className="cave-context-button__mark cave-runtime-chip__logo" aria-hidden>
          {modelMissing
            ? <Icon name="ph:warning-circle" width={13} aria-hidden />
            : <RuntimeLogo runtime={props.runtime} size={13} neutral={props.neutralRuntimeIcon} />}
        </span>
        <span className="cave-context-button__model">{modelLabel}</span>
        <Icon name="ph:caret-down" width={9} aria-hidden className="cave-context-button__caret" />
      </Button>
      {modelWarning ? <span id={modelWarningId} className="sr-only">{modelWarning}</span> : null}

      <Popover
        open={view === "menu"}
        onOpenChange={(open) => setView(open ? "menu" : null)}
        anchorRef={buttonRef}
        placement={props.popoverPlacement ?? "top-start"}
        minWidth={260}
        ariaLabel="Project and model"
        className="composer-actions__panel cave-context-menu"
      >
        <PopoverBody role="menu" ariaLabel="Project and model" className="composer-actions__body">
          <AddMenuRow icon="ph:folder" label="Project" hint={selectedProjectLabel} ariaLabel={`Project: ${selectedProjectLabel}`} title={selectedProject?.root} onSelect={() => setView("project")} />
          <AddMenuRow icon="ph:terminal-window" label="Harness" hint={runtimeName} ariaLabel={`Harness: ${runtimeName}`} disabled={modelLocked} onSelect={() => setView("runtime")} />
          <AddMenuRow
            icon={modelMissing ? "ph:warning-circle" : "ph:cube"}
            label="Model"
            hint={modelLabel}
            ariaLabel={`Model: ${modelLabel}${context.modelReported ? "" : " (not reported yet)"}`}
            title={modelWarning ?? (context.modelReported ? undefined : "The harness has not reported a model yet")}
            disabled={modelLocked}
            onSelect={() => setView("model")}
          />
          {tuning ? (
            <AddMenuRow icon={thinking ? "ph:brain" : "ph:lightning"} label={tuning.label} hint={tuning.value} ariaLabel={`${tuning.label}: ${tuning.value}`} title={tuning.title} disabled={modelLocked} onSelect={() => setView("tuning")} />
          ) : null}
          {context.hasGit && context.worktree ? (
            <AddMenuRow icon="ph:tree-structure" label="Worktree" hint={context.worktree} ariaLabel={`Worktree: ${context.worktree}`} title={context.dirtyLabel} onSelect={() => setView("worktree")} />
          ) : null}
          {context.hasGit ? (
            <AddMenuRow
              icon="ph:git-branch"
              label="Branch"
              hint={`${context.branch}${context.count > 0 ? ` · +${context.count}` : ""}`}
              ariaLabel={`Branch: ${context.branch}`}
              title={context.dirtyLabel}
              onSelect={() => setView("environment")}
            />
          ) : null}
        </PopoverBody>
      </Popover>

      <ComposerContextPickers view={view} onViewChange={setView} anchorRef={anchorRef} context={context} />
      {tuning ? (
        <ComposerTuningPopover
          open={view === "tuning"}
          onOpenChange={(open) => setView(open ? "tuning" : null)}
          anchorRef={buttonRef}
          placement={props.popoverPlacement}
          thinking={thinking}
          thinkingValue={thinkingValue}
          onThinkingChange={(value) => props.onModelControlChange?.("reasoning", value)}
          speed={speed}
          speedValue={props.speedValue}
          onSpeedChange={props.onSpeedChange}
        />
      ) : null}
      {context.hasGit ? (
        <ComposerEnvironmentPopover
          open={view === "environment"}
          onOpenChange={(open) => setView(open ? "environment" : null)}
          anchorRef={buttonRef}
          placement={props.popoverPlacement}
          executionRuntime={props.executionRuntime}
          summary={{
            totals: context.totals,
            count: context.count,
            branch: context.branch,
            worktree: context.worktree,
            loaded: context.loaded,
            notARepo: context.notARepo,
          }}
          onReload={context.reload}
          // The Branch row closes this popover, then the list's open state wins.
          onOpenBranchMenu={() => setView("branch")}
          onOpenCommit={() => setCommitOpen(true)}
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
          familiarId={props.familiarId ?? null}
          returnFocusTo={buttonRef}
        />
      ) : null}
    </div>
  );
}
