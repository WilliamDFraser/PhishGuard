import type { ClaudeModelChoice } from "./claude";
import type { AiProvider } from "./types";

/**
 * AI settings, kept in chrome.storage.local: stored only in this browser profile, never synced to other devices.
 * Only the options page and the background worker touch the API key.
 */
export interface AiSettings {
  /** The user turned the AI second opinion on (it's off until they do). */
  enabled: boolean;
  /** Which AI to use. Chrome's built-in AI is the free default. */
  provider: AiProvider;
  /** The user's own Anthropic API key (only for provider "claude"). */
  apiKey: string;
  /** Which Claude model to use with the user's own key. Haiku (cheapest) by default. */
  claudeModel: ClaudeModelChoice;
  /** The user's own Google AI Studio key (only for provider "gemini"). */
  geminiApiKey: string;
  /** Ask the AI automatically for every opened email, instead of waiting for a button click. */
  autoRun: boolean;
}

export const DEFAULT_SETTINGS: AiSettings = { enabled: false, provider: "chrome", apiKey: "", claudeModel: "haiku", geminiApiKey: "", autoRun: false };

const KEY = "aiSettings";

export async function loadSettings(): Promise<AiSettings> {
  const stored = (await chrome.storage.local.get(KEY))[KEY] as Partial<AiSettings> | undefined;
  // Settings saved before the provider choice existed had only Claude, so keep those users on Claude.
  const provider: AiProvider = stored?.provider ?? (stored?.apiKey ? "claude" : DEFAULT_SETTINGS.provider);
  return { ...DEFAULT_SETTINGS, ...stored, provider };
}

export async function saveSettings(settings: AiSettings): Promise<void> {
  await chrome.storage.local.set({ [KEY]: settings });
}

/** Anthropic keys start with "sk-ant-". Catches pasting the wrong thing; the API does the real check. */
export const looksLikeApiKey = (key: string) => /^sk-ant-[A-Za-z0-9_-]{20,}$/.test(key.trim());

/**
 * Loose sanity check for Google AI Studio keys. New keys start with "AQ.", older ones with "AIza", and Google has
 * changed the format before, so only catch obvious mistakes (spaces, too short, an Anthropic key in the wrong box).
 * Google does the real check when the key is used.
 */
export const looksLikeGeminiKey = (key: string) => {
  const k = key.trim();
  return k.length >= 20 && !/\s/.test(k) && !k.startsWith("sk-ant-");
};
