"use client";

import { lazy, Suspense } from "react";
import { usePrefersReducedMotion } from "@/lib/use-prefers-reduced-motion";
import { EffectPalette } from "./effect-palette";

const GradientWaves = lazy(() => import("./GradientWaves"));
const LetterGlitch = lazy(() => import("./LetterGlitch"));
const tones = ["var(--bg-raised)", "var(--accent-presence)", "var(--text-primary)"];

export default function ScenicBackdrop({ scene }) {
  const still = usePrefersReducedMotion();
  return <EffectPalette tokens={tones}>{({ colors, light }) =>
    <Suspense fallback={null}>
      {scene === "letter-glitch" && <LetterGlitch baseColor={colors[2]} glitchColors={colors.slice(1)} lightMode={light} speed={still ? 0 : 0.7} interactive={!still} clickEffect={still ? "none" : "tear"} centerFade={0.65} intro={false} dpr={1} />}
      {scene === "waves" && <GradientWaves horizonColor={colors[0]} waveColor={colors[1]} crestColor={colors[2]} lightMode={light} paused={still} mouseInteraction={!still} swellOnClick={!still} speed={0.24} quality="low" dpr={1} intro={false} />}
    </Suspense>
  }</EffectPalette>;
}
