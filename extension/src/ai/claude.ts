import Anthropic from "@anthropic-ai/sdk";
import type { AnalysisResult, EmailData } from "../core/models";
import { buildUserPrompt, SYSTEM_PROMPT, validateAnalysis } from "./prompt";
import { AI_MODEL, AI_OUTPUT_SCHEMA, type AiResponse } from "./types";

export interface ClaudeOptions {
  /** Default: AI_MODEL (Claude Opus 5.5, for users' own keys). The PhishGuard server uses Claude Haiku 5.5. */
  model?: string;
  /** Default "medium". "low" is cheapest. */
  effort?: "low" | "medium" | "high";
  /** Server-side refusal fallbacks. On by default; must be off for Claude Haiku 5.5, which has no fallback model. */
  fallbacks?: boolean;
  /** Mark the (unchanging) system prompt for prompt caching, which makes repeat requests cheaper. */
  cacheSystemPrompt?: boolean;
  /** Longest email body to send (default MAX_BODY_CHARS). */
  maxBodyChars?: number;
}

/** Which Claude model a user with their own key picked in settings. */
export type ClaudeModelChoice = "haiku" | "sonnet" | "opus";

/**
 * Settings per model choice. Rough cost per check with a typical email (prices per million tokens in/out):
 *   Haiku 5.5  ($0.10 / $0.50)  ~0.1–0.3¢   fast, good answers
 *   Sonnet 5.5 ($2 / $10)       ~1–3¢       very good answers
 *   Opus 5.5   ($4 / $20)       ~3–10¢      slowest, best answers
 * All cache the (identical) instructions and send at most 15,000 characters of the email to keep costs down.
 * Haiku and Sonnet think at "low" effort; Opus keeps "medium" because people pick it for the best answers.
 */
export const CLAUDE_CHOICES: Record<ClaudeModelChoice, ClaudeOptions> = {
  haiku: { model: "claude-haiku-5-5", effort: "low", fallbacks: false, cacheSystemPrompt: true, maxBodyChars: 15_000 }, // Haiku has no fallback model
  sonnet: { model: "claude-sonnet-5-5", effort: "low", fallbacks: true, cacheSystemPrompt: true, maxBodyChars: 15_000 },
  opus: { model: "claude-opus-5-5", effort: "medium", fallbacks: true, cacheSystemPrompt: true, maxBodyChars: 15_000 },
};

/**
 * Asks Claude for a second opinion on an email. Used by the extension's background worker (user's own key)
 * and by the PhishGuard server (hosted credits, Claude Haiku).
 *
 * `dangerouslyAllowBrowser` is safe here: the key is the user's own, typed into the options page
 * and kept in this browser's extension storage. It isn't shipped to anyone else. (The SDK flag exists to stop
 * developers from putting *their* key into a public website.)
 */
export async function analyzeWithClaude(
  apiKey: string,
  email: EmailData,
  rules: AnalysisResult,
  makeClient: (apiKey: string) => Anthropic = (key) => new Anthropic({ apiKey: key, dangerouslyAllowBrowser: true }),
  options: ClaudeOptions = {},
): Promise<AiResponse> {
  const client = makeClient(apiKey);
  const { user, truncated } = buildUserPrompt(email, rules, { maxBodyChars: options.maxBodyChars });
  const useFallbacks = options.fallbacks ?? true;

  try {
    const response = await client.beta.messages.create({
      model: options.model ?? AI_MODEL,
      max_tokens: 16000,
      system: options.cacheSystemPrompt
        ? [{ type: "text", text: SYSTEM_PROMPT, cache_control: { type: "ephemeral" } }]
        : SYSTEM_PROMPT,
      messages: [{ role: "user", content: user }],
      output_config: { effort: options.effort ?? "medium", format: { type: "json_schema", schema: AI_OUTPUT_SCHEMA } },
      // If a safety classifier declines (rare for email analysis), the API retries on a suitable fallback model.
      ...(useFallbacks ? { betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" as const } : {}),
    });

    if (response.stop_reason === "refusal")
      return { ok: false, code: "refusal", message: "The AI declined to analyze this email. Rely on the rule-based score." };
    if (response.stop_reason === "max_tokens")
      return { ok: false, code: "bad-output", message: "The AI's answer was cut off. Try again." };

    const text = response.content.map((b) => (b.type === "text" ? b.text : "")).join("");
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      return { ok: false, code: "bad-output", message: "The AI returned an answer PhishGuard couldn't read. Try again." };
    }
    const analysis = validateAnalysis(parsed, email);
    if (!analysis) return { ok: false, code: "bad-output", message: "The AI's answer was incomplete. Try again." };

    return { ok: true, analysis, model: response.model, truncated };
  } catch (error) {
    if (error instanceof Anthropic.AuthenticationError || error instanceof Anthropic.PermissionDeniedError)
      return { ok: false, code: "auth", message: "Your Anthropic API key was rejected. Check it in PhishGuard's AI settings." };
    if (error instanceof Anthropic.RateLimitError)
      return { ok: false, code: "rate-limit", message: "Too many requests, or your API credit has run out. Wait a minute and try again." };
    if (error instanceof Anthropic.APIConnectionError)
      return { ok: false, code: "network", message: "Couldn't reach Anthropic. Check your internet connection and try again." };
    if (error instanceof Anthropic.APIError)
      return { ok: false, code: "other", message: `Anthropic API error ${error.status ?? ""}: ${error.message}` };
    return { ok: false, code: "other", message: error instanceof Error ? error.message : String(error) };
  }
}
