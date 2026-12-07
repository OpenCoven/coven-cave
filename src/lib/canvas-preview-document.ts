/** Insert preview setup after the leading doctype while preserving the document bytes. */
export function insertCanvasPreviewPreamble(html: string, preamble: string): string {
  const source = typeof html === "string" ? html : "";
  if (!preamble) return source;
  const offset = leadingDoctypeEnd(source) ?? 0;
  return `${source.slice(0, offset)}${preamble}${source.slice(offset)}`;
}

function leadingDoctypeEnd(source: string): number | null {
  let offset = 0;

  while (offset < source.length) {
    while (offset < source.length && source[offset].trim() === "") offset += 1;
    if (!source.startsWith("<!--", offset)) break;

    const commentEnd = source.indexOf("-->", offset + 4);
    if (commentEnd === -1) return null;
    offset = commentEnd + 3;
  }

  if (source.slice(offset, offset + 9).toLowerCase() !== "<!doctype") return null;
  const doctypeEnd = source.indexOf(">", offset + 9);
  return doctypeEnd === -1 ? null : doctypeEnd + 1;
}
