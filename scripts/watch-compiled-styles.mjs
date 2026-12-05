import { createHash } from "node:crypto";
import { createSourceReconciler } from "./reconcile-linked-source.mjs";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";

// Turbopack can send a refresh before the stable chunk URL serves its new
// bytes. Publish a revision after the compiler has written the stylesheet.
export async function watchCompiledStyles(directory, manifest) {
  await mkdir(directory, { recursive: true });
  await writeFile(manifest, "{}\n");
  let revisions = {};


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

  // Compiler writes can precede watcher registration or coalesce into one
  // directory event. Track the output files themselves, including at startup.
  const reconcile = await createSourceReconciler(directory, publish, {
    include: (file, entry) => entry.isFile() && file.endsWith(".css"),
    syncExisting: true,
  });
  await reconcile();
  let closed = false;
  let pending = Promise.resolve();
  let timer;
  function schedule() {
    if (closed) return;
    timer = setTimeout(() => {
      pending = reconcile().catch(error => {
        console.error("Linked stylesheet refresh failed", error);
      }).finally(schedule);
    }, 500);
    timer.unref();
  }
  schedule();
  return {
    close() {
      closed = true;
      clearTimeout(timer);
      return pending;
    },
  };
}
