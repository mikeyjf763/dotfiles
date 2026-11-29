// Review anchors refer to source text, never to a rendered row number.
export function anchorAt(text, start, end) {
  return { quote: text.slice(start, end), start,
    before: text.slice(Math.max(0, start - 64), start), after: text.slice(end, end + 64) };
}

export function locateAnchor(text, anchor) {
  const { quote, before, after } = anchor;
  if (!quote) return null;
  const matches = [];
  for (let at = text.indexOf(quote); at !== -1; at = text.indexOf(quote, at + 1)) matches.push(at);
  if (matches.length === 1) return matches[0];
  const contextual = matches.filter(at =>
    (!before || text.slice(Math.max(0, at - before.length), at) === before) &&
    (!after || text.slice(at + quote.length, at + quote.length + after.length) === after));
  return contextual.length === 1 ? contextual[0] : null;
}

// Blank-line passages preserve tables and fenced code (including blank code lines).
// This is only used in review mode; normal Read keeps the original Markdown view.
export function passages(text) {
  const result = [];
  let start = 0, offset = 0, fence = null;
  const flush = end => {
    if (text.slice(start, end).trim()) result.push({ text: text.slice(start, end), start, end });
    start = end;
  };
  for (const line of text.match(/[^\n]*\n|[^\n]+$/g) || []) {
    const marker = line.match(/^ {0,3}(`{3,}|~{3,})/);
    if (marker) {
      if (!fence) fence = marker[1];
      else if (marker[1][0] === fence[0] && marker[1].length >= fence.length &&
        /^ {0,3}(`+|~+)\s*$/.test(line)) fence = null;
    }
    offset += line.length;
    if (!fence && !line.trim()) flush(offset);
  }
  flush(text.length);
  return result;
}
