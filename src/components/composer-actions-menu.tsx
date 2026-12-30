"use client";

import { Button as CovenButton } from "@opencoven/ui/components/ui/button";

import "@/styles/cave-composer.css";

// ComposerActionsMenu — the chat composer's "+" menu, now the shared
// hierarchical ComposerAddMenu cascade (reference design): attach on top,
// then "Add to project ›", "Add from GitHub ›" (linked work), Skills ›,
// Connectors ›, the improve utilities, and a chat-specific footer (Model &
// tuning / Branch via the chained context pickers, Response options ›,
// Save as template). The old four stacked sections (Context / Linked Work /
// Improve / Response) fold into this one compact root menu.

import { lazy, Suspense, useRef, useState } from "react";
import {
  ComposerContextPickers,
  useComposerContextActions,
  type ComposerContextProps,
  type ComposerContextView,
} from "@/components/composer-context-pill";
import {
  ComposerLinkedWorkActions as LinkedWorkActions,
  type ComposerLinkedWorkActionsProps,
} from "@/components/composer-linked-work-actions";
import {
  ComposerResponseSections as ResponseSections,
  useComposerResponseHosts,
  type ComposerOptionSection,
} from "@/components/composer-options-menu";
import { ConnectHostDialog } from "@/components/composer-host-chip";
import {
  Popover,
  PopoverBody,
  PopoverSeparator,
  PopoverSubmenu,
  usePopoverInitialFocus,
} from "@/components/ui/popover";
import { AddMenuRow, ComposerAddMenu, type AddMenuPhoneActions } from "@/components/composer-add-menu";
import { Icon } from "@/lib/icon";
import { NO_PROJECT_ID } from "@/lib/chat-projects";
import type { SkillOption } from "@/lib/slash-skill";
import type { EnhanceIntent } from "@/lib/prompt-enhancer";

// Loaded when a person asks for it: a resting message box doesn't need it.
const SkillDialog = lazy(() => import("@/components/skill-dialog").then((module) => ({ default: module.SkillDialog })));
const ComposerConnectorDialog = lazy(() => import("@/components/composer-connector-dialog").then((module) => ({ default: module.ComposerConnectorDialog })));

export type ComposerImproveActions = {
  dictation?: {
    listening: boolean;
    toggle: () => void;
    disabled?: boolean;
  };
  promptSnippets: {
    onSelect: () => void;
    disabled?: boolean;
  };
  enhance: {
    onEnhance: (intent: EnhanceIntent) => void;
    disabled?: boolean;
    loading?: boolean;
    unavailableReason?: string | null;
  };
};

export type ComposerResponseActions = {
  hostValue: string;
  onHostPick: (id: string) => void;
  sections: ComposerOptionSection[];
  onSaveAsTemplate: () => void;
  saveAsTemplateDisabled?: boolean;
  indicator?: boolean;
};

export type ComposerActionsMenuProps = {
  context: ComposerContextProps;
  linkedWork: ComposerLinkedWorkActionsProps;
  improve: ComposerImproveActions;
  response: ComposerResponseActions;
  /** "Add files or photos" — relocated from the standalone attach button. */
  attach: {
    onSelect: () => void;
    disabled?: boolean;
    hint?: string;
  };
  /** Skills flyout; picking inserts `/skill <id> ` into the composer. */
  skills?: { onPickSkill: (skill: SkillOption) => void };
  /** Start a message with a connector's name. */
  onUseConnector?: (title: string) => void;
  disabled?: boolean;
  /** The docked chat composer presents the same menu as an edge-mounted Tools control. */
  triggerVariant?: "icon" | "tools";
  /** Phone only (#5529): the folded action strip's actions, listed first. */
  phoneActions?: AddMenuPhoneActions;
};

export function ComposerActionsMenu({
  context: contextProps,
  linkedWork,
  improve,
  response,
  attach,
  skills,
  onUseConnector,
  disabled,
  triggerVariant = "icon",
  phoneActions,
}: ComposerActionsMenuProps) {
  const [open, setOpen] = useState(false);
  const [contextView, setContextView] = useState<ComposerContextView>(null);
  const [connectOpen, setConnectOpen] = useState(false);
  const [findSkillOpen, setFindSkillOpen] = useState(false);
  const [connectorsOpen, setConnectorsOpen] = useState(false);
  const connectorRuntime = onUseConnector ? contextProps.runtime : undefined;
  const startWithConnector = (title: string) => onUseConnector?.(title);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const context = useComposerContextActions(contextProps);
  usePopoverInitialFocus(open, ".composer-actions__panel");
  const { hostOptions, removeHost, refreshOnNextOpen } = useComposerResponseHosts(response.hostValue, open);

  const closePanel = () => setOpen(false);
  const closeAll = () => {
    closePanel();
    setContextView(null);
  };
  const openContextPicker = (view: Exclude<ComposerContextView, null>) => {
    closePanel();
    setContextView(view);
  };

  const linkedContext = linkedWork.linkedContext;
  const hasLinkedContext = Boolean(
    linkedContext?.task ||
      linkedContext?.tasks?.length ||
      linkedContext?.github?.length,
  );
  const showIndicator = hasLinkedContext || Boolean(response.indicator);
  const expanded = open || contextView !== null;
  const isToolsTrigger = triggerVariant === "tools";

  // The effective project selection (radio check in "Add to project ›"):
  // an explicit No-project choice maps to NO_PROJECT_ID, else the resolved
  // project (null value falls back to the first project, pill parity).
  const selectedProjectId =
    contextProps.projectValue === NO_PROJECT_ID
      ? NO_PROJECT_ID
      : context.selectedProject?.id ?? null;

  return (
    <>
      <CovenButton
        variant="ghost"
        size="icon"
        ref={triggerRef}
        type="button"
        className={`${isToolsTrigger ? "cave-composer-tools-tab" : "cave-composer-plus"} composer-actions__trigger focus-ring`}
        disabled={disabled}
        aria-label={isToolsTrigger ? "Tools" : "Chat options"}
        aria-haspopup="menu"
        aria-expanded={expanded}
        title={`${isToolsTrigger ? "Tools" : "Chat options"} · ${context.summary}`}
        onClick={() => {
          if (expanded) {
            closeAll();
            return;
          }
          setOpen(true);
        }}
      >
        <Icon name={isToolsTrigger ? "ph:wrench" : "ph:circles-three-plus"} width={isToolsTrigger ? "var(--icon-md)" : 18} height={isToolsTrigger ? "var(--icon-md)" : 18} aria-hidden />
        {showIndicator ? <span className="composer-actions__indicator" aria-hidden /> : null}
      </CovenButton>

      <Popover
        open={open}
        onOpenChange={(next) => {
          if (next) setOpen(true);
          else closePanel();
        }}
        anchorRef={triggerRef}
        placement={contextProps.popoverPlacement ?? "top-start"}
        minWidth={260}
        ariaLabel={isToolsTrigger ? "Tools" : "Chat options"}
        className="composer-actions__panel"
      >
        <PopoverBody role="menu" ariaLabel={isToolsTrigger ? "Tools" : "Chat options"} className="composer-actions__body">
          <ComposerAddMenu
            open={open}
            onClose={closePanel}
            attach={attach}
            phoneActions={phoneActions}
            projects={{
              projects: context.sortedProjects.map((p) => ({
                id: p.id,
                name: p.name,
                access: p.access,
              })),
              selectedId: selectedProjectId,
              onPick: contextProps.onProjectChange,
              noProjectId: contextProps.allowNoProject ? NO_PROJECT_ID : undefined,
              onStartNewProject: contextProps.createProject
                ? context.addFlow.beginAddProject
                : undefined,
            }}
            github={{
              submenu: (
                <LinkedWorkActions
                  {...linkedWork}
                  embedded
                  onCloseMenu={() => {
                    closePanel();
                    linkedWork.onCloseMenu?.();
                  }}
                />
              ),
            }}
            skills={skills ? { ...skills, onFindSkill: () => setFindSkillOpen(true) } : undefined}
            connectors={connectorRuntime ? { harnessId: connectorRuntime, onUse: startWithConnector, onFind: () => setConnectorsOpen(true) } : undefined}
            legacy={{
              dictation: improve.dictation,
              promptSnippets: improve.promptSnippets,
              enhance: improve.enhance,
            }}
            footer={
              <>
                <PopoverSeparator />
                <AddMenuRow
                  icon="ph:sliders-horizontal"
                  label="Harness…"
                  hint={context.runtimeName}
                  onSelect={() => openContextPicker("runtime")}
                />
                <AddMenuRow
                  icon="ph:sliders-horizontal"
                  label="Model & tuning…"
                  title={context.summary}
                  onSelect={() => openContextPicker("model")}
                />
                {context.hasGit ? (
                  <AddMenuRow
                    icon="ph:git-branch"
                    label="Branch…"
                    hint={context.branch ?? undefined}
                    onSelect={() => openContextPicker("branch")}
                  />
                ) : null}
                <PopoverSubmenu icon="ph:gear-six" label="Response options" minWidth={300} panelRole="dialog">
                  <ResponseSections
                    hostValue={response.hostValue}
                    hostOptions={hostOptions}
                    onHostPick={response.onHostPick}
                    onRemoveHost={(host) => void removeHost(host)}
                    sections={response.sections}
                    onConnectNew={() => {
                      closePanel();
                      setConnectOpen(true);
                    }}
                    onSaveAsTemplate={() => {
                      closePanel();
                      response.onSaveAsTemplate();
                    }}
                    saveAsTemplateDisabled={response.saveAsTemplateDisabled}
                  />
                </PopoverSubmenu>
              </>
            }
          />
        </PopoverBody>
      </Popover>

      <ComposerContextPickers
        view={contextView}
        onViewChange={(view) => {
          setContextView(view);
          if (view) closePanel();
        }}
        anchorRef={triggerRef}
        context={context}
      />

      {findSkillOpen && skills ? <Suspense fallback={null}><SkillDialog onClose={() => setFindSkillOpen(false)} onUse={skills.onPickSkill} /></Suspense> : null}
      {connectorsOpen && connectorRuntime ? (
        <Suspense fallback={null}>
          <ComposerConnectorDialog harnessId={connectorRuntime} runtimeLabel={context.runtimeName ?? connectorRuntime} onClose={() => setConnectorsOpen(false)} onUse={startWithConnector} />
        </Suspense>
      ) : null}

      {connectOpen && (
        <ConnectHostDialog
          returnFocusTo={triggerRef}
          onClose={() => setConnectOpen(false)}
          onConnected={(host) => {
            response.onHostPick(host);
            refreshOnNextOpen();
          }}
        />
      )}
    </>
  );
}
