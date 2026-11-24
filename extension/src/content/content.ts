import { analyze } from "../core/analyzer";
import { RESULT_CSS, renderResult } from "../ui/render";
import { AI_CSS } from "../ui/aiRender";
import { extensionConnected, mountAiSection } from "../ui/aiSection";
import { readOpenEmails, type OpenEmail } from "./readers";

/**
 * Content script for Gmail and Outlook on the web. Both are single-page apps, so instead of
 * running once, we watch the page and score each email as it's opened.
 */

const HOST_ATTR = "data-phishguard";

const PANEL_CSS = `
:host { all: initial; display: block; margin: 0 0 12px; max-width: 760px; }
${RESULT_CSS}
${AI_CSS}
.pg-close { position: absolute; top: 8px; right: 10px; border: 0; background: none; color: inherit;
  font-size: 16px; cursor: pointer; opacity: .6; } .pg-close:hover { opacity: 1; }
.pg-wrap { position: relative; }
`;

/** Changes when the email shown in a body element changes (Outlook reuses the same element). */
const fingerprint = ({ email }: OpenEmail) =>
  `${email.fromAddress}|${email.subject}|${email.textBody.length}|${email.links.length}`;

function showPanel(open: OpenEmail) {
  const fp = fingerprint(open);
  const prev = open.body.previousElementSibling;
  const existing = prev?.hasAttribute(HOST_ATTR) ? (prev as HTMLElement) : null;
  if (existing?.getAttribute(HOST_ATTR) === fp) return; // already showing this email
  if (!open.email.textBody && open.email.links.length === 0) return; // body not loaded yet

  const result = analyze(open.email);
  const host = existing ?? document.createElement("div");
  host.setAttribute(HOST_ATTR, fp);
  const shadow = host.shadowRoot ?? host.attachShadow({ mode: "open" });

  const style = document.createElement("style");
  style.textContent = PANEL_CSS;
  const wrap = document.createElement("div");
  wrap.className = "pg-wrap";

  const note = result.limited
    ? "Webmail hides sender authentication (SPF/DKIM/DMARC), so those checks were skipped."
    : undefined;
  const close = document.createElement("button");
  close.className = "pg-close";
  close.title = "Hide PhishGuard for this email";
  close.setAttribute("aria-label", close.title);
  close.textContent = "×";
  close.addEventListener("click", () => (host.style.display = "none"));

  const card = renderResult(result, { collapsed: result.score >= 80, note });
  const ai = document.createElement("div");
  card.append(ai);
  wrap.append(card, close);
  shadow.replaceChildren(style, wrap);
  void mountAiSection(ai, open.email, result, fp);

  if (!existing) open.body.parentElement?.insertBefore(host, open.body);
}

function scan() {
  // PhishGuard was reloaded/updated since this page loaded: this copy is cut off, so stop quietly.
  // The new version starts working when the page is refreshed.
  if (!extensionConnected()) return observer.disconnect();
  try {
    for (const open of readOpenEmails()) showPanel(open);
  } catch (e) {
    console.warn("[PhishGuard] scan failed", e);
  }
}

let timer: number | undefined;
const scheduleScan = () => {
  clearTimeout(timer);
  timer = window.setTimeout(scan, 400);
};

const observer = new MutationObserver((mutations) => {
  // Ignore changes we caused ourselves.
  if (mutations.every((m) => (m.target as Element).closest?.(`[${HOST_ATTR}]`))) return;
  scheduleScan();
});
observer.observe(document.body, { childList: true, subtree: true });

scheduleScan();
