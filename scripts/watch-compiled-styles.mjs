import { createHash } from "node:crypto";
import { watch } from "node:fs";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";

// Turbopack can send a refresh before the stable chunk URL serves its new
// bytes. Publish a revision after the compiler has written the stylesheet.
export async function watchCompiledStyles(directory, manifest) {
  await mkdir(directory, { recursive: true });
  await writeFile(manifest, "{}\n");
  let revisions = {};
  let pending = Promise.resolve();

  async function publish(file) {
    const url = "/_next/static/chunks/" + file.split(path.sep).map(encodeURIComponent).join("/");
    let digest;
    try {
      const bytes = await readFile(path.join(directory, file));
      digest = createHash("sha256").update(bytes).digest("hex");
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }
    if (revisions[url] === digest) return;
    const next = { ...revisions };
    if (digest) next[url] = digest;
    else delete next[url];

    const temporary = manifest + ".tmp";
    await writeFile(temporary, JSON.stringify(next) + "\n");
    await rename(temporary, manifest);
    revisions = next;
  }

  return watch(directory, { recursive: true }, (_, file) => {
    if (!file?.endsWith(".css")) return;
    pending = pending.then(() => publish(file)).catch(error => {
      console.error("Linked stylesheet refresh failed", error);
    });
  });
}
