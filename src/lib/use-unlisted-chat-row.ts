"use client";

import { useEffect, useState } from "react";
import type { SessionRow } from "@/lib/types";

const ATTEMPTS = 3;
const RETRY_MS = 2_000;

/**
 * The row of an open chat that the session list leaves out, which is every
 * archived one (#7104). Without it the chat view cannot tell the chat's project
 * and asks for one, so Send stays off. Pass null while the list is loading or
 * already has the chat. A failed read is tried again a few times; after that
 * the view still offers its project picker.
 */
export function useUnlistedChatRow(sessionId: string | null): SessionRow | null {
  const [row, setRow] = useState<SessionRow | null>(null);
  useEffect(() => {
    if (!sessionId) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const controller = new AbortController();
    const read = async (attempt: number) => {
      const found = await fetchRow(sessionId, controller.signal);
      if (controller.signal.aborted) return;
      if (found === "failed") {
        if (attempt < ATTEMPTS) timer = setTimeout(() => void read(attempt + 1), RETRY_MS);
        return;
      }
      setRow(found);
    };
    void read(1);
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [sessionId]);
  return row;
}

async function fetchRow(sessionId: string, signal: AbortSignal): Promise<SessionRow | null | "failed"> {
  try {
    const res = await fetch("/api/sessions/list?includeArchived=1", { cache: "no-store", signal });
    const json = (await res.json()) as { ok?: boolean; sessions?: SessionRow[] };
    if (!json.ok || !Array.isArray(json.sessions)) return "failed";
    return json.sessions.find((session) => session.id === sessionId) ?? null;
  } catch {
    return "failed";
  }
}
