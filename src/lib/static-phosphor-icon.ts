// These controls are inserted into already-rendered Markdown and diagram HTML.
import subset from "./ph-icons-subset.json" with { type: "json" };

export function staticPhosphorIcon(name: keyof typeof subset.icons, size: number): string {
  return `<svg width="${size}" height="${size}" viewBox="0 0 ${subset.width} ${subset.height}" aria-hidden="true">${subset.icons[name].body}</svg>`;
}
