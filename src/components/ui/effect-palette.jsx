"use client";

import { useEffect, useRef, useState } from "react";
import { rgbaBytesToHex } from "@/lib/theme-token-hex";

// The shaders consume sRGB bytes. Sampling the computed colors also supports
// wide-gamut CSS tokens and custom themes that use color-mix().
export function EffectPalette({ tokens, children }) {
  const sample = useRef(null);
  const [palette, setPalette] = useState(null);
  useEffect(() => {
    const root = document.documentElement;
    const pixel = document.createElement("canvas");
    pixel.width = pixel.height = 1;
    const ctx = pixel.getContext("2d", { willReadFrequently: true });
    if (!ctx) return;
    const sync = () => {
      const colors = Array.from(sample.current.children, element => {
        ctx.fillStyle = getComputedStyle(element).color;
        ctx.fillRect(0, 0, 1, 1);
        const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data;
        return rgbaBytesToHex(r, g, b);
      });
      setPalette({ colors, light: root.dataset.mode === "light" });
    };
    sync();
    const observer = new MutationObserver(sync);
    observer.observe(root, { attributes: true, attributeFilter: ["style", "data-mode", "data-theme", "class"] });
    return () => observer.disconnect();
  }, [tokens]);
  return <>
    <span hidden aria-hidden="true" ref={sample}>{tokens.map(color => <i key={color} style={{ color }} />)}</span>
    {palette && children(palette)}
  </>;
}
