"use client";

import {
  createElement,
  useId,
  type ReactNode,
} from "react";

import {
  useToolRunDisclosure,
  type ToolRunStatus,
} from "../lib/use-tool-run-disclosure.ts";

type ChatToolRunDisclosureProps = {
  repeated: boolean;
  statuses: readonly ToolRunStatus[];
  category: string;
  ariaLabel: string;
  summary: ReactNode;
  children: ReactNode;
};

export function ChatToolRunDisclosure({
  repeated,
  statuses,
  category,
  ariaLabel,
  summary,
  children,
}: ChatToolRunDisclosureProps) {
  const panelId = useId();
  const disclosure = useToolRunDisclosure(statuses, repeated);

  return createElement(
    "div",
    {
      ref: disclosure.detailsRef,
      className: repeated ? "cave-tool-run" : undefined,
      "data-one-off": !repeated ? "true" : undefined,
      "data-default-collapsed": repeated ? "true" : undefined,
      "data-tool-category": repeated ? category : undefined,
      "data-expanded": disclosure.open,
      onBlurCapture: disclosure.onBlurCapture,
    },
    createElement(
      "button",
      {
        className: "cave-tool-summary focus-ring",
        type: "button",
        hidden: !repeated,
        "data-disclosure-trigger": "verb",
        "aria-controls": panelId,
        onClick: () => disclosure.onToggle(!disclosure.open),
        onKeyDown: (event: React.KeyboardEvent<HTMLButtonElement>) => {
          if (event.key === "Escape" && disclosure.open && !statuses.some(status => status === "running" || status === "requested")) {
            event.preventDefault();
            event.stopPropagation();
            disclosure.onToggle(false);
          }
        },
        "aria-expanded": repeated ? disclosure.open : undefined,
        "aria-label": repeated ? ariaLabel : undefined,
      },
      summary,
    ),
    createElement(
      "div",
      { id: panelId, hidden: !disclosure.open, "data-disclosure-content": repeated ? "" : undefined, className: repeated ? "cave-tool-run__list" : undefined },
      children,
    ),
  );
}
