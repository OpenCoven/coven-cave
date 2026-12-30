"use client";

import "@/styles/chat-tool-card.css";
import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { Button as CovenButton } from "@opencoven/ui/components/ui/button";
import { SegmentedControl } from "@opencoven/ui/components/ui/segmented-control";
import { ImageCarousel } from "@/components/image-carousel";
import { DisclosurePanel } from "@/components/ui/disclosure";
import { useAnnouncer } from "@/components/ui/live-region";
import { Skeleton, SkeletonGroup } from "@/components/ui/skeleton";
import { SyntaxBlock } from "@/components/message-bubble";
import { normalizeToolActivity } from "@/lib/chat-activity";
import { isToolActive, type ToolStatus } from "@/lib/chat-tool-state";
import type { ToolEvent } from "@/lib/chat-turn-state";
import { dispatchFileRefEvent, openToolFile } from "@/lib/file-ref-open";
import { Icon, type IconName } from "@/lib/icon";
import { isRenderableImageSrc } from "@/lib/image-blocks";
import { openExternalUrl } from "@/lib/open-external";
import { formatTimestamp, useDateTimePrefs } from "@/lib/datetime-format";
import { APPROVAL_NOT_SHOWN, describeToolCall, toolCalledAt, toolCalledBy, toolReportedBy } from "@/lib/tool-action";
import { prettyToolOutput } from "@/lib/tool-readable";
import { toolCommand, toolRequestFacts, toolResultView, type ToolFact, type ToolFile, type ToolResultBlock, type ToolTable, type ToolValue } from "@/lib/tool-result";
import type { ToolCategory } from "@/lib/tool-visual";
import { useCopy } from "@/lib/use-copy";

/** The familiar the reply recorded as its author; null when it recorded none. */
export const ToolCallerContext = createContext<string | null>(null);

/** Text long enough that selecting it by hand is a chore. */
const COPY_VALUE_CHARS = 120;

/** A few lines need no header, language name or own Copy button. */
const TINY_CODE_LINES = 3;
const isTinyCode = (text: string) => text.trim().split("\n", TINY_CODE_LINES + 1).length <= TINY_CODE_LINES;

function ToolCode({ text, lang, focusLine, bare = false }: { text: string; lang?: string; focusLine?: number; bare?: boolean }) {
  const tiny = isTinyCode(text);
  return <SyntaxBlock text={text} lang={lang} bare={bare || tiny} className={tiny ? "tool-card__wrap" : undefined} highlightLine={focusLine} highlightInside />;
}

/** The icon beside a call's outcome. The word next to it carries the meaning. */
export function toolStatusIcon(status: ToolStatus): IconName {
  if (status === "ok") return "ph:check-circle";
  if (status === "error") return "ph:x-circle";
  if (status === "running" || status === "cancel-requested") return "ph:circle-dashed";
  if (isToolActive(status)) return "ph:clock";
  if (status === "unknown") return "ph:question";
  return status === "cancelled" ? "ph:minus-circle" : "ph:prohibit";
}

/** The files one call names, or none when it names more than it lists. */
function toolCallPaths(name: string, input?: string): string[] {
  const { paths, unnamedFiles } = describeToolCall(name, input);
  return unnamedFiles ? [] : paths;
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

function CopyButton({ text, what }: { text: string; what: string }) {
  const { copied, copy } = useCopy();
  const { announce } = useAnnouncer();
  return (
    <CovenButton
      variant="ghost"
      density="compact"
      className="tool-card__copy"
      aria-label={`Copy ${what}`}
      onClick={() => { copy(text); announce(`Copied ${what}.`); }}
    >
      <Icon name={copied ? "ph:check" : "ph:copy"} width={12} aria-hidden />
      {copied ? "Copied" : "Copy"}
    </CovenButton>
  );
}

/** A path opens only when it is absolute, looks like a file, and a project is
 *  open to show it in. Anything else stays text rather than a dead button. */
const opensAsFile = (path: string, projectRoot: string | null) => Boolean(projectRoot) && path.startsWith("/") && /\.[A-Za-z0-9]{1,8}$/.test(path);

function WebLink({ url }: { url: string }) {
  return (
    <button type="button" className="tool-card__link focus-ring" title={`Open ${url}`} onClick={() => openExternalUrl(url)}>
      {url}
    </button>
  );
}

function PathText({ path, projectRoot, gone = false }: { path: string; projectRoot: string | null; gone?: boolean }) {
  // Inside the open project the start of every path is the same, so it goes.
  const shown = projectRoot && path.startsWith(`${projectRoot}/`) ? path.slice(projectRoot.length + 1) : path;
  if (gone || !opensAsFile(path, projectRoot)) return <span className="tool-card__mono" title={path}>{shown}</span>;
  return (
    <button type="button" className="tool-card__link tool-card__mono focus-ring" title={`Open ${path}`} onClick={() => openToolFile(path, false, dispatchFileRefEvent)}>
      {shown}
    </button>
  );
}

/** Rows shown before "Show all". */
const FIRST_ROWS = 10;

function ShowAll({ total, what, onClick }: { total: number; what: string; onClick: () => void }) {
  return <CovenButton variant="ghost" density="compact" className="tool-card__more" onClick={onClick}>Show all {total} {what}</CovenButton>;
}

/** A list of records. On a narrow card each row stacks, so the roles are spelled
 *  out: changing a table's display drops the ones it comes with. */
function ToolRecords({ table, label, projectRoot }: { table: ToolTable; label: string; projectRoot: string | null }) {
  const [all, setAll] = useState(false);
  const rows = all ? table.rows : table.rows.slice(0, FIRST_ROWS);
  return (
    <div className="tool-card__records">
      <div className="tool-card__table-scroll">
        <table role="table" aria-label={label} aria-rowcount={table.rows.length + 1}>
          <thead role="rowgroup"><tr role="row">{table.columns.map((column) => <th key={column.key} role="columnheader" scope="col">{column.label}</th>)}</tr></thead>
          <tbody role="rowgroup">
            {rows.map((cells, row) => (
              <tr key={row} role="row">
                {cells.map((value, index) => {
                  const column = table.columns[index]!;
                  return (
                    <td key={column.key} role="cell" data-label={column.label} data-kind={value?.kind} data-empty={value ? undefined : "true"}>
                      {value ? <ToolValueView value={value} label={column.label} projectRoot={projectRoot} /> : null}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {rows.length < table.rows.length ? <ShowAll total={table.rows.length} what="rows" onClick={() => setAll(true)} /> : null}
      {table.more ? <p className="tool-card__note">{table.more === 1 ? "1 more field is" : `${table.more} more fields are`} in Raw.</p> : null}
    </div>
  );
}

function ToolFiles({ files, projectRoot }: { files: ToolFile[]; projectRoot: string | null }) {
  const [all, setAll] = useState(false);
  const shown = all ? files : files.slice(0, FIRST_ROWS);
  return (
    <div className="tool-card__records">
      <ul className="tool-card__files">
        {shown.map((file, index) => {
          const target = file.url ?? file.path;
          return (
            <li key={index}>
              <Icon name={file.url ? "ph:link" : "ph:file-text"} width={14} aria-hidden />
              <span className="tool-card__file">
                {file.name !== target ? <span>{file.name}</span> : null}
                {file.url ? <WebLink url={file.url} /> : file.path ? <PathText path={file.path} projectRoot={projectRoot} /> : null}
                {file.detail ? <span className="tool-card__file-detail">{file.detail}</span> : null}
              </span>
            </li>
          );
        })}
      </ul>
      {shown.length < files.length ? <ShowAll total={files.length} what="files" onClick={() => setAll(true)} /> : null}
    </div>
  );
}

/** What a command printed, under what was run and how it ended. */
function ToolTerminal({ block, failed }: { block: Extract<ToolResultBlock, { kind: "terminal" }>; failed: boolean }) {
  const { command, exitCode, output, focusLine } = block;
  return (
    <div className="tool-card__terminal">
      <div className="tool-card__terminal-head">
        <Icon name="ph:terminal-window" width={14} aria-hidden />
        <code>{command || "Command output"}</code>
        {exitCode === null ? null : (
          <span className="tool-card__exit" data-tone={exitCode === 0 ? undefined : failed ? "danger" : "warning"}>
            {exitCode === 0 ? null : <Icon name="ph:warning-circle" width={12} aria-hidden />}
            Exit code {exitCode}
          </span>
        )}
        {output ? <CopyButton text={output} what="output" /> : null}
      </div>
      {output === null ? null : output.trim() ? <ToolCode text={output} lang="text" focusLine={focusLine} bare /> : <p className="tool-card__note">It printed nothing.</p>}
    </div>
  );
}

const PICTURE_PATH = /^\/.+\.(?:png|jpe?g|webp|gif|avif)$/i;

/** The picture a tool read, from the open project. The project-file route
 *  decides what may be read; anything it refuses leaves the tool's own words. */
function ToolPicture({ path }: { path: string }) {
  const [state, setState] = useState<{ src: string } | "loading" | "failed">("loading");
  useEffect(() => {
    let cancelled = false;
    setState("loading");
    void fetch(`/api/project-file?${new URLSearchParams({ path })}`, { cache: "no-store", signal: AbortSignal.timeout(30_000) })
      .then((response) => response.json())
      .then((body: { ok?: boolean; kind?: string; dataUrl?: string }) => {
        if (!cancelled) setState(body.ok && body.kind === "image" && isRenderableImageSrc(body.dataUrl) ? { src: body.dataUrl! } : "failed");
      })
      .catch(() => { if (!cancelled) setState("failed"); });
    return () => { cancelled = true; };
  }, [path]);
  const name = path.slice(path.lastIndexOf("/") + 1);
  if (state === "loading") return <div role="status" aria-label="Loading picture…"><Skeleton width="100%" height={160} /></div>;
  if (state === "failed") return <p className="tool-card__note">Cave can’t show {name} now. It may have moved, or be outside this project.</p>;
  return (
    <div className="tool-card__pictures">
      <ImageCarousel images={[{ src: state.src, alt: name }]} label={name} />
      <p className="tool-card__note">{name}, as it is now.</p>
    </div>
  );
}

function ToolValueView({ value, label, projectRoot }: { value: ToolValue; label: string; projectRoot: string | null }) {
  switch (value.kind) {
    case "code":
      return <ToolCode text={value.text} lang={value.lang} />;
    case "fields":
      return <ToolFacts facts={value.facts} projectRoot={projectRoot} />;
    case "table":
      return <ToolRecords table={value.table} label={label} projectRoot={projectRoot} />;
    case "tags":
      return <ul className="tool-card__tags">{value.items.map((item, index) => <li key={index}>{item}</li>)}</ul>;
    case "flag":
      return <span className="tool-card__flag"><Icon name={value.on ? "ph:check" : "ph:x"} width={12} aria-hidden />{value.on ? "Yes" : "No"}</span>;
    case "url":
      return <WebLink url={value.text} />;
    case "path":
      return <PathText path={value.text} projectRoot={projectRoot} />;
    case "command":
    case "number":
      return <span className="tool-card__mono">{value.text}</span>;
    case "text":
      return (
        <span className="tool-card__text">
          {value.text}
          {value.text.length > COPY_VALUE_CHARS ? <CopyButton text={value.text} what={label.toLowerCase()} /> : null}
        </span>
      );
  }
}

function ToolFacts({ facts, projectRoot }: { facts: ToolFact[]; projectRoot: string | null }) {
  return (
    <dl className="tool-card__facts">
      {facts.map(({ key, label, value }) => (
        <div key={key} className="tool-card__fact" data-kind={value.kind}>
          <dt>{label}</dt>
          <dd><ToolValueView value={value} label={label} projectRoot={projectRoot} /></dd>
        </div>
      ))}
    </dl>
  );
}

function ResultBlock({ block, status, projectRoot }: { block: ToolResultBlock; status: ToolStatus; projectRoot: string | null }) {
  switch (block.kind) {
    case "message": return <p className="tool-card__message">{block.text}</p>;
    case "note": return <p className="tool-card__note">{block.text}</p>;
    case "error": return <p className="tool-card__error"><Icon name="ph:x-circle" width={14} aria-hidden /><span>{block.text}</span></p>;
    case "fields": return <ToolFacts facts={block.facts} projectRoot={projectRoot} />;
    case "table": return <ToolRecords table={block.table} label="Result" projectRoot={projectRoot} />;
    case "terminal": return <ToolTerminal block={block} failed={status === "error"} />;
    case "images": return <div className="tool-card__pictures"><ImageCarousel images={block.images} label="Images from this tool" /></div>;
    case "files": return <ToolFiles files={block.files} projectRoot={projectRoot} />;
    case "code": return <ToolCode text={block.text} lang={block.lang} focusLine={block.focusLine} />;
  }
}

/** An older output that isn't in the transcript yet (#5581). */
export type PendingToolOutput = { status: "loading" | "error"; retry?: () => void };

function PendingOutput({ status, retry }: PendingToolOutput) {
  if (status === "loading") {
    return (
      <div role="status" aria-label="Loading output…">
        <SkeletonGroup><Skeleton width="72%" /><Skeleton width="48%" /></SkeletonGroup>
      </div>
    );
  }
  return (
    <p role="alert" className="tool-card__note">
      {retry ? <>Couldn&apos;t load this output.{" "}<CovenButton variant="link" density="compact" onClick={retry}>Retry</CovenButton></>
        : "Reload this chat to load its saved output."}
    </p>
  );
}

function Section({ label, title, actions, children }: { label: string; title?: ReactNode; actions?: ReactNode; children: ReactNode }) {
  return (
    <section className={`tool-card__section${actions && !title ? " tool-card__section--untitled" : ""}`} aria-label={label}>
      {title || actions ? <div className="tool-card__section-head">{title ? <span className="tool-card__title">{title}</span> : null}{actions}</div> : null}
      {children}
    </section>
  );
}

/**
 * The body of an open tool card: what came back, what was asked, then details.
 * Cave draws every part from the shape of the saved text, so nothing a tool
 * returns can look like Cave's own status or approval (#7260).
 */
export function ToolCardBody({ tool, category, output, pending, projectRoot, diff }: {
  tool: ToolEvent;
  category: ToolCategory;
  output: string | undefined;
  pending: PendingToolOutput | null;
  projectRoot: string | null;
  /** An edit's change, which stands in for its request. */
  diff?: { title: string; text: string };
}) {
  const [raw, setRaw] = useState(false);
  const caller = useContext(ToolCallerContext);
  const dtPrefs = useDateTimePrefs();
  const hasOutput = Boolean(output?.trim());
  const result = useMemo(
    () => (hasOutput ? toolResultView(output!, { category, status: tool.status, command: category === "shell" ? toolCommand(tool.input) : undefined }) : null),
    [hasOutput, output, category, tool.status, tool.input],
  );
  const request = useMemo(() => toolRequestFacts(tool.input), [tool.input]);
  // The terminal already says what ran, so the request doesn't repeat it.
  const terminal = result?.blocks.find((block) => block.kind === "terminal");
  const asked = request?.facts.filter((fact) => !(terminal?.command && fact.value.kind !== "fields" && (fact.key === "command" || fact.key === "cmd"))) ?? null;
  const readPath = category === "read" && tool.status === "ok" && projectRoot ? request?.facts.find((fact) => fact.value.kind === "path")?.value : undefined;
  const picture = readPath?.kind === "path" && PICTURE_PATH.test(readPath.text) ? readPath.text : null;
  const activity = normalizeToolActivity(tool.activity, tool.id, tool.status);
  const calledAt = toolCalledAt(activity);
  const calledBy = toolCalledBy(caller, calledAt === null ? null : formatTimestamp(new Date(calledAt).toISOString(), dtPrefs));
  const canShowRaw = Boolean(result?.reshaped || request);
  const showRaw = raw && canShowRaw;
  // A longer code block carries its own Copy, so a result that is one needs no second.
  const only = result?.blocks.length === 1 ? result.blocks[0]! : null;
  const ownCopy = Boolean(terminal?.output) || only?.kind === "note" || only?.kind === "images" || (only?.kind === "code" && !isTinyCode(only.text));
  const copyable = result?.blocks.length && result.text.trim() && !ownCopy ? result.text : null;
  const showCopy = copyable && !showRaw && !picture;
  // A table or a file list takes the whole width, so it gets a heading row for its Copy.
  const count = only?.kind === "table" ? `${only.table.rows.length} rows` : only?.kind === "files" ? (only.files.length === 1 ? "1 file" : `${only.files.length} files`) : undefined;
  // A finished edit's diff is its result; "no output" beside it says nothing.
  const quiet = Boolean(diff) && tool.status === "ok" && !hasOutput && !pending;

  // One file: its name is the heading, so the rows that repeat the path are
  // hidden. They stay in the block, which reads its language from them and
  // copies the whole patch.
  const files = diff ? toolCallPaths(tool.name, tool.input) : [];
  // An empty file's patch is only those rows, so there they stay.
  const headerRows = files.length === 1 ? /^(?:--- .*\n)?\+\+\+ .*(?=\n)/.exec(diff!.text)?.[0].split("\n").length : undefined;
  const deleted = Boolean(diff) && tool.status === "ok" && describeToolCall(tool.name, tool.input).kind === "delete";
  // A proposal still says so: its change was never made.
  const heading = files.length === 1
    ? <>{tool.status === "ok" ? null : <><span>{diff!.title}</span>{" · "}</>}<PathText path={files[0]!} projectRoot={projectRoot} gone={deleted} /></>
    : diff?.title;
  const change = diff ? (
    <Section label={diff.title} title={heading}>
      <div data-hides-diff-header={headerRows}><SyntaxBlock text={diff.text} lang="diff" /></div>
    </Section>
  ) : null;
  const readable = (
    <>
      {change}
      {quiet ? null : (
        <Section label="Result" title={diff ? "Result" : count} actions={showCopy ? <CopyButton text={copyable} what="result" /> : null}>
          {picture ? <ToolPicture path={picture} /> : null}
          {pending ? <PendingOutput {...pending} />
            : picture && only?.kind === "code" && isTinyCode(only.text) ? <p className="tool-card__note">{only.text.trim()}</p>
            : result?.blocks.length ? result.blocks.map((block, index) => <ResultBlock key={index} block={block} status={tool.status} projectRoot={projectRoot} />)
            : <p className="tool-card__note">{result ? "The tool returned an empty result." : missingOutputText(tool.status)}</p>}
          {result?.cut && !pending ? <p className="tool-card__note">Only the start of this result was saved.</p> : null}
        </Section>
      )}
      {!diff && tool.input && (asked ? asked.length > 0 : !terminal?.command) ? (
        <Section label="Request" title="Request">
          {asked ? <ToolFacts facts={asked} projectRoot={projectRoot} /> : <ToolCode text={tool.input} />}
        </Section>
      ) : null}
    </>
  );

  return (
    <div className="tool-card">
      {showRaw ? (
        <>
          {hasOutput ? <Section label="Raw result" title="Result"><SyntaxBlock text={prettyToolOutput(output)} /></Section> : null}
          {tool.input ? <Section label="Raw request" title="Request"><SyntaxBlock text={prettyToolOutput(tool.input)} /></Section> : null}
        </>
      ) : readable}
      <DisclosurePanel
        className="tool-card__details"
        summary="Details"
        triggerProps={{ className: "tool-card__details-trigger" }}
        actions={canShowRaw ? (
          <SegmentedControl
            aria-label="Show this call as"
            density="compact"
            options={[{ value: "readable", label: "Readable" }, { value: "raw", label: "Raw" }]}
            value={showRaw ? "raw" : "readable"}
            onValueChange={(value) => setRaw(value === "raw")}
          />
        ) : null}
      >
        <div className="tool-card__note">
          {calledBy ? <p>{calledBy}</p> : null}
          <p>{toolReportedBy(activity)}</p>
          <p>Tool name: <code>{tool.name}</code></p>
          {result?.withheld || request?.withheld ? <p>Cave hid some of the provider’s own data in this call.</p> : null}
          <p>{APPROVAL_NOT_SHOWN}</p>
        </div>
      </DisclosurePanel>
    </div>
  );
}
