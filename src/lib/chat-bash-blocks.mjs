import { tokenize } from '@create-markdown/core';

// The renderer normalizes CRLF and accepts an unterminated fence at EOF. Match
// its block order, but take reviewed bytes directly from the original source.
export function bashBlockSources(markdown) {
  const starts = [0];
  for (let offset = markdown.indexOf('\n'); offset !== -1; offset = markdown.indexOf('\n', offset + 1)) {
    starts.push(offset + 1);
  }
  const sources = [];
  let opening;
  for (const token of tokenize(markdown)) {
    if (token.type === 'code_fence_start') {
      opening = token;
      sources.push(null);
    } else if (token.type === 'code_fence_end' && opening) {
      const open = /^ {0,3}(`{3,}|~{3,})bash[\t ]*$/i.exec(opening.raw);
      const close = /^ {0,3}(`{3,}|~{3,})[\t ]*$/.exec(token.raw);
      if (open && close && close[1].startsWith(open[1])) {
        const script = markdown.slice(starts[opening.line], starts[token.line - 1]);
        if (script.trim() && !script.includes('\0')) sources[sources.length - 1] = script;
      }
      opening = undefined;
    }
  }
  return sources;
}
