import type { AnalysisResult, EmailData } from "../core/models";
import type { AiMessage, AiResponse, AiStatus } from "../ai/types";
import { renderAiLoading, renderAiPrompt, renderAiResult, type AiHandlers } from "./aiRender";

/** AI answers already received this page session, so re-rendering a card doesn't pay for a second request. */
const cache = new Map<string, AiResponse>();
/** Requests in flight, so two renders of the same email share one request. */
const pending = new Map<string, Promise<AiResponse>>();

/**
 * True while this page's copy of PhishGuard is still connected to the extension. After PhishGuard is reloaded
 * or updated, scripts already running in open Gmail/Outlook tabs are cut off ("Extension context invalidated")
 * until the page is refreshed.
 */
export const extensionConnected = () => {
  try {
    return !!chrome.runtime?.id;
  } catch {
    return false;
  }
};

export const RELOAD_MESSAGE = "PhishGuard was updated. Refresh this page to keep using it.";

/** chrome.runtime.sendMessage, but a disconnected extension becomes a normal rejected promise instead of a throw. */
function send<T>(message: AiMessage): Promise<T> {
  if (!extensionConnected()) return Promise.reject(new Error(RELOAD_MESSAGE));
  try {
    return chrome.runtime.sendMessage(message) as Promise<T>;
  } catch (e) {
    return Promise.reject(e);
  }
}

const describe = (e: unknown) => {
  const text = e instanceof Error ? e.message : String(e);
  return !extensionConnected() || /context invalidated/i.test(text) ? RELOAD_MESSAGE : `PhishGuard couldn't reach its background worker: ${text}`;
};

/**
 * Fills `container` with the AI second-opinion section for one email and keeps it up to date:
 * prompt/button -> loading -> result (or error with retry).
 * `cacheKey` identifies the email (same key = same answer reused).
 */
export async function mountAiSection(container: HTMLElement, email: EmailData, rules: AnalysisResult, cacheKey: string) {
  const handlers: AiHandlers = {
    run: () => void run(),
    openSettings: () => void send({ type: "open-options" }).catch((e) =>
      container.replaceChildren(renderAiResult({ ok: false, code: "other", message: describe(e) }, handlers))),
  };

  async function run() {
    container.replaceChildren(renderAiLoading());
    let request = pending.get(cacheKey);
    if (!request) {
      request = send<AiResponse>({ type: "ai-analyze", email, rules }).catch((e): AiResponse => ({
        ok: false, code: "other", message: describe(e),
      }));
      pending.set(cacheKey, request);
    }
    const resp = await request;
    pending.delete(cacheKey);
    if (resp.ok) cache.set(cacheKey, resp);
    if (container.isConnected) container.replaceChildren(renderAiResult(resp, handlers));
  }

  const cached = cache.get(cacheKey);
  if (cached) return container.replaceChildren(renderAiResult(cached, handlers));
  if (pending.has(cacheKey)) return run();

  let status: AiStatus;
  try {
    status = await send<AiStatus>({ type: "ai-status" });
  } catch {
    return; // extension was reloaded or background unavailable: leave the AI section out
  }
  if (status.enabled && status.ready && status.autoRun) return run();
  container.replaceChildren(renderAiPrompt(status, handlers));
}
