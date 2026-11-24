import type { Analyzer, EmailData, Evidence, Finding } from "../models";
import {
  BRAND_NAMES, KNOWN_BRANDS, FREE_EMAIL_PROVIDERS, SUSPICIOUS_TLDS, domainOfAddress, findBrandInSubdomain,
  findImitatedBrand, isAnyBrandDomain, isBrandDomain, registrableDomain, tld,
} from "../domainUtils";

const EMAIL_IN_TEXT = /[\w.+-]+@[\w-]+(\.[\w-]+)+/;

/** Checks who the email claims to be from against where it actually came from. */
export const senderAnalyzer: Analyzer = {
  category: "Sender",
  maxPenalty: 50,

  analyze(email: EmailData): Finding[] {
    if (!email.hasHeaders) return [];
    const out: Finding[] = [];
    // Every sender finding shows the raw sender details, so the user can compare them side by side.
    const senderFacts: Evidence[] = [
      { kind: "Sender details", text: `Display name: ${email.fromName ?? "(none)"}` },
      { kind: "Sender details", text: `Address: ${email.fromAddress ?? "(none)"}` },
      ...(email.replyToAddress ? [{ kind: "Sender details", text: `Reply-To: ${email.replyToAddress}` }] : []),
      ...(email.returnPath ? [{ kind: "Sender details", text: `Return-Path: ${email.returnPath}` }] : []),
    ];
    const f = (title: string, detail: string, penalty: number, extra: Evidence[] = []) =>
      out.push({ category: "Sender", title, detail, penalty, evidence: [...senderFacts, ...extra] });
    const realDomains = (brand: string): Evidence[] =>
      [{ kind: `Real ${brand} domains`, text: (KNOWN_BRANDS[brand] ?? []).join(", ") }];

    const domain = domainOfAddress(email.fromAddress);
    if (!domain) {
      f("No sender address", "The email has no readable From address.", 15);
      return out;
    }

    // Lookalike sender domain, e.g. support@paypa1.com
    const imitated = findImitatedBrand(domain);
    if (imitated)
      f("Lookalike sender domain", `'${domain}' imitates ${imitated} but is not one of its real domains.`, 40, realDomains(imitated));

    const inSub = findBrandInSubdomain(domain);
    if (inSub)
      f("Brand name hidden in sender subdomain",
        `'${domain}' mentions ${inSub} but is really registered as '${registrableDomain(domain)}'.`, 30, realDomains(inSub));

    // Display name pretends to be a brand: "PayPal Security" <x@random.com>
    const name = email.fromName ?? "";
    const nameLower = name.toLowerCase();
    const nameNoSpaces = nameLower.replaceAll(" ", "");
    const claimedBrand = BRAND_NAMES.find(
      (b) => new RegExp(`\\b${b}\\b`).test(nameLower) || (b.length >= 8 && nameNoSpaces.includes(b)),
    );
    if (claimedBrand && !isBrandDomain(claimedBrand, domain)) {
      const isFree = FREE_EMAIL_PROVIDERS.has(domain);
      f("Display name doesn't match sender",
        `The name says '${name}' but the address is ${email.fromAddress}` +
          (isFree ? " — a free personal email account." : "."),
        isFree ? 35 : 25);
    }

    // Display name contains a different email address: "service@paypal.com" <bad@evil.ru>
    const embedded = name.match(EMAIL_IN_TEXT)?.[0];
    if (embedded && embedded.toLowerCase() !== email.fromAddress!.toLowerCase())
      f("Fake address in display name", `The name shows '${embedded}' but the real address is ${email.fromAddress}.`, 25);

    // Replies go somewhere else
    const replyDomain = domainOfAddress(email.replyToAddress);
    if (replyDomain && registrableDomain(replyDomain) !== registrableDomain(domain))
      f("Reply-To goes to a different domain", `Replies would go to ${email.replyToAddress}, not ${email.fromAddress}.`, 15);

    const returnDomain = domainOfAddress(email.returnPath);
    if (returnDomain && registrableDomain(returnDomain) !== registrableDomain(domain) && !isAnyBrandDomain(returnDomain))
      f("Return-Path differs from sender",
        `Bounces go to ${returnDomain}, not ${domain}. Common with mailing services, but also with spoofing.`, 5);

    if (SUSPICIOUS_TLDS.has(tld(domain)))
      f("Unusual sender domain ending", `'.${tld(domain)}' domains are cheap and widely used for spam and phishing.`, 10);

    const local = email.fromAddress!.split("@")[0];
    if ((local.match(/\d/g)?.length ?? 0) >= 5) f("Random-looking sender address", `'${local}' looks auto-generated.`, 5);

    return out;
  },
};
