// Builds the Windows pipe check (#7256) into a packaged app.
//   node scripts/build-pipe-check.mjs <sidecar folder>
// The installed Windows app refuses to connect to Coven without it, so a failed
// build stops the release. Other platforms have nothing to build.
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export function pipeCheckBuild({ platform, root, destination }) {
  if (platform !== "win32") return null;
  // Cargo reads .cargo/config.toml from the folder it runs in.
  const cwd = path.join(root, "src-tauri", "coven-pipe");
  return {
    command: "cargo",
    args: ["build", "--release", "--locked", "--lib"],
    cwd,
    from: path.join(cwd, "target", "release", "coven_pipe.dll"),
    to: path.join(destination, "native", "coven-pipe.node"),
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const destination = process.argv[2];
  if (!destination) throw new Error("usage: build-pipe-check.mjs <sidecar folder>");
  const root = fileURLToPath(new URL("../", import.meta.url));
  const build = pipeCheckBuild({ platform: process.platform, root, destination });
  if (build) {
    const env = { ...process.env };
    // These would move the output, or replace the flags in .cargo/config.toml.
    for (const name of ["CARGO_TARGET_DIR", "CARGO_BUILD_TARGET", "RUSTFLAGS", "CARGO_ENCODED_RUSTFLAGS"]) delete env[name];
    const result = spawnSync(build.command, build.args, { cwd: build.cwd, env, stdio: "inherit" });
    if (result.status !== 0) throw new Error("Could not build the Windows pipe check");
    mkdirSync(path.dirname(build.to), { recursive: true });
    copyFileSync(build.from, build.to);
    console.log("==> added the Windows pipe check");
  }
}
