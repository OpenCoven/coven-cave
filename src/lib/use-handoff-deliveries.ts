"use client";

import { useEffect, useMemo, useState } from "react";
import {
  mergeHandoffDeliveries,
  notedHandoffDeliveries,
  parseHandoffDeliveryRecords,
  type HandoffDelivery,
  type HandoffDeliveryRecord,
} from "@/lib/handoff-deliveries";
import type { Familiar } from "@/lib/types";

const NO_RECORDS: readonly HandoffDeliveryRecord[] = Object.freeze([]);

/**
 * Where this handoff was already sent, from any device. Asks again whenever
 * `asking` changes, so opening the send dialog never works from an old answer.
 * With no answer the card shows only what this device noted; the server still
 * refuses a repeat.
 */
export function useHandoffDeliveries(
  digest: string,
  familiars: readonly Familiar[],
  asking: boolean,
): readonly HandoffDelivery[] {
  const [answer, setAnswer] = useState<{ digest: string; records: HandoffDeliveryRecord[] } | null>(null);

  useEffect(() => {
    if (!digest) return;
    const controller = new AbortController();
    fetch(`/api/chat/handoffs?digest=${encodeURIComponent(digest)}`, { cache: "no-store", signal: controller.signal })
      .then((response) => response.json())
      .then((payload) => {
        const records = parseHandoffDeliveryRecords(payload);
        if (records && !controller.signal.aborted) setAnswer({ digest, records });
      })
      .catch(() => undefined);
    return () => controller.abort();
  }, [digest, asking]);

  const records = answer?.digest === digest ? answer.records : NO_RECORDS;
  return useMemo(
    () => (digest ? mergeHandoffDeliveries(notedHandoffDeliveries(digest), records, familiars) : []),
    [digest, records, familiars],
  );
}
