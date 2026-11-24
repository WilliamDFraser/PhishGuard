// Helpers for working with domains, brands and lookalikes.

// Second-level suffixes where the registrable domain has three labels (e.g. bbc.co.uk).
const MULTI_PART_SUFFIXES = new Set([
  "co.uk", "org.uk", "ac.uk", "gov.uk", "com.au", "net.au", "org.au", "co.nz", "co.jp",
  "com.br", "com.mx", "co.in", "co.za", "gc.ca", "qc.ca", "on.ca", "bc.ca", "ab.ca",
]);

/** Brand keyword -> domains that brand really sends from / links to. */
export const KNOWN_BRANDS: Record<string, string[]> = {
  paypal: ["paypal.com", "paypal.ca", "paypal.me"],
  apple: ["apple.com", "icloud.com", "me.com"],
  icloud: ["icloud.com", "apple.com"],
  microsoft: ["microsoft.com", "live.com", "outlook.com", "office.com", "microsoftonline.com", "office365.com"],
  office365: ["office.com", "microsoft.com", "office365.com"],
  outlook: ["outlook.com", "microsoft.com", "live.com"],
  amazon: ["amazon.com", "amazon.ca", "amazon.co.uk", "amazonaws.com", "amazonses.com"],
  google: ["google.com", "gmail.com", "googlemail.com", "google.ca", "youtube.com"],
  netflix: ["netflix.com"],
  facebook: ["facebook.com", "facebookmail.com", "meta.com", "fb.com"],
  instagram: ["instagram.com", "facebookmail.com", "meta.com"],
  linkedin: ["linkedin.com"],
  dropbox: ["dropbox.com", "dropboxmail.com"],
  docusign: ["docusign.com", "docusign.net"],
  adobe: ["adobe.com"],
  dhl: ["dhl.com", "dhl.ca"],
  fedex: ["fedex.com"],
  usps: ["usps.com", "usps.gov"],
  canadapost: ["canadapost.ca", "postescanada.ca", "canadapost-postescanada.ca"],
  chase: ["chase.com", "jpmorgan.com"],
  wellsfargo: ["wellsfargo.com"],
  bankofamerica: ["bankofamerica.com", "bofa.com"],
  rbc: ["rbc.com", "rbcroyalbank.com"],
  scotiabank: ["scotiabank.com"],
  desjardins: ["desjardins.com"],
  interac: ["interac.ca"],
  steam: ["steampowered.com", "steamcommunity.com"],
  coinbase: ["coinbase.com"],
};
export const BRAND_NAMES = Object.keys(KNOWN_BRANDS);

export const FREE_EMAIL_PROVIDERS = new Set([
  "gmail.com", "googlemail.com", "yahoo.com", "yahoo.ca", "hotmail.com", "outlook.com", "live.com",
  "aol.com", "icloud.com", "me.com", "protonmail.com", "proton.me", "gmx.com", "mail.com", "yandex.com",
  "zoho.com", "mail.ru",
]);

export const URL_SHORTENERS = new Set([
  "bit.ly", "tinyurl.com", "t.co", "goo.gl", "ow.ly", "is.gd", "buff.ly", "cutt.ly", "rebrand.ly",
  "shorturl.at", "rb.gy", "tiny.cc", "s.id", "t.ly", "v.gd",
]);

export const SUSPICIOUS_TLDS = new Set([
  "zip", "mov", "xyz", "top", "click", "link", "tk", "ml", "ga", "cf", "gq", "work", "loan", "rest",
  "fit", "country", "kim", "support", "icu", "cam", "buzz", "monster", "live", "online", "site",
]);

const IPV4 = /^\d{1,3}(\.\d{1,3}){3}$/;
export const isIpAddress = (host: string) => IPV4.test(host) || host.includes(":") || host.startsWith("[");

export function domainOfAddress(address?: string): string | undefined {
  if (!address?.trim()) return undefined;
  const at = address.lastIndexOf("@");
  return at < 0 ? undefined : address.slice(at + 1).trim().replace(/>$/, "").toLowerCase();
}

/** Returns the "registrable" part of a host: login.secure.paypal.com -> paypal.com. */
export function registrableDomain(host: string): string {
  host = host.trim().replace(/\.$/, "").toLowerCase();
  if (isIpAddress(host)) return host;
  const labels = host.split(".");
  if (labels.length <= 2) return host;
  const lastTwo = labels.slice(-2).join(".");
  const take = MULTI_PART_SUFFIXES.has(lastTwo) ? 3 : 2;
  return labels.slice(-take).join(".");
}

/** The label right before the TLD: paypal.com -> paypal, bbc.co.uk -> bbc. */
export const mainLabel = (host: string) => registrableDomain(host).split(".")[0];

export const tld = (host: string) => host.replace(/\.$/, "").split(".").pop()!.toLowerCase();

export function isBrandDomain(brand: string, host: string): boolean {
  const reg = registrableDomain(host);
  return (KNOWN_BRANDS[brand] ?? []).includes(reg);
}

/** True if the host belongs to any known brand. */
export const isAnyBrandDomain = (host: string) => BRAND_NAMES.some((b) => isBrandDomain(b, host));

/** Undoes common character swaps used in lookalike domains: paypa1 -> paypal, rnicrosoft -> microsoft. */
export function normalizeHomoglyphs(s: string): string {
  return s
    .toLowerCase()
    .replaceAll("rn", "m").replaceAll("vv", "w").replaceAll("cl", "d")
    .replaceAll("0", "o").replaceAll("1", "l").replaceAll("3", "e").replaceAll("4", "a")
    .replaceAll("5", "s").replaceAll("7", "t").replaceAll("@", "a").replaceAll("-", "");
}

const COMBO_WORDS = [
  "secure", "security", "login", "signin", "verify", "verification", "account", "accounts", "support",
  "update", "service", "services", "help", "billing", "online", "alert", "alerts", "auth", "id", "team",
  "customer", "care", "pay", "payment", "wallet", "recovery", "unlock", "confirm", "notice", "mail",
];

// "paypal-secure" or "paypalsupport" are combos; "applebees" is not, so plain containment isn't enough.
function looksLikeBrandCombo(label: string, normalized: string, brand: string): boolean {
  if (label.includes("-") || /\d/.test(label)) return true;
  const rest = normalized.replaceAll(brand, "");
  return COMBO_WORDS.some((w) => rest === w || rest.startsWith(w) || rest.endsWith(w));
}

/**
 * If the host imitates a known brand without belonging to it, returns that brand.
 * Catches typos (paypai.com), digit swaps (paypa1.com) and brand-plus-words (paypal-secure.com).
 */
export function findImitatedBrand(host: string): string | undefined {
  if (isAnyBrandDomain(host)) return undefined;
  const label = mainLabel(host);
  const normalized = normalizeHomoglyphs(label);

  for (const brand of BRAND_NAMES) {
    if (brand.length < 4) continue; // too short to judge reliably (dhl, rbc...)
    if (normalized === brand) return brand;
    if (normalized.includes(brand) && looksLikeBrandCombo(label, normalized, brand)) return brand;
    if (brand.length >= 6 && levenshtein(normalized, brand) === 1) return brand;
    if (brand.length >= 8 && levenshtein(normalized, brand) === 2) return brand;
  }
  return undefined;
}

/** A brand named in a subdomain of a non-brand host: paypal.com.verify-acct.net. */
export function findBrandInSubdomain(host: string): string | undefined {
  if (isAnyBrandDomain(host)) return undefined;
  const h = host.toLowerCase();
  const reg = registrableDomain(h);
  const sub = h.length > reg.length ? h.slice(0, h.length - reg.length) : "";
  return BRAND_NAMES.find((b) => b.length >= 4 && sub.includes(b));
}

export function levenshtein(a: string, b: string): number {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 0; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++)
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cost);
    }
  return d[a.length][b.length];
}
