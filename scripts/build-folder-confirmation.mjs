import { spawnSync } from "node:child_process";
import { chmodSync, renameSync, rmSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { computeInputFingerprint, isPrebuildStepCurrent, markPrebuildStepCurrent } from "./prebuild-cache.mjs";

// Packaged macOS builds carry the helper; no runtime compiler or PATH lookup.
// Other platforms refuse folder confirmation until a native verifier exists.
if (process.platform === "darwin") {
  const force = process.argv.includes("--force");
  const scriptPath = fileURLToPath(import.meta.url);
  const root = fileURLToPath(new URL("../", import.meta.url));
  const source = path.join(root, "native", "confirm-project-folder.swift");
  const target = path.join(root, "native", "confirm-project-folder");
  const arch = process.arch === "arm64" ? "arm64" : "x86_64";
  const minimum = process.arch === "arm64" ? "11.0" : "10.13";
  const fingerprint = computeInputFingerprint([source, scriptPath], `${arch}:${minimum}`);

  let upToDate = false;
  if (!force && isPrebuildStepCurrent("folder-confirmation", fingerprint, [target])) {
    try {
      upToDate = (statSync(target).mode & 0o111) !== 0;
    } catch {
      upToDate = false;
    }
  }

  if (!upToDate) {
    const staging = `${target}.${process.pid}`;
    // Tauri's default floor is macOS 10.13; ARM Macs start at macOS 11.
    // Never let a newer build host silently raise the helper's deployment floor.
    try {
      const result = spawnSync("/usr/bin/xcrun", ["swiftc", "-O", "-target", `${arch}-apple-macosx${minimum}`, "-o", staging,
        source], { stdio: "inherit" });
      if (result.status !== 0) throw new Error("Could not build native folder authentication");
      chmodSync(staging, 0o755);
      renameSync(staging, target);
      markPrebuildStepCurrent("folder-confirmation", fingerprint);
    } finally {
      rmSync(staging, { force: true });
    }
  }
}
