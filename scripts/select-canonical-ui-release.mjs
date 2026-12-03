import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { compareVersions } from "./compare-versions.mjs";

export function selectCanonicalUiRelease(pages, pin) {
  const pinned = /^file:vendor\/opencoven-ui\/opencoven-ui-(\d+\.\d+\.\d+)(?:-[0-9A-Za-z.-]+)?\.tgz$/.exec(pin);
  if (!pinned) throw new Error("Unrecognized @opencoven/ui package pin");
  let selected = null;
  let minimumVersion = pinned[1];
  for (const release of pages.flat()) {
    const stable = /^ui-v(\d+\.\d+\.\d+)$/.exec(release.tag_name);
    if (!stable || release.draft !== false || release.prerelease !== false) continue;
    if (compareVersions(stable[1], minimumVersion) < 0) continue;
    selected = release;
    minimumVersion = stable[1];
  }
  return selected;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const pages = JSON.parse(await readFile(process.argv[2], "utf8"));
  const manifest = JSON.parse(await readFile("package.json", "utf8"));
  console.log(JSON.stringify(selectCanonicalUiRelease(pages, manifest.dependencies["@opencoven/ui"])));
}
