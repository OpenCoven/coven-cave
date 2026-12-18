import type { Locator } from "@playwright/test";
import { THEME_IDS } from "../../src/lib/theme-palettes";

/** Measure foregrounds over their rendered solid-color layers in each Cave palette. */
export async function measureThemeContrast(control: Locator, selectors: Record<string, string | null>) {
  return control.evaluate(async (button, { themes, selectors }) => {
    const root = document.documentElement;
    const initialTheme = root.getAttribute("data-theme");
    const initialMode = root.getAttribute("data-mode");
    const canvas = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
    if (!canvas) throw new Error("Contrast measurements require a 2D canvas.");
    const targets = Object.entries(selectors).map(([field, selector]) => {
      const element = selector === null ? button : button.querySelector(selector);
      if (!element) throw new Error("Missing contrast target: " + field);
      return { field, element };
    });

    function luminance(layers: string[]) {
      canvas!.clearRect(0, 0, 1, 1);
      for (const color of layers) {
        canvas!.fillStyle = color;
        canvas!.fillRect(0, 0, 1, 1);
      }
      const [red, green, blue, alpha] = canvas!.getImageData(0, 0, 1, 1).data;
      if (alpha !== 255) throw new Error("Contrast measurements need an opaque underlying surface.");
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
        if (style.backgroundImage !== "none") throw new Error("Sample the rendered image behind this control.");
        layers.unshift(style.backgroundColor);
        // A solid layer hides all images and surfaces behind it.
        canvas!.clearRect(0, 0, 1, 1);
        canvas!.fillStyle = style.backgroundColor;
        canvas!.fillRect(0, 0, 1, 1);
        if (canvas!.getImageData(0, 0, 1, 1).data[3] === 255) break;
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
          await Promise.allSettled(button.getAnimations({ subtree: true }).map(animation => animation.finished));
          for (const { field, element } of targets) samples.push({ theme, mode, field, ratio: contrast(element) });
        }
      }
    } finally {
      if (initialTheme === null) root.removeAttribute("data-theme");
      else root.setAttribute("data-theme", initialTheme);
      if (initialMode === null) root.removeAttribute("data-mode");
      else root.setAttribute("data-mode", initialMode);
    }
    return samples;
  }, { themes: THEME_IDS, selectors });
}
