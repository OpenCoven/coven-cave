"use client";

import {
  createContext,
  Fragment,
  useContext,
  useMemo,
  useState,
  type MouseEvent as ReactMouseEvent,
} from "react";
import { Button as CovenButton } from "@opencoven/ui/components/ui/button";
import { DisclosurePanel } from "@/components/ui/disclosure";
import { Modal } from "@/components/ui/modal";
import { SyntaxBlock } from "@/components/message-bubble";
import { dispatchFileRefEvent, openToolFile } from "@/lib/file-ref-open";
import { ChatToolRunDisclosure } from "@/components/chat-tool-run-disclosure";
import { Icon } from "@/lib/icon";
import { normalizeToolActivity } from "@/lib/chat-activity";
import { isToolActive, toolStatusCounts, toolStatusLabel, type ToolStatus } from "@/lib/chat-tool-state";
import { batchLabel, formatBatchDuration, toolActivitySummary, toolBatches, turnSkills, type ToolBatch } from "@/lib/chat-tool-batches";
import { groupConsecutiveTools } from "@/lib/turn-segments";
import { describeToolCall } from "@/lib/tool-action";
import { toolVisual } from "@/lib/tool-visual";
import { toolReadableFields, prettyToolOutput, type ReadableField } from "@/lib/tool-readable";
import { toolInputAsDiff, toolTargetFile, toolTargetPath } from "@/lib/tool-input-diff";
import { diffStat } from "@/lib/tool-edit-stat";
import { useToolOutput } from "@/lib/use-tool-output";
import type { ToolEvent } from "@/lib/chat-turn-state";

export function fmtDuration(ms?: number): string | null {
  if (ms == null || ms < 0) return null;
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${m}m ${rem}s`;
}

export function DurationText({ durationMs }: { durationMs?: number }) {
  const duration = fmtDuration(durationMs);
  return duration ? <span className="font-mono text-[length:var(--text-2xs)] tabular-nums text-[var(--text-muted)]">{duration}</span> : null;
}

/** A tool call's own time. A quick call reads "0.4s", never "0s". Exactly zero
 *  means the runtime reported the call only once it was over, so nothing was
 *  measured. A run's steps keep DurationText: there, 0s is a measurement. */
function ToolDurationText({ durationMs }: { durationMs?: number }) {
  const duration = durationMs ? formatBatchDuration(durationMs) : "";
  return duration ? <span className="font-mono text-[length:var(--text-2xs)] tabular-nums text-[var(--text-muted)]">{duration}</span> : null;
}

/** The tone of a call's outcome chip (.cave-tool-status). Live states and
 *  failures carry a tint; a finished, successful call reads as muted text;
 *  rejected, cancelled and unknown outcomes take a neutral fill. The label
 *  beside it is always the exact state word, so colour never stands alone. */
export function toolStatusTone(status: ToolStatus): "active" | "error" | "ok" | "neutral" {
  return status === "error" ? "error" : isToolActive(status) ? "active" : status === "ok" ? "ok" : "neutral";
}

/** Screen-reader label for the collapsed tool summary button. Carries the
 *  exact count and status breakdown that sighted readers see via the
 *  tinted (color-only) chip — so a screen reader hears "3 running" and
 *  "1 error" exactly like the eye sees them. */
export function toolGroupAriaLabel(summary: string, running: number, errors: number, requested = 0, unknown = 0, rejected = 0, cancelled = 0): string {
  return [
    summary ? `Tool activity: ${summary}` : "",
    requested ? `${requested} requested` : "",
    unknown ? `${unknown} outcome unknown` : "",
    rejected ? `${rejected} rejected` : "",
    cancelled ? `${cancelled} cancelled` : "",
    running ? `${running} running` : "",
    errors ? `${errors} ${errors === 1 ? "error" : "errors"}` : "",
  ]
    .filter(Boolean)
    .join(", ");
}

export function ToolGroup({ tools }: { tools: ToolEvent[] }) {
  // Chat-revamp 1b, compacted: agent work collapses to ONE quiet bordered
  // line — a call count plus what those calls did ("6 calls · read 2 files,
  // ran 3 commands") — expandable to the full per-tool detail. aria-expanded mirrors
  // the group disclosure state for assistive technology that reads button
  // semantics.
  // The per-tool rows mount on the group's first open (#5572): a collapsed
  // group otherwise builds every tool card of the turn up front.
  const [open, setOpen] = useState(false);
  const [runsMounted, setRunsMounted] = useState(false);
  const { running, error: errors, requested, unknown, rejected, cancelled } = toolStatusCounts(tools.map((tool) => tool.status));
  // The turn's own compact activity summary — what was read, changed and run,
  // e.g. "6 calls · read 2 files, ran 3 commands". Running/error calls keep their own tinted
  // counters beside it, so trouble never reads as neutral mono.
  const summary = toolActivitySummary(tools);
  // The capabilities this turn actually reached for, as the design's SKILLS
  // eyebrow above the card. Absent when the turn used none — this surface
  // never shows a label with nothing under it.
  const skills = useMemo(() => turnSkills(tools), [tools]);

  return (
    <>
      {skills.length > 0 ? (
        <div className="cave-tool-skills" role="group" aria-label="Skills and capabilities used">
          <span className="cave-tool-skills__label">Skills</span>
          {skills.map((skill) => (
            <span
              key={skill.id}
              className="cave-tool-skills__chip"
              data-source={skill.source}
              title={
                skill.source === "mcp"
                  ? `${skill.name} — MCP server, ${skill.calls} ${skill.calls === 1 ? "call" : "calls"} this turn`
                  : `${skill.name} — skill, ${skill.calls} ${skill.calls === 1 ? "call" : "calls"} this turn`
              }
            >
              <Icon
                name={skill.source === "mcp" ? "ph:plug" : "ph:flask"}
                width={11}
                className="cave-tool-skills__icon"
                aria-hidden
              />
              {skill.name}
              <span className="cave-tool-skills__count">
                {skill.calls} {skill.calls === 1 ? "call" : "calls"}
              </span>
            </span>
          ))}
        </div>
      ) : null}
      <DisclosurePanel className="cave-tool-group cave-work-line mt-3" data-default-collapsed="true"
        open={open} onOpenChange={next => { setOpen(next); if (next) setRunsMounted(true); }}
        triggerProps={{ className: "cave-tool-summary", "aria-label": toolGroupAriaLabel(summary, running, errors, requested, unknown, rejected, cancelled) }}
        summary={<>
          <Icon name="ph:wrench" width={12} className="cave-tool-icon shrink-0" aria-hidden />
          <span className="cave-work-line__label">{summary}</span>
          <span className="cave-tool-summary__meta cave-work-line__status">
            {requested ? <span className="cave-tool-count">{requested} requested</span> : null}
            {unknown ? <span className="cave-tool-count">{unknown} outcome unknown</span> : null}
            {rejected ? <span className="cave-tool-count">{rejected} rejected</span> : null}
            {running ? <span className="cave-tool-count cave-tool-count--running">{running} running</span> : null}
            {errors ? <span className="cave-tool-count cave-tool-count--error">{errors} {errors === 1 ? "error" : "errors"}</span> : null}
            {cancelled ? <span className="cave-tool-count">{cancelled} cancelled</span> : null}
          </span>
        </>}>
        {runsMounted ? (
          <div className="cave-tool-group__runs mt-2 space-y-2 border-t border-[var(--border-hairline)]/70 pt-2">
            <ToolRuns tools={tools} />
          </div>
        ) : null}
      </DisclosurePanel>
    </>
  );
}

export function ToolRuns({ tools }: { tools: ToolEvent[] }) {
  // Chat.dc.html 2a ④: a real agent fires a block of calls, writes some prose,
  // then fires again. Each block gets its own tinted band so a 30-step turn
  // reads as four moves instead of one wall. Bands earn their place only when
  // they chunk something: one block (including every transcript persisted
  // before textOffset existed) needs no header, and a turn whose every call
  // stands alone already reads one-move-per-row — a band over each would
  // repeat the row beneath it.
  const batches = toolBatches(tools);
  const bandedBatches =
    batches.length > 1 && batches.some((batch) => batch.toolIds.length > 1) ? batches : [];
  const headerByToolId = new Map(bandedBatches.map((batch) => [batch.headToolId, batch]));
  return groupConsecutiveTools(tools).map((run) => {
    // Stable for the run's lifetime: the first tool ID is unique and does not
    // change as adjacent repeats append further calls to the same run.
    const key = run.tools[0]!.id;
    const header = headerByToolId.get(run.tools[0]!.id);
    // File-mutation cards carry review/undo affordances. Keeping each one
    // standalone means a repeated edit never hides an actionable change.
    const containsEdit = run.tools.some((tool) => toolInputAsDiff(tool.name, tool.input) != null);
    const body = containsEdit
      ? run.tools.map((tool) => <ToolBlock key={tool.id} tool={tool} />)
      : <ToolRunGroup name={run.name} tools={run.tools} />;
    return (
      <Fragment key={key}>
        {header ? <ToolBatchHeader batch={header} /> : null}
        {body}
      </Fragment>
    );
  });
}

/** The band above a batch of calls (Chat.dc.html 2a ④): which move this is,
 *  what ran, how it ran, and how long it took — tinted by the block's dominant
 *  tool category, the same palette the rows beneath it use. */
export function ToolBatchHeader({ batch }: { batch: ToolBatch }) {
  const duration = formatBatchDuration(batch.durationMs);
  return (
    <div className="cave-tool-batch" data-tool-category={batch.category}>
      <span className="cave-tool-batch__dot" aria-hidden />
      <span className="cave-tool-batch__index">batch {batch.index}</span>
      <span className="cave-tool-batch__label" title={batch.label}>
        {batch.label}
      </span>
      <span className="cave-tool-batch__mode">{batch.mode}</span>
      <span className="cave-tool-batch__duration">{duration}</span>
    </div>
  );
}

export function ToolRunGroup({ name, tools }: { name: string; tools: ToolEvent[] }) {
  // The shell exists for the first call, but is visually inert until a second
  // adjacent call arrives. That stable parent/list keeps the first ToolBlock's
  // DOM, focus, and local disclosure state intact across the one→two transition.
  const repeated = tools.length > 1;
  const visual = toolVisual(name);
  // One tool can do different things: a delete, then an update (#7104).
  const plurals = new Set(tools.map((tool) => describeToolCall(name, tool.input).plural));
  const displayName = plurals.size > 1 ? batchLabel(tools) : describeToolCall(name, tools[0]?.input).plural;
  const { running, error: errors, requested, unknown, rejected, cancelled } = toolStatusCounts(tools.map((tool) => tool.status));

  return (
    <ChatToolRunDisclosure
      repeated={repeated}
      statuses={tools.map((tool) => tool.status)}
      category={visual.category}
      ariaLabel={`${displayName}, ${tools.length} ${tools.length === 1 ? "call" : "calls"}${running ? `, ${running} running` : ""}${requested ? `, ${requested} requested` : ""}${unknown ? `, ${unknown} outcome unknown` : ""}${rejected ? `, ${rejected} rejected` : ""}${cancelled ? `, ${cancelled} cancelled` : ""}${errors ? `, ${errors} ${errors === 1 ? "error" : "errors"}` : ""}`}
      summary={
        <>
          <Icon name={visual.icon} width={12} className="cave-tool-icon shrink-0" aria-hidden />
          <span className="cave-tool-run__name">{displayName}</span>
          <span className="cave-tool-count">×{tools.length}</span>
          <span className="cave-tool-summary__meta cave-tool-run__status">
            {requested ? <span className="cave-tool-count">{requested} requested</span> : null}
            {unknown ? <span className="cave-tool-count">{unknown} outcome unknown</span> : null}
            {rejected ? <span className="cave-tool-count">{rejected} rejected</span> : null}
            {running ? <span className="cave-tool-count cave-tool-count--running">{running} running</span> : null}
            {errors ? <span className="cave-tool-count cave-tool-count--error">{errors} {errors === 1 ? "error" : "errors"}</span> : null}
            {cancelled ? <span className="cave-tool-count">{cancelled} cancelled</span> : null}
          </span>
        </>
      }
    >
      {tools.map((tool) => <ToolBlock key={tool.id} tool={tool} />)}
    </ChatToolRunDisclosure>
  );
}

// The active session's project root, provided by ChatView so the inline edit
// card can convert an absolute target path into the repo-relative path that the
// `/api/changes` revert endpoint requires — without prop-threading through the
// five ToolBlock/ToolGroup render sites.
export const ToolProjectRootContext = createContext<string | null>(null);

async function revertEditedFileRequest(
  projectRoot: string,
  relPath: string,
): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    const res = await fetch("/api/changes", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ projectRoot, path: relPath, confirmUntracked: true }),
    });
    const json = await res.json().catch(() => null);
    if (!res.ok || !json?.ok) {
      return { ok: false, error: json?.error || `revert failed (${res.status})` };
    }
    return { ok: true };
  } catch (e) {
    return { ok: false, error: (e as Error)?.message ?? "revert failed" };
  }
}

// Review + Undo actions for the Codex-style inline edit card. Review adapts to
// where the edit can actually be reviewed: a file under the session's project
// root jumps to its diff in the code rail's Changes panel (cumulative diff +
// checkpoint/undo tools); anything else — familiar-workspace docs, repo-less
// sessions, relative paths — opens an in-chat modal with this edit's diff, so
// the button never lands on an empty Changes list or silently does nothing.
// Undo reverts the edited file to its last committed state via `/api/changes`
// (which auto-snapshots the tree to a checkpoint first, so the revert is
// itself recoverable). Undo requires a two-step arm→confirm to avoid an
// accidental one-click revert, and is only offered when the target resolves to
// a repo-relative path under the project root.
export function EditCardActions({
  targetFile,
  diff,
  displayPath,
}: {
  targetFile: string | null;
  diff: string;
  displayPath: string;
}) {
  const projectRoot = useContext(ToolProjectRootContext);
  const relPath =
    projectRoot && targetFile && targetFile.startsWith(projectRoot)
      ? targetFile.slice(projectRoot.length).replace(/^\/+/, "")
      : null;
  const [state, setState] = useState<"idle" | "armed" | "reverting" | "reverted" | "error">("idle");
  const [err, setErr] = useState<string | null>(null);
  const [reviewOpen, setReviewOpen] = useState(false);
  const base = displayPath.split("/").pop() || displayPath;

  const review = () => {
    if (relPath && targetFile) {
      openToolFile(targetFile, true, dispatchFileRefEvent);
    } else {
      setReviewOpen(true);
    }
  };

  const doUndo = async () => {
    if (!projectRoot || !relPath) return;
    setState("reverting");
    setErr(null);
    const result = await revertEditedFileRequest(projectRoot, relPath);
    if (!result.ok) {
      setErr(result.error);
      setState("error");
      return;
    }
    setState("reverted");
    window.dispatchEvent(new CustomEvent("cave:changes-refresh"));
  };

  return (
    <span className="cave-edit-card__actions" onClick={(e) => e.stopPropagation()}>
      {err ? <span className="cave-edit-card__error" title={err}>{err}</span> : null}
      <button
        type="button"
        className="cave-edit-card__review focus-ring"
        onClick={review}
        title={
          relPath
            ? "Review this file's pending diff in the Changes panel"
            : "Review this edit's diff"
        }
      >
        Review
      </button>
      <Modal
        open={reviewOpen}
        onClose={() => setReviewOpen(false)}
        breadcrumb={["Review", base]}
        wide
      >
        <div className="cave-review-modal">
          <p className="cave-review-modal__path" title={displayPath}>
            {displayPath}
          </p>
          <SyntaxBlock text={diff} lang="diff" />
        </div>
      </Modal>
      {relPath ? (
        state === "reverted" ? (
          <span className="cave-edit-card__reverted">Reverted</span>
        ) : state === "reverting" ? (
          <button type="button" className="cave-edit-card__undo focus-ring" disabled>
            Undoing…
          </button>
        ) : state === "armed" ? (
          <>
            <button type="button" className="cave-edit-card__undo focus-ring" onClick={() => setState("idle")}>
              Cancel
            </button>
            <button type="button" className="cave-edit-card__undo cave-edit-card__undo--confirm focus-ring" onClick={doUndo}>
              Confirm undo
            </button>
          </>
        ) : (
          <button
            type="button"
            className="cave-edit-card__undo focus-ring"
            onClick={() => setState("armed")}
            title="Revert this file to its last committed state (a checkpoint is saved first)"
          >
            Undo
          </button>
        )
      ) : null}
    </span>
  );
}

export function ToolBlock({ tool }: { tool: ToolEvent }) {
  // The file chip's click opens the code rail, which needs a project root —
  // without one the rail never shows, so the chip renders as plain text
  // instead of a dead button (the edit card's Review has its own modal
  // fallback and stays clickable regardless).
  const railRoot = useContext(ToolProjectRootContext);
  // Plain words for the action and its target, the same for every runtime.
  const action = describeToolCall(tool.name, tool.input, railRoot);
  // CHAT-D8-02: Edit/Write/MultiEdit/NotebookEdit inputs render as a
  // structured before/after diff instead of the raw JSON payload; null for
  // every other tool (or unparseable input) falls back to the plain block.
  const inputDiff = toolInputAsDiff(tool.name, tool.input);
  const targetPath = toolTargetPath(tool.name, tool.input);
  // Click-to-open: a file tool's target opens in the Code workspace preview.
  // Dispatched as an event; the comux pane (Code/Terminal) handles it, and the
  // workspace switches to Code mode first when neither is showing.
  const targetFile = toolTargetFile(tool.name, tool.input);
  // An edit tool (Edit/Write/MultiEdit/NotebookEdit — the ones with a structured
  // input diff) jumps to its file's DIFF in the Changes review; other file tools
  // open the file preview. The comux pane handles both events.
  const isEditTool = inputDiff != null;
  const openTargetFile = (e: ReactMouseEvent) => {
    if (!targetFile) return;
    e.preventDefault();
    e.stopPropagation();
    openToolFile(targetFile, isEditTool, dispatchFileRefEvent);
  };
  const visual = toolVisual(tool.name);
  // A card's body (highlighted input, output and diff) mounts on first open,
  // not with the transcript (#5572): every SyntaxBlock detects a language and
  // highlights on mount, and a long thread holds thousands of collapsed tool
  // cards. The native toggle event also fires for programmatic opens, and the
  // body stays mounted once opened so a re-open doesn't highlight again.
  const [bodyMounted, setBodyMounted] = useState(false);
  const [outputOpen, setOutputOpen] = useState(false);
  const mountBodyOnOpen = (open: boolean) => {
    setOutputOpen(open);
    if (open) setBodyMounted(true);
  };
  const outputOmitted = tool.output === undefined && (tool.outputChars ?? 0) > 0;
  const fetchedOutput = useToolOutput(tool, outputOpen && outputOmitted);
  const output = tool.output ?? (fetchedOutput.status === "ready" ? fetchedOutput.text : undefined);
  const activity = normalizeToolActivity(tool.activity, tool.id, tool.status);
  const provenance = (
    <div className="cave-tool-io mt-2">
      <div className="cave-tool-io-label">Observation</div>
      <p className="text-[length:var(--text-xs)] text-[var(--text-muted)]">
        {activity ? `${activity.source === "hook-report" ? "Hook report" : activity.source === "application" ? "Cave observation" : "Runtime report"} · ${activity.producer.harness}${activity.producer.version ? ` ${activity.producer.version}` : " · version unavailable"}` : "Source unavailable for this observation."}
      </p>
      <p className="text-[length:var(--text-xs)] text-[var(--text-muted)]">Tool name: <code>{tool.name}</code></p>
      <p className="text-[length:var(--text-xs)] text-[var(--text-muted)]">Approval and change confirmation unavailable.</p>
    </div>
  );
  const omittedOutputState = outputOpen && output === undefined && outputOmitted ? (
    <div className="cave-tool-io mt-2">
      <div className="cave-tool-io-label">Output</div>
      {fetchedOutput.status === "error" ? (
        <p role="alert" className="text-[length:var(--text-xs)] text-[var(--text-muted)]">
          {tool.outputSessionId ? <>Couldn&apos;t load this output.{" "}
            <CovenButton variant="link" density="compact" onClick={fetchedOutput.retry}>
              Retry
            </CovenButton>
          </> : "Reload this chat to load its saved output."}
        </p>
      ) : (
        <p role="status" className="text-[length:var(--text-xs)] text-[var(--text-muted)]">Loading output…</p>
      )}
    </div>
  ) : null;
  // Codex-style inline edit card: a mutation tool (Edit/Write/MultiEdit/
  // NotebookEdit, i.e. `isEditTool`) stays visible in the transcript as a
  // compact details summary, and expands to the structured code diff. Review
  // opens the comux diff when the input carries an absolute target path.
  if (isEditTool) {
    const stat = diffStat(inputDiff ?? "");
    const displayPath = targetPath ?? (action.target || tool.name);
    const several = action.paths.length + action.unnamedFiles > 1;
    const fileList = action.paths.join(", ") + (action.unnamedFiles ? ` and ${action.unnamedFiles} more` : "");
    const base = several ? action.target : displayPath.split("/").pop() || displayPath;
    // Only a finished edit changed the file: until then, no counts and no undo.
    const proposed = tool.status !== "ok";
    return (
      <DisclosurePanel className="cave-tool-block cave-edit-card" data-default-collapsed="true" data-tool-category={visual.category} onOpenChange={mountBodyOnOpen}
        actions={<EditCardActions targetFile={proposed || several ? null : targetFile} diff={inputDiff ?? ""} displayPath={several ? fileList : displayPath} />}
        triggerProps={{ className: "cave-edit-card__summary" }} summary={<>
          <Icon name="ph:pencil-simple" width={16} className="cave-edit-card__icon" aria-hidden />
          <span className="cave-edit-card__body">
            <span className="cave-edit-card__title" title={displayPath}>{action.verb} {base}</span>
            {proposed ? null : (
              <span className="cave-edit-card__stat">
                <span className="cave-edit-card__ins">+{stat.insertions}</span>{" "}
                <span className="cave-edit-card__del">−{stat.deletions}</span>
              </span>
            )}
          </span>
          <span className="cave-tool-status" data-status={toolStatusTone(tool.status)}>
            {toolStatusLabel(tool.status)}
          </span>
          <ToolDurationText durationMs={tool.durationMs} />
        </>}>
        {bodyMounted ? (
          <>
            {provenance}
            <div className="cave-tool-io mt-2">
              <div className="cave-tool-io-label">{proposed ? "Proposed changes" : "Code changes"}</div>
              <SyntaxBlock text={inputDiff} lang="diff" />
            </div>
            {omittedOutputState ?? <ToolOutput status={tool.status} output={output} />}
          </>
        ) : null}
      </DisclosurePanel>
    );
  }
  return (
    <DisclosurePanel className="cave-tool-block" data-default-collapsed="true" data-tool-category={visual.category} onOpenChange={mountBodyOnOpen}
      actions={targetFile && railRoot && action.paths.length + action.unnamedFiles === 1 ? (
        <button
          type="button"
          onClick={openTargetFile}
          title={`Open ${targetFile}`}
          aria-label={`Open ${targetFile.split("/").pop()}`}
          className="cave-tool-open focus-ring"
        >
          <Icon name="ph:arrow-square-out" width={12} aria-hidden />
        </button>
      ) : null}
      triggerProps={{ className: "cave-tool-summary cave-tool-block__summary" }} summary={<>
        <Icon name={visual.icon} width={12} className="cave-tool-icon shrink-0" aria-hidden />
        <span className="cave-tool-name">{action.verb}</span>{" "}
        {action.target ? <span className="cave-tool-target" title={action.paths[0] ?? action.target}>{action.target}</span> : null}
        <span className="cave-tool-summary__meta">
          <span className="cave-tool-status" data-status={toolStatusTone(tool.status)}>
            {toolStatusLabel(tool.status)}
          </span>
          <ToolDurationText durationMs={tool.durationMs} />
        </span>
      </>}>
      {bodyMounted ? provenance : null}
      {bodyMounted && tool.input ? (
        <div className="cave-tool-io mt-2">
          <div className="cave-tool-io-label">Input</div>
          {inputDiff ? (
            <SyntaxBlock text={inputDiff} lang="diff" />
          ) : (
            <ToolInputView input={tool.input} />
          )}
        </div>
      ) : null}
      {bodyMounted ? omittedOutputState ?? <ToolOutput status={tool.status} output={output} /> : null}
    </DisclosurePanel>
  );
}

/** Why a call has no output to show, in terms of what happened to it. */
function missingOutputText(status: ToolStatus): string {
  if (status === "approval-requested") return "Waiting for approval. It hasn't run yet.";
  if (isToolActive(status)) return "No output yet.";
  if (status === "rejected" || status === "policy-rejected" || status === "user-rejected") return "This action was refused, so it has no output.";
  if (status === "cancelled") return "This action was cancelled before it returned anything.";
  if (status === "unknown") return "The runtime never reported a result, so Cave can't tell whether this ran.";
  return "The runtime reported no output for this action.";
}

/** A call's result. A JSON object reads as labelled fields, like its input. */
function ToolOutput({ status, output }: { status: ToolStatus; output: string | undefined }) {
  // Why a call was refused or failed is a sentence to read, not code to scroll.
  const message = status !== "ok" && !isToolActive(status) && !output?.trim().includes("\n");
  return (
    <div className="cave-tool-io mt-2">
      <div className="cave-tool-io-label">Output</div>
      {!output?.trim() ? <p className="text-[length:var(--text-xs)] text-[var(--text-muted)]">{missingOutputText(status)}</p>
        : toolReadableFields(output) ? <ToolInputView input={output} />
        : message ? <p className="text-[length:var(--text-xs)] text-[var(--text-secondary)] [overflow-wrap:anywhere]">{output.trim()}</p>
        : <SyntaxBlock text={prettyToolOutput(output)} />}
    </div>
  );
}

/**
 * Readable tool input: a labelled field list (`File: …`, `Find: …`) derived
 * from the JSON payload, with the raw JSON one toggle away for auditing. Falls
 * back to the raw SyntaxBlock when the payload is not a JSON object (bare
 * command lines, arrays, truncated blobs).
 */
export function ToolInputView({ input }: { input: string }) {
  const fields = useMemo(() => toolReadableFields(input), [input]);
  const [showRaw, setShowRaw] = useState(false);
  if (!fields) return <SyntaxBlock text={input} />;
  return (
    <div className="cave-tool-input">
      {showRaw ? <SyntaxBlock text={input} /> : <ToolFieldList fields={fields} />}
      <button
        type="button"
        className="cave-tool-raw-toggle focus-ring"
        aria-pressed={showRaw}
        onClick={() => setShowRaw((v) => !v)}
      >
        <Icon name={showRaw ? "ph:list-bullets" : "ph:code"} width={11} aria-hidden />
        {showRaw ? "Readable" : "Raw JSON"}
      </button>
    </div>
  );
}

export function ToolFieldList({ fields }: { fields: ReadableField[] }) {
  return (
    <dl className="cave-tool-fields">
      {fields.map((field) => (
        <div
          key={field.key}
          className="cave-tool-field"
          data-kind={field.kind}
          data-multiline={field.multiline ? "true" : undefined}
        >
          <dt className="cave-tool-field-label">{field.label}</dt>
          <dd className="cave-tool-field-value">
            {field.multiline ? (
              <SyntaxBlock text={field.value} lang={field.kind === "json" ? "json" : undefined} />
            ) : (
              <span className="cave-tool-field-inline">{field.value}</span>
            )}
          </dd>
        </div>
      ))}
    </dl>
  );
}
