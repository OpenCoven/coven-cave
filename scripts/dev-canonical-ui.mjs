import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { cp, mkdir, mkdtemp, readFile, readlink, realpath, rename, rm, symlink, writeFile } from "node:fs/promises";
import { watch } from "node:fs";
import path from "node:path";

const upstream = process.argv[2];
if (!upstream) throw new Error("Usage: pnpm dev:ui <OpenCoven/ui worktree>");
const source = await realpath(path.join(upstream, "packages/ui/src"));
const manifest = JSON.parse(await readFile(path.join(source, "../package.json"), "utf8"));
if (manifest.name !== "@opencoven/ui") throw new Error("Expected the OpenCoven UI workspace");
const local = path.resolve(".coven-ui-dev");
const installed = await realpath("node_modules/@opencoven/ui");
const resolveInstalled = createRequire(path.join(installed, "package.json"));
await mkdir(local, { recursive: true });
// Resolve workspace source imports against the dependency graph installed by Cave's lockfile.
for (const name of Object.keys({ ...manifest.dependencies, ...manifest.peerDependencies })) {
  const dependency = resolveInstalled.resolve.paths(name)?.map(root => path.join(root, name)) ?? [];
  let target;
  for (const candidate of dependency) {
    try { target = await realpath(candidate); break; } catch (error) { if (error.code !== "ENOENT") throw error; }
  }
  if (!target) throw new Error("Install the matching dependency in Cave first: " + name);
  const link = path.join(local, "node_modules", name);
  await mkdir(path.dirname(link), { recursive: true });
  try {
    await symlink(target, link, "dir");
  } catch (error) {
    if (error.code !== "EEXIST") throw error;
    // A frozen reinstall can move a peer to a different pnpm store path.
    // Read the link itself so a dangling predecessor can also be replaced.
    if (await readlink(link) === target) continue;
    const temporary = await mkdtemp(path.join(path.dirname(link), ".ui-link-"));
    try {
      const replacement = path.join(temporary, "next");
      await symlink(target, replacement, "dir");
      await rename(replacement, link);
    } finally {
      await rm(temporary, { recursive: true, force: true });
    }
  }
}
const mirror = path.join(local, "src");
async function sync(relative) {
  const from = path.join(source, relative);
  const to = path.join(mirror, relative);
  let content;
  try { content = await readFile(from); } catch (error) {
    if (error.code === "ENOENT") { await rm(to, { force: true, recursive: true }); return; }
    if (error.code === "EISDIR") { await cp(from, to, { recursive: true }); return; }
    throw error;
  }
  await mkdir(path.dirname(to), { recursive: true });
  await writeFile(to, content);
}
await rm(mirror, { recursive: true, force: true });
await cp(source, mirror, { recursive: true });
let pending = Promise.resolve();
const watcher = watch(source, { recursive: true }, (_, file) => {
  if (file) pending = pending.then(() => sync(file)).catch(error => { console.error(error); child.kill(); });
});
const child = spawn(process.execPath, ["--experimental-strip-types", "server.ts"], {
  stdio: "inherit", env: { ...process.env, COVEN_UI_PREVIEW: "1" },
});
for (const sig of ["SIGINT", "SIGTERM"]) process.once(sig, () => child.kill(sig));
child.on("exit", code => { watcher.close(); process.exitCode = code ?? 1; });
