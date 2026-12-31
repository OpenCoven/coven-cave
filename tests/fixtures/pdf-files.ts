import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

// Small real PDFs, written by hand. pdf.js parses what it is given, so a stub
// body would only prove that a broken file fails.

/** Objects 1..n in, a file with a correct cross-reference table out. */
function assemble(objects: Buffer[], trailer = ""): Buffer {
  const parts: Buffer[] = [Buffer.from("%PDF-1.4\n")];
  const offsets: number[] = [];
  let at = parts[0].length;
  objects.forEach((body, index) => {
    offsets.push(at);
    const part = Buffer.concat([Buffer.from(`${index + 1} 0 obj\n`), body, Buffer.from("\nendobj\n")]);
    parts.push(part);
    at += part.length;
  });
  const rows = offsets.map((offset) => `${String(offset).padStart(10, "0")} 00000 n \n`).join("");
  parts.push(Buffer.from(
    `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${rows}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R ${trailer} >>\nstartxref\n${at}\n%%EOF\n`,
  ));
  return Buffer.concat(parts);
}

function stream(body: Buffer, entries = ""): Buffer {
  return Buffer.concat([Buffer.from(`<< /Length ${body.length} ${entries} >>\nstream\n`), body, Buffer.from("\nendstream")]);
}

const text = (value: string) => Buffer.from(value);

/** One page per entry; each shows its words as real, selectable text. */
export function textPdf(pages: string[], trailer = "", extra: Buffer[] = [], turn = 0): Buffer {
  const kids = pages.map((_, index) => `${4 + index * 2} 0 R`).join(" ");
  return assemble([
    text("<< /Type /Catalog /Pages 2 0 R >>"),
    text(`<< /Type /Pages /Kids [${kids}] /Count ${pages.length} >>`),
    text("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>"),
    ...pages.flatMap((words, index) => [
      text(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Rotate ${turn} /Resources << /Font << /F1 3 0 R >> >> /Contents ${5 + index * 2} 0 R >>`),
      stream(text(`BT /F1 28 Tf 72 690 Td (${words}) Tj ET`)),
    ]),
    ...extra,
  ], trailer);
}

/** A page that is only a scanned picture, packed the way scanners pack it. */
export function scannedPdf(): Buffer {
  const scan = readFileSync(fileURLToPath(new URL("./scanned-page.g4", import.meta.url)));
  return assemble([
    text("<< /Type /Catalog /Pages 2 0 R >>"),
    text("<< /Type /Pages /Kids [3 0 R] /Count 1 >>"),
    text("<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /XObject << /Im0 5 0 R >> >> /Contents 4 0 R >>"),
    stream(text("q 612 0 0 792 0 0 cm /Im0 Do Q")),
    stream(scan, "/Type /XObject /Subtype /Image /Width 850 /Height 1100 /ColorSpace /DeviceGray /BitsPerComponent 1 /Filter /CCITTFaxDecode /DecodeParms << /K -1 /BlackIs1 true /Columns 850 /Rows 1100 >>"),
  ]);
}

/** Opens only with a password nobody has: the stored check values are blank. */
export function lockedPdf(): Buffer {
  const id = "00112233445566778899aabbccddeeff";
  return textPdf(
    ["LOCKED"],
    `/Encrypt 6 0 R /ID [<${id}> <${id}>]`,
    [text(`<< /Filter /Standard /V 1 /R 2 /P -4 /O <${"11".repeat(32)}> /U <${"22".repeat(32)}> >>`)],
  );
}

/** Japanese text that names a standard character map and carries no font. */
export function japanesePdf(): Buffer {
  return assemble([
    text("<< /Type /Catalog /Pages 2 0 R >>"),
    text("<< /Type /Pages /Kids [3 0 R] /Count 1 >>"),
    text("<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>"),
    stream(text("BT /F1 48 Tf 72 690 Td <65E5672C8A9E> Tj ET")),
    text("<< /Type /Font /Subtype /Type0 /BaseFont /HeiseiMin-W3 /Encoding /UniJIS-UCS2-H /DescendantFonts [6 0 R] >>"),
    text("<< /Type /Font /Subtype /CIDFontType0 /BaseFont /HeiseiMin-W3 /CIDSystemInfo << /Registry (Adobe) /Ordering (Japan1) /Supplement 2 >> /FontDescriptor 7 0 R /DW 1000 >>"),
    text("<< /Type /FontDescriptor /FontName /HeiseiMin-W3 /Flags 4 /FontBBox [-123 -257 1001 910] /ItalicAngle 0 /Ascent 709 /Descent -241 /CapHeight 709 /StemV 69 >>"),
  ]);
}
