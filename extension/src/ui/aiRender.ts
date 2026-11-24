import type { AiResponse, AiSeverity, AiStatus } from "../ai/types";
import { levelFor } from "./render";
import { verdictFor } from "../core/analyzer";

/**
 * The "AI second opinion" section shown under the rule-based score card, in both the popup and the
 * in-page panel. Like the main card, everything is built with textContent because the AI quotes email text.
 */

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className?: string, text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (className) e.className = className;
  if (text !== undefined) e.textContent = text;
  return e;
}

function button(label: string, className: string, onClick: () => void): HTMLButtonElement {
  const b = el("button", className, label);
  b.type = "button";
  b.addEventListener("click", onClick);
  return b;
}

export interface AiHandlers {
  run: () => void;
  openSettings: () => void;
}

/** Before asking: either an "Ask AI" button, or a pointer to the settings page. */
export function renderAiPrompt(status: AiStatus, h: AiHandlers): HTMLElement {
  const box = el("div", "pg-ai pg-ai-prompt");
  if (!status.enabled) {
    box.append(el("span", "pg-ai-muted", "Want a second opinion from AI? "), button("Set up AI analysis", "pg-ai-link", h.openSettings));
    return box;
  }
  if (!status.ready) {
    const why =
      status.provider === "phishguard" ? "You're out of PhishGuard AI checks. "
      : status.provider === "claude" ? "AI second opinion needs your Anthropic API key. "
      : status.provider === "gemini" ? "AI second opinion needs your free Gemini API key. "
      : status.chromeAvailability === "downloadable" || status.chromeAvailability === "downloading"
        ? "Chrome's built-in AI needs a one-time download. "
        : "Chrome's built-in AI isn't available on this computer. ";
    box.append(el("span", "pg-ai-muted", why),
      button(status.provider === "phishguard" ? "Buy more checks" : "Open AI settings", "pg-ai-link", h.openSettings));
    return box;
  }
  const row = el("div", "pg-ai-row");
  const settings = button("AI settings", "pg-ai-btn-secondary", h.openSettings);
  settings.title = "Change which AI is used, keys, and automatic checks";
  row.append(button("Ask AI for a second opinion", "pg-ai-btn", h.run), settings);
  box.append(
    row,
    el("div", "pg-ai-muted pg-ai-small", {
      chrome: "Uses Chrome's built-in AI on your computer. Nothing is sent anywhere.",
      gemini: "Sends this email to Google Gemini for review.",
      claude: "Sends this email to Anthropic's Claude for review.",
      phishguard: "Sends this email to PhishGuard AI (Claude) for review; it isn't stored. Uses 1 check" +
        (status.credits !== undefined ? ` (${status.credits} left).` : "."),
    }[status.provider]),
  );
  return box;
}

export function renderAiLoading(): HTMLElement {
  const box = el("div", "pg-ai pg-ai-loading");
  box.setAttribute("role", "status");
  box.append(el("span", "pg-ai-spinner"), el("span", "", "Asking the AI for a second opinion… this can take up to a minute."));
  return box;
}

const SEVERITY_LABEL: Record<AiSeverity, string> = {
  high: "Major red flag", medium: "Red flag", low: "Minor concern", reassuring: "Reassuring",
};

export function renderAiResult(resp: AiResponse, h: AiHandlers): HTMLElement {
  if (!resp.ok) {
    const box = el("div", "pg-ai pg-ai-error");
    box.setAttribute("role", "alert");
    box.append(el("div", "", resp.message));
    // Settings is always offered (switching AI often fixes it); retry only where retrying can help.
    const canRetry = !["auth", "not-set-up", "unsupported", "too-long", "refusal", "no-credits"].includes(resp.code);
    box.append(aiActions(h, canRetry ? "Try again" : undefined));
    return box;
  }

  const { analysis } = resp;
  const level = levelFor(analysis.score);
  const box = el("div", `pg-ai pg-ai-result pg-${level}`);

  const header = el("div", "pg-ai-header");
  const score = el("div", "pg-ai-score");
  score.append(el("span", "pg-ai-score-num", String(analysis.score)), el("span", "pg-score-max", "/100"));
  const titles = el("div");
  titles.append(el("div", "pg-brand", "AI second opinion"), el("div", "pg-ai-verdict", verdictFor(analysis.score)));
  header.append(score, titles);
  box.append(header, el("p", "pg-ai-summary", analysis.summary));

  if (analysis.reasons.length) {
    const list = el("ul", "pg-ai-reasons");
    for (const r of analysis.reasons) {
      const li = el("li", `pg-ai-reason pg-sev-${r.severity}`);
      const top = el("div", "pg-ai-reason-top");
      top.append(el("span", "pg-ai-sev", SEVERITY_LABEL[r.severity]), el("span", "pg-title", r.title));
      li.append(top, el("div", "pg-detail", r.explanation));
      if (r.quote) li.append(el("blockquote", "pg-ai-quote", r.quote));
      list.append(li);
    }
    box.append(list);
  }

  if (analysis.advice) {
    const advice = el("div", "pg-ai-advice");
    advice.append(el("strong", "", "What to do: "), analysis.advice);
    box.append(advice);
  }

  const foot = el("div", "pg-ai-muted pg-ai-small",
    `Analyzed by ${resp.model}. AI can make mistakes. Use it alongside the rule-based score, not instead of it.` +
      (resp.truncated ? " This email was very long, so the AI only saw the first part." : "") +
      (resp.note ? ` ${resp.note}` : ""));
  box.append(foot, aiActions(h, "Ask again"));
  return box;
}

/** Row of links shown after the AI has answered (or failed): change settings, and optionally re-run. */
function aiActions(h: AiHandlers, rerunLabel?: string): HTMLElement {
  const row = el("div", "pg-ai-actions");
  row.append(button("Change AI settings", "pg-ai-link", h.openSettings));
  if (rerunLabel) row.append(el("span", "pg-ai-sep", "·"), button(rerunLabel, "pg-ai-link", h.run));
  return row;
}

export const AI_CSS = `
.pg-ai { margin-top: 10px; padding-top: 10px; border-top: 1px dashed var(--pg-border); }
.pg-ai-muted { color: var(--pg-muted); }
.pg-ai-small { font-size: 12px; margin-top: 4px; }
.pg-ai-btn { font: inherit; font-weight: 600; cursor: pointer; border-radius: 8px; padding: 6px 12px;
  border: 1px solid var(--pg-link); background: var(--pg-link); color: var(--pg-bg); }
.pg-ai-btn:hover { filter: brightness(1.08); }
.pg-ai-row { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; }
.pg-ai-btn-secondary { font: inherit; font-weight: 600; cursor: pointer; border-radius: 8px; padding: 6px 12px;
  border: 1px solid var(--pg-border); background: transparent; color: var(--pg-fg); }
.pg-ai-btn-secondary:hover { background: var(--pg-soft); }
.pg-ai-btn-secondary:focus-visible { outline: 2px solid var(--pg-link); outline-offset: 2px; }
.pg-ai-link { font: inherit; font-weight: 600; cursor: pointer; border: 0; background: none; padding: 0; color: var(--pg-link); }
.pg-ai-link:hover { text-decoration: underline; }
.pg-ai-btn:focus-visible, .pg-ai-link:focus-visible { outline: 2px solid var(--pg-link); outline-offset: 2px; }
.pg-ai-loading { display: flex; align-items: center; gap: 8px; color: var(--pg-muted); }
.pg-ai-spinner { width: 14px; height: 14px; border-radius: 50%; border: 2px solid var(--pg-border); border-top-color: var(--pg-link);
  animation: pg-spin .8s linear infinite; flex: none; }
@keyframes pg-spin { to { transform: rotate(360deg); } }
@media (prefers-reduced-motion: reduce) { .pg-ai-spinner { animation-duration: 3s; } }
.pg-ai-error { color: var(--pg-fg); }
.pg-ai-actions { margin-top: 6px; display: flex; gap: 8px; align-items: baseline; flex-wrap: wrap; }
.pg-ai-sep { color: var(--pg-muted); }
.pg-ai-header { display: flex; align-items: center; gap: 12px; }
.pg-ai-score { color: var(--pg-accent); font-weight: 700; white-space: nowrap; }
.pg-ai-score-num { font-size: 24px; line-height: 1; }
.pg-ai-verdict { font-weight: 650; color: var(--pg-accent); }
.pg-ai-summary { margin: 8px 0; }
.pg-ai-reasons { list-style: none; margin: 0; padding: 0; display: grid; gap: 6px; }
.pg-ai-reason { background: var(--pg-soft); border-radius: 6px; padding: 8px 10px; }
.pg-ai-reason-top { display: flex; gap: 8px; align-items: baseline; flex-wrap: wrap; }
.pg-ai-sev { font-size: 11px; font-weight: 700; border-radius: 10px; padding: 0 7px; border: 1px solid currentColor; white-space: nowrap; }
.pg-sev-high .pg-ai-sev { color: #cf222e; } .pg-sev-medium .pg-ai-sev { color: #d1590f; }
.pg-sev-low .pg-ai-sev { color: #9a6700; } .pg-sev-reassuring .pg-ai-sev { color: #1a7f37; }
@media (prefers-color-scheme: dark) {
  .pg-sev-high .pg-ai-sev { color: #f85149; } .pg-sev-medium .pg-ai-sev { color: #f0883e; }
  .pg-sev-low .pg-ai-sev { color: #d29922; } .pg-sev-reassuring .pg-ai-sev { color: #3fb950; }
}
.pg-ai-quote { margin: 6px 0 0; padding: 2px 0 2px 10px; border-left: 3px solid var(--pg-border); color: var(--pg-muted);
  font-style: italic; overflow-wrap: anywhere; }
.pg-ai-advice { margin-top: 8px; padding: 8px 10px; border-radius: 6px; border: 1px solid var(--pg-border); }
`;
