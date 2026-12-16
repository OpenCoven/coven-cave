"use client";

/**
 * The opt-in workflow builder (#6821): "Build a workflow" in Routines and the
 * ⌘K command appear only after the person turns this on in Settings. Off by
 * default while the Smaller Cave MVP (#6396) keeps new surfaces behind an
 * explicit choice; the saved preference is read with `=== true`, so a corrupt
 * or partial preferences file keeps it off.
 */

import { useSyncExternalStore } from "react";
import {
  readAppPreferences,
  subscribeAppPreferences,
  updateAppPreferences,
} from "./app-preferences.ts";

export function readWorkflowBuilderEnabled(): boolean {
  return readAppPreferences().general.workflowBuilder === true;
}

export function useWorkflowBuilderEnabled(): boolean {
  return useSyncExternalStore(subscribeAppPreferences, readWorkflowBuilderEnabled, () => false);
}

export function setWorkflowBuilderEnabled(enabled: boolean): void {
  updateAppPreferences({ general: { workflowBuilder: enabled } });
}

/** Window event that opens the studio (Routines, ⌘K). */
export const OPEN_WORKFLOW_BUILDER_EVENT = "cave:open-workflow-builder";

export function requestOpenWorkflowBuilder(flow?: import("./flow/flow-doc").FlowDoc): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent(OPEN_WORKFLOW_BUILDER_EVENT, { detail: flow }));
}
