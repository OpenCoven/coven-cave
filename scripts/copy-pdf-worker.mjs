// pdf.js parses in a Web Worker. This is the first Web Worker in the codebase,
// so rather than depending on Turbopack's worker handling we copy the asset to
// public/ and reference it by URL — which is also what the packaged desktop
// shell serves.
//
// ── Why this file verifies rather than just copies (cave-9hc) ──────────────
// The staged worker used to be produced ONLY by the root `postinstall`, was
// `.gitignore`d, and nothing downstream checked it. That made a live surface
// depend on an install side effect: a build run without lifecycle scripts, or
// a `pdfjs-dist` bump with no reinstall, shipped a research paper viewer whose
// `getDocument()` rejected during worker setup.
//
// That failure is close to undiagnosable from the UI. pdf.js reconstructs only
// five exception names across the worker boundary, and EVERY http failure
// becomes `ResponseException` — which the viewer maps to a specific sentence.
// A missing or stale worker instead raises `UnknownErrorException` ("Setting
// up fake worker failed") or a bare `Error` ("The API version … does not match
// the Worker version"), both of which fall through to the generic
// "Couldn't render this paper" banner in src/lib/research-paper-view.ts. The
// reader is told the paper is broken when the app's own asset is the problem.
//
// So the worker is now staged by `prebuild` as well, and both the staged copy
// and the packaged bundle are checked against the installed package. The check
// is a byte comparison rather than a version-string parse: identity catches
// missing, truncated, hand-edited, and version-skewed copies at once, and it
// cannot rot against a minifier change the way a regex over minified output
// would.

import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

/** Repo-relative location of the staged worker; the URL the viewer requests. */
export const PDF_WORKER_PUBLIC_PATH = "public/pdf.worker.min.mjs";

/** The URL `GlobalWorkerOptions.workerSrc` is set to (research-paper-viewer). */
export const PDF_WORKER_URL_PATH = "/pdf.worker.min.mjs";

/** Folder of the files pdf.js asks for by name (src/lib/pdf-support-data.ts). */
export const PDF_SUPPORT_PUBLIC_DIR = "public/pdfjs";

/** Decoders for scans (JBIG2, fax) and JPEG 2000 pictures. Without them that
 *  picture is left out and the page looks blank. Licences travel with them. */
export const PDF_DECODER_FILES = [
  "jbig2.wasm",
  "openjpeg.wasm",
  "LICENSE_JBIG2",
  "LICENSE_OPENJPEG",
  "LICENSE_PDFJS_JBIG2",
  "LICENSE_PDFJS_OPENJPEG",
];

/** Character maps for Chinese, Japanese and Korean text, in one file. Without
 *  them that text is left out. */
export const PDF_CHARACTER_MAPS_FILE = "cmaps.bin";

const require = createRequire(import.meta.url);

/** One file from many: the index's length, a JSON index, then the bytes. */
async function packCharacterMaps(folder) {
  const names = (await readdir(folder)).filter((name) => name.endsWith(".bcmap")).sort();
  const index = {};
  const bodies = [];
  let at = 0;
  for (const name of names) {
    const body = await readFile(path.join(folder, name));
    index[name] = [at, body.byteLength];
    bodies.push(body);
    at += body.byteLength;
  }
  const head = Buffer.from(JSON.stringify(index));
  const length = Buffer.alloc(4);
  length.writeUInt32LE(head.byteLength);
  return Buffer.concat([length, head, ...bodies]);
}

/** Every generated file: where it is served and the bytes it must hold. */
function pdfAssets() {
  const installed = path.dirname(require.resolve("pdfjs-dist/package.json"));
  const copy = (publicPath, source) => ({ publicPath, read: () => readFile(source) });
  return [
    copy(PDF_WORKER_PUBLIC_PATH, resolvePdfWorkerSource()),
    ...PDF_DECODER_FILES.map((name) =>
      copy(`${PDF_SUPPORT_PUBLIC_DIR}/${name}`, path.join(installed, "wasm", name))),
    copy(`${PDF_SUPPORT_PUBLIC_DIR}/LICENSE_CMAPS`, path.join(installed, "cmaps", "LICENSE")),
    {
      publicPath: `${PDF_SUPPORT_PUBLIC_DIR}/${PDF_CHARACTER_MAPS_FILE}`,
      read: () => packCharacterMaps(path.join(installed, "cmaps")),
    },
  ];
}

/** Absolute path of the worker inside the installed `pdfjs-dist`. The legacy
 *  build: the modern one needs `Map.prototype.getOrInsertComputed`, which Safari
 *  16.4 and Chrome 111, the oldest browsers Cave supports, do not have. */
export function resolvePdfWorkerSource() {
  return require.resolve("pdfjs-dist/legacy/build/pdf.worker.min.mjs");
}

/** The installed API's version — what the worker must agree with at runtime. */
export function installedPdfjsVersion() {
  return require("pdfjs-dist/package.json").version;
}

async function readOrNull(filePath) {
  try {
    return await readFile(filePath);
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
}

/**
 * Stage the installed worker and its support files into `public/`, skipping each write
 * when the staged bytes already match. Idempotent so `prebuild` and
 * `postinstall` can both run it without churning mtimes on every build.
 */
export async function stagePdfWorker(root = process.cwd()) {
  let changed = false;
  for (const asset of pdfAssets()) {
    const target = path.join(root, asset.publicPath);
    const wanted = await asset.read();
    const current = await readOrNull(target);
    if (current?.equals(wanted)) continue;
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(target, wanted);
    changed = true;
  }
  return {
    source: resolvePdfWorkerSource(),
    target: path.join(root, PDF_WORKER_PUBLIC_PATH),
    changed,
    version: installedPdfjsVersion(),
  };
}

/**
 * Throw unless `root` holds files byte-identical to the installed package.
 *
 * Callers are gates, so the message names the repair rather than only the
 * fault — a red build that does not say `pnpm exec node
 * scripts/copy-pdf-worker.mjs` just moves the guesswork somewhere else.
 */
export async function verifyStagedPdfWorker(root = process.cwd()) {
  const version = installedPdfjsVersion();
  const repair = "run `node scripts/copy-pdf-worker.mjs` (or reinstall) to restage it";
  let bytes = 0;

  for (const asset of pdfAssets()) {
    const current = await readOrNull(path.join(root, asset.publicPath));
    if (current === null) {
      throw new Error(
        `${asset.publicPath} is missing: the PDF viewers cannot run pdf.js without it; ${repair}`,
      );
    }
    if (!current.equals(await asset.read())) {
      throw new Error(
        `${asset.publicPath} does not match the installed pdfjs-dist ${version}: ` +
          `pdf.js refuses a worker whose version differs from the API; ${repair}`,
      );
    }
    bytes += current.byteLength;
  }
  return {
    source: resolvePdfWorkerSource(),
    target: path.join(root, PDF_WORKER_PUBLIC_PATH),
    version,
    bytes,
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  // `--verify` matches the flag sidecar-runtime-closure.mjs already uses, so a
  // release build can assert the asset without restaging it.
  if (process.argv[2] === "--verify") {
    try {
      const { target, version, bytes } = await verifyStagedPdfWorker();
      console.log(`[copy-pdf-worker] verified pdfjs-dist ${version}: ${target} (${bytes} bytes)`);
    } catch (error) {
      console.error(`[copy-pdf-worker] ${error.message}`);
      process.exit(1);
    }
  } else {
    const { source, target, changed, version } = await stagePdfWorker();
    console.log(
      `[copy-pdf-worker] pdfjs-dist ${version}: ${source} -> ${target}${changed ? "" : " (already current)"}`,
    );
  }
}
