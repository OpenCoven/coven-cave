// Pure model for the new-session "Start from" launcher (Chat.dc.html 2b).
//
// The design turns the blank new-session page into a launcher over the places
// work already lives in the Cave: open board cards (Tasks), resumable threads
// (Chats), parked follow-ups (Queue), and pull requests waiting on you
// (Reviews). Tasks and Chats fill from data the page already holds; Queue
// reads the issues work queue for the Queue's own selected project (cave-3lonn)
// and Reviews reads GitHub (cave-umgkh), so each renders only when its source
// has something to offer.

export type StartFromKind = "chats" | "tasks" | "queue" | "reviews";

export type StartFromGroupMeta = {
  kind: StartFromKind;
  label: string;
  icon: "ph:chat-circle-dots" | "ph:kanban" | "ph:stack" | "ph:git-branch";
  /** How much this source holds, whatever fits on the page. */
  count: string;
  /** Quiet right-hand note in the group header. */
  note: string;
};

/** A total that lags what is on screen (a stale snapshot) never reads lower. */
function startFromTotal(shown: number, total: number): number {
  const normalize = (value: number) => (Number.isFinite(value) ? Math.max(0, Math.trunc(value)) : 0);
  return Math.max(normalize(shown), normalize(total));
}

/** The whole source's count. The band's last tile opens what doesn't fit. */
export function startFromCount(shown: number, total: number): string {
  return String(startFromTotal(shown, total));
}

export function startFromGroup(kind: StartFromKind, shown: number, total: number): StartFromGroupMeta {
  const safeTotal = startFromTotal(shown, total);
  const count = String(safeTotal);
  if (kind === "chats") {
    return {
      kind,
      label: "Chats",
      icon: "ph:chat-circle-dots",
      count,
      note: safeTotal === 1 ? "1 thread to resume" : `${safeTotal} threads to resume`,
    };
  }
  if (kind === "reviews") {
    return {
      kind,
      label: "Reviews",
      icon: "ph:git-branch",
      count,
      note: total === 1 ? "1 waiting on you" : `${Math.max(0, Math.trunc(total))} waiting on you`,
    };
  }
  if (kind === "queue") {
    return {
      kind,
      label: "Queue",
      icon: "ph:stack",
      count,
      note: "parked follow-ups",
    };
  }
  return {
    kind,
    label: "Tasks",
    icon: "ph:kanban",
    count,
    note: safeTotal === 1 ? "1 open on the board" : `${safeTotal} open on the board`,
  };
}

/** Tile badge for a board card: the priority when it's loud, else the status —
 *  one short token, never both, so the tile's title keeps the room. */
export function taskTileBadge(card: { status: string; priority: string }): string {
  return card.priority === "urgent" || card.priority === "high" ? card.priority : card.status;
}

/** "coven-cave · review" — where the work lives, then its state. Segments with
 *  nothing to say are dropped rather than rendered empty. */
/** A project folder's own name for a tile's quiet second line: where the
 *  work lives. Null for an empty or home-only root. */
export function startFromProjectLabel(root: string | null | undefined): string | null {
  const trimmed = root?.trim().replace(/[\\/]+$/, "");
  if (!trimmed) return null;
  const name = trimmed.split(/[\\/]/).pop();
  return name && name !== "~" ? name : null;
}

export function startFromSub(parts: (string | null | undefined)[]): string {
  return parts
    .map((part) => part?.trim())
    .filter((part): part is string => Boolean(part))
    .join(" · ");
}
