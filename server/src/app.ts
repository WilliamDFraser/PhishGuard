import type { AiResponse } from "../../extension/src/ai/types";
import type { AnalysisResult, EmailData } from "../../extension/src/core/models";
import {
  DONATION_MAX_CENTS, DONATION_MIN_CENTS, DONATION_PRESETS_CENTS, MAX_REQUEST_BYTES, MAX_SIGNUPS_PER_IP_PER_DAY, PACKS,
  TRIAL_CREDITS,
} from "./config";
import type { CreditStore } from "./store";

/**
 * The PhishGuard AI server's HTTP routes. Dependencies are passed in so tests can use fakes.
 *
 *   POST /v1/accounts          new install -> { token, credits }          (free trial credits)
 *   GET  /v1/balance           -> { credits, packs, donationPresets }
 *   POST /v1/analyze           { email, rules } -> { response, credits }  (costs 1 credit; refunded if the AI fails)
 *   POST /v1/checkout          { kind: "credits", packId } | { kind: "donation", amountCents } -> { url }
 *   POST /v1/stripe/webhook    Stripe tells us a payment completed -> adds credits
 *   GET  /thanks, /cancelled   pages Stripe sends the buyer back to
 *
 * Privacy: email contents are passed to the AI and never stored or logged.
 */

export interface CheckoutRequest {
  accountId: string;
  kind: "credits" | "donation";
  name: string;
  amountCents: number;
  credits: number;
  packId?: string;
}

/** A completed, verified payment, as reported by the payment provider's webhook. */
export interface CompletedPayment {
  sessionId: string;
  accountId: string;
  kind: "credits" | "donation";
  credits: number;
  amountCents: number;
}

export interface Payments {
  createCheckout(req: CheckoutRequest, origin: string): Promise<string>;
  /** Verifies the webhook signature and returns the payment, or null for events we don't act on. Throws if forged. */
  parseWebhook(request: Request): Promise<CompletedPayment | null>;
}

export interface Deps {
  store: CreditStore;
  analyze: (email: EmailData, rules: AnalysisResult) => Promise<AiResponse>;
  /** Undefined when payments aren't configured (e.g. local development without Stripe keys). */
  payments?: Payments;
  now?: () => number;
  newId?: () => string;
  newToken?: () => string;
}

export async function handle(request: Request, deps: Deps): Promise<Response> {
  const url = new URL(request.url);
  const route = `${request.method} ${url.pathname}`;
  try {
    switch (route) {
      case "OPTIONS /v1/accounts": case "OPTIONS /v1/balance": case "OPTIONS /v1/analyze": case "OPTIONS /v1/checkout":
        return new Response(null, { status: 204, headers: corsHeaders(request) });
      case "POST /v1/accounts": return withCors(request, await createAccount(request, deps));
      case "GET /v1/balance": return withCors(request, await balance(request, deps));
      case "POST /v1/analyze": return withCors(request, await analyze(request, deps));
      case "POST /v1/checkout": return withCors(request, await checkout(request, url, deps));
      case "POST /v1/stripe/webhook": return await webhook(request, deps);
      case "GET /thanks": return page("Thank you!", "Your payment went through. Your PhishGuard credits will appear within a minute. You can close this tab.");
      case "GET /cancelled": return page("Payment cancelled", "No payment was made. You can close this tab.");
      default: return json({ error: "not_found" }, 404);
    }
  } catch (e) {
    console.error("[phishguard] unexpected error on", route, e instanceof Error ? e.message : e); // never log request bodies
    return withCors(request, json({ error: "server_error", message: "Something went wrong on PhishGuard's server. Try again later." }, 500));
  }
}

// ---------------------------------------------------------------- routes

async function createAccount(request: Request, deps: Deps) {
  const ip = request.headers.get("CF-Connecting-IP") ?? "unknown";
  const day = new Date(now(deps)).toISOString().slice(0, 10);
  const count = await deps.store.countSignup(await sha256(`signup:${ip}`), day);
  const trial = count <= MAX_SIGNUPS_PER_IP_PER_DAY ? TRIAL_CREDITS : 0; // still allow the account, just no free credits

  const token = deps.newToken?.() ?? randomToken();
  const id = deps.newId?.() ?? crypto.randomUUID();
  await deps.store.createAccount(id, await sha256(token), trial, now(deps));
  return json({ token, credits: trial }, 201);
}

async function balance(request: Request, deps: Deps) {
  const account = await authenticate(request, deps);
  if (!account) return unauthorized();
  return json({
    credits: account.credits,
    packs: PACKS.map(({ id, name, credits, priceCents }) => ({ id, name, credits, priceCents })),
    donationPresets: DONATION_PRESETS_CENTS,
    paymentsEnabled: !!deps.payments,
  });
}

async function analyze(request: Request, deps: Deps) {
  const account = await authenticate(request, deps);
  if (!account) return unauthorized();

  const body = await readJson(request);
  if (!body.ok) return json({ error: "bad_request", message: body.message }, 400);
  const { email, rules } = body.value as { email?: unknown; rules?: unknown };
  if (!isEmailData(email) || !isRules(rules)) return json({ error: "bad_request", message: "Missing or invalid email." }, 400);

  const left = await deps.store.spendOne(account.id);
  if (left === null)
    return json({ error: "no_credits", message: "You're out of PhishGuard AI checks. Buy a credit pack in PhishGuard's AI settings.", credits: 0 }, 402);

  const response = await deps.analyze(email, rules);
  if (!response.ok) {
    await deps.store.refundOne(account.id); // users never pay for a failed check
    return json({ response, credits: left + 1 });
  }
  return json({ response, credits: left });
}

async function checkout(request: Request, url: URL, deps: Deps) {
  const account = await authenticate(request, deps);
  if (!account) return unauthorized();
  if (!deps.payments) return json({ error: "payments_disabled", message: "Payments aren't set up on this server yet." }, 503);

  const body = await readJson(request);
  if (!body.ok) return json({ error: "bad_request", message: body.message }, 400);
  const req = body.value as { kind?: unknown; packId?: unknown; amountCents?: unknown };

  let checkoutReq: CheckoutRequest;
  if (req.kind === "credits") {
    const pack = PACKS.find((p) => p.id === req.packId);
    if (!pack) return json({ error: "bad_request", message: "Unknown credit pack." }, 400);
    checkoutReq = { accountId: account.id, kind: "credits", name: `PhishGuard AI: ${pack.name}`, amountCents: pack.priceCents, credits: pack.credits, packId: pack.id };
  } else if (req.kind === "donation") {
    const cents = req.amountCents;
    if (typeof cents !== "number" || !Number.isInteger(cents) || cents < DONATION_MIN_CENTS || cents > DONATION_MAX_CENTS)
      return json({ error: "bad_request", message: `Donations must be between $${DONATION_MIN_CENTS / 100} and $${DONATION_MAX_CENTS / 100}.` }, 400);
    checkoutReq = { accountId: account.id, kind: "donation", name: "Donation to PhishGuard", amountCents: cents, credits: 0 };
  } else {
    return json({ error: "bad_request", message: "Unknown checkout type." }, 400);
  }

  return json({ url: await deps.payments.createCheckout(checkoutReq, url.origin) });
}

async function webhook(request: Request, deps: Deps) {
  if (!deps.payments) return json({ error: "payments_disabled" }, 503);
  let payment: CompletedPayment | null;
  try {
    payment = await deps.payments.parseWebhook(request);
  } catch {
    return json({ error: "bad_signature" }, 400); // forged or corrupted: never add credits
  }
  if (payment) {
    if (!(await deps.store.getAccount(payment.accountId))) {
      console.error("[phishguard] payment for unknown account", payment.sessionId);
    } else {
      await deps.store.recordPayment({
        sessionId: payment.sessionId, accountId: payment.accountId, kind: payment.kind,
        creditsAdded: payment.credits, amountCents: payment.amountCents,
      }, now(deps));
    }
  }
  return json({ received: true });
}

// ---------------------------------------------------------------- helpers

async function authenticate(request: Request, deps: Deps) {
  const token = request.headers.get("Authorization")?.match(/^Bearer\s+(\S+)$/)?.[1];
  if (!token) return null;
  return deps.store.findByTokenHash(await sha256(token));
}

const unauthorized = () => json({ error: "unauthorized", message: "PhishGuard couldn't recognize this install. Reset AI settings and try again." }, 401);

async function readJson(request: Request): Promise<{ ok: true; value: unknown } | { ok: false; message: string }> {
  const text = await request.text();
  if (text.length > MAX_REQUEST_BYTES) return { ok: false, message: "That email is too large to check." };
  try {
    return { ok: true, value: JSON.parse(text) };
  } catch {
    return { ok: false, message: "Invalid JSON." };
  }
}

const isStr = (v: unknown) => typeof v === "string";
const isStrArray = (v: unknown) => Array.isArray(v) && v.every(isStr);

function isEmailData(v: unknown): v is EmailData {
  const e = v as EmailData;
  return !!e && typeof e === "object" && typeof e.hasHeaders === "boolean" && isStr(e.subject) && isStr(e.textBody) &&
    Array.isArray(e.links) && e.links.every((l) => l && isStr(l.href)) && isStrArray(e.attachmentNames) &&
    isStrArray(e.authenticationResults);
}

function isRules(v: unknown): v is AnalysisResult {
  const r = v as AnalysisResult;
  return !!r && typeof r === "object" && typeof r.score === "number" && isStr(r.verdict) && Array.isArray(r.findings);
}

export async function sha256(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function randomToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return "pg_" + [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
}

const now = (deps: Deps) => deps.now?.() ?? Date.now();

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json" } });
}

/** Only PhishGuard's own extension pages may call the API from a browser. */
function corsHeaders(request: Request): Record<string, string> {
  const origin = request.headers.get("Origin") ?? "";
  if (!origin.startsWith("chrome-extension://")) return {};
  return {
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Authorization, Content-Type",
    "Vary": "Origin",
  };
}

function withCors(request: Request, response: Response): Response {
  for (const [k, v] of Object.entries(corsHeaders(request))) response.headers.set(k, v);
  return response;
}

function page(title: string, message: string): Response {
  const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
  return new Response(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)} · PhishGuard</title><style>body{font:16px/1.5 system-ui,sans-serif;max-width:520px;margin:15vh auto;padding:0 16px;color:#1f2328;background:#fff}
@media(prefers-color-scheme:dark){body{color:#e6edf3;background:#0d1117}}h1{font-size:24px}</style></head>
<body><h1>${esc(title)}</h1><p>${esc(message)}</p></body></html>`, { headers: { "Content-Type": "text/html; charset=utf-8" } });
}
