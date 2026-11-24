import Stripe from "stripe";
import { beforeEach, describe, expect, it } from "vitest";
import { analyze as ruleAnalyze } from "../../extension/src/core/analyzer";
import { emptyEmail } from "../../extension/src/core/models";
import type { AiResponse } from "../../extension/src/ai/types";
import { handle, type CheckoutRequest, type Deps, type Payments } from "../src/app";
import { PACKS, TRIAL_CREDITS, MAX_SIGNUPS_PER_IP_PER_DAY } from "../src/config";
import { MemoryStore } from "../src/store";
import { stripePayments } from "../src/stripe";

const BASE = "https://api.phishguard.test";
const EMAIL = emptyEmail({ fromAddress: "help@paypa1.com", subject: "Locked", textBody: "Verify your account now." });
const RULES = ruleAnalyze(EMAIL);
const GOOD: AiResponse = { ok: true, model: "claude-haiku-5-5", truncated: false,
  analysis: { score: 5, summary: "Scam.", advice: "Delete it.", reasons: [] } };

let store: MemoryStore;
let aiCalls: number;
let aiReply: AiResponse;
let checkouts: CheckoutRequest[];
let deps: Deps;

const fakePayments: Payments = {
  async createCheckout(req) { checkouts.push(req); return "https://checkout.stripe.test/session"; },
  async parseWebhook() { return null; },
};

beforeEach(() => {
  store = new MemoryStore();
  aiCalls = 0;
  aiReply = GOOD;
  checkouts = [];
  let n = 0;
  deps = {
    store,
    analyze: async () => { aiCalls++; return aiReply; },
    payments: fakePayments,
    newId: () => `acct_${++n}`,
    newToken: () => `tok_${n}`,
  };
});

const call = (method: string, path: string, opts: { token?: string; body?: unknown; ip?: string; headers?: Record<string, string> } = {}) =>
  handle(new Request(BASE + path, {
    method,
    headers: {
      ...(opts.token ? { Authorization: `Bearer ${opts.token}` } : {}),
      ...(opts.ip ? { "CF-Connecting-IP": opts.ip } : {}),
      "Content-Type": "application/json",
      ...opts.headers,
    },
    body: opts.body === undefined ? undefined : typeof opts.body === "string" ? opts.body : JSON.stringify(opts.body),
  }), deps);

async function newAccount(ip = "1.2.3.4") {
  const res = await call("POST", "/v1/accounts", { ip });
  return (await res.json()) as { token: string; credits: number };
}

describe("accounts", () => {
  it("gives new installs a token and free trial credits, storing only a hash of the token", async () => {
    const { token, credits } = await newAccount();
    expect(credits).toBe(TRIAL_CREDITS);
    const [stored] = [...store.accounts.values()];
    expect(stored.tokenHash).not.toContain(token);
    expect(stored.tokenHash).toMatch(/^[0-9a-f]{64}$/);
  });

  it("stops giving free credits after a few signups from the same IP in a day", async () => {
    for (let i = 0; i < MAX_SIGNUPS_PER_IP_PER_DAY; i++) expect((await newAccount("9.9.9.9")).credits).toBe(TRIAL_CREDITS);
    expect((await newAccount("9.9.9.9")).credits).toBe(0);
    expect((await newAccount("8.8.8.8")).credits).toBe(TRIAL_CREDITS);
  });

  it("rejects requests without a valid token", async () => {
    expect((await call("GET", "/v1/balance")).status).toBe(401);
    expect((await call("GET", "/v1/balance", { token: "made-up" })).status).toBe(401);
  });

  it("reports the balance and the packs for sale", async () => {
    const { token } = await newAccount();
    const body = await (await call("GET", "/v1/balance", { token })).json() as { credits: number; packs: unknown[]; paymentsEnabled: boolean };
    expect(body).toMatchObject({ credits: TRIAL_CREDITS, paymentsEnabled: true });
    expect(body.packs).toHaveLength(PACKS.length);
  });
});

describe("analyze", () => {
  it("spends one credit per successful check", async () => {
    const { token } = await newAccount();
    const res = await call("POST", "/v1/analyze", { token, body: { email: EMAIL, rules: RULES } });
    expect(await res.json()).toEqual({ response: GOOD, credits: TRIAL_CREDITS - 1 });
    expect(aiCalls).toBe(1);
  });

  it("refunds the credit when the AI fails", async () => {
    const { token } = await newAccount();
    aiReply = { ok: false, code: "other", message: "temporarily unavailable" };
    const body = await (await call("POST", "/v1/analyze", { token, body: { email: EMAIL, rules: RULES } })).json() as { credits: number };
    expect(body.credits).toBe(TRIAL_CREDITS);
    expect([...store.accounts.values()][0].credits).toBe(TRIAL_CREDITS);
  });

  it("refuses with 402 when out of credits, without calling the AI", async () => {
    const { token } = await newAccount();
    [...store.accounts.values()][0].credits = 0;
    const res = await call("POST", "/v1/analyze", { token, body: { email: EMAIL, rules: RULES } });
    expect(res.status).toBe(402);
    expect(aiCalls).toBe(0);
  });

  it("rejects malformed or oversized requests without spending credits", async () => {
    const { token } = await newAccount();
    expect((await call("POST", "/v1/analyze", { token, body: "not json" })).status).toBe(400);
    expect((await call("POST", "/v1/analyze", { token, body: { email: { subject: 1 }, rules: RULES } })).status).toBe(400);
    const huge = { ...EMAIL, textBody: "x".repeat(400_000) };
    expect((await call("POST", "/v1/analyze", { token, body: { email: huge, rules: RULES } })).status).toBe(400);
    expect(aiCalls).toBe(0);
    expect([...store.accounts.values()][0].credits).toBe(TRIAL_CREDITS);
  });
});

describe("checkout", () => {
  it("creates a credit-pack checkout at the configured price", async () => {
    const { token } = await newAccount();
    const res = await call("POST", "/v1/checkout", { token, body: { kind: "credits", packId: "standard" } });
    expect(await res.json()).toEqual({ url: "https://checkout.stripe.test/session" });
    const pack = PACKS.find((p) => p.id === "standard")!;
    expect(checkouts[0]).toMatchObject({ accountId: "acct_1", kind: "credits", amountCents: pack.priceCents, credits: pack.credits });
  });

  it("creates a donation checkout for a valid amount, with no credits", async () => {
    const { token } = await newAccount();
    await call("POST", "/v1/checkout", { token, body: { kind: "donation", amountCents: 500 } });
    expect(checkouts[0]).toMatchObject({ kind: "donation", amountCents: 500, credits: 0 });
  });

  it.each([
    [{ kind: "credits", packId: "free-stuff" }],
    [{ kind: "donation", amountCents: 10 }],
    [{ kind: "donation", amountCents: 9_999_999 }],
    [{ kind: "donation", amountCents: 2.5 }],
    [{ kind: "refund" }],
  ])("rejects bad checkout request %j", async (body) => {
    const { token } = await newAccount();
    expect((await call("POST", "/v1/checkout", { token, body })).status).toBe(400);
    expect(checkouts).toHaveLength(0);
  });

  it("says payments aren't set up when the server has no Stripe keys", async () => {
    const { token } = await newAccount();
    deps.payments = undefined;
    expect((await call("POST", "/v1/checkout", { token, body: { kind: "credits", packId: "starter" } })).status).toBe(503);
  });
});

describe("Stripe webhook (real signature checks)", () => {
  const SECRET = "whsec_test_secret";
  const stripe = new Stripe("sk_test_dummy", { httpClient: Stripe.createFetchHttpClient() });
  const cryptoProvider = Stripe.createSubtleCryptoProvider();

  const event = (session: Record<string, unknown>, type = "checkout.session.completed") => JSON.stringify({
    id: "evt_1", object: "event", type, data: { object: { object: "checkout.session", payment_status: "paid", amount_total: 499, ...session } },
  });

  async function deliver(payload: string, secret = SECRET) {
    const signature = await stripe.webhooks.generateTestHeaderStringAsync({ payload, secret, cryptoProvider });
    return call("POST", "/v1/stripe/webhook", { body: payload, headers: { "Stripe-Signature": signature } });
  }

  beforeEach(() => { deps.payments = stripePayments("sk_test_dummy", SECRET); });

  it("adds credits once for a paid credit pack, even if Stripe sends the event twice", async () => {
    await newAccount();
    const payload = event({ id: "cs_1", metadata: { account_id: "acct_1", kind: "credits", credits: "1000", pack_id: "standard" } });
    expect((await deliver(payload)).status).toBe(200);
    expect((await deliver(payload)).status).toBe(200);
    expect(store.accounts.get("acct_1")!.credits).toBe(TRIAL_CREDITS + 1000);
    expect(store.payments.get("cs_1")).toMatchObject({ kind: "credits", amountCents: 499 });
  });

  it("records donations without adding credits", async () => {
    await newAccount();
    await deliver(event({ id: "cs_2", amount_total: 500, metadata: { account_id: "acct_1", kind: "donation", credits: "0" } }));
    expect(store.accounts.get("acct_1")!.credits).toBe(TRIAL_CREDITS);
    expect(store.payments.get("cs_2")).toMatchObject({ kind: "donation", amountCents: 500 });
  });

  it("ignores unpaid sessions and unrelated events", async () => {
    await newAccount();
    await deliver(event({ id: "cs_3", payment_status: "unpaid", metadata: { account_id: "acct_1", kind: "credits", credits: "250" } }));
    await deliver(event({ id: "cs_4", metadata: { account_id: "acct_1", kind: "credits", credits: "250" } }, "checkout.session.expired"));
    expect(store.accounts.get("acct_1")!.credits).toBe(TRIAL_CREDITS);
  });

  it("rejects forged webhooks and never adds credits", async () => {
    await newAccount();
    const payload = event({ id: "cs_5", metadata: { account_id: "acct_1", kind: "credits", credits: "999999" } });
    expect((await deliver(payload, "whsec_attacker_guess")).status).toBe(400);
    expect((await call("POST", "/v1/stripe/webhook", { body: payload })).status).toBe(400); // no signature at all
    expect(store.accounts.get("acct_1")!.credits).toBe(TRIAL_CREDITS);
  });
});

describe("misc", () => {
  it("allows CORS only for Chrome extension pages", async () => {
    const ext = await call("OPTIONS", "/v1/balance", { headers: { Origin: "chrome-extension://abc" } });
    expect(ext.headers.get("Access-Control-Allow-Origin")).toBe("chrome-extension://abc");
    const site = await call("OPTIONS", "/v1/balance", { headers: { Origin: "https://evil.example" } });
    expect(site.headers.get("Access-Control-Allow-Origin")).toBeNull();
  });

  it("serves the thank-you page and 404s unknown routes", async () => {
    expect(await (await call("GET", "/thanks")).text()).toContain("Thank you!");
    expect((await call("GET", "/nope")).status).toBe(404);
  });
});
