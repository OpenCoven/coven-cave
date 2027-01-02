// @ts-nocheck
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const carousel = readFileSync(new URL("./image-carousel.tsx", import.meta.url), "utf8");
const styles = readFileSync(new URL("../styles/chat-media.css", import.meta.url), "utf8");

assert.match(
  carousel,
  /className=\{`focus-ring flex aspect-video w-full[^$`]*\boverflow-hidden\b[^$`]*\$\{place\}/,
  "each inline slide establishes a full-width frame that clips overflow",
);
assert.match(
  carousel,
  /className="absolute inset-0 block h-full w-full object-scale-down"/,
  "a slide shows its whole picture, never enlarged, out of flow so WebKit lays the chat out once",
);
assert.match(
  styles,
  /\.chat-media-viewer__picture \{[^}]*max-height: 75vh;[^}]*object-fit: contain;/,
  "the lightbox preserves an uncropped view of the complete image",
);

console.log("image-carousel-fill.test.ts: all assertions passed");
