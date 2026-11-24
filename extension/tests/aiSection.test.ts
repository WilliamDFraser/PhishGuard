// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { analyze } from "../src/core/analyzer";
import { emptyEmail } from "../src/core/models";
import { mountAiSection, RELOAD_MESSAGE } from "../src/ui/aiSection";

const EMAIL = emptyEmail({ fromAddress: "a@b.com", subject: "Hi", textBody: "Hello." });
const RULES = analyze(EMAIL);
const READY = { enabled: true, provider: "claude", ready: true, autoRun: false };

/** Pretend to be Chrome's extension API. `connected` flips to false like after PhishGuard is reloaded. */
function fakeChrome() {
  const state = { connected: true };
  (globalThis as { chrome?: unknown }).chrome = {
    runtime: {
      get id() { return state.connected ? "phishguard" : undefined; },
      sendMessage: async (m: { type: string }) => {
        if (!state.connected) throw new Error("Extension context invalidated.");
        return m.type === "ai-status" ? READY : null;
      },
    },
  };
  return state;
}

const flush = () => new Promise((r) => setTimeout(r, 0));
afterEach(() => { delete (globalThis as { chrome?: unknown }).chrome; });

describe("AI section after PhishGuard is reloaded", () => {
  it("shows 'refresh this page' instead of throwing when Ask AI is clicked", async () => {
    const chromeState = fakeChrome();
    const box = document.createElement("div");
    document.body.append(box);
    await mountAiSection(box, EMAIL, RULES, "k1");
    expect(box.textContent).toContain("Ask AI for a second opinion");

    chromeState.connected = false; // the extension was reloaded while this page stayed open
    box.querySelector<HTMLButtonElement>(".pg-ai-btn")!.click();
    await flush();
    expect(box.textContent).toContain(RELOAD_MESSAGE);
  });

  it("shows the same message when AI settings is clicked", async () => {
    const chromeState = fakeChrome();
    const box = document.createElement("div");
    document.body.append(box);
    await mountAiSection(box, EMAIL, RULES, "k2");

    chromeState.connected = false;
    box.querySelector<HTMLButtonElement>(".pg-ai-btn-secondary")!.click();
    await flush();
    expect(box.textContent).toContain(RELOAD_MESSAGE);
  });

  it("quietly leaves the AI section out if the page was already disconnected", async () => {
    fakeChrome().connected = false;
    const box = document.createElement("div");
    await expect(mountAiSection(box, EMAIL, RULES, "k3")).resolves.toBeUndefined();
    expect(box.textContent).toBe("");
  });
});
