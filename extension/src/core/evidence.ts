import type { Evidence, Snippet } from "./models";

/** Most examples kept per kind, so one very bad email doesn't produce hundreds of rows. */
export const MAX_EVIDENCE_PER_KIND = 20;

/** The text around source[index, index+length), trimmed to whole words and with whitespace collapsed. */
export function snippetAt(source: string, index: number, length: number, radius = 45): Snippet {
  const clean = (s: string) => s.replace(/\s+/g, " ");
  let start = Math.max(0, index - radius);
  let end = Math.min(source.length, index + length + radius);
  // Don't cut words in half.
  if (start > 0) start = source.indexOf(" ", start) + 1 || start;
  if (end < source.length) end = source.lastIndexOf(" ", end) > index + length ? source.lastIndexOf(" ", end) : end;

  return {
    before: (start > 0 ? "…" : "") + clean(source.slice(start, index)).trimStart(),
    match: clean(source.slice(index, index + length)),
    after: clean(source.slice(index + length, end)).trimEnd() + (end < source.length ? "…" : ""),
  };
}

/** Every match of a regex in the text, as evidence with surrounding context. */
export function evidenceForMatches(
  source: string, pattern: RegExp, kind: string | undefined, label: (match: RegExpMatchArray) => string,
): Evidence[] {
  const flags = pattern.flags.includes("g") ? pattern.flags : pattern.flags + "g";
  const out: Evidence[] = [];
  for (const m of source.matchAll(new RegExp(pattern.source, flags))) {
    out.push({ kind, text: label(m), context: snippetAt(source, m.index!, m[0].length) });
    if (out.length >= MAX_EVIDENCE_PER_KIND) break;
  }
  return out;
}

/** Turns a plain phrase into a regex that tolerates line breaks and curly apostrophes. */
export function phrasePattern(phrase: string): RegExp {
  const escaped = phrase
    .replace(/[.*+?^${}()|[\]\\/]/g, "\\$&")
    .replace(/'/g, "['’]")
    .replace(/ /g, "\\s+");
  return new RegExp(`\\b${escaped}\\b`, "i");
}
