import PostalMime from "postal-mime";
import type { EmailData, LinkInfo } from "./models";
import { emptyEmail } from "./models";

const ANCHOR = /<a\b[^>]*?href\s*=\s*["']?([^"'\s>]+)["']?[^>]*>([\s\S]*?)<\/a>/gi;
const BARE_URL = /\b(?:https?:\/\/|www\.)[^\s<>"')\]]+/gi;
const TAG = /<[^>]+>/g;
const HEADER_LINE = /^[A-Za-z][A-Za-z0-9-]*:\s/;

/** Parses a raw .eml file (string or bytes) into EmailData. */
export async function parseEml(raw: string | ArrayBuffer): Promise<EmailData> {
  const msg = await PostalMime.parse(raw);
  const from = msg.from && "address" in msg.from ? msg.from : undefined;
  const replyTo = msg.replyTo?.find((a) => a.address)?.address;

  const authenticationResults = msg.headers
    .filter((h) => h.key === "authentication-results" || h.key === "received-spf")
    .map((h) => `${h.key}: ${h.value}`);

  const html = msg.html || undefined;
  const text = msg.text?.trim() ? msg.text : html ? htmlToText(html) : "";

  return emptyEmail({
    fromName: from?.name || undefined,
    fromAddress: from?.address || undefined,
    replyToAddress: replyTo,
    returnPath: msg.returnPath?.replace(/[<>\s]/g, "") || undefined,
    subject: msg.subject ?? "",
    textBody: text,
    htmlBody: html,
    links: extractLinks(text, html),
    attachmentNames: msg.attachments.map((a) => a.filename).filter((n): n is string => !!n),
    authenticationResults,
  });
}

/**
 * Accepts pasted text. If it starts with headers (From:, Subject: ...) they are parsed;
 * otherwise the whole text is treated as the body.
 */
export async function parseText(text: string): Promise<EmailData> {
  const trimmed = text.trimStart();
  if (HEADER_LINE.test(trimmed.split("\n", 1)[0])) return parseEml(trimmed);
  return emptyEmail({ hasHeaders: false, textBody: text, links: extractLinks(text) });
}

export function extractLinks(text: string, html?: string): LinkInfo[] {
  const links: LinkInfo[] = [];
  if (html) {
    for (const m of html.matchAll(ANCHOR)) {
      const href = decodeEntities(m[1]);
      if (/^mailto:/i.test(href) || href.startsWith("#")) continue;
      links.push({ href, displayText: decodeEntities(m[2].replace(TAG, "")).trim() });
    }
  }
  const known = new Set(links.map((l) => l.href.toLowerCase()));
  for (const m of text.matchAll(BARE_URL)) {
    const url = m[0].replace(/[.,;:!?]+$/, "");
    if (!known.has(url.toLowerCase())) {
      known.add(url.toLowerCase());
      links.push({ href: url });
    }
  }
  return links;
}

export function htmlToText(html: string): string {
  return decodeEntities(
    html
      .replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, " ")
      .replace(/<(br|\/p|\/div|\/tr|\/h\d|\/li)\b[^>]*>/gi, "\n")
      .replace(TAG, " "),
  )
    .replace(/[ \t]+/g, " ")
    .trim();
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };

export function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, code: string) => {
    if (code[0] === "#") {
      const n = code[1].toLowerCase() === "x" ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
      return Number.isFinite(n) ? String.fromCodePoint(n) : whole;
    }
    return ENTITIES[code.toLowerCase()] ?? whole;
  });
}
