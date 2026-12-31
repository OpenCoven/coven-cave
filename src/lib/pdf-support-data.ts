// Files pdf.js asks for while it reads a PDF. They are staged into public/ by
// scripts/copy-pdf-worker.mjs.

type Wanted = { kind: string; filename: string };

const DECODERS = "/pdfjs/";
/** Every character map in one file: they are 168 small ones, and the desktop
 *  bundle has a limit on how many files it may hold. */
const CHARACTER_MAPS = "/pdfjs/cmaps.bin";

let maps: Promise<Uint8Array> | null = null;

async function bytes(url: string): Promise<Uint8Array> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Unable to load ${url}`);
  return new Uint8Array(await response.arrayBuffer());
}

/** One named file out of the pack: a length, a JSON index, then the bytes. */
export function readPacked(pack: Uint8Array, name: string): Uint8Array {
  const indexLength = new DataView(pack.buffer, pack.byteOffset).getUint32(0, true);
  const start = 4 + indexLength;
  const index = JSON.parse(new TextDecoder().decode(pack.subarray(4, start))) as Record<string, [number, number]>;
  const found = Object.hasOwn(index, name) ? index[name] : null;
  if (!found) throw new Error(`No character map named ${name}`);
  return pack.slice(start + found[0], start + found[0] + found[1]);
}

/** pdf.js makes one of these for each document. */
export class PdfSupportData {
  async fetch({ kind, filename }: Wanted): Promise<Uint8Array> {
    if (kind === "wasmUrl") return bytes(`${DECODERS}${filename}`);
    if (kind !== "cMapUrl") throw new Error(`Cave does not ship ${kind}`);
    // Kept for the next PDF, but a failed load is asked for again.
    maps ??= bytes(CHARACTER_MAPS).catch((error) => {
      maps = null;
      throw error;
    });
    return readPacked(await maps, filename);
  }
}
