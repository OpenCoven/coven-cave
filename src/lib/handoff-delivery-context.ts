"use client";

import { createContext, useContext } from "react";
import type { Familiar } from "@/lib/types";

/**
 * What a handoff card needs to send its document to another familiar: the
 * chat it sits in and the roster to choose from. ChatView provides it around
 * the transcript. Without a provider (a read-only or standalone render) the
 * card simply offers no Send action.
 */
export type HandoffDeliveryContextValue = {
  sourceSessionId: string | null;
  sourceFamiliar: { id: string; name: string } | null;
  familiars: readonly Familiar[];
  /** The source chat's project, preselected when the destination can use it. */
  projectRoot: string | null;
  /** False while the chat is offline or otherwise cannot launch work. */
  canSend: boolean;
};

export const HandoffDeliveryContext = createContext<HandoffDeliveryContextValue | null>(null);

export function useHandoffDelivery(): HandoffDeliveryContextValue | null {
  return useContext(HandoffDeliveryContext);
}
