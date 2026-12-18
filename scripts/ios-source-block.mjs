/** Extract the source block whose opening brace is in or after the marker. */
export function blockAfter(src, marker) {
  const start = src.indexOf(marker);
  if (start < 0) return null;
  const markerBrace = marker.lastIndexOf("{");
  const openingBrace = markerBrace >= 0
    ? start + markerBrace
    : src.indexOf("{", start + marker.length);
  if (openingBrace < 0) return null;
  let depth = 0;
  for (let i = openingBrace; i < src.length; i += 1) {
    if (src[i] === "{") depth += 1;
    else if (src[i] === "}") {
      depth -= 1;
      if (depth === 0) return src.slice(start, i + 1);
    }
  }
  return null;
}
