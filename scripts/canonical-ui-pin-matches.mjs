import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { parse } from "yaml";

export function pinMatches(version, digest, read = readFileSync) {
  if (!/^\d+\.\d+\.\d+$/.test(version) || !/^[a-f0-9]{64}$/.test(digest)) return false;
  const archive = `vendor/opencoven-ui/opencoven-ui-${version}.tgz`;
  const pin = `file:${archive}`;
  try {
    const bytes = read(archive);
    if (createHash("sha256").update(bytes).digest("hex") !== digest) return false;
    if (JSON.parse(read("package.json", "utf8")).dependencies["@opencoven/ui"] !== pin) return false;
    const lock = parse(read("pnpm-lock.yaml", "utf8"));
    const dep = lock.importers["."].dependencies["@opencoven/ui"];
    const resolution = lock.packages[`@opencoven/ui@${pin}`]?.resolution;
    return dep.specifier === pin && dep.version.split("(")[0] === pin &&
      Boolean(lock.snapshots[`@opencoven/ui@${dep.version}`]) &&
      resolution?.tarball === pin && resolution.integrity === "sha512-" + createHash("sha512").update(bytes).digest("base64");
  } catch {
    return false;
  }
}

import { pathToFileURL } from "node:url";
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = pinMatches(...process.argv.slice(2)) ? 0 : 1;
}
