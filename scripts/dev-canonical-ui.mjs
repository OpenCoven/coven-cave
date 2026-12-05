import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { cp, mkdir, mkdtemp, readFile, readlink, realpath, rename, rm, symlink, writeFile } from "node:fs/promises";
import { watch } from "node:fs";
import path from "node:path";
import { createSourceReconciler } from "./reconcile-linked-source.mjs";
import { watchCompiledStyles } from "./watch-compiled-styles.mjs";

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
// sync() runs serially. Publish whole files so the compiler cannot read an
// empty module between truncation and the final write.
const pendingFile = path.join(local, `pending-${process.pid}`);
async function ensureMirrorDirectory(directory) {
  try {
    await mkdir(directory, { recursive: true });
  } catch (error) {
    if (directory === mirror || !["ENOTDIR", "EEXIST"].includes(error.code)) throw error;
    await ensureMirrorDirectory(path.dirname(directory));
    // The upstream directory replaced a file at this generated path.
    await rm(directory, { force: true });
    await mkdir(directory);
  }
}

async function sync(relative) {
  const from = path.join(source, relative);
  const to = path.join(mirror, relative);
  let content;
  try {
    content = await readFile(from);
  } catch (error) {
    if (error.code === "EISDIR") {
      // Child file events and reconciliation publish the contents atomically.
      await ensureMirrorDirectory(to);
      return;
    }
    if (error.code !== "ENOENT" && error.code !== "ENOTDIR") throw error;
    try {
      await rm(to, { force: true, recursive: true });
    } catch (removal) {
      if (removal.code !== "ENOTDIR") throw removal;
    }
    return;
  }

  await ensureMirrorDirectory(path.dirname(to));
  try {
    if ((await readFile(to)).equals(content)) return;
  } catch (error) {
    if (error.code === "EISDIR") await rm(to, { recursive: true });
    else if (error.code !== "ENOENT") throw error;
  }
  await writeFile(pendingFile, content);
  await rename(pendingFile, to);
}
const reconcile = await createSourceReconciler(source, sync);
await rm(mirror, { recursive: true, force: true });
await cp(source, mirror, { recursive: true });
const compiledStyles = await watchCompiledStyles(
  path.resolve(".next/dev/static/chunks"),
  path.join(local, "style-revisions.json"),
);
let pending = Promise.resolve();
function enqueue(operation) {
  pending = pending.then(operation).catch(error => {
    console.error(error);
    child.kill();
  });
}
// Linux implements recursive watch in JavaScript and can throw internally
// when a watched directory becomes a file. Reconcile nested edits there.
const recursiveWatch = process.platform !== "linux";
const watcher = watch(source, { recursive: recursiveWatch }, (_, file) => {
  enqueue(file ? () => sync(file) : reconcile);
});
// Schedule the next scan after the previous one finishes, so a slow compiler
// or a large rename cannot accumulate a backlog of redundant scans.
let closed = false;
let scanTimer;
function scheduleScan() {
  if (closed) return;
  scanTimer = setTimeout(() => {
    enqueue(async () => {
      await reconcile();
      scheduleScan();
    });
  }, recursiveWatch ? 1250 : 500);
  scanTimer.unref();
}
const child = spawn(process.execPath, ["--experimental-strip-types", "server.ts"], {
  stdio: "inherit", env: { ...process.env, COVEN_UI_PREVIEW: "1" },
});
scheduleScan();
for (const sig of ["SIGINT", "SIGTERM"]) process.once(sig, () => child.kill(sig));
child.on("exit", code => {
  closed = true;
  clearTimeout(scanTimer);
  watcher.close();
  compiledStyles.close();
  process.exitCode = code ?? 1;
});
