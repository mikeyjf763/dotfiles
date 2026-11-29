const BOUNDARIES = "/\\_- .";

function scorePath(path, query) {
  const text = path.toLowerCase();
  let queryAt = 0;
  let previous = -2;
  let first = 0;
  let score = 0;

  for (let i = 0; i < query.length; i++) {
    const at = text.indexOf(query[i], queryAt);
    if (at === -1) return null;
    if (i === 0) first = at;

    score += at === 0 || BOUNDARIES.includes(text[at - 1]) ? 5 : 1;
    if (at === previous + 1) score += 8;
    else if (previous >= 0) score -= Math.min(at - previous - 1, 8) * 0.5;

    previous = at;
    queryAt = at + 1;
  }

  return score - first * 0.2 - text.length * 0.001;
}

export function rankFiles(paths, query, limit = 200) {
  const needle = String(query ?? "").trim().toLowerCase();
  if (!needle) return { results: [], limited: false };

  const matches = [];
  for (const path of paths) {
    const score = scorePath(path, needle);
    if (score !== null) matches.push({ path, score });
  }
  matches.sort((a, b) => b.score - a.score || a.path.localeCompare(b.path));

  return {
    results: matches.slice(0, limit).map(match => match.path),
    limited: matches.length > limit,
  };
}
export function moveSelection(index, count, direction) {
  if (count < 1) return -1;
  const current = Math.max(0, Math.min(Number.isInteger(index) ? index : 0, count - 1));
  if (direction === "down") return Math.min(current + 1, count - 1);
  if (direction === "up") return Math.max(current - 1, 0);
  return current;
}

export function selectedPath(paths, index) {
  return Number.isInteger(index) && index >= 0 && index < paths.length ? paths[index] : null;
}
export function searchKey(key, paths, index) {
  if (key === "up" || key === "down") {
    return { handled: true, index: moveSelection(index, paths.length, key), path: null };
  }
  if (key === "enter") {
    const selected = moveSelection(index, paths.length, "stay");
    return { handled: true, index: selected, path: selectedPath(paths, selected) };
  }
  return { handled: false, index, path: null };
}
