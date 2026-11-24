import type { AnalysisResult, Evidence } from "../core/models";

/**
 * Builds the results card used by both the popup and the in-page Gmail/Outlook panel.
 * Everything is created with textContent (never innerHTML) because finding details
 * contain text taken from the email, which an attacker controls.
 */

export type Level = "safe" | "caution" | "suspicious" | "danger";

export function levelFor(score: number): Level {
  if (score >= 80) return "safe";
  if (score >= 60) return "caution";
  if (score >= 30) return "suspicious";
  return "danger";
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className?: string, text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (className) e.className = className;
  if (text !== undefined) e.textContent = text;
  return e;
}

export interface RenderOptions {
  /** Start with the findings list collapsed (used in the in-page panel). */
  collapsed?: boolean;
  /** Extra note shown under the score, e.g. which checks couldn't run. */
  note?: string;
}

export function renderResult(result: AnalysisResult, opts: RenderOptions = {}): HTMLElement {
  const level = levelFor(result.score);
  const root = el("div", `pg-card pg-${level}`);

  const header = el("div", "pg-header");
  const scoreBox = el("div", "pg-score");
  scoreBox.append(el("span", "pg-score-num", String(result.score)), el("span", "pg-score-max", "/100"));
  const summary = el("div", "pg-summary");
  summary.append(
    el("div", "pg-brand", "PhishGuard"),
    el("div", "pg-verdict", result.verdict),
    el("div", "pg-count",
      result.findings.length === 0 ? "No warning signs found"
        : `${result.findings.length} warning sign${result.findings.length === 1 ? "" : "s"}`),
  );
  header.append(scoreBox, summary);
  root.append(header);

  const bar = el("div", "pg-bar");
  const fill = el("div", "pg-bar-fill");
  fill.style.width = `${result.score}%`;
  bar.append(fill);
  root.append(bar);

  if (opts.note) root.append(el("div", "pg-note", opts.note));

  if (result.findings.length > 0) {
    const details = el("details", "pg-details");
    details.open = !opts.collapsed;
    details.append(el("summary", "pg-toggle", "Why this score?"));

    const list = el("ul", "pg-findings");
    for (const f of result.findings) {
      const li = el("li", "pg-finding");
      const top = el("div", "pg-finding-top");
      top.append(el("span", "pg-penalty", `−${f.penalty}`), el("span", "pg-title", f.title), el("span", "pg-cat", f.category));
      li.append(top, el("div", "pg-detail", f.detail));
      if (f.evidence?.length) li.append(renderEvidence(f.evidence));
      list.append(li);
    }
    details.append(list);

    const table = el("div", "pg-cats");
    for (const c of result.categories) {
      const row = el("div", c.penalty === 0 ? "pg-cat-row pg-ok" : "pg-cat-row");
      row.append(el("span", "", c.category), el("span", "", c.penalty === 0 ? "ok" : `−${c.penalty} / ${c.maxPenalty}`));
      table.append(row);
    }
    details.append(table);
    root.append(details);
  } else {
    root.append(el("div", "pg-note", "Still be careful with unexpected requests for money or passwords."));
  }

  return root;
}

/** "Show details" section listing the exact words/links/headers behind a finding, grouped by kind. */
function renderEvidence(evidence: Evidence[]): HTMLElement {
  const more = el("details", "pg-more");
  more.append(el("summary", "pg-more-toggle", `Show details (${evidence.length})`));

  const groups = new Map<string, Evidence[]>();
  for (const e of evidence) {
    const key = e.kind ?? "";
    groups.set(key, [...(groups.get(key) ?? []), e]);
  }

  for (const [kind, items] of groups) {
    const group = el("div", "pg-ev-group");
    if (kind) group.append(el("div", "pg-ev-kind", groups.size > 1 || items.length > 1 ? `${kind} (${items.length})` : kind));
    const ul = el("ul", "pg-ev-list");
    for (const item of items) {
      const li = el("li", "pg-ev");
      li.append(el("div", "pg-ev-text", item.text));
      if (item.context) {
        const quote = el("div", "pg-ev-context");
        quote.append(item.context.before, el("mark", "pg-ev-mark", item.context.match), item.context.after);
        li.append(quote);
      }
      ul.append(li);
    }
    group.append(ul);
    more.append(group);
  }
  return more;
}

/** Styles for the results card. Injected into a shadow root in-page, or a <style> tag in the popup. */
export const RESULT_CSS = `
.pg-card {
  --pg-bg: #ffffff; --pg-fg: #1f2328; --pg-muted: #59636e; --pg-border: #d1d9e0; --pg-soft: #f6f8fa;
  --pg-accent: #1a7f37; --pg-link: #0969da; --pg-mark: #fff1a8;
  font: 13px/1.45 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
  color: var(--pg-fg); background: var(--pg-bg);
  border: 1px solid var(--pg-border); border-left: 5px solid var(--pg-accent);
  border-radius: 10px; padding: 12px 14px; box-sizing: border-box;
}
@media (prefers-color-scheme: dark) {
  .pg-card { --pg-bg: #161b22; --pg-fg: #e6edf3; --pg-muted: #9198a1; --pg-border: #3d444d; --pg-soft: #21262d; --pg-link: #4493f8; --pg-mark: #5c4b00; }
}
.pg-safe { --pg-accent: #1a7f37; }
.pg-caution { --pg-accent: #bf8700; }
.pg-suspicious { --pg-accent: #d1590f; }
.pg-danger { --pg-accent: #cf222e; }
@media (prefers-color-scheme: dark) {
  .pg-safe { --pg-accent: #3fb950; } .pg-caution { --pg-accent: #d29922; }
  .pg-suspicious { --pg-accent: #f0883e; } .pg-danger { --pg-accent: #f85149; }
}
.pg-header { display: flex; align-items: center; gap: 14px; }
.pg-score { color: var(--pg-accent); font-weight: 700; white-space: nowrap; }
.pg-score-num { font-size: 32px; line-height: 1; }
.pg-score-max { font-size: 13px; color: var(--pg-muted); margin-left: 2px; }
.pg-brand { font-size: 11px; text-transform: uppercase; letter-spacing: .06em; color: var(--pg-muted); }
.pg-verdict { font-size: 15px; font-weight: 650; color: var(--pg-accent); }
.pg-count { color: var(--pg-muted); }
.pg-bar { height: 6px; background: var(--pg-soft); border-radius: 3px; margin: 10px 0 4px; overflow: hidden; }
.pg-bar-fill { height: 100%; background: var(--pg-accent); border-radius: 3px; }
.pg-note { color: var(--pg-muted); font-size: 12px; margin-top: 6px; }
.pg-details { margin-top: 6px; }
.pg-toggle { cursor: pointer; font-weight: 600; color: var(--pg-fg); padding: 4px 0; user-select: none; }
.pg-findings { list-style: none; margin: 6px 0 0; padding: 0; display: grid; gap: 6px; }
.pg-finding { background: var(--pg-soft); border-radius: 6px; padding: 8px 10px; }
.pg-finding-top { display: flex; gap: 8px; align-items: baseline; flex-wrap: wrap; }
.pg-penalty { font-weight: 700; color: var(--pg-accent); min-width: 2.4em; font-variant-numeric: tabular-nums; }
.pg-title { font-weight: 600; flex: 1; }
.pg-cat { font-size: 11px; color: var(--pg-muted); border: 1px solid var(--pg-border); border-radius: 10px; padding: 0 7px; }
.pg-detail { color: var(--pg-muted); margin-top: 2px; overflow-wrap: anywhere; }
.pg-more { margin-top: 6px; }
.pg-more-toggle { cursor: pointer; font-size: 12px; font-weight: 600; color: var(--pg-link); user-select: none; width: fit-content; }
.pg-more-toggle:hover { text-decoration: underline; }
.pg-more[open] .pg-more-toggle { margin-bottom: 6px; }
.pg-ev-group { margin: 6px 0 0 2px; padding-left: 10px; border-left: 2px solid var(--pg-border); }
.pg-ev-kind { font-size: 11px; font-weight: 600; text-transform: uppercase; letter-spacing: .04em; color: var(--pg-muted); margin-bottom: 4px; }
.pg-ev-list { list-style: none; margin: 0; padding: 0; display: grid; gap: 6px; }
.pg-ev-text { font-weight: 600; overflow-wrap: anywhere; }
.pg-ev-context { color: var(--pg-muted); font-size: 12px; overflow-wrap: anywhere; }
.pg-ev-mark { background: var(--pg-mark); color: var(--pg-fg); border-radius: 3px; padding: 0 2px; }
.pg-cats { margin-top: 10px; border-top: 1px solid var(--pg-border); padding-top: 8px; display: grid; gap: 2px; }
.pg-cat-row { display: flex; justify-content: space-between; font-variant-numeric: tabular-nums; }
.pg-ok { color: var(--pg-muted); }
`;
