import { analyzeWithClaude, CLAUDE_CHOICES } from "../ai/claude";
import { analyzeWithChromeAi, chromeAiAvailability, getLanguageModel } from "../ai/chromeAi";
import { analyzeWithGemini } from "../ai/gemini";
import { analyzeHosted, getBalance } from "../ai/hosted";
import { loadSettings } from "../ai/settings";
import type { AiMessage, AiResponse, AiStatus, ChromeAiAvailability, OffscreenMessage } from "../ai/types";
import type { AnalysisResult, EmailData } from "../core/models";

/**
 * Background service worker. It's the only part of PhishGuard that reads the API key or talks to
 * an AI, so Gmail/Outlook pages (and the content script running in them) never see the key.
 */
chrome.runtime.onMessage.addListener((message: AiMessage | OffscreenMessage, sender, sendResponse) => {
  if (sender.id !== chrome.runtime.id) return false; // only accept messages from PhishGuard itself
  if ("target" in message) return false; // meant for the offscreen page

  handle(message).then(sendResponse, (e) =>
    sendResponse({ ok: false, code: "other", message: e instanceof Error ? e.message : String(e) } satisfies AiResponse));
  return true; // keep the channel open for the async reply
});

async function handle(message: AiMessage): Promise<AiStatus | AiResponse | null> {
  switch (message.type) {
    case "ai-status": {
      const s = await loadSettings();
      if (s.provider === "claude") return { enabled: s.enabled, provider: "claude", ready: !!s.apiKey, autoRun: s.autoRun };
      if (s.provider === "gemini") return { enabled: s.enabled, provider: "gemini", ready: !!s.geminiApiKey, autoRun: s.autoRun };
      if (s.provider === "phishguard") {
        const credits = s.enabled ? await getBalance().then((b) => b.credits, () => undefined) : undefined;
        // If the server can't be reached right now, still offer the button; the check will explain any problem.
        return { enabled: s.enabled, provider: "phishguard", ready: credits !== 0, credits, autoRun: s.autoRun };
      }
      const chromeAvailability = s.enabled ? await chromeAi.availability() : undefined;
      return { enabled: s.enabled, provider: "chrome", ready: chromeAvailability === "available", chromeAvailability, autoRun: s.autoRun };
    }
    case "ai-analyze": {
      const s = await loadSettings();
      if (!s.enabled) return { ok: false, code: "not-set-up", message: "AI analysis isn't turned on yet." };
      if (s.provider === "chrome") return chromeAi.analyze(message.email, message.rules);
      if (s.provider === "phishguard") return analyzeHosted(message.email, message.rules);
      if (s.provider === "gemini") {
        if (!s.geminiApiKey) return { ok: false, code: "not-set-up", message: "Add your free Gemini API key in PhishGuard's AI settings." };
        return analyzeWithGemini(s.geminiApiKey, message.email, message.rules);
      }
      if (!s.apiKey) return { ok: false, code: "not-set-up", message: "Add your Anthropic API key in PhishGuard's AI settings." };
      return analyzeWithClaude(s.apiKey, message.email, message.rules, undefined, CLAUDE_CHOICES[s.claudeModel] ?? CLAUDE_CHOICES.haiku);
    }
    case "open-options":
      await chrome.runtime.openOptionsPage();
      return null;
  }
}

/**
 * Chrome's built-in AI, run here if this worker can see the Prompt API, otherwise in a hidden
 * offscreen extension page (a normal window context, which always has it on supported Chrome versions).
 */
const chromeAi = {
  async availability(): Promise<ChromeAiAvailability> {
    if (getLanguageModel()) return chromeAiAvailability();
    return (await viaOffscreen<ChromeAiAvailability>({ target: "offscreen", type: "chrome-ai-availability" })) ?? "unsupported";
  },
  async analyze(email: EmailData, rules: AnalysisResult): Promise<AiResponse> {
    if (getLanguageModel()) return analyzeWithChromeAi(email, rules);
    return (await viaOffscreen<AiResponse>({ target: "offscreen", type: "chrome-ai-analyze", email, rules })) ??
      { ok: false, code: "unsupported", message: "Chrome's built-in AI isn't available in this version of Chrome." };
  },
};

async function viaOffscreen<T>(message: OffscreenMessage): Promise<T | undefined> {
  if (!chrome.offscreen) return undefined;
  const url = chrome.runtime.getURL("offscreen.html");
  const existing = await chrome.runtime.getContexts({ contextTypes: [chrome.runtime.ContextType.OFFSCREEN_DOCUMENT], documentUrls: [url] });
  if (existing.length === 0) {
    try {
      await chrome.offscreen.createDocument({
        url,
        reasons: [chrome.offscreen.Reason.WORKERS],
        justification: "Runs Chrome's built-in AI model, which is only available in window contexts.",
      });
    } catch (e) {
      // Another request may have created it at the same moment; anything else is a real failure.
      if (!String(e).includes("single offscreen")) throw e;
    }
  }
  return chrome.runtime.sendMessage(message) as Promise<T>;
}
