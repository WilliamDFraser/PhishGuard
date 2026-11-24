import type { AnalysisResult, EmailData } from "../core/models";
import type { AiResponse } from "./types";

/**
 * Client for the PhishGuard AI server (see /server): pay-as-you-go credits for Claude Haiku checks.
 * Each install gets an anonymous account the first time it's used: a random token kept in chrome.storage.local.
 * No name, email or password.
 *
 * The server address is set at build time: PHISHGUARD_SERVER_URL=https://... npm run build
 * (defaults to the local development server).
 */
declare const __PHISHGUARD_SERVER__: string | undefined;
export const SERVER_URL: string =
  typeof __PHISHGUARD_SERVER__ === "string" && __PHISHGUARD_SERVER__ ? __PHISHGUARD_SERVER__ : "http://127.0.0.1:8787";

const TOKEN_KEY = "phishguardToken";

export interface CreditPack { id: string; name: string; credits: number; priceCents: number }
export interface Balance { credits: number; packs: CreditPack[]; donationPresets: number[]; paymentsEnabled: boolean }

/** Storage and network, injectable for tests. */
export interface HostedDeps {
  fetch: typeof fetch;
  getToken(): Promise<string | undefined>;
  setToken(token: string | undefined): Promise<void>;
}

export const defaultDeps = (): HostedDeps => ({
  fetch: (...args) => fetch(...args),
  getToken: async () => (await chrome.storage.local.get(TOKEN_KEY))[TOKEN_KEY] as string | undefined,
  setToken: async (token) => token ? chrome.storage.local.set({ [TOKEN_KEY]: token }) : chrome.storage.local.remove(TOKEN_KEY),
});

export class HostedError extends Error {
  constructor(message: string, readonly status: number, readonly code?: string) { super(message); }
}

async function ensureToken(d: HostedDeps): Promise<string> {
  const existing = await d.getToken();
  if (existing) return existing;
  const res = await d.fetch(`${SERVER_URL}/v1/accounts`, { method: "POST" });
  if (!res.ok) throw new HostedError("Couldn't set up PhishGuard AI. Try again later.", res.status);
  const { token } = (await res.json()) as { token: string };
  await d.setToken(token);
  return token;
}

/** Calls the server with this install's token. If the server no longer knows the token, starts a new account once. */
async function api(d: HostedDeps, path: string, init: RequestInit = {}, retried = false): Promise<Response> {
  const token = await ensureToken(d);
  const res = await d.fetch(`${SERVER_URL}${path}`, {
    ...init,
    headers: { ...(init.body ? { "Content-Type": "application/json" } : {}), Authorization: `Bearer ${token}` },
  });
  if (res.status === 401 && !retried) {
    await d.setToken(undefined);
    return api(d, path, init, true);
  }
  return res;
}

async function errorMessage(res: Response, fallback: string): Promise<{ message: string; code?: string }> {
  try {
    const body = (await res.json()) as { message?: string; error?: string };
    return { message: body.message ?? fallback, code: body.error };
  } catch {
    return { message: fallback };
  }
}

export async function getBalance(d: HostedDeps = defaultDeps()): Promise<Balance> {
  const res = await api(d, "/v1/balance");
  if (!res.ok) {
    const { message, code } = await errorMessage(res, "Couldn't load your PhishGuard AI balance.");
    throw new HostedError(message, res.status, code);
  }
  return (await res.json()) as Balance;
}

const creditsNote = (n: number) => `${n} PhishGuard AI check${n === 1 ? "" : "s"} left.`;

export async function analyzeHosted(email: EmailData, rules: AnalysisResult, d: HostedDeps = defaultDeps()): Promise<AiResponse> {
  let res: Response;
  try {
    res = await api(d, "/v1/analyze", { method: "POST", body: JSON.stringify({ email, rules }) });
  } catch {
    return { ok: false, code: "network", message: "Couldn't reach PhishGuard AI. Check your internet connection and try again." };
  }
  if (res.status === 402)
    return { ok: false, code: "no-credits", message: "You're out of PhishGuard AI checks. Buy a credit pack in AI settings, or switch to a free AI." };
  if (!res.ok) {
    const { message } = await errorMessage(res, "PhishGuard AI had a problem. Try again later.");
    return { ok: false, code: "other", message };
  }
  const { response, credits } = (await res.json()) as { response: AiResponse; credits: number };
  return response.ok ? { ...response, note: creditsNote(credits) } : response;
}

/** Starts a Stripe checkout and returns its URL (open it in a new tab). */
export async function startCheckout(
  body: { kind: "credits"; packId: string } | { kind: "donation"; amountCents: number },
  d: HostedDeps = defaultDeps(),
): Promise<string> {
  const res = await api(d, "/v1/checkout", { method: "POST", body: JSON.stringify(body) });
  if (!res.ok) {
    const { message, code } = await errorMessage(res, "Couldn't start the payment. Try again later.");
    throw new HostedError(message, res.status, code);
  }
  return ((await res.json()) as { url: string }).url;
}

export const formatPrice = (cents: number) => `$${(cents / 100).toFixed(2).replace(/\.00$/, "")}`;
