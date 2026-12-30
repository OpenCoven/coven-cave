"use client";

import { memo, useContext } from "react";

import { joinNumberedLists, partitionStreamingMarkdown, type StreamingContentBlock } from "@/lib/streaming-markdown-blocks";
import { isLiveUiFenceAfter, isPartialUiFenceOpener, stableUiBlockKey, uiFenceBody } from "@/lib/ui-blocks";
import { ChatUiBlock, UiBlockHostContext } from "./chat-ui-block";
import { ProgressiveMarkdownBlock } from "./message-bubble";

function stripListMarker(source: string): string {
  return source.replace(/^\s*(?:[-+*]|\d+[.)])\s+/, "");
}

function parseStreamingListItem(source: string, active: boolean) {
  const text = active ? stripListMarker(source) : stripListMarker(source).trimEnd();
  const task = /^\[([ xX])\](?:[ \t]+|$)/.exec(text);
  if (!task) return { text, task: null };
  return {
    text: text.slice(task[0].length),
    task: { checked: task[1].toLowerCase() === "x" },
  };
}

type StreamingBlockProps = {
  block: StreamingContentBlock;
  live: boolean;
};

function sameListItem(
  left: { id: string; source: string } | undefined,
  right: { id: string; source: string } | undefined,
): boolean {
  return left?.id === right?.id && left?.source === right?.source;
}

function streamingBlockPropsEqual(
  previous: StreamingBlockProps,
  next: StreamingBlockProps,
): boolean {
  if (previous.live !== next.live) return false;
  const left = previous.block;
  const right = next.block;
  if (left.id !== right.id || left.kind !== right.kind || left.source !== right.source) {
    return false;
  }
  if (left.kind === "markdown") {
    return right.kind === "markdown" && left.renderMode === right.renderMode;
  }
  if (right.kind === "markdown") return false;
  return (
    left.ordered === right.ordered
    && left.committedItems.length === right.committedItems.length
    && left.committedItems.every((item, index) =>
      sameListItem(item, right.committedItems[index]))
    && sameListItem(left.activeItem, right.activeItem)
  );
}

const StreamingBlock = memo(function StreamingBlock({
  block,
  live,
}: StreamingBlockProps) {
  if (block.kind === "list") {
    const List = block.ordered ? "ol" : "ul";
    const items = block.activeItem
      ? [...block.committedItems, block.activeItem]
      : block.committedItems;
    // .cave-md gives the list the numbers, bullets and spacing it keeps once
    // the reply is done, so nothing moves at the end (#7312).
    return (
      <div className="cave-md" data-stream-block-id={block.id}>
        <List>
          {items.map((item) => {
            const active = item.id === block.activeItem?.id;
            const renderedItem = parseStreamingListItem(item.source, active);
            const taskLabel = renderedItem.task
              ? `${renderedItem.task.checked ? "Completed" : "Incomplete"} task${
                renderedItem.text.trim() ? `: ${renderedItem.text.trim()}` : ""
              }`
              : undefined;
            return (
              <li
                key={item.id}
                data-stream-list-item-id={item.id}
                className={renderedItem.task ? "task-list-item" : undefined}
              >
                {renderedItem.task ? (
                  <input
                    type="checkbox"
                    checked={renderedItem.task.checked}
                    disabled
                    aria-label={taskLabel}
                  />
                ) : null}
                <ProgressiveMarkdownBlock
                  text={renderedItem.text}
                  pending={active && live}
                  showCaret={false}
                />
                {active && live ? (
                  <span
                    aria-hidden={true}
                    data-stream-caret={true}
                    className="streaming-turn-caret"
                  />
                ) : null}
              </li>
            );
          })}
        </List>
      </div>
    );
  }

  if (live && block.renderMode === "plain") {
    return (
      <div
        data-stream-block-id={block.id}
        className="streaming-markdown-active-plain whitespace-pre-wrap"
      >
        {block.source}
        <span
          aria-hidden={true}
          data-stream-caret={true}
          className="streaming-turn-caret"
        />
      </div>
    );
  }

  return (
    <div data-stream-block-id={block.id}>
      <ProgressiveMarkdownBlock text={block.source} pending={live} showCaret={false} />
      {live ? (
        <span
          aria-hidden={true}
          data-stream-caret={true}
          className="streaming-turn-caret"
        />
      ) : null}
    </div>
  );
}, streamingBlockPropsEqual);

export function StreamingMarkdownBlocks({
  committedBlocks,
  activeBlock,
  live,
}: {
  committedBlocks: StreamingContentBlock[];
  activeBlock: StreamingContentBlock | null;
  live: boolean;
}) {
  const blocks = joinNumberedLists(activeBlock ? [...committedBlocks, activeBlock] : committedBlocks);
  // The block being written is always the last, even once joined.
  const activeId = activeBlock ? blocks.at(-1)?.id : undefined;
  const uiBlocksEnabled = useContext(UiBlockHostContext) !== null;
  let uiBlockIndex = 0;
  // Block sources tile the turn text, so this is the text before each block.
  let before = "";

  return (
    <div className="streaming-markdown-blocks">
      {blocks.map((block) => {
        const active = live && block.id === activeId;
        const preceding = before;
        before += block.source;
        // Native UI tier: a ```coven:ui fence renders progressively from every
        // prefix. Its key is the block START (the id also carries the growing
        // end offset), so one renderer and its State survive each chunk. An
        // example under a list item stays literal, as it does once settled.
        const fenceCandidate = uiBlocksEnabled && block.kind === "markdown";
        const uiFence = fenceCandidate ? uiFenceBody(block.source) : null;
        if (uiFence && isLiveUiFenceAfter(preceding, block.source)) {
          return (
            <div key={stableUiBlockKey(block.id)} data-stream-block-id={block.id}>
              <ChatUiBlock source={uiFence.body} streaming={active && !uiFence.closed} blockIndex={uiBlockIndex++} />
            </div>
          );
        }
        if (fenceCandidate && active && isPartialUiFenceOpener(block.source) && isLiveUiFenceAfter(preceding, block.source)) return null;
        return (
          <StreamingBlock
            // A Markdown range grows as chunks arrive. Keep its renderer and
            // last readable frame until the updated Markdown is ready.
            key={block.id.replace(/-\d+$/, "")}
            block={block}
            live={active}
          />
        );
      })}
    </div>
  );
}

// The completed document renders asynchronously. Its individual streamed
// blocks already have cached HTML and can stay readable during that pass.
export function SettlingMarkdownBlock({ text, turnId }: { text: string; turnId: string }) {
  const blocks = partitionStreamingMarkdown(text, { turnId, settled: true });
  return <StreamingMarkdownBlocks {...blocks} live={false} />;
}
