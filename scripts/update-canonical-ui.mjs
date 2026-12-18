import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { constants } from "node:fs";
import { copyFile, mkdir, mkdtemp, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";

const [archive, digest, expectedVersion] = process.argv.slice(2);
if (!archive || !/^[a-f0-9]{64}$/.test(digest ?? "")) {
  throw new Error("Usage: node scripts/update-canonical-ui.mjs <archive.tgz> <sha256> [expected-version]");
}
const hash = data => createHash("sha256").update(data).digest("hex");
if (hash(await readFile(archive)) !== digest) throw new Error("Archive checksum mismatch");
const manifest = JSON.parse(execFileSync("tar", ["-xOzf", path.resolve(archive), "package/package.json"], { encoding: "utf8" }));
if (manifest.name !== "@opencoven/ui" || !/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(manifest.version)) {
  throw new Error("Unexpected UI package identity");
}
if (expectedVersion && expectedVersion !== manifest.version) throw new Error("Package version differs from release tag");
if (!manifest.exports?.["./coven.css"] || !manifest.exports?.["./components/*"]) throw new Error("Missing public Cave exports");

const directory = "vendor/opencoven-ui";
await mkdir(directory, { recursive: true });
const lock = path.join(directory, ".update-lock");
await mkdir(lock);
try {
  const target = path.join(directory, "opencoven-ui-" + manifest.version + ".tgz");
  const originalManifest = await readFile("package.json");
  const originalLockfile = await readFile("pnpm-lock.yaml");
  const pkg = JSON.parse(originalManifest);
  const oldPin = pkg.dependencies["@opencoven/ui"];
  const scratch = await mkdtemp(path.join(lock, "staged-"));
  let created = false;
  try {
    try {
      await copyFile(archive, target, constants.COPYFILE_EXCL);
      created = true;
    } catch (error) {
      if (error.code !== "EEXIST") throw error;
    }
    if (hash(await readFile(target)) !== digest) throw new Error("Conflicting bytes for immutable version " + manifest.version);
    pkg.dependencies["@opencoven/ui"] = "file:" + target;
    await writeFile(path.join(scratch, "package.json"), JSON.stringify(pkg, null, 2) + "\n");
    await rename(path.join(scratch, "package.json"), "package.json");
    if (process.platform === "win32") {
      execFileSync("cmd.exe", ["/d", "/c", "pnpm install --lockfile-only --ignore-scripts"], { stdio: "inherit" });
    } else {
      execFileSync("pnpm", ["install", "--lockfile-only", "--ignore-scripts"], { stdio: "inherit" });
    }
    // pnpm can drop an existing HTTPS tarball digest when resolving an unrelated pin.
    // Restore only an identical URL whose new resolution omitted the digest entirely.
    const resolved = await readFile("pnpm-lock.yaml", "utf8");
    const retained = new Map();
    for (const match of originalLockfile.toString().matchAll(/^    resolution: \{integrity: (sha512-[A-Za-z0-9+/=]+), tarball: (https:\/\/[^\s,}]+)\}$/gm)) {
      retained.set(match[2], match[0]);
    }
    const verified = resolved.replace(/^    resolution: \{tarball: (https:\/\/[^\s,}]+)\}$/gm,
      (line, url) => retained.get(url) ?? line);
    if (verified !== resolved) await writeFile("pnpm-lock.yaml", verified);
    // Older pins remain retrievable from their consumer revision and upstream release.
    if (oldPin !== pkg.dependencies["@opencoven/ui"] && /^file:vendor\/opencoven-ui\/opencoven-ui-[\w.-]+\.tgz$/.test(oldPin)) {
      await rm(oldPin.slice(5), { force: true });
    }
  } catch (error) {
    await writeFile("package.json", originalManifest);
    await writeFile("pnpm-lock.yaml", originalLockfile);
    if (created) await rm(target, { force: true });
    throw error;
  }
  console.log("Pinned", manifest.name, manifest.version, digest);
} finally {
  await rm(lock, { recursive: true, force: true });
}
