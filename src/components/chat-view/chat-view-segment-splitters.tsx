"use client";

import dynamic from "next/dynamic";
import type { MessageBubbleSegment } from "@/components/message-bubble";
import { ChatArtifactViewer } from "@/components/chat-artifact-viewer";
import { GitHubCard } from "@/components/github-card";
import { GitHubActionCard } from "@/components/github-action-card";
import { ChatSpecCard } from "@/components/chat-spec-card";
import { ImageCarousel } from "@/components/image-carousel";
import { ChatApproveCard, type ApproveSubmissionResult } from "@/components/chat-approve-card";
import { ProposalReviewCard } from "@/components/proposal-review-card";
import { ChatPreviewCard } from "@/components/chat-preview-card";
import { extractArtifactBlocks, titleFromPrompt } from "@/lib/canvas-artifacts";
import { sliceGitHubBlocks, descriptorUrl } from "@/lib/github-blocks";
import { sliceFlowOpsBlocks } from "@/lib/flow/flow-ops-blocks";
import { sliceSpecBlocks } from "@/lib/spec-blocks";
import { imageCarouselKey, sliceImageBlocks } from "@/lib/image-blocks";
import { approveRequestKey, sliceApproveBlocks } from "@/lib/approve-blocks";
import { proposalReviewKey, sliceProposalReviewBlocks } from "@/lib/proposal-review-blocks";
import { slicePreviewBlocks } from "@/lib/preview-blocks";

// Workflow builder change cards (#6821) load only when a familiar's reply
// carries a coven:flow-ops block, so ordinary chats never pay for the parser,
// the node catalog, or the card's stylesheet.
const FlowOpsCard = dynamic(
  () => import("@/components/workflow-builder/flow-ops-card").then((m) => m.FlowOpsCard),
  { ssr: false, loading: () => <span className="sr-only" role="status">Loading workflow change…</span> },
);

// Split a prose run into ordered segments, replacing every complete renderable
// HTML/React fenced block with an inline ChatArtifactViewer. Text on either
// side of a block is preserved as markdown. Returns a single text segment when
// there's nothing renderable, so callers can detect "no artifacts".
export function splitTextForArtifacts(
  text: string,
  ctx: { familiarId: string | null },
): MessageBubbleSegment[] {
  const blocks = extractArtifactBlocks(text);
  if (blocks.length === 0) return [{ kind: "text", text }];
  const out: MessageBubbleSegment[] = [];
  let cursor = 0;
  blocks.forEach((b, i) => {
    if (b.index > cursor) {
      const pre = text.slice(cursor, b.index);
      if (pre.trim()) out.push({ kind: "text", text: pre });
    }
    const preceding = text.slice(cursor, b.index).trim();
    const title = preceding ? titleFromPrompt(preceding) : "Canvas artifact";
    out.push({
      kind: "block",
      key: `artifact-${i}-${b.index}`,
      node: (
        <ChatArtifactViewer
          initialCode={b.code}
          kind={b.kind}
          title={title}
          familiarId={ctx.familiarId}
        />
      ),
    });
    cursor = b.index + b.length;
  });
  const tail = text.slice(cursor);
  if (tail.trim()) out.push({ kind: "text", text: tail });
  return out;
}

/**
 * Apply artifact extraction without crossing an already-mounted inline card.
 * Image decks split first so an explicit group can span GitHub/artifact
 * boundaries; subsequent extractors only refine the remaining prose spans.
 */
export function splitSegmentsForArtifacts(
  segments: MessageBubbleSegment[],
  ctx: { familiarId: string | null },
): MessageBubbleSegment[] {
  return segments.flatMap((seg) => (seg.kind === "text" ? splitTextForArtifacts(seg.text, ctx) : [seg]));
}

// GitHub cards (design §1-2, cave-fpqx.6): further split the artifact-split
// text spans on `<coven:github …>` markers and bare-line github.com URLs,
// mounting an inline GitHubCard at each reference's position. Settled turns
// only — streaming strips markers (stripGitHubMarkers) and mounts cards on
// settle, the same contract canvas artifacts follow.
export function splitSegmentsForGitHub(
  segments: MessageBubbleSegment[],
  onOpenUrl?: (url: string) => void,
  /** Threaded through so the card's composer can offer "Draft with <familiar>"
   *  — the card has no other way to learn who the turn's familiar is. */
  familiar?: { id: string; name: string } | null,
): MessageBubbleSegment[] {
  const out: MessageBubbleSegment[] = [];
  segments.forEach((seg, si) => {
    if (seg.kind !== "text") {
      out.push(seg);
      return;
    }
    const pieces = sliceGitHubBlocks(seg.text);
    if (pieces.length === 1 && pieces[0].kind === "text") {
      out.push(seg);
      return;
    }
    pieces.forEach((p, pi) => {
      if (p.kind === "text") {
        if (p.text.trim()) out.push({ kind: "text", text: p.text });
      } else if (p.kind === "action") {
        out.push({
          kind: "block",
          key: `gh-action-${si}-${pi}-${p.action.kind}`,
          node: <GitHubActionCard action={p.action} />,
        });
      } else {
        out.push({
          kind: "block",
          key: `gh-${si}-${pi}-${descriptorUrl(p.descriptor)}`,
          node: <GitHubCard descriptor={p.descriptor} onOpenUrl={onOpenUrl} familiar={familiar} />,
        });
      }
    });
  });
  return out;
}

/**
 * Replace complete `coven:flow-ops` fences with workflow change cards (#6821).
 * Runs while streaming too: a closed block applies to the attached builder
 * draft as soon as it arrives, and an unclosed block at the tail stays hidden
 * so half-written JSON never shows as prose.
 */
export function splitSegmentsForFlowOps(segments: MessageBubbleSegment[]): MessageBubbleSegment[] {
  return segments.flatMap<MessageBubbleSegment>((segment, segmentIndex) => {
    if (segment.kind !== "text") return [segment];
    const { pieces } = sliceFlowOpsBlocks(segment.text);
    if (pieces.length === 1 && pieces[0].kind === "text" && pieces[0].text === segment.text) return [segment];
    return pieces.flatMap<MessageBubbleSegment>((piece) => {
      if (piece.kind === "text") return piece.text.trim() ? [{ kind: "text" as const, text: piece.text }] : [];
      return [{
        kind: "block" as const,
        key: `flow-ops-${segmentIndex}-${piece.ordinal}`,
        node: <FlowOpsCard raw={piece.raw} />,
      }];
    });
  });
}

/**
 * Replace complete familiar-authored spec fences with document cards. This is
 * settled-turn only: while a familiar is still writing, the ordinary Markdown
 * path keeps the unfinished fence legible until its closing delimiter arrives.
 */
export function splitSegmentsForSpecs(
  segments: MessageBubbleSegment[],
  onOpenUrl?: (url: string) => void,
): MessageBubbleSegment[] {
  return segments.flatMap<MessageBubbleSegment>((segment, segmentIndex) => {
    if (segment.kind !== "text") return [segment];
    return sliceSpecBlocks(segment.text).flatMap<MessageBubbleSegment>((piece, pieceIndex) => {
      if (piece.kind === "text") {
        return piece.text.trim()
          ? [{ kind: "text" as const, text: piece.text }]
          : [];
      }
      return [{
        kind: "block" as const,
        key: `${piece.spec.kind}-${segmentIndex}-${pieceIndex}-${piece.spec.title}`,
        node: <ChatSpecCard spec={piece.spec} onOpenUrl={onOpenUrl} />,
      }];
    });
  });
}

/**
 * Split prose segments again on `<coven:image …>` markers, mounting one
 * ImageCarousel per deck at the marker's position (src/lib/image-blocks.ts).
 */
export function splitSegmentsForImages(segments: MessageBubbleSegment[]): MessageBubbleSegment[] {
  const out: MessageBubbleSegment[] = [];
  segments.forEach((seg, si) => {
    if (seg.kind !== "text") {
      out.push(seg);
      return;
    }

    const pieces = sliceImageBlocks(seg.text);
    if (pieces.length === 1 && pieces[0].kind === "text") {
      out.push(pieces[0].text === seg.text ? seg : { ...seg, text: pieces[0].text });
      return;
    }
    pieces.forEach((p, pi) => {
      if (p.kind === "text") {
        if (p.text.trim()) out.push({ kind: "text", text: p.text });
      } else {
        out.push({
          kind: "block",
          key: `img-${si}-${pi}-${imageCarouselKey(p.carousel)}`,
          node: <ImageCarousel images={p.carousel.images} />,
        });
      }
    });
  });
  return out;
}

export function splitSegmentsForApprove(
  segments: MessageBubbleSegment[],
  onSubmit: (text: string) => Promise<ApproveSubmissionResult>,
  disabledReason?: string,
  restoreMarkers: (text: string) => string = (text) => text,
): MessageBubbleSegment[] {
  return segments.flatMap((segment, segmentIndex) => {
    if (segment.kind !== "text") return [segment];
    return sliceApproveBlocks(restoreMarkers(segment.text)).map((piece, pieceIndex): MessageBubbleSegment =>
      piece.kind === "text"
        ? { kind: "text", text: piece.text }
        : {
            kind: "block",
            key: `approve-${segmentIndex}-${pieceIndex}-${approveRequestKey(piece.request)}`,
            node: (
              <ChatApproveCard
                request={piece.request}
                disabledReason={disabledReason}
                onSubmit={({ text }) => onSubmit(text)}
              />
            ),
          },
    );
  });
}

// Proposal-review receipts (#5520): evidence-only cards for a reviewer's
// verdict on a proposed action. Runs OUTERMOST in the segment chain.
export function splitSegmentsForProposalReviews(
  segments: MessageBubbleSegment[],
): MessageBubbleSegment[] {
  return segments.flatMap((segment, segmentIndex) => {
    if (segment.kind !== "text") return [segment];
    return sliceProposalReviewBlocks(segment.text).map((piece, pieceIndex): MessageBubbleSegment =>
      piece.kind === "text"
        ? { kind: "text", text: piece.text }
        : {
            kind: "block",
            key: `proposal-review-${segmentIndex}-${pieceIndex}-${proposalReviewKey(piece.review)}`,
            node: <ProposalReviewCard review={piece.review} />,
          },
    );
  });
}

export function splitSegmentsForPreviews(
  segments: MessageBubbleSegment[],
  onOpenPreview?: (url: string) => void,
  onOpenUrl?: (url: string) => void,
): MessageBubbleSegment[] {
  return segments.flatMap<MessageBubbleSegment>((segment, segmentIndex) => {
    if (segment.kind !== "text") return [segment];
    return slicePreviewBlocks(segment.text).flatMap<MessageBubbleSegment>((piece, pieceIndex) => {
      if (piece.kind === "text") {
        return piece.text.trim()
          ? [{ kind: "text" as const, text: piece.text }]
          : [];
      }
      return [{
        kind: "block" as const,
        key: `preview-${segmentIndex}-${pieceIndex}-${piece.preview.url}`,
        node: (
          <ChatPreviewCard
            preview={piece.preview}
            onOpenPreview={onOpenPreview}
            onOpenUrl={onOpenUrl}
          />
        ),
      }];
    });
  });
}
