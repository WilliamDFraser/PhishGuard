import { analyzeWithClaude } from "../../extension/src/ai/claude";
import type { AiResponse } from "../../extension/src/ai/types";
import type { AnalysisResult, EmailData } from "../../extension/src/core/models";
import { handle } from "./app";
import { HOSTED_MAX_BODY_CHARS, HOSTED_MODEL } from "./config";
import { D1Store } from "./store";
import { stripePayments } from "./stripe";

/**
 * Cloudflare Worker entry point. Secrets (set with `npx wrangler secret put NAME`, or .dev.vars locally):
 *   ANTHROPIC_API_KEY      your Anthropic key (set a monthly spend limit in the Anthropic Console!)
 *   STRIPE_SECRET_KEY      Stripe secret key (sk_test_… while testing)
 *   STRIPE_WEBHOOK_SECRET  signing secret of the Stripe webhook pointing at /v1/stripe/webhook
 *   FAKE_AI                "1" for local development: canned answers, no Anthropic calls, no cost
 */
export interface Env {
  DB: D1Database;
  ANTHROPIC_API_KEY?: string;
  STRIPE_SECRET_KEY?: string;
  STRIPE_WEBHOOK_SECRET?: string;
  FAKE_AI?: string;
}

export default {
  fetch(request: Request, env: Env): Promise<Response> {
    return handle(request, {
      store: new D1Store(env.DB),
      analyze: (email, rules) => hostedAnalyze(env, email, rules),
      payments: env.STRIPE_SECRET_KEY && env.STRIPE_WEBHOOK_SECRET
        ? stripePayments(env.STRIPE_SECRET_KEY, env.STRIPE_WEBHOOK_SECRET)
        : undefined,
    });
  },
};

async function hostedAnalyze(env: Env, email: EmailData, rules: AnalysisResult): Promise<AiResponse> {
  if (env.FAKE_AI === "1") return fakeAnswer(rules);
  if (!env.ANTHROPIC_API_KEY) return { ok: false, code: "other", message: "PhishGuard AI isn't configured on the server yet." };

  const resp = await analyzeWithClaude(env.ANTHROPIC_API_KEY, email, rules, undefined, {
    model: HOSTED_MODEL,
    effort: "low",            // cheapest level; good enough for a structured second opinion
    fallbacks: false,         // Claude Haiku 5.5 has no server-side fallback model
    cacheSystemPrompt: true,  // the instructions are identical on every request
    maxBodyChars: HOSTED_MAX_BODY_CHARS,
  });
  // Errors about "your API key" mean OUR key here, not the user's: don't tell users to fix their settings.
  if (!resp.ok && (resp.code === "auth" || resp.code === "rate-limit"))
    return { ok: false, code: "other", message: "PhishGuard AI is temporarily unavailable. Your credit wasn't used. Try again later." };
  return resp;
}

function fakeAnswer(rules: AnalysisResult): AiResponse {
  return {
    ok: true, truncated: false, model: "FAKE_AI (local development, no real AI call)",
    analysis: {
      score: rules.score, summary: "Sample answer from the local development server.",
      advice: "This is test output. Set a real ANTHROPIC_API_KEY to get real answers.",
      reasons: [{ title: "Development mode", explanation: "FAKE_AI=1 is set, so no AI was called and nothing was charged.", quote: "", severity: "low" }],
    },
  };
}
