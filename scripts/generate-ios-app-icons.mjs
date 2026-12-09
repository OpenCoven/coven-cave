// Regenerate the iOS AppIcon slots from the composed app-icon tile.
//
// iOS is deliberately NOT produced by `tauri icon`, and running that command
// over this directory is a regression rather than a shortcut:
//
//   - Apple rejects a marketing icon carrying an alpha channel. `tauri icon`
//     emits every slot as RGBA; the committed set is uniformly 3-channel.
//   - `tauri icon` bakes WHITE corners into its iOS output, which would ship
//     white slivers around every home-screen icon.
//
// So the set is flattened onto opaque black — matching the tile's own field, so
// the squircle corners read black rather than white — and written at each
// slot's exact committed dimension. iOS applies its own mask, so the artwork
// stays a full square here.
//
// This exists because the same regeneration was done by hand once (#4577) and
// left no reproducible path: the next person to touch the brand art had no way
// to rebuild iOS without rediscovering both constraints above.
//
// Usage: node scripts/generate-ios-app-icons.mjs <composed-tile.png> [out-dir]
import { mkdir, readFile, readdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";

const [tile, outDirArg] = process.argv.slice(2);
if (!tile) {
  console.error("usage: generate-ios-app-icons.mjs <composed-tile.png> [out-dir]");
  process.exit(1);
}
const catalogDir = new URL(
  "../apps/ios/CovenCave/CovenCave/Assets.xcassets/AppIcon.appiconset/",
  import.meta.url,
);
const outDir = outDirArg ?? fileURLToPath(catalogDir);
const { images } = JSON.parse(await readFile(new URL("Contents.json", catalogDir), "utf8"));

// The catalog owns slot sizes and lets equal pixel sizes share the same PNG.
const slots = new Map();
for (const { filename, size, scale } of images) {
  const [width, height] = size.split("x").map(Number);
  const pixels = width * Number(scale.slice(0, -1));
  if (width !== height || !Number.isSafeInteger(pixels) || pixels < 1 ||
      (slots.has(filename) && slots.get(filename) !== pixels)) {
    throw new Error(`Inconsistent AppIcon slot: ${filename} (${size}, ${scale})`);
  }
  slots.set(filename, pixels);
}

// The usage string offers an out-dir, so honour it for a path that does not
// exist yet: sharp's toFile() does not create parents, and without this the
// script fails with a bare ENOENT that reads like a bug in the pipeline rather
// than a missing directory. Recursive, so it is also a no-op for the default.
await mkdir(outDir, { recursive: true });

// Flatten to opaque black once, at full resolution, then downsample. Flattening
// after the resize would let the transparent corners blend toward grey at small
// sizes; doing it first keeps every corner exactly #000.
const master = await sharp(tile)
  .flatten({ background: { r: 0, g: 0, b: 0 } })
  .toBuffer();

let written = 0;
for (const [name, size] of slots) {
  await sharp(master)
    .resize(size, size, { fit: "fill" })
    .removeAlpha()
    .png({ compressionLevel: 9 })
    .toFile(path.join(outDir, name));
  written += 1;
}

// Fail loudly if the directory holds a slot this table does not know about —
// silently leaving a stale icon behind is how a half-updated set ships.
const present = (await readdir(outDir)).filter((f) => f.endsWith(".png"));
const unknown = present.filter((f) => !slots.has(f));
if (unknown.length > 0) {
  console.error(`✗ unmanaged icons in ${outDir}: ${unknown.join(", ")}`);
  process.exit(1);
}

// Verify what was actually produced rather than trusting the pipeline.
for (const [name, size] of slots) {
  const meta = await sharp(path.join(outDir, name)).metadata();
  if (meta.hasAlpha || meta.channels !== 3) {
    console.error(`✗ ${name} has alpha (channels=${meta.channels}) — Apple rejects this`);
    process.exit(1);
  }
  if (meta.width !== size || meta.height !== size) {
    console.error(`✗ ${name} is ${meta.width}x${meta.height}, expected ${size}x${size}`);
    process.exit(1);
  }
}

console.log(`wrote ${written} iOS icons to ${outDir} — all 3-channel, alpha-free, dimensions unchanged`);
