"use client";

import { useId } from "react";

import "@/styles/chat-preview-card.css";
import { ResearchRunInlineCard } from "@/components/research-run-surface";
import { Button } from "@/components/ui/button";
import { Icon } from "@/lib/icon";
import type { PreviewBlock } from "@/lib/preview-blocks";
import type {
  ResearchRunSurfaceModel,
} from "@/lib/research-run-surface";
import { parseResearchRunPreviewUrl } from "@/lib/research-run-surface";

function researchSnapshot(preview: PreviewBlock): ResearchRunSurfaceModel | null {
  return parseResearchRunPreviewUrl(preview.url);
}

export function ChatPreviewCard({
  preview,
  onOpenPreview,
  onOpenUrl,
}: {
  preview: PreviewBlock;
  onOpenPreview?: (url: string) => void;
  onOpenUrl?: (url: string) => void;
}) {
  const titleId = useId();
  const research = researchSnapshot(preview);
  if (research) {
    return (
      <div className="my-3">
        <ResearchRunInlineCard snapshot={research} />
      </div>
    );
  }

  const open = onOpenPreview ?? onOpenUrl;
  const beside = Boolean(onOpenPreview);
  const address = new URL(preview.url);
  return (
    <div className="cave-page-card-slot my-3">
      <section className="cave-page-card">
        {/* A picture of the result: the chat, and the page landing next to it. */}
        <span className="cave-page-card__scene" aria-hidden data-beside={beside || undefined}>
          <span className="cave-page-card__scene-chat" />
          <span className="cave-page-card__scene-page" />
        </span>
        <span className="cave-page-card__text">
          <strong id={titleId} className="cave-page-card__title" title={preview.title}>{preview.title}</strong>
          <span className="cave-page-card__meta">
            Local page
            <span className="cave-page-card__address">
              {address.host}{address.pathname === "/" ? "" : address.pathname}
            </span>
          </span>
        </span>
        {/* The card's one control. Its press area covers the whole card. */}
        <Button
          size="sm"
          variant="ghost"
          className="cave-page-card__open"
          aria-describedby={titleId}
          disabled={!open}
          onClick={() => open?.(preview.url)}
        >
          <span className="cave-page-card__label">{beside ? "Open beside chat" : "Open preview"}</span>
          <Icon name="ph:arrow-right" width={13} aria-hidden />
        </Button>
      </section>
    </div>
  );
}
