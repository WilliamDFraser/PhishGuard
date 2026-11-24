import type { AnalysisResult, EmailData } from "../core/models";
import { buildSmallPrompt, SMALL_OUTPUT_SCHEMA, SMALL_SYSTEM_PROMPT, smallAnswerToAnalysis } from "./smallModel";
import type { AiResponse, ChromeAiAvailability } from "./types";

/**
 * Chrome's built-in AI (Gemini Nano) through the Prompt API: https://developer.chrome.com/docs/ai/prompt-api
 * The model runs on the user's computer, so the email never leaves it, and it costs nothing.
 * Available to extensions from Chrome 138 on desktops with enough storage and memory.
 */

export const CHROME_AI_LABEL = "Chrome built-in AI (Gemini Nano, on your computer)";

// The model's context window is small, so send far less than to Claude. If it still doesn't fit, retry shorter.
const BODY_LIMITS = [3_000, 1_500];
// Low randomness: we want the same answer for the same email. (Sampling options are supported for extensions.)
const SAMPLING = { temperature: 0.2, topK: 3 };

const LANGUAGE_OPTIONS = {
  expectedInputs: [{ type: "text", languages: ["en"] }],
  expectedOutputs: [{ type: "text", languages: ["en"] }],
};

// Minimal typings for the parts of the Prompt API we use (not yet in TypeScript's DOM types).
export interface LanguageModelSession {
  prompt(input: string, options?: { responseConstraint?: object; signal?: AbortSignal }): Promise<string>;
  destroy(): void;
}
export interface LanguageModelStatic {
  availability(options?: object): Promise<string>;
  create(options?: object): Promise<LanguageModelSession>;
}

/** The Prompt API entry point in this context, if Chrome exposes it here. */
export function getLanguageModel(): LanguageModelStatic | undefined {
  return (globalThis as { LanguageModel?: LanguageModelStatic }).LanguageModel;
}

export async function chromeAiAvailability(lm = getLanguageModel()): Promise<ChromeAiAvailability> {
  if (!lm) return "unsupported";
  try {
    const a = await lm.availability(LANGUAGE_OPTIONS);
    return a === "available" || a === "downloadable" || a === "downloading" ? a : "unavailable";
  } catch {
    return "unavailable";
  }
}

/**
 * Downloads the model (a few GB, one time). Chrome only allows this right after a user click,
 * so call it from a button handler on an extension page. Reports progress from 0 to 1.
 */
export async function downloadChromeAi(onProgress: (fraction: number) => void, lm = getLanguageModel()): Promise<void> {
  if (!lm) throw new Error("This version of Chrome doesn't have built-in AI.");
  const session = await lm.create({
    ...LANGUAGE_OPTIONS,
    monitor(m: EventTarget) {
      m.addEventListener("downloadprogress", (e) => onProgress((e as ProgressEvent).loaded));
    },
  });
  session.destroy();
}

/**
 * Asks Chrome's on-device model for a second opinion. Uses the small-model prompt (focused questions) from
 * smallModel.ts, then builds the same kind of card as the bigger AIs.
 */
export async function analyzeWithChromeAi(email: EmailData, rules: AnalysisResult, lm = getLanguageModel()): Promise<AiResponse> {
  const availability = await chromeAiAvailability(lm);
  if (availability === "unsupported" || availability === "unavailable")
    return { ok: false, code: "unsupported", message: "Chrome's built-in AI isn't available on this computer. You can pick Gemini or Claude instead in PhishGuard's AI settings." };
  if (availability !== "available")
    return { ok: false, code: "not-set-up", message: "Chrome's built-in AI model hasn't finished downloading. Open PhishGuard's AI settings to download it." };

  let session: LanguageModelSession | undefined;
  try {
    const base = { ...LANGUAGE_OPTIONS, initialPrompts: [{ role: "system", content: SMALL_SYSTEM_PROMPT }] };
    try {
      session = await lm!.create({ ...base, ...SAMPLING });
    } catch {
      session = await lm!.create(base); // this Chrome doesn't accept sampling options: use its defaults
    }

    for (const maxBodyChars of BODY_LIMITS) {
      const { user, truncated } = buildSmallPrompt(email, rules, maxBodyChars);
      let text: string;
      try {
        text = await session.prompt(user, { responseConstraint: SMALL_OUTPUT_SCHEMA });
      } catch (e) {
        if (isQuotaError(e)) continue; // too long for the model: try again with a shorter excerpt
        throw e;
      }

      let parsed: unknown;
      try {
        parsed = JSON.parse(text);
      } catch {
        return { ok: false, code: "bad-output", message: "Chrome's AI returned an answer PhishGuard couldn't read. Try again." };
      }
      const analysis = smallAnswerToAnalysis(parsed, rules);
      if (!analysis) return { ok: false, code: "bad-output", message: "Chrome's AI gave an incomplete answer. Try again." };
      return { ok: true, analysis, model: CHROME_AI_LABEL, truncated };
    }
    return { ok: false, code: "too-long", message: "This email is too long for Chrome's built-in AI. Gemini or Claude can handle longer emails." };
  } catch (e) {
    return { ok: false, code: "other", message: `Chrome's built-in AI failed: ${e instanceof Error ? e.message : String(e)}` };
  } finally {
    session?.destroy();
  }
}

const isQuotaError = (e: unknown) =>
  e instanceof Error && (e.name === "QuotaExceededError" || /quota|too large|context/i.test(e.message));
