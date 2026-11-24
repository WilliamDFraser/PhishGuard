import type { EmailData, LinkInfo } from "../core/models";
import { emptyEmail } from "../core/models";

/**
 * Reads open emails out of the Gmail / Outlook web pages.
 *
 * These selectors depend on each site's page structure, which the sites change from time to time.
 * If PhishGuard stops appearing, this is the file to update: open the email, right-click > Inspect,
 * and find the new element for the sender, subject, body and attachment names.
 */

export interface OpenEmail {
  /** The message body element. The score panel is inserted just above it. */
  body: HTMLElement;
  email: EmailData;
}

const EMAIL_RE = /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/;

const textOf = (el: Element | null | undefined) =>
  ((el as HTMLElement | null)?.innerText || el?.textContent || "").trim();

function linksIn(body: Element): LinkInfo[] {
  return [...body.querySelectorAll<HTMLAnchorElement>("a[href]")]
    .map((a) => ({ href: a.getAttribute("href") ?? "", displayText: textOf(a) }))
    .filter((l) => /^https?:|^www\./i.test(l.href));
}

function attachmentNames(nodes: Iterable<Element>): string[] {
  const names = [...nodes]
    .map((n) => n.getAttribute("title") || textOf(n))
    .map((n) => n.split("\n")[0].trim())
    .filter((n) => /\.[a-z0-9]{1,5}$/i.test(n));
  return [...new Set(names)];
}

// ---------------------------------------------------------------- Gmail (mail.google.com)

/** The subject heading (h2.hP) of the conversation this message belongs to: the nearest one above it. */
function gmailSubject(msg: Element): string {
  for (let el = msg.parentElement; el; el = el.parentElement) {
    const heading = el.querySelector("h2.hP");
    if (heading) return textOf(heading);
  }
  return "";
}

export function readGmail(doc: Document = document): OpenEmail[] {
  const out: OpenEmail[] = [];

  // div.adn = one message in a conversation; expanded messages contain the body div.a3s.
  for (const msg of doc.querySelectorAll<HTMLElement>("div.adn")) {
    const body = msg.querySelector<HTMLElement>("div.a3s");
    if (!body) continue;
    const subject = gmailSubject(msg);

    const sender = msg.querySelector("span.gD[email]");
    out.push({
      body,
      email: emptyEmail({
        // Gmail doesn't show raw headers in the page, so authentication checks can't run here.
        hasHeaders: !!sender,
        fromAddress: sender?.getAttribute("email") ?? undefined,
        fromName: sender?.getAttribute("name") || textOf(sender) || undefined,
        subject,
        textBody: textOf(body),
        links: linksIn(body),
        attachmentNames: attachmentNames(msg.querySelectorAll("span.aV3, div.aQH [download_url], div.aZo [aria-label]")),
      }),
    });
  }
  return out;
}

// ---------------------------------------------------------------- Outlook (outlook.live.com / office.com)

function parseSender(raw: string): { name?: string; address?: string } {
  const address = raw.match(EMAIL_RE)?.[0];
  if (!address) return {};
  const name = raw.replace(address, "").replace(/[<>"]/g, "").trim();
  return { address, name: name || undefined };
}

/** Finds the sender shown above the body: the nearest element outside the body that mentions an address. */
function findOutlookSender(body: HTMLElement): { name?: string; address?: string } {
  let scope: HTMLElement | null = body.parentElement;
  for (let depth = 0; scope && depth < 8; depth++, scope = scope.parentElement) {
    const candidates = scope.querySelectorAll<HTMLElement>("[title*='@'], [aria-label*='@'], span, button");
    for (const c of candidates) {
      if (body.contains(c)) continue;
      const label = c.getAttribute("title") || c.getAttribute("aria-label") || "";
      const text = textOf(c);
      const raw = EMAIL_RE.test(label) ? `${text.includes("@") ? "" : text} ${label}` : EMAIL_RE.test(text) && text.length < 120 ? text : "";
      if (raw) return parseSender(raw);
    }
  }
  return {};
}

export function readOutlook(doc: Document = document): OpenEmail[] {
  const out: OpenEmail[] = [];
  const bodies = doc.querySelectorAll<HTMLElement>("div[aria-label='Message body'], div[aria-label='Corps du message']");

  for (const body of bodies) {
    const pane = body.closest<HTMLElement>("[role='main'], [role='region'], [role='document']")?.parentElement ?? doc.body;
    const sender = findOutlookSender(body);
    const subject =
      textOf(pane.querySelector("[role='heading'][aria-level='2']")) ||
      textOf(doc.querySelector("[role='main'] [role='heading']"));

    out.push({
      body,
      email: emptyEmail({
        hasHeaders: !!sender.address,
        fromAddress: sender.address,
        fromName: sender.name,
        subject,
        textBody: textOf(body),
        links: linksIn(body),
        attachmentNames: attachmentNames(
          pane.querySelectorAll("[role='listbox'] [title], [aria-label*='ttachment'] [title], [aria-label*='ièce jointe'] [title]"),
        ),
      }),
    });
  }
  return out;
}

export function readOpenEmails(doc: Document = document): OpenEmail[] {
  const host = doc.location?.hostname ?? "";
  if (host === "mail.google.com") return readGmail(doc);
  if (host.startsWith("outlook.")) return readOutlook(doc);
  return [...readGmail(doc), ...readOutlook(doc)]; // local test pages (dev/mock-inbox.html)
}
