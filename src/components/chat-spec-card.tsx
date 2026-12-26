"use client";

import "@/styles/chat-spec-card.css";

import { useCallback, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { Button as CaveAction } from "@/components/ui/button";
import { Icon } from "@/lib/icon";
import type { SpecBlock } from "@/lib/spec-blocks";
import { ChatMarkdownReader } from "@/components/chat-markdown-reader";
import { HandoffSendDialog, formatHandoffSentAt } from "@/components/handoff-send-dialog";
import {
  extractHandoffFacts,
  HANDOFF_SECTIONS,
  handoffDigest,
  handoffReadiness,
  type HandoffFact,
  type HandoffReadiness,
} from "@/lib/handoff-document";
import {
  handoffDeliveriesFor,
  subscribeHandoffDeliveries,
  type HandoffDelivery,
} from "@/lib/handoff-deliveries";
import { useHandoffDelivery } from "@/lib/handoff-delivery-context";

const NO_DELIVERIES: readonly HandoffDelivery[] = Object.freeze([]);

/** Key facts and the standard-outline check, shown above a handoff's text. */
function HandoffLead({
  facts,
  readiness,
}: {
  facts: readonly HandoffFact[];
  readiness: HandoffReadiness;
}) {
  const present = new Set(readiness.present);
  const shown = HANDOFF_SECTIONS.filter(
    (section) => section.importance !== "optional" || present.has(section.key),
  );
  return (
    <div className="chat-handoff-lead">
      {facts.length > 0 ? (
        <dl className="chat-handoff-facts" aria-label="Key facts">
          {facts.map((fact, index) => (
            <div key={`${fact.label}-${index}`} className="chat-handoff-facts__row">
              <dt>{fact.label}</dt>
              <dd>{fact.value}</dd>
            </div>
          ))}
        </dl>
      ) : null}
      <section
        className="chat-handoff-readiness"
        aria-label="Handoff outline check"
        data-ready={readiness.ready ? "true" : "false"}
      >
        <p className="chat-handoff-readiness__summary">
          <Icon
            name={readiness.ready ? "ph:check-circle" : "ph:warning-circle"}
            width={14}
            aria-hidden
          />
          {readiness.ready
            ? "Ready to hand off: it says where things stand and what to do next."
            : `Missing ${readiness.missingRequired.map((section) => section.label).join(" and ")}. The next familiar will have to work it out.`}
        </p>
        <ul className="chat-handoff-readiness__sections">
          {shown.map((section) => {
            const has = present.has(section.key);
            return (
              <li key={section.key} data-present={has ? "true" : "false"}>
                <Icon name={has ? "ph:check" : "ph:circle-dashed"} width={12} aria-hidden />
                <span>{section.label}</span>
                <span className="sr-only">{has ? " included" : " not included"}</span>
              </li>
            );
          })}
        </ul>
      </section>
    </div>
  );
}

export function ChatSpecCard({
  spec,
  onOpenUrl,
}: {
  spec: SpecBlock;
  onOpenUrl?: (url: string) => void;
}) {
  const [view, setView] = useState<"reader" | "send" | null>(null);
  const cardRef = useRef<HTMLButtonElement | null>(null);
  const sendRef = useRef<HTMLButtonElement | null>(null);
  const delivery = useHandoffDelivery();
  const isHandoff = spec.kind === "handoff";
  const labels = isHandoff
    ? {
        eyebrow: "Familiar handoff",
        noun: "handoff",
        subject: "Handoff",
        fallbackFilename: "familiar-handoff",
      }
    : {
        eyebrow: "Familiar spec",
        noun: "spec",
        subject: "Spec",
        fallbackFilename: "familiar-spec",
      };

  const handoff = useMemo(() => {
    if (!isHandoff) return null;
    const { facts, body } = extractHandoffFacts(spec.markdown);
    return {
      facts,
      body,
      readiness: handoffReadiness(spec.markdown),
      digest: handoffDigest(spec.title, spec.markdown),
    };
  }, [isHandoff, spec.markdown, spec.title]);

  const digest = handoff?.digest ?? "";
  const getDeliveries = useCallback(
    () => (digest ? handoffDeliveriesFor(digest) : NO_DELIVERIES),
    [digest],
  );
  const deliveries = useSyncExternalStore(subscribeHandoffDeliveries, getDeliveries, () => NO_DELIVERIES);
  const lastDelivery = deliveries.at(-1);
  const canOfferSend = Boolean(isHandoff && delivery && delivery.canSend);

  const meta = [
    spec.sectionCount > 0
      ? `${spec.sectionCount} section${spec.sectionCount === 1 ? "" : "s"}`
      : null,
    `${spec.readingMinutes} min read`,
    handoff && !handoff.readiness.ready ? `No ${handoff.readiness.missingRequired[0]?.label.toLowerCase()}` : null,
  ]
    .filter(Boolean)
    .join(" · ");

  const closeTo = (target: "card" | "send") => {
    setView(null);
    requestAnimationFrame(() => (target === "send" ? sendRef.current ?? cardRef.current : cardRef.current)?.focus());
  };

  return (
    <>
      <div className="chat-spec-card" data-kind={spec.kind}>
        <button
          ref={cardRef}
          type="button"
          className="chat-spec-card__open focus-ring"
          onClick={() => setView("reader")}
        >
          <span className="chat-spec-card__icon" aria-hidden>
            <Icon name="ph:file-text-bold" width={20} />
          </span>
          <span className="chat-spec-card__content">
            <span className="chat-spec-card__eyebrow">{labels.eyebrow}</span>
            <strong>{spec.title}</strong>
            <span className="chat-spec-card__meta">{meta}</span>
            {lastDelivery ? (
              <span className="chat-spec-card__status">
                <Icon name="ph:paper-plane-tilt" width={12} aria-hidden />
                Sent to {lastDelivery.familiarName} · {formatHandoffSentAt(lastDelivery.sentAt)}
                {deliveries.length > 1 ? ` · ${deliveries.length} sends` : ""}
              </span>
            ) : null}
          </span>
          <span className="chat-spec-card__action">
            Open {labels.noun}
            <Icon name="ph:arrow-square-out" width={14} aria-hidden />
          </span>
        </button>
        {canOfferSend ? (
          <CaveAction
            ref={sendRef}
            type="button"
            variant="secondary"
            size="sm"
            className="chat-spec-card__send focus-ring"
            aria-label={`Send ${spec.title} to a familiar`}
            onClick={() => setView("send")}
          >
            <Icon name="ph:paper-plane-tilt" width={14} aria-hidden />
            Send
          </CaveAction>
        ) : null}
      </div>
      {view === "reader" ? (
        <ChatMarkdownReader
          title={spec.title}
          eyebrow={labels.eyebrow}
          noun={labels.noun}
          subject={labels.subject}
          markdown={spec.markdown}
          displayMarkdown={handoff ? handoff.body : undefined}
          lead={handoff ? <HandoffLead facts={handoff.facts} readiness={handoff.readiness} /> : undefined}
          fallbackFilename={labels.fallbackFilename}
          headerActions={
            canOfferSend ? (
              <CaveAction
                type="button"
                variant="primary"
                size="sm"
                className="focus-ring"
                onClick={() => setView("send")}
              >
                <Icon name="ph:paper-plane-tilt" width={14} aria-hidden />
                Send to familiar
              </CaveAction>
            ) : undefined
          }
          onClose={() => closeTo("card")}
          onOpenUrl={onOpenUrl}
        />
      ) : null}
      {view === "send" && delivery && handoff ? (
        <HandoffSendDialog
          title={spec.title}
          markdown={spec.markdown}
          digest={handoff.digest}
          deliveries={deliveries}
          context={delivery}
          onClose={() => closeTo("send")}
          onSent={() => setView(null)}
        />
      ) : null}
    </>
  );
}
