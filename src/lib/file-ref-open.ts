// Where a click on an inline file ref lands. Kept pure and DOM-free so the
// routing decision is unit-testable: the bubble wiring supplies a dispatcher,
// this decides which event to raise and reports where the click went.

import type { FileRef } from "./file-ref.ts";

const MARKDOWN_REF_RE = /\.(?:md|markdown|mdx)$/i;

/** Markdown documents are read, not edited, at the moment they are cited. */
export function isMarkdownRefPath(path: string): boolean {
  return MARKDOWN_REF_RE.test(path);
}

/**
 * Dispatch one event. Mirrors `window.dispatchEvent` semantics: returns false
 * when a listener called preventDefault(), i.e. a surface claimed the open.
 */
export type FileRefDispatch = (
  name: "cave:open-chat-file" | "cave:open-project-file" | "cave:open-file-diff",
  init: { detail: FileRef & { view?: "changes" }; cancelable?: boolean },
) => boolean;

export type FileRefOpenDestination = "chat-reader" | "code-workspace";

/**
 * A ref is offered to the chat's own reader first, as a cancelable event. A
 * surface that will show the file claims it with preventDefault(); everywhere
 * else the click still lands in the Code workspace, so no surface loses the
 * affordance it already had. Every file, not only documents (#7104): a
 * released build has no Code workspace, and a code file clicked in chat
 * opened nothing.
 */
export function openFileRef(
  ref: FileRef,
  dispatch: FileRefDispatch,
): FileRefOpenDestination {
  const detail: FileRef = { path: ref.path, line: ref.line };
  if (!dispatch("cave:open-chat-file", { detail, cancelable: true })) return "chat-reader";
  dispatch("cave:open-project-file", { detail });
  return "code-workspace";
}

/** The same for a tool call's file: one it edited opens on what changed. */
export function openToolFile(path: string, edited: boolean, dispatch: FileRefDispatch): FileRefOpenDestination {
  const view = edited ? "changes" : undefined;
  if (!dispatch("cave:open-chat-file", { detail: { path, view }, cancelable: true })) return "chat-reader";
  dispatch(edited ? "cave:open-file-diff" : "cave:open-project-file", { detail: { path } });
  return "code-workspace";
}

/** Raise the decision on the real window. */
export const dispatchFileRefEvent: FileRefDispatch = (name, init) =>
  window.dispatchEvent(new CustomEvent(name, init));

/** Tooltip for the linkified ref. */
export function fileRefLinkTitle(ref: FileRef): string {
  return `Open ${ref.path}${ref.line ? `:${ref.line}` : ""}`;
}
