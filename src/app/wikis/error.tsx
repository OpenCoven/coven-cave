"use client";
import { useEffect } from "react";

import { Button } from "@/components/ui/button";
import { reportDevShellFailure } from "@/lib/dev-shell-recovery";

export default function WikiError({ error, reset }: { error: Error; reset: () => void }) {
  useEffect(() => reportDevShellFailure(error), [error]);
  return <main role="alert"><p>Couldn't load your wikis. Try again.</p><Button onClick={reset}>Retry</Button></main>;
}
