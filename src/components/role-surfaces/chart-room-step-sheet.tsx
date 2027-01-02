"use client";

/**
 * chart-room-step-sheet — one step, opened.
 *
 * The recommendation first, then the fields that write the real card (title,
 * lane, owner, project), then the connections that write the room's chart.
 * Both link triggers are full-width slots rather than inline chips: an empty
 * dependency is a place something goes, and it should look like one.
 */

import { DisclosurePanel } from "@/components/ui/disclosure";
import { ChartRoomSchedule } from "./chart-room-schedule";
import { ChartRoomHandoff } from "./chart-room-handoff";
import { ChartRoomClaims } from "./chart-room-claims";
import { DialogBackdrop } from "@opencoven/ui/components/ui/dialog-surface";
import { Input as CovenInput } from "@opencoven/ui/components/ui/input";
import { Button as CovenButton } from "@opencoven/ui/components/ui/button";
import { useRef, type CSSProperties } from "react";
import { Icon } from "@/lib/icon";
import { useFocusTrap } from "@/lib/use-focus-trap";
import { ChartDot, ChartSelect, StateTag } from "./chart-room-parts";
import {
  CHART_STAGES,
  ancestorsOf,
  cycleFor,
  nextStage,
  previousStage,
  stageIndex,
  stepRecommendation,
  type ChartProposalAction,
  type ChartStageId,
  type ChartStep,
} from "./chart-room-model";

type PickerGroup = { stage: string; options: Array<{ step: ChartStep; recommended: boolean; reason: string }> };

/**
 * Dependency candidates grouped by lane in board order, recommended first.
 * Upstream is recommended for "waits on" and downstream for "connects to", so
 * either link keeps the flow running forward. A step already linked is never
 * offered again, and the cycle guard excludes the whole descendant set — with
 * fan-in, a loop can close through any branch, not just a direct dependant.
 */
function pickerGroups(
  step: ChartStep,
  steps: readonly ChartStep[],
  direction: "upstream" | "downstream",
): PickerGroup[] {
  const here = stageIndex(step.stage);
  const ancestors = direction === "downstream" ? ancestorsOf(steps, step.id) : new Set<string>();
  return CHART_STAGES.map((stage, index) => {
    const options = steps
      .filter((other) => other.id !== step.id && other.stage === stage.id)
      .filter((other) =>
        direction === "upstream"
          ? !step.needs.includes(other.id) && !ancestorsOf(steps, other.id).has(step.id)
          : !ancestors.has(other.id) && !other.needs.includes(step.id),
      )
      .map((other) => {
        const forward = direction === "upstream" ? index < here : index > here;
        const sameProject = other.project != null && other.project === step.project;
        return {
          step: other,
          recommended: forward,
          reason: sameProject
            ? `same project, ${direction}`
            : direction === "upstream"
              ? "upstream"
              : "downstream",
          rank: forward ? (sameProject ? 0 : 1) : 2,
        };
      })
      .sort((a, b) => a.rank - b.rank)
      .map(({ step: option, recommended, reason }) => ({ step: option, recommended, reason }));
    return { stage: stage.name, options };
  }).filter((group) => group.options.length > 0);
}

export function ChartRoomStepSheet({
  step,
  steps,
  familiars,
  projects,
  upstreamOpen,
  downstreamOpen,
  saving,
  projectColor,
  onClose,
  onTitle,
  onStage,
  onOwner,
  onProject,
  onLink,
  onUnlink,
  onConnect,
  onCut,
  onSelect,
  onToggleUpstream,
  onToggleDownstream,
  onRecommendation,
  onDelete,
  onFocusCard,
  refresh,
  thresholdDays,
}: {
  step: ChartStep;
  thresholdDays?: number;
  steps: readonly ChartStep[];
  familiars: ReadonlyArray<{ id: string; name: string; role?: string }>;
  projects: ReadonlyArray<{ id: string; name: string }>;
  upstreamOpen: boolean;
  downstreamOpen: boolean;
  saving: boolean;
  projectColor: (id: string | null) => string | null;
  onClose: () => void;
  onTitle: (title: string) => void;
  onStage: (stage: ChartStageId) => void;
  onOwner: (familiarId: string) => void;
  onProject: (projectId: string) => void;
  onLink: (parentId: string) => void;
  onUnlink: (parentId: string) => void;
  onConnect: (dependantId: string) => void;
  onCut: (dependantId: string) => void;
  onSelect: (id: string) => void;
  onToggleUpstream: () => void;
  onToggleDownstream: () => void;
  onRecommendation: (action: ChartProposalAction) => void;
  onDelete: () => void;
  onFocusCard: () => void;
  refresh: () => Promise<boolean>;
}) {
  const dialogRef = useRef<HTMLDivElement | null>(null);
  useFocusTrap(true, dialogRef, { onEscape: onClose });

  const upstreams = step.edges.map((edge) => ({
    edge,
    step: steps.find((other) => other.id === edge.needs),
  }));
  const downstream = steps.flatMap((other) =>
    other.edges.filter((edge) => edge.needs === step.id).map((edge) => ({ step: other, edge })),
  );
  const cycle = step.readiness === "cyclic" ? cycleFor(steps, step.id) : null;
  const recommendation = stepRecommendation(step, steps);
  const before = previousStage(step.stage);
  const after = nextStage(step.stage);
  const owner = familiars.find((familiar) => familiar.id === step.owner);

  return (
    <div className="cr-modal">
      <DialogBackdrop aria-label="Close step" onClick={onClose} />
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label={`Step — ${step.title}`}
        className="cr-modal__dialog cr-modal__dialog--sheet"
      >
        <header className="cr-modal__head">
          <ChartDot color={projectColor(step.project)} large />
          <StateTag state={step.state} />
          <span className="cr-mono">{owner?.name ?? "unassigned"}</span>
          <span className="cr-lens__spacer" />
          <CovenButton variant="ghost" density="compact" size="icon" type="button" className="focus-ring" aria-label="Close" onClick={onClose}>
            <Icon name="ph:x" width={13} height={13} aria-hidden />
          </CovenButton>
        </header>

        <div className="cr-modal__body">
          <CovenInput
            className="cr-sheet__title focus-ring"
            value={step.title}
            aria-label="Step title"
            onChange={(event) => onTitle(event.target.value)}
          />

          <div className="cr-sheet__rec">
            <Icon name="ph:sparkle" width={13} height={13} aria-hidden />
            <span className="cr-help__text">
              <span className="cr-eyebrow cr-eyebrow--accent">What to do with it</span>
              <span className="cr-help__body">{recommendation.text}</span>
            </span>
            {recommendation.action && recommendation.actionLabel ? (
              <CovenButton
                variant="primary"
                density="compact"
                type="button"
                className="cr-btn--primary focus-ring"
                disabled={saving}
                onClick={() => onRecommendation(recommendation.action as ChartProposalAction)}
              >
                <Icon name="ph:check" width={10} height={10} aria-hidden /> {recommendation.actionLabel}
              </CovenButton>
            ) : null}
          </div>

          {step.approvals?.map(gate => <p key={gate.id}><strong>{gate.label}</strong> · {gate.outcome}</p>)}
          <ChartRoomSchedule label="Task schedule" startDate={step.startDate} endDate={step.endDate}/>
          <ChartRoomHandoff key={"handoff-" + step.id} step={step} refresh={refresh}/>
          <ChartRoomClaims thresholdDays={thresholdDays} key={step.id} step={step} refresh={refresh}/>
          <div className="cr-sheet__fields">
            <span className="cr-eyebrow">Owner</span>
            <ChartSelect
              value={step.owner ?? ""}
              label="Owner"
              onChange={onOwner}
              disabled={saving}
              options={[
                { value: "", label: "— unassigned" },
                ...familiars.map((familiar) => ({ value: familiar.id, label: familiar.name })),
              ]}
            />
            <span className="cr-eyebrow">Project</span>
            <ChartSelect
              value={step.project ?? ""}
              label="Project"
              onChange={onProject}
              disabled={saving}
              options={[
                { value: "", label: "— none" },
                ...projects.map((project) => ({ value: project.id, label: project.name })),
              ]}
            />
          </div>

          <div className="cr-sheet__stage">
            <span className="cr-eyebrow">Lane</span>
            <button
              type="button"
              className="cr-sheet__arrow focus-ring"
              aria-label="Move a lane back"
              disabled={before == null || saving}
              onClick={() => before && onStage(before.id)}
            >
              <Icon name="ph:caret-left" width={13} height={13} aria-hidden />
            </button>
            <button
              type="button"
              className="cr-sheet__neighbour focus-ring"
              disabled={before == null || saving}
              onClick={() => before && onStage(before.id)}
            >
              {before?.name ?? "— start"}
            </button>
            <span className="cr-sheet__stage-current">
              <span className="cr-eyebrow cr-eyebrow--accent">{CHART_STAGES[stageIndex(step.stage)]?.name}</span>
              <span className="cr-mono">
                lane {stageIndex(step.stage) + 1} of {CHART_STAGES.length}
              </span>
            </span>
            <button
              type="button"
              className="cr-sheet__neighbour focus-ring"
              disabled={after == null || saving}
              onClick={() => after && onStage(after.id)}
            >
              {after?.name ?? "end —"}
            </button>
            <button
              type="button"
              className="cr-sheet__arrow focus-ring"
              aria-label="Move a lane forward"
              disabled={after == null || saving}
              onClick={() => after && onStage(after.id)}
            >
              <Icon name="ph:caret-right" width={13} height={13} aria-hidden />
            </button>
          </div>

          <div className="cr-conn">
            {cycle && <DisclosurePanel summary={<>Dependency cycle ({cycle.length})</>}>
              <ol aria-label="Dependency cycle members">
                {cycle.map(id => <li key={id}>
                  <CovenButton variant="ghost" density="compact" type="button" className="cr-conn__jump focus-ring" aria-current={id === step.id ? "step" : undefined}
                    onClick={() => onSelect(id)}>{steps.find(member => member.id === id)?.title ?? id}</CovenButton>
                </li>)}
              </ol>
              <p>Each task depends on the next. The last depends on the first.</p>
            </DisclosurePanel>}
            <span className="cr-conn__label">
              <Icon name="ph:flow-arrow" width={12} height={12} aria-hidden />
              <span className="cr-eyebrow">Connections</span>
              <span className="cr-mono">
                {upstreams.length || "no"} upstream · {downstream.length || "no"} downstream
                {step.external.length > 0 ? ` · ${step.external.length} external` : ""}
              </span>
            </span>

            <span className="cr-conn__label">
              <Icon name="ph:arrow-bend-left-up" width={11} height={11} aria-hidden />
              <span className="cr-eyebrow">Upstream dependencies</span>
            </span>
            {upstreams.map(({ edge, step: upstream }) => (
              <span key={edge.needs} className="cr-conn__current">
                {upstream ? (
                  <CovenButton variant="ghost" density="compact"
                    type="button"
                    className="cr-conn__jump focus-ring"
                    onClick={() => onSelect(edge.needs)}
                  >
                    {upstream.title}
                  </CovenButton>
                ) : (
                  <span className="cr-chain__title">{edge.needs}</span>
                )}
                {upstream ? <StateTag state={upstream.state} /> : null}
                <span className="cr-mono">Dependency {edge.state}</span>
                {edge.primary && edge.state === "unresolved" ? (
                  <span className="cr-chip" title={edge.pinned ? "Primary blocker, pinned by hand" : "Primary blocker"}>
                    <Icon name={edge.pinned ? "ph:push-pin" : "ph:target"} width={9} height={9} aria-hidden />
                    primary
                  </span>
                ) : null}
                <CovenButton
                  variant="destructive-ghost"
                  density="compact"
                  size="icon"
                  type="button"
                  className="focus-ring"
                  aria-label={`Unlink ${upstream?.title ?? edge.needs}`}
                  onClick={() => onUnlink(edge.needs)}
                >
                  <Icon name="ph:x" width={11} height={11} aria-hidden />
                </CovenButton>
              </span>
            ))}
            {step.external.map((blocker) => (
              <span key={`${blocker.kind}:${blocker.label}`} className="cr-conn__current" data-terminal>
                <Icon name="ph:link-simple" width={11} height={11} aria-hidden />
                <span className="cr-chain__title">{blocker.label}
                  {blocker.kind === "external" && <span className="cr-wait-dates">
                    <span>Waiting since {blocker.waitStartedAt ? <time dateTime={blocker.waitStartedAt}>{new Date(blocker.waitStartedAt).toLocaleString()}</time> : "unknown"}</span>
                    <span>Follow up {blocker.followUpAt ? <time dateTime={blocker.followUpAt}>{new Date(blocker.followUpAt).toLocaleString()}</time> : "unscheduled"}</span>
                  </span>}
                </span>
                <span className="cr-chip">{blocker.kind}</span>
                <span className="cr-mono">{blocker.state}</span>
              </span>
            ))}
            <button data-disclosure-trigger="verb"
              type="button"
              className="cr-conn__trigger focus-ring"
              aria-expanded={upstreamOpen}
              onClick={onToggleUpstream}
            >
              <Icon name="ph:link" width={11} height={11} aria-hidden />
              {upstreams.length > 0 ? "Add another dependency" : "Link a dependency"}
              <span className="cr-lens__spacer" />
            </button>
            {upstreamOpen ? (
              <Picker
                groups={pickerGroups(step, steps, "upstream")}
                selectedId={null}
                projectColor={projectColor}
                onPick={(id) => onLink(id)}
                note="Recommended = an earlier lane, so the flow still runs forward. Or drag from a step's right-edge dot. Adding never replaces — unlink an edge to drop it."
              />
            ) : null}

            <span className="cr-conn__label">
              <Icon name="ph:arrow-bend-right-down" width={11} height={11} aria-hidden />
              <span className="cr-eyebrow">Connects to</span>
              <span className="cr-mono">
                {downstream.length > 0
                  ? "downstream steps"
                  : "no downstream connections"}
              </span>
            </span>
            {downstream.map(({ step: other, edge }) => (
              <span
                key={other.id}
                className="cr-conn__downstream"
                style={
                  projectColor(other.project)
                    ? ({ "--cr-dot": projectColor(other.project) as string } as CSSProperties)
                    : undefined
                }
              >
                <ChartDot color={projectColor(other.project)} />
                <CovenButton variant="ghost" density="compact" type="button" className="cr-conn__jump focus-ring" onClick={() => onSelect(other.id)}>
                  {other.title}
                </CovenButton>
                <StateTag state={other.state} />
                <span className="cr-mono">Dependency {edge.state}</span>
                <CovenButton
                  variant="destructive-ghost"
                  density="compact"
                  size="icon"
                  type="button"
                  className="focus-ring"
                  aria-label={`Cut the connection to ${other.title}`}
                  onClick={() => onCut(other.id)}
                >
                  <Icon name="ph:x" width={11} height={11} aria-hidden />
                </CovenButton>
              </span>
            ))}
            <button data-disclosure-trigger="verb"
              type="button"
              className="cr-conn__trigger focus-ring"
              aria-expanded={downstreamOpen}
              onClick={onToggleDownstream}
            >
              <Icon name="ph:plus" width={11} height={11} aria-hidden />
              {downstream.length > 0 ? "Connect another step" : "Connect a step"}
              <span className="cr-lens__spacer" />
            </button>
            {downstreamOpen ? (
              <Picker
                groups={pickerGroups(step, steps, "downstream")}
                selectedId={null}
                projectColor={projectColor}
                onPick={(id) => onConnect(id)}
                note="Recommended = a later lane. A step this one already waits on is never offered, so connecting cannot close a loop."
              />
            ) : null}
          </div>
        </div>

        <div className="cr-modal__foot">
          <CovenButton variant="outline" density="compact" type="button" className="focus-ring" onClick={onFocusCard}>
            <Icon name="ph:kanban" width={11} height={11} aria-hidden /> Open on the board
          </CovenButton>
          <span className="cr-lens__spacer" />
          <CovenButton
            variant="outline"
            density="compact"
            type="button"
            className="focus-ring"
            disabled={saving}
            title="Remove this card from the board and cut every link into it"
            onClick={onDelete}
          >
            <Icon name="ph:trash" width={11} height={11} aria-hidden /> Remove
          </CovenButton>
        </div>
      </div>
    </div>
  );
}

function Picker({
  groups,
  selectedId,
  projectColor,
  onPick,
  note,
}: {
  groups: readonly PickerGroup[];
  selectedId: string | null;
  projectColor: (id: string | null) => string | null;
  onPick: (id: string) => void;
  note: string;
}) {
  if (groups.length === 0) {
    return (
      <div className="cr-picker">
        <p className="cr-scope__note">No other step to link to yet.</p>
      </div>
    );
  }
  return (
    <div className="cr-picker" role="listbox" aria-label="Choose a step">
      {groups.map((group) => (
        <div key={group.stage} className="cr-picker__group">
          <span className="cr-eyebrow">
            {group.stage} <span className="cr-mono">{group.options.length}</span>
          </span>
          {group.options.map((option) => (
            <button
              key={option.step.id}
              type="button"
              role="option"
              aria-selected={option.step.id === selectedId}
              className="cr-picker__option focus-ring"
              onClick={() => onPick(option.step.id)}
            >
              <ChartDot color={projectColor(option.step.project)} />
              <span className="cr-picker__title">{option.step.title}</span>
              {option.recommended ? <span className="cr-picker__reason">▸ {option.reason}</span> : null}
            </button>
          ))}
        </div>
      ))}
      <p className="cr-scope__note">{note}</p>
    </div>
  );
}
