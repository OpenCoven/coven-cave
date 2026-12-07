"use client";

import { useEffect, useRef } from "react";
import "./ripple-distortion.css";

const source = "/textures/coven-ripple.webp";

// Load the renderer only when someone interacts with an empty conversation.
export function RippleDistortion() {
  const ref = useRef(null);
  useEffect(() => {
    const surface = ref.current;
    const host = window;
    const staticMode = matchMedia("(prefers-reduced-motion: reduce), (forced-colors: active)");
    let disposed = false;
    let pending = null;
    let engine;
    let failed = false;
    function stop() {
      pending = null;
      engine?.release(surface);
    }
    async function disturb(event) {
      if (failed || staticMode.matches || document.hidden) return;
      const bounds = surface.getBoundingClientRect();
      if (!bounds.width || !bounds.height) return;
      const point = [event.clientX - bounds.left, bounds.height - (event.clientY - bounds.top)];
      if (point[0] < 0 || point[0] > bounds.width || point[1] < 0 || point[1] > bounds.height) return;
      pending = point;
      try {
        engine ??= await import("./ripple-renderer");
        if (!disposed && !staticMode.matches && !document.hidden && pending === point) engine.disturb(surface, source, point);
      } catch {
        failed = true;
        stop();
      }
    }
    host.addEventListener("pointermove", disturb, { passive: true });
    host.addEventListener("pointerdown", disturb, { passive: true });
    staticMode.addEventListener("change", stop);
    document.addEventListener("visibilitychange", stop);
    return () => {
      disposed = true;
      stop();
      host.removeEventListener("pointermove", disturb);
      host.removeEventListener("pointerdown", disturb);
      staticMode.removeEventListener("change", stop);
      document.removeEventListener("visibilitychange", stop);
    };
  }, []);
  return <div ref={ref} className="cave-ripple" style={{ backgroundImage: `url(${source})` }} aria-hidden="true" />;
}
