"use client";

import { Button } from "@/components/ui/button";

/** The launch-status row's content once a fix starts behind this page (#7061). */
export function SignalFixStarted({ sessionId }: { sessionId: string }) {
  return (
    <>
      <p>The fix started in its own chat. You can keep working here.</p>
      <Button
        size="xs"
        variant="secondary"
        leadingIcon="ph:chat-circle-dots"
        // The chat link works here and on pages outside the workspace.
        onClick={() => window.location.assign(`/#chat-${encodeURIComponent(sessionId)}`)}
      >
        Open chat
      </Button>
    </>
  );
}
