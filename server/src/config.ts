/**
 * Business settings for PhishGuard AI credits. Change prices and pack sizes here.
 *
 * Cost per check with Claude Haiku 5.5 at "low" effort is roughly $0.001–0.0015 (≈4k input + 1–2k output tokens
 * at $0.10 / $0.50 per million). Stripe takes about 2.9% + $0.30 per payment, so very small packs lose money.
 */
export interface CreditPack {
  id: string;
  name: string;
  credits: number;
  /** Price in cents (USD). */
  priceCents: number;
}

export const PACKS: CreditPack[] = [
  { id: "starter", name: "Starter: 250 AI checks", credits: 250, priceCents: 199 },
  { id: "standard", name: "Standard: 1,000 AI checks", credits: 1000, priceCents: 499 },
  { id: "big", name: "Big: 3,000 AI checks", credits: 3000, priceCents: 999 },
];

export const CURRENCY = "usd";

/** Free checks every new install gets, so people can try PhishGuard AI before paying. */
export const TRIAL_CREDITS = 10;

/** Limits free-trial farming: new accounts per IP address per day. */
export const MAX_SIGNUPS_PER_IP_PER_DAY = 3;

/** Donations: "pay what you want", within these limits (cents). */
export const DONATION_MIN_CENTS = 100;
export const DONATION_MAX_CENTS = 50_000;
export const DONATION_PRESETS_CENTS = [200, 500, 1000];

/** The model behind PhishGuard AI. Cheap and fast; see the Claude API docs before changing. */
export const HOSTED_MODEL = "claude-haiku-5-5";

/** Longest email body sent to the AI (keeps the cost of one check bounded). */
export const HOSTED_MAX_BODY_CHARS = 15_000;

/** Largest request body accepted by /v1/analyze, in bytes. */
export const MAX_REQUEST_BYTES = 300_000;
