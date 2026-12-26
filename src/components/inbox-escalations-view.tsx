"use client";


import { AutomationsView } from "@/components/lazy-surfaces";
import type { Familiar } from "@/lib/types";
import type { InboxItem, LinkRef } from "@/lib/cave-inbox";

type Props = {
  familiars?: Familiar[];
  onNewReminder?: () => void;
  /** Opens the workflow builder studio; shown only when the preference is on (#6821). */
  onBuildWorkflow?: (flow?: import("@/lib/flow/flow-doc").FlowDoc) => void;
  onEditReminder?: (item: InboxItem) => void;
  onOpenLink?: (link: LinkRef) => void;
  /** Calendar surface rendered as the leading tab (merged schedule page). */
  routineTarget?: { id?: string } | null;
  onRoutineTargetHandled?: () => void;
  /** Tab to open on mount — "calendar" deep-links the Calendar nav button. */
  initialTab?: "overview" | "crons";
  /** An inbox item to open, from the bell (#6483). */
  focusItem?: { id: string; nonce: number } | null;
  onFocusItemConsumed?: () => void;
  notifications?: import("react").ReactNode;
};

export function InboxEscalationsView({
  familiars,
  onNewReminder,
  onBuildWorkflow,
  onEditReminder,
  onOpenLink,
  routineTarget, onRoutineTargetHandled,
  initialTab,
  focusItem,
  onFocusItemConsumed,
  notifications,
}: Props) {
  return (
    <section className="h-full bg-background text-foreground">
      <AutomationsView
        familiars={familiars ?? []}
        onNewReminder={onNewReminder ?? (() => {})}
        onBuildWorkflow={onBuildWorkflow}
        onEdit={onEditReminder}
        onOpenLink={onOpenLink}
        routineTarget={routineTarget} onRoutineTargetHandled={onRoutineTargetHandled}
        initialTab={initialTab}
        focusItem={focusItem}
        onFocusItemConsumed={onFocusItemConsumed}
        notifications={notifications}
      />
    </section>
  );
}
