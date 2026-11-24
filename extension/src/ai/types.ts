import type { AnalysisResult, EmailData } from "../core/models";

/** The model used for the AI second opinion. */
export const AI_MODEL = "claude-opus-5-5";

export type AiSeverity = "high" | "medium" | "low" | "reassuring";

/** One point the AI raises, in plain language. */
export interface AiReason {
  title: string;
  explanation: string;
  /** Exact text from the email this point is about ("" if none). Removed if it isn't really in the email. */
  quote: string;
  severity: AiSeverity;
}

export interface AiAnalysis {
  /** 0 = certainly phishing, 100 = certainly safe (same scale as the rule-based score). */
  score: number;
  summary: string;
  reasons: AiReason[];
  /** What the user should do next. */
  advice: string;
}

export type AiErrorCode =
  | "not-set-up" | "unsupported" | "auth" | "rate-limit" | "network" | "refusal" | "too-long" | "bad-output" | "no-credits" | "other";

export type AiResponse =
  | { ok: true; analysis: AiAnalysis; model: string; truncated: boolean; /** Extra line for the card, e.g. credits left. */ note?: string }
  | { ok: false; code: AiErrorCode; message: string };

/**
 * Which AI gives the second opinion.
 * - "chrome": Chrome's built-in on-device model (Gemini Nano). Free, private, needs a capable computer.
 * - "gemini": Google Gemini Flash with the user's own free AI Studio key. Smarter; the free tier lets Google use the data.
 * - "claude": Anthropic's Claude with the user's own API key. Strongest, costs a few cents per check.
 * - "phishguard": PhishGuard AI, our server running Claude Haiku. Pay-as-you-go credit packs, nothing to set up.
 */
export type AiProvider = "chrome" | "gemini" | "claude" | "phishguard";

/**
 * State of Chrome's built-in model, from LanguageModel.availability(), plus "unsupported" when this Chrome
 * doesn't have the Prompt API at all (older than Chrome 138, or not exposed in this context).
 */
export type ChromeAiAvailability = "available" | "downloadable" | "downloading" | "unavailable" | "unsupported";

/** What the content script / popup may know about AI settings. The API key itself never leaves the background worker. */
export interface AiStatus {
  enabled: boolean;
  provider: AiProvider;
  /** True when "Ask AI" will work right now (key saved, or Chrome's model downloaded). */
  ready: boolean;
  /** Only for provider "chrome". */
  chromeAvailability?: ChromeAiAvailability;
  /** Only for provider "phishguard": checks left (undefined if the server couldn't be reached). */
  credits?: number;
  autoRun: boolean;
}

/** Messages sent to the background worker with chrome.runtime.sendMessage. */
export type AiMessage =
  | { type: "ai-status" }
  | { type: "ai-analyze"; email: EmailData; rules: AnalysisResult }
  | { type: "open-options" };

/** Messages from the background worker to the hidden offscreen page that runs Chrome's model when the worker can't. */
export type OffscreenMessage =
  | { target: "offscreen"; type: "chrome-ai-availability" }
  | { target: "offscreen"; type: "chrome-ai-analyze"; email: EmailData; rules: AnalysisResult };

/** JSON schema the model's answer must follow (structured outputs). */
export const AI_OUTPUT_SCHEMA = {
  type: "object",
  properties: {
    score: { type: "integer", description: "0 = certainly phishing or a scam, 100 = certainly safe." },
    summary: { type: "string", description: "One or two plain-language sentences explaining the overall judgement." },
    reasons: {
      type: "array",
      description: "2 to 6 specific points behind the score, most important first.",
      items: {
        type: "object",
        properties: {
          title: { type: "string", description: "Short label, under 8 words." },
          explanation: { type: "string", description: "One or two sentences a non-technical person understands." },
          quote: { type: "string", description: "Exact text copied from the email that this point is about, or an empty string." },
          severity: { type: "string", enum: ["high", "medium", "low", "reassuring"] },
        },
        required: ["title", "explanation", "quote", "severity"],
        additionalProperties: false,
      },
    },
    advice: { type: "string", description: "What the reader should do next, in one or two sentences." },
  },
  required: ["score", "summary", "reasons", "advice"],
  additionalProperties: false,
} as const;
