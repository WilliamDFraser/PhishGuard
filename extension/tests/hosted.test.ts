import type Anthropic from "@anthropic-ai/sdk";
import { describe, expect, it } from "vitest";
import { analyze } from "../src/core/analyzer";
import { emptyEmail } from "../src/core/models";
import { analyzeHosted, formatPrice, getBalance, SERVER_URL, startCheckout, type HostedDeps } from "../src/ai/hosted";
import { analyzeWithClaude, CLAUDE_CHOICES } from "../src/ai/claude";

const EMAIL = emptyEmail({ fromAddress: "a@b.com", subject: "Hi", textBody: "Hello there." });
const RULES = analyze(EMAIL);
const OK = { ok: true, model: "claude-haiku-5-5", truncated: false, analysis: { score: 90, summary: "Fine.", advice: "", reasons: [] } };

/** A fake server: routes are "METHOD /path" -> (auth token) => [status, body]. */
function fakeServer(routes: Record<string, (token: string | undefined) => [number, unknown]>) {
  let stored: string | undefined;
  const calls: { route: string; token?: string; body?: unknown }[] = [];
  const deps: HostedDeps = {
    getToken: async () => stored,
    setToken: async (t) => void (stored = t),
    fetch: (async (url: string, init: RequestInit = {}) => {
      const route = `${init.method ?? "GET"} ${String(url).replace(SERVER_URL, "")}`;
      const token = (init.headers as Record<string, string> | undefined)?.Authorization?.replace("Bearer ", "");
      calls.push({ route, token, body: init.body ? JSON.parse(String(init.body)) : undefined });
      const handler = routes[route];
      const [status, body] = handler ? handler(token) : [404, { error: "not_found" }];
      return new Response(JSON.stringify(body), { status });
    }) as typeof fetch,
  };
  return { deps, calls, token: () => stored };
}

describe("PhishGuard AI client", () => {
  it("creates an anonymous account on first use, then reuses its token", async () => {
    const s = fakeServer({
      "POST /v1/accounts": () => [201, { token: "tok_1", credits: 10 }],
      "POST /v1/analyze": () => [200, { response: OK, credits: 9 }],
    });
    const first = await analyzeHosted(EMAIL, RULES, s.deps);
    await analyzeHosted(EMAIL, RULES, s.deps);
    expect(s.calls.map((c) => c.route)).toEqual(["POST /v1/accounts", "POST /v1/analyze", "POST /v1/analyze"]);
    expect(s.calls[1]).toMatchObject({ token: "tok_1", body: { email: EMAIL, rules: RULES } });
    expect(first).toMatchObject({ ok: true, note: "9 PhishGuard AI checks left." });
  });

  it("explains running out of credits (402) with a no-credits error", async () => {
    const s = fakeServer({
      "POST /v1/accounts": () => [201, { token: "tok_1", credits: 0 }],
      "POST /v1/analyze": () => [402, { error: "no_credits", credits: 0 }],
    });
    expect(await analyzeHosted(EMAIL, RULES, s.deps)).toMatchObject({ ok: false, code: "no-credits" });
  });

  it("starts a fresh account once if the server no longer knows the token", async () => {
    let n = 0;
    const s = fakeServer({
      "POST /v1/accounts": () => [201, { token: `tok_${++n}`, credits: 10 }],
      "GET /v1/balance": (t) => (t === "tok_old" ? [401, { error: "unauthorized" }] : [200, { credits: 10, packs: [], donationPresets: [], paymentsEnabled: true }]),
    });
    await s.deps.setToken("tok_old");
    expect((await getBalance(s.deps)).credits).toBe(10);
    expect(s.token()).toBe("tok_1");
  });

  it("passes the server's error message through and reports network failures", async () => {
    const s = fakeServer({
      "POST /v1/accounts": () => [201, { token: "t", credits: 1 }],
      "POST /v1/analyze": () => [500, { error: "server_error", message: "Something went wrong on PhishGuard's server." }],
      "POST /v1/checkout": () => [503, { error: "payments_disabled", message: "Payments aren't set up on this server yet." }],
    });
    expect(await analyzeHosted(EMAIL, RULES, s.deps)).toMatchObject({ ok: false, code: "other", message: "Something went wrong on PhishGuard's server." });
    await expect(startCheckout({ kind: "credits", packId: "starter" }, s.deps)).rejects.toThrow("Payments aren't set up");

    const offline: HostedDeps = { ...s.deps, fetch: (async () => { throw new TypeError("Failed to fetch"); }) as typeof fetch };
    expect(await analyzeHosted(EMAIL, RULES, offline)).toMatchObject({ ok: false, code: "network" });
  });

  it("returns the checkout URL for packs and donations", async () => {
    const s = fakeServer({
      "POST /v1/accounts": () => [201, { token: "t", credits: 1 }],
      "POST /v1/checkout": () => [200, { url: "https://checkout.stripe.com/c/pay/abc" }],
    });
    expect(await startCheckout({ kind: "donation", amountCents: 500 }, s.deps)).toBe("https://checkout.stripe.com/c/pay/abc");
    expect(s.calls.at(-1)?.body).toEqual({ kind: "donation", amountCents: 500 });
  });

  it("formats prices", () => {
    expect([formatPrice(199), formatPrice(500), formatPrice(1050)]).toEqual(["$1.99", "$5", "$10.50"]);
  });
});

describe("Claude options used by the PhishGuard server", () => {
  const capture = () => {
    const calls: Record<string, unknown>[] = [];
    const client = { beta: { messages: { create: async (p: Record<string, unknown>) => {
      calls.push(p);
      return { model: String(p.model), stop_reason: "end_turn", content: [{ type: "text", text: JSON.stringify(OK.analysis) }] };
    } } } };
    return { calls, make: () => client as unknown as Anthropic };
  };

  it("uses Haiku at low effort, without fallbacks, with a cached system prompt", async () => {
    const c = capture();
    await analyzeWithClaude("k", EMAIL, RULES, c.make, { model: "claude-haiku-5-5", effort: "low", fallbacks: false, cacheSystemPrompt: true });
    const p = c.calls[0];
    expect(p.model).toBe("claude-haiku-5-5");
    expect(p.output_config).toMatchObject({ effort: "low" });
    expect(p).not.toHaveProperty("fallbacks");
    expect(p).not.toHaveProperty("betas");
    expect(p.system).toEqual([expect.objectContaining({ type: "text", cache_control: { type: "ephemeral" } })]);
  });

  it.each([
    ["haiku", "claude-haiku-5-5", "low", false],
    ["sonnet", "claude-sonnet-5-5", "low", true],
    ["opus", "claude-opus-5-5", "medium", true],
  ] as const)("model choice %s sends %s at %s effort (fallbacks: %s), cached, with a shorter email", async (choice, model, effort, fallbacks) => {
    const c = capture();
    const long = emptyEmail({ fromAddress: "a@b.com", textBody: "word ".repeat(10_000) });
    await analyzeWithClaude("k", long, analyze(long), c.make, CLAUDE_CHOICES[choice]);
    const p = c.calls[0];
    expect(p.model).toBe(model);
    expect(p.output_config).toMatchObject({ effort });
    expect("fallbacks" in p).toBe(fallbacks);
    expect(p.system).toEqual([expect.objectContaining({ cache_control: { type: "ephemeral" } })]);
    expect(String((p.messages as { content: string }[])[0].content)).toContain("[Body cut off after 15000 characters]");
  });

  it("keeps the defaults for users' own keys (Opus, fallbacks on, plain system prompt)", async () => {
    const c = capture();
    await analyzeWithClaude("k", EMAIL, RULES, c.make);
    expect(c.calls[0]).toMatchObject({ model: "claude-opus-5-5", fallbacks: "default" });
    expect(typeof c.calls[0].system).toBe("string");
  });
});
