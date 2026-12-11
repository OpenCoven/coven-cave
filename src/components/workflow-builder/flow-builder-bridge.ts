"use client";

// The link between a chat and the workflow builder beside it (#6821).
//
// The Workflow builder studio provides its draft store through this context.
// ChatView reads it for one thing only: to attach the draft's context to a
// send. The lazy flow-ops card reads it to apply the familiar's changes.
// Outside the studio the context is null, so ordinary chats are unchanged
// and a stray flow-ops block renders as an inert card that applies nothing.
//
// Type-only imports keep the draft store and node catalog out of Chat's
// bundle.

import { createContext, useContext } from "react";
import type { FlowBuilderStore } from "@/lib/flow/flow-builder-store";

export const FlowBuilderBridgeContext = createContext<FlowBuilderStore | null>(null);

export function useFlowBuilderBridge(): FlowBuilderStore | null {
  return useContext(FlowBuilderBridgeContext);
}
