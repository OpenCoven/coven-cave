// Content-hash skip cache for prebuild generators.
// Stored under node_modules/.cache/coven-prebuild/ so git working trees remain
// clean while repeat prebuild invocations skip unchanged generators in <50ms.

import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const cacheDir = path.join(root, "node_modules", ".cache", "coven-prebuild");

export function computeInputFingerprint(inputPaths, extra = "") {
  const hash = createHash("sha256");
  if (extra) hash.update(`extra:${extra}\n`);
  for (const p of inputPaths) {
    const abs = path.isAbsolute(p) ? p : path.resolve(root, p);
    hash.update(`file:${path.relative(root, abs)}\n`);
    hash.update(readFileSync(abs));
    hash.update("\n");
  }
  return hash.digest("hex");
}

function stampPath(name) {
  return path.join(cacheDir, `${name}.sha256`);
}

export function isPrebuildStepCurrent(name, fingerprint, requiredOutputPaths) {
  try {
    const saved = readFileSync(stampPath(name), "utf8").trim();
    if (saved !== fingerprint) return false;
    for (const p of requiredOutputPaths) {
      const st = statSync(p);
      if (st.size === 0) return false;
    }
    return true;
  } catch {
    return false;
  }
}

export function markPrebuildStepCurrent(name, fingerprint) {
  try {
    mkdirSync(cacheDir, { recursive: true });
    writeFileSync(stampPath(name), `${fingerprint}\n`);
  } catch {
    // Non-fatal: e.g. read-only node_modules.
  }
}
