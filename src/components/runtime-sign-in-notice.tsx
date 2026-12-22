"use client";

import { useState } from "react";

import { HarnessAuthTerminal } from "@/components/harness-auth-terminal";
import { Button } from "@/components/ui/button";
import type { HarnessAuthFailure } from "@/lib/harness-failure";

/** Stands in for a saved reply that was only a runtime's "please run /login"
 *  notice (#7201): says what happened and opens the sign-in window. */
export function RuntimeSignInNotice({ failure }: { failure: HarnessAuthFailure }) {
  const [connecting, setConnecting] = useState(false);
  const runtime = failure.harnessLabel ?? "The runtime";
  return (
    <div className="flex flex-wrap items-center gap-3">
      <p className="min-w-0">{runtime} wasn’t signed in, so it couldn’t reply. Sign in, then send your message again.</p>
      <Button
        size="sm"
        variant="secondary"
        leadingIcon="ph:plug"
        onClick={(event) => {
          // WebKit does not focus buttons on every pointer activation, and the
          // window returns focus to whatever had it.
          event.currentTarget.focus({ preventScroll: true });
          setConnecting(true);
        }}
      >
        Sign in to {runtime}
      </Button>
      {connecting ? <HarnessAuthTerminal failure={failure} onClose={() => setConnecting(false)} /> : null}
    </div>
  );
}
