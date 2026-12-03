import type { Locator } from "@playwright/test";
import { THEME_IDS } from "../../src/lib/theme-palettes";

// The translucent selected background composites over the rail strip, whose
// surface differs from a standalone button specimen in some light palettes.
export async function measureCodeRailContrast(changes: Locator) {
  return changes.evaluate(async (button, themes) => {
    const root = document.documentElement;
    const initialTheme = root.getAttribute("data-theme");
    const initialMode = root.getAttribute("data-mode");
    const badge = button.querySelector('[data-slot="badge"]');
    const canvas = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
    if (!badge || !canvas) throw new Error("The rail contrast check needs a visible change count and a canvas.");

    function luminance(layers: string[]) {
      canvas!.clearRect(0, 0, 1, 1);
      for (const color of layers) {
        canvas!.fillStyle = color;
        canvas!.fillRect(0, 0, 1, 1);
      }
      const [red, green, blue, alpha] = canvas!.getImageData(0, 0, 1, 1).data;
      if (alpha !== 255) throw new Error("The rail contrast check needs an opaque underlying surface.");
      const linear = (byte: number) => {
        const channel = byte / 255;
        return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
      };
      return 0.2126 * linear(red) + 0.7152 * linear(green) + 0.0722 * linear(blue);
    }

    function contrast(target: Element) {
      const layers: string[] = [];
      for (let node: Element | null = target; node; node = node.parentElement) {
        const style = getComputedStyle(node);
        if (style.backgroundImage !== "none") throw new Error("Measure the rendered image beneath the rail control.");
        layers.unshift(style.backgroundColor);
      }
      const background = luminance(layers);
      const foreground = luminance([...layers, getComputedStyle(target).color]);
      return (Math.max(foreground, background) + 0.05) / (Math.min(foreground, background) + 0.05);
    }

    const samples = [];
    try {
      for (const theme of themes) {
        for (const mode of ["dark", "light"]) {
          Object.assign(root.dataset, { theme, mode });
          await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
          await Promise.allSettled([...button.getAnimations(), ...badge.getAnimations()].map(animation => animation.finished));
          samples.push({ theme, mode, icon: contrast(button), badge: contrast(badge) });
        }
      }
    } finally {
      if (initialTheme === null) root.removeAttribute("data-theme");
      else root.setAttribute("data-theme", initialTheme);
      if (initialMode === null) root.removeAttribute("data-mode");
      else root.setAttribute("data-mode", initialMode);
    }
    return samples;
  }, THEME_IDS);
}
