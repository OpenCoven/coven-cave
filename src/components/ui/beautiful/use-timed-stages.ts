import { useEffect, useState } from "react";

/** Advance once per delay and settle after the final transition. */
export function useTimedStages(delays: readonly number[]) {
  const [stage, setStage] = useState(0);
  useEffect(() => {
    if (stage >= delays.length) return;
    const timer = setTimeout(() => setStage((current) => current + 1), delays[stage]);
    return () => clearTimeout(timer);
  }, [stage, delays]);
  return stage;
}
