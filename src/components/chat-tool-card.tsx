"use client";

import "@/styles/chat-tool-card.css";
import { useMemo, useState, type ReactNode } from "react";
import { Button as CovenButton } from "@opencoven/ui/components/ui/button";
import { SegmentedControl } from "@opencoven/ui/components/ui/segmented-control";
import { DisclosurePanel } from "@/components/ui/disclosure";
import { useAnnouncer } from "@/components/ui/live-region";
import { Skeleton, SkeletonGroup } from "@/components/ui/skeleton";
import { SyntaxBlock } from "@/components/message-bubble";
import { normalizeToolActivity } from "@/lib/chat-activity";
import { isToolActive, type ToolStatus } from "@/lib/chat-tool-state";
import type { ToolEvent } from "@/lib/chat-turn-state";
import { dispatchFileRefEvent, openToolFile } from "@/lib/file-ref-open";
import { Icon, type IconName } from "@/lib/icon";
import { openExternalUrl } from "@/lib/open-external";
import { APPROVAL_NOT_SHOWN, toolReportedBy } from "@/lib/tool-action";
import { prettyToolOutput } from "@/lib/tool-readable";
import { toolRequestFacts, toolResultView, type ToolFact, type ToolResultBlock, type ToolValue } from "@/lib/tool-result";
import type { ToolCategory } from "@/lib/tool-visual";
import { useCopy } from "@/lib/use-copy";

/** Text long enough that selecting it by hand is a chore. */
const COPY_VALUE_CHARS = 120;

/** A few lines need no header, language name or own Copy button. */
const TINY_CODE_LINES = 3;
const isTinyCode = (text: string) => text.trim().split("\n", TINY_CODE_LINES + 1).length <= TINY_CODE_LINES;

function ToolCode({ text, lang }: { text: string; lang?: string }) {
  return <SyntaxBlock text={text} lang={lang} bare={isTinyCode(text)} />;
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

function ToolValueView({ value, label, projectRoot }: { value: ToolValue; label: string; projectRoot: string | null }) {
  switch (value.kind) {
    case "code":
      return <ToolCode text={value.text} lang={value.lang} />;
    case "fields":
      return <ToolFacts facts={value.facts} projectRoot={projectRoot} />;
    case "tags":
      return <ul className="tool-card__tags">{value.items.map((item, index) => <li key={index}>{item}</li>)}</ul>;
    case "flag":
      return <span className="tool-card__flag"><Icon name={value.on ? "ph:check" : "ph:x"} width={12} aria-hidden />{value.on ? "Yes" : "No"}</span>;
    case "url":
      return (
        <button type="button" className="tool-card__link focus-ring" title={`Open ${value.text}`} onClick={() => openExternalUrl(value.text)}>
          {value.text}
        </button>
      );
    case "path":
      return opensAsFile(value.text, projectRoot) ? (
        <button type="button" className="tool-card__link tool-card__mono focus-ring" title={`Open ${value.text}`} onClick={() => openToolFile(value.text, false, dispatchFileRefEvent)}>
          {value.text}
        </button>
      ) : <span className="tool-card__mono">{value.text}</span>;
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

function ResultBlock({ block, projectRoot }: { block: ToolResultBlock; projectRoot: string | null }) {
  if (block.kind === "message") return <p className="tool-card__message">{block.text}</p>;
  if (block.kind === "fields") return <ToolFacts facts={block.facts} projectRoot={projectRoot} />;
  return <ToolCode text={block.text} lang={block.lang} />;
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

function Section({ label, title, actions, children }: { label: string; title?: string; actions?: ReactNode; children: ReactNode }) {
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
  const hasOutput = Boolean(output?.trim());
  const result = useMemo(() => (hasOutput ? toolResultView(output!, { category, status: tool.status }) : null), [hasOutput, output, category, tool.status]);
  const request = useMemo(() => toolRequestFacts(tool.input), [tool.input]);
  const activity = normalizeToolActivity(tool.activity, tool.id, tool.status);
  const canShowRaw = Boolean(result?.reshaped || request);
  const showRaw = raw && canShowRaw;
  // A longer code block carries its own Copy, so a result that is one needs no second.
  const only = result?.blocks.length === 1 ? result.blocks[0]! : null;
  const copyable = result?.blocks.length && !(only?.kind === "code" && !isTinyCode(only.text)) ? result.text : null;
  // A finished edit's diff is its result; "no output" beside it says nothing.
  const quiet = Boolean(diff) && tool.status === "ok" && !hasOutput && !pending;

  const change = diff ? <Section label={diff.title} title={diff.title}><SyntaxBlock text={diff.text} lang="diff" /></Section> : null;
  const readable = (
    <>
      {change}
      {quiet ? null : (
        <Section label="Result" title={diff ? "Result" : undefined} actions={copyable && !showRaw ? <CopyButton text={copyable} what="result" /> : null}>
          {pending ? <PendingOutput {...pending} />
            : result?.blocks.length ? result.blocks.map((block, index) => <ResultBlock key={index} block={block} projectRoot={projectRoot} />)
            : <p className="tool-card__note">{result ? "The tool returned an empty result." : missingOutputText(tool.status)}</p>}
        </Section>
      )}
      {!diff && tool.input ? (
        <Section label="Request" title="Request">
          {request ? <ToolFacts facts={request.facts} projectRoot={projectRoot} /> : <ToolCode text={tool.input} />}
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
          <p>{toolReportedBy(activity)}</p>
          <p>Tool name: <code>{tool.name}</code></p>
          {result?.withheld || request?.withheld ? <p>Cave hid some of the provider’s own data in this call.</p> : null}
          <p>{APPROVAL_NOT_SHOWN}</p>
        </div>
      </DisclosurePanel>
    </div>
  );
}
