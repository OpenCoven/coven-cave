"use client";

import { CovenIconProvider, type CovenGlyph, type CovenGlyphProps } from "@opencoven/ui/components/icon-provider";
import { Icon, type IconName } from "@/lib/icon";
import type { ReactNode } from "react";

const glyphs = {
  Activity: "ph:pulse", AlertCircle: "ph:warning-circle", AlertTriangle: "ph:warning",
  ArrowUp: "ph:arrow-up", Bot: "ph:robot", ChartNoAxesCombined: "ph:chart-line-up",
  Check: "ph:check", ChevronDown: "ph:caret-down", Circle: "ph:circle", CircleStop: "ph:stop-fill",
  CornerDownLeft: "ph:arrow-bend-down-left", File: "ph:file", FileCode2: "ph:file-code",
  Files: "ph:files", GitBranch: "ph:git-branch", Inbox: "ph:tray", ListChecks: "ph:list-checks",
  LoaderCircle: "ph:circle-notch-bold", PenLine: "ph:note-pencil", Search: "ph:magnifying-glass",
  ShieldCheck: "ph:seal-check", TriangleAlert: "ph:warning", X: "ph:x",
} satisfies Record<CovenGlyph, IconName>;

function Glyph({ glyph, size, width, height, className, style, "aria-label": label, "aria-hidden": hidden }: CovenGlyphProps & { glyph: CovenGlyph }) {
  return <Icon name={glyphs[glyph]} width={width ?? size} height={height ?? size} className={className} style={style} aria-label={label} aria-hidden={hidden === undefined ? !label : hidden === true || hidden === "true"} />;
}

export function CaveIcons({ children }: { children: ReactNode }) {
  return <CovenIconProvider renderer={Glyph}>{children}</CovenIconProvider>;
}
