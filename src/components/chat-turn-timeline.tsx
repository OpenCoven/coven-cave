"use client";

import type { ReactNode } from "react";
import type { ChatTimelineEntry } from "@/lib/chat-activity-timeline";
import type { ToolEvent } from "@/lib/chat-turn-state";
import type { ChatReasoningBlock } from "@/lib/chat-reasoning-blocks";

/** Activity rows never move into a different keyed group on completion. The
 * caller keeps ownership of Markdown, rich cards and authenticated tool UI. */
export function ChatTurnTimeline({ entries, renderText, renderTool, renderReasoning }: {
  entries: readonly ChatTimelineEntry[];
  renderText: (text: string, key: string, trailing: boolean) => ReactNode;
  renderTool: (tool: ToolEvent) => ReactNode;
  renderReasoning: (block: ChatReasoningBlock) => ReactNode;
}) {
  return <div data-chat-activity-timeline={true}>
    {entries.map((entry, index) => {
      // Neighbouring calls share one surface (#7312). Each keeps its own row,
      // so nothing remounts when the next call arrives.
      const above = entry.kind === "tool" && entries[index - 1]?.kind === "tool";
      const below = entry.kind === "tool" && entries[index + 1]?.kind === "tool";
      return <div key={entry.key} data-timeline-key={entry.key}
        data-timeline-kind={entry.kind} data-joins-above={above || undefined} data-joins-below={below || undefined}
        className={entry.kind === "text" ? "streaming-turn-prose" : `min-w-0${above ? "" : " mt-2"}${below ? "" : " mb-2"}`}>
        {entry.kind === "text" ? renderText(entry.text, entry.key, index === entries.length - 1) : entry.kind === "tool" ? renderTool(entry.tool) : renderReasoning(entry.block)}
      </div>;
    })}
  </div>;
}
