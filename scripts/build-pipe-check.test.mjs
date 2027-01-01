import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { test } from "node:test";
import { loadPipeModule } from "../src/lib/server/coven-pipe.ts";
import { pipeCheckBuild } from "./build-pipe-check.mjs";

test("only the Windows app needs the pipe check", () => {
  for (const platform of ["darwin", "linux"]) assert.equal(pipeCheckBuild({ platform, root: "/repo", destination: "/out" }), null);
});

test("the check is built from locked sources, and lands where the app loads it", () => {
  const build = pipeCheckBuild({ platform: "win32", root: "/repo", destination: "/out" });
  assert.equal(build.command, "cargo");
  assert.deepEqual(build.args, ["build", "--release", "--locked", "--lib"]);
  let loadedFrom;
  loadPipeModule({ packaged: true, root: "/out", load: (file) => { loadedFrom = file; return {}; } });
  assert.equal(build.to, loadedFrom);
  assert.equal(build.from, path.join(build.cwd, "target", "release", "coven_pipe.dll"));
});

test("the module needs no Microsoft runtime on the person's computer", async () => {
  const config = await readFile(new URL("../src-tauri/coven-pipe/.cargo/config.toml", import.meta.url), "utf8");
  assert.match(config, /\[target\.'cfg\(target_env = "msvc"\)'\]\nrustflags = \["-C", "target-feature=\+crt-static"\]/);
});

test("the sidecar bundle includes the check", async () => {
  const bundle = await readFile(new URL("./sidecar-bundle.sh", import.meta.url), "utf8");
  const assembled = bundle.indexOf("sidecar-runtime-closure.mjs\" \\");
  const added = bundle.indexOf('node "$ROOT/scripts/build-pipe-check.mjs" "$DEST"');
  const archived = bundle.lastIndexOf("write_windows_sidecar_archive");
  assert.ok(assembled > 0 && added > assembled && archived > added, "after the files are assembled, before they are archived");
});
