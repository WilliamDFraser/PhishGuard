import { analyzeWithChromeAi, chromeAiAvailability } from "../ai/chromeAi";
import type { OffscreenMessage } from "../ai/types";

/**
 * Hidden page the background worker opens when it can't reach Chrome's built-in AI itself.
 * It only answers messages addressed to it ("target: offscreen") from PhishGuard.
 */
chrome.runtime.onMessage.addListener((message: OffscreenMessage, sender, sendResponse) => {
  if (sender.id !== chrome.runtime.id || message?.target !== "offscreen") return false;

  const work = message.type === "chrome-ai-availability"
    ? chromeAiAvailability()
    : analyzeWithChromeAi(message.email, message.rules);
  work.then(sendResponse, (e) =>
    sendResponse({ ok: false, code: "other", message: e instanceof Error ? e.message : String(e) }));
  return true;
});
