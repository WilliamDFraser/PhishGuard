import type { Analyzer, EmailData, Evidence, Finding } from "../models";
import {
  URL_SHORTENERS, SUSPICIOUS_TLDS, findBrandInSubdomain, findImitatedBrand, isIpAddress, registrableDomain, tld,
} from "../domainUtils";

/** Checks every link for tricks used to send people to fake login pages. */
export const linkAnalyzer: Analyzer = {
  category: "Links",
  maxPenalty: 50,

  analyze(email: EmailData): Finding[] {
    const out: Finding[] = [];
    const byKey = new Map<string, Finding>(); // report each (rule, host) pair once, listing every link involved
    let linkEvidence: Evidence[] = [];
    const add = (key: string, title: string, detail: string, penalty: number) => {
      const existing = byKey.get(key);
      if (existing) {
        for (const e of linkEvidence)
          if (!existing.evidence!.some((x) => x.text === e.text && x.kind === e.kind)) existing.evidence!.push(e);
        return;
      }
      const finding: Finding = { category: "Links", title, detail, penalty, evidence: [...linkEvidence] };
      byKey.set(key, finding);
      out.push(finding);
    };

    for (const link of email.links) {
      const url = parseUrl(unwrapRedirect(link.href));
      if (!url) continue;
      linkEvidence = [
        { kind: "Real destination", text: url.href },
        ...(link.displayText && link.displayText !== link.href ? [{ kind: "Text shown in the email", text: link.displayText }] : []),
        ...(unwrapRedirect(link.href) !== link.href ? [{ kind: "Wrapped by", text: link.href }] : []),
      ];
      const host = url.hostname.toLowerCase();
      const shown = shorten(url.href);

      if (isIpAddress(host))
        add(`ip:${host}`, "Link points to a raw IP address",
          `${shown} uses a number instead of a website name. Real companies don't do this.`, 25);

      if (host.includes("xn--"))
        add(`puny:${host}`, "Disguised international domain",
          `${host} uses special characters that can look identical to a real site's letters.`, 25);

      const brand = findImitatedBrand(host);
      if (brand) add(`look:${host}`, "Lookalike website", `${host} imitates ${brand} but isn't a real ${brand} domain.`, 35);

      const sub = findBrandInSubdomain(host);
      if (sub)
        add(`sub:${host}`, "Brand name used as a decoy",
          `${host} starts with '${sub}' but actually belongs to ${registrableDomain(host)}.`, 30);

      // Visible text shows one website, the link goes to another.
      const shownDomain = link.displayText ? extractDomain(link.displayText) : undefined;
      if (shownDomain && registrableDomain(shownDomain) !== registrableDomain(host))
        add(`mismatch:${host}`, "Link text doesn't match destination",
          `The link says '${shorten(link.displayText!)}' but actually goes to ${host}.`, 35);

      if (URL_SHORTENERS.has(registrableDomain(host)) || URL_SHORTENERS.has(host))
        add(`short:${host}`, "Shortened link hides destination",
          `${shown} uses a link shortener, so you can't see where it really goes.`, 10);

      if (SUSPICIOUS_TLDS.has(tld(host)))
        add(`tld:${host}`, "Unusual website ending",
          `${host} uses '.${tld(host)}', a domain ending often used by scammers.`, 10);

      if (url.username || url.password)
        add(`at:${host}`, "Link uses an '@' trick",
          `${shorten(link.href)} — everything before '@' is ignored, so the real site is ${host}.`, 25);

      const subdomainCount = host.split(".").length - registrableDomain(host).split(".").length;
      if (!isIpAddress(host) && subdomainCount >= 3)
        add(`deep:${host}`, "Excessively long web address",
          `${host} has ${subdomainCount} subdomains, often used to bury the real domain.`, 10);

      if (url.protocol === "http:" && /login|signin|sign-in|verify|account|password|secure|update|confirm/i.test(url.href))
        add(`http:${host}`, "Login page without encryption", `${shown} asks for sign-in style actions over plain http.`, 10);
    }
    return out;
  },
};

function parseUrl(href: string): URL | undefined {
  if (/^www\./i.test(href)) href = "http://" + href;
  try {
    const url = new URL(href);
    return url.protocol === "http:" || url.protocol === "https:" ? url : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Gmail and Outlook rewrite links through their own redirectors
 * (google.com/url?q=..., *.safelinks.protection.outlook.com/?url=...). Look through them to the real target.
 */
export function unwrapRedirect(href: string): string {
  const url = parseUrl(href);
  if (!url) return href;
  const host = url.hostname.toLowerCase();
  const target =
    (host.endsWith("google.com") && url.pathname === "/url" && (url.searchParams.get("q") ?? url.searchParams.get("url"))) ||
    (host.endsWith("safelinks.protection.outlook.com") && url.searchParams.get("url"));
  return target || href;
}

/** If the visible link text looks like a URL or domain, return its host. */
function extractDomain(text: string): string | undefined {
  const m = text.trim().match(/^(?:https?:\/\/)?((?:[a-z0-9-]+\.)+[a-z]{2,})(?:[/:?#]\S*)?$/i);
  return m?.[1].toLowerCase();
}

const shorten = (s: string) => (s.length <= 70 ? s : s.slice(0, 67) + "...");
