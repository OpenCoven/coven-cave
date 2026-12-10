"use client";

import type { ReactNode } from "react";
import { Notice } from "@opencoven/ui/components/ui/notice";
import { Icon, type IconName } from "@/lib/icon";
import "@/styles/floating-notice.css";

type Tone = "warning" | "info";

const TONE_ICON: Record<Tone, IconName> = {
  warning: "ph:warning-circle",
  info: "ph:sparkle",
};

type Props = {
  /** Names the region for assistive technology. */
  label: string;
  tone?: Tone;
  /** One line that says what happened. */
  title: ReactNode;
  /** Supporting detail under the title: context, consequences. */
  children?: ReactNode;
  /** Buttons, most likely action first. Rendered in one row under the body. */
  actions: ReactNode;
};

/**
 * A notice that floats over the top of its surface instead of pushing the
 * surface down. The anchor takes no height, so whatever sits below keeps its
 * place while the notice is up, and nothing jumps when it goes away.
 *
 * Use it for a decision the person has to make about the surface beneath it
 * (a pending chat, a conflicting draft). Passive status belongs in the shell's
 * banner strip.
 */
export function FloatingNotice({ label, tone = "info", title, children, actions }: Props) {
  return (
    <div className="floating-notice-anchor">
      <Notice role="region" aria-label={label} className="floating-notice" data-tone={tone}>
        <span className="floating-notice__icon" aria-hidden>
          <Icon name={TONE_ICON[tone]} width={16} height={16} />
        </span>
        <div className="floating-notice__body">
          <p className="floating-notice__title">{title}</p>
          {children ? <div className="floating-notice__detail">{children}</div> : null}
          <div className="floating-notice__actions">{actions}</div>
        </div>
      </Notice>
    </div>
  );
}

/**
 * A problem message reads as a headline and its next step: the first sentence
 * leads, the rest follows as detail.
 */
export function splitNoticeHeadline(text: string): { headline: string; detail: string } {
  // No lookbehind: older system WebKit builds reject it when the bundle is
  // parsed, which would take the whole workspace down with this notice.
  const sentences = text.replace(/([.!?])\s+/g, "$1\u0000").split("\u0000");
  const [headline = "", ...rest] = sentences;
  return { headline, detail: rest.join(" ") };
}
