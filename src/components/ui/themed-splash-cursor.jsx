"use client";

import SplashCursor from "./SplashCursor";
import { EffectPalette } from "./effect-palette";

const ink = ["var(--accent-presence)"];

export default function ThemedSplashCursor() {
  return <EffectPalette tokens={ink}>{({ colors, light }) =>
    <SplashCursor colors={colors} theme={light ? "light" : "dark"} rainbow={false}
      intro={false} quality="low" intensity={0.55} size={0.55} trail={0.65} />
  }</EffectPalette>;
}
