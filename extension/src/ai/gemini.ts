import { GoogleGenAI } from "@google/genai";
import type { AnalysisResult, EmailData } from "../core/models";
import { buildUserPrompt, SYSTEM_PROMPT, validateAnalysis } from "./prompt";
import { AI_OUTPUT_SCHEMA, type AiResponse } from "./types";

/**
 * Google Gemini through the Interactions API, using the user's own (free) key from Google AI Studio.
 * Runs in the extension's background worker only.
 *
 * The SDK defaults to the "v1" API, but Google's Interactions docs (and the "-latest" model aliases) use "v1beta",
 * so requests go to v1beta. Which models a key can use varies, so PhishGuard tries free-tier Flash models in order
 * and remembers the first one that works.
 */
export const GEMINI_API_VERSION = "v1beta";
export const GEMINI_MODELS = ["gemini-flash-latest", "gemini-3.8-flash", "gemini-3.6-flash", "gemini-3.5-flash", "gemini-3.1-flash-lite"];
export const GEMINI_MODEL = GEMINI_MODELS[0];
export const GEMINI_LABEL = "Google Gemini Flash";

/** The model that last worked, tried first next time (reset when the extension restarts). */
let workingModel: string | undefined;
export const resetGeminiModelCache = () => void (workingModel = undefined);

/** The parts of the SDK client this file uses (lets tests pass a fake). */
export interface GeminiClient {
  interactions: { create(params: Record<string, unknown>): Promise<{ output_text?: string; model?: string }> };
}

const defaultClient = (key: string) =>
  new GoogleGenAI({ apiKey: key, httpOptions: { apiVersion: GEMINI_API_VERSION } }) as unknown as GeminiClient;

export async function analyzeWithGemini(
  apiKey: string,
  email: EmailData,
  rules: AnalysisResult,
  makeClient: (apiKey: string) => GeminiClient = defaultClient,
): Promise<AiResponse> {
  const { user, truncated } = buildUserPrompt(email, rules);
  const client = makeClient(apiKey);
  const models = workingModel ? [workingModel, ...GEMINI_MODELS.filter((m) => m !== workingModel)] : GEMINI_MODELS;

  for (const model of models) {
    let interaction: { output_text?: string };
    try {
      interaction = await client.interactions.create({
        api_version: GEMINI_API_VERSION,
        model,
        system_instruction: SYSTEM_PROMPT,
        input: user,
        response_format: { type: "text", mime_type: "application/json", schema: AI_OUTPUT_SCHEMA },
        generation_config: { thinking_level: "low" },
        store: false, // don't keep this email in Google's interaction history
      });
    } catch (error) {
      if (isModelNotFound(error)) continue; // this key can't use that model: try the next one
      return geminiError(error);
    }
    workingModel = model;
    return readAnswer(interaction, email, truncated, model);
  }
  return {
    ok: false, code: "other",
    message: `None of PhishGuard's Gemini models (${GEMINI_MODELS.join(", ")}) are available to your key. Pick another AI in PhishGuard's AI settings, or tell the PhishGuard developers so they can update the model list.`,
  };
}

function isModelNotFound(error: unknown): boolean {
  const { status, reason, message } = readGoogleError(error);
  return status === 404 || reason === "NOT_FOUND" || /model .* not found/i.test(message ?? "");
}

function readAnswer(interaction: { output_text?: string }, email: EmailData, truncated: boolean, model: string): AiResponse {
  let parsed: unknown;
  try {
    parsed = JSON.parse(interaction.output_text ?? "");
  } catch {
    return { ok: false, code: "bad-output", message: "Gemini returned an answer PhishGuard couldn't read. Try again." };
  }
  const analysis = validateAnalysis(parsed, email);
  if (!analysis) return { ok: false, code: "bad-output", message: "Gemini's answer was incomplete. Try again." };
  return { ok: true, analysis, model: `${GEMINI_LABEL} (${model})`, truncated };
}

/**
 * The SDK's own error message is unhelpful ("400 API error occurred: {...}"); Google's real explanation is in the
 * response body, e.g. [{ "error": { "message": "API key not valid…", "status": "INVALID_ARGUMENT",
 * "details": [{ "reason": "API_KEY_INVALID" }] } }]. Pull out the message and reason.
 */
export function readGoogleError(error: unknown): { status?: number; message?: string; reason?: string } {
  const e = error as { status?: unknown; body?: unknown };
  const status = typeof e?.status === "number" ? e.status : undefined;
  try {
    const parsed = typeof e?.body === "string" ? JSON.parse(e.body) : e?.body;
    const err = (Array.isArray(parsed) ? parsed[0] : parsed)?.error;
    const reason = (err?.details as { reason?: string }[] | undefined)?.find((d) => d?.reason)?.reason ?? err?.status;
    return { status, message: typeof err?.message === "string" ? err.message : undefined, reason };
  } catch {
    return { status };
  }
}

const AUTH_REASONS = ["API_KEY_INVALID", "ACCESS_TOKEN_TYPE_UNSUPPORTED", "UNAUTHENTICATED", "PERMISSION_DENIED", "API_KEY_SERVICE_BLOCKED"];

function geminiError(error: unknown): AiResponse {
  const { status, message, reason } = readGoogleError(error);
  const google = message ? ` Google says: "${message}"` : "";

  if (status === 401 || status === 403 || (reason && AUTH_REASONS.includes(reason)))
    return { ok: false, code: "auth", message:
      `Your Gemini API key was rejected.${google} Create a new key at aistudio.google.com/apikey and paste it in PhishGuard's AI settings.` };
  if (status === 429)
    return { ok: false, code: "rate-limit", message: `You've hit Gemini's free-tier limit. Wait a bit (limits reset daily) and try again.${google}` };
  if (status === undefined && error instanceof TypeError)
    return { ok: false, code: "network", message: "Couldn't reach Google. Check your internet connection, then reload PhishGuard in chrome://extensions so it can reach Google's API." };
  const fallback = error instanceof Error ? error.message : String(error);
  return { ok: false, code: "other", message: `Gemini error${status ? ` ${status}` : ""}: ${message ?? fallback}` };
}
