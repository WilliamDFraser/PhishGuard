import { chromeAiAvailability, downloadChromeAi } from "../ai/chromeAi";
import { formatPrice, getBalance, startCheckout, type Balance } from "../ai/hosted";
import { DEFAULT_SETTINGS, loadSettings, looksLikeApiKey, looksLikeGeminiKey, saveSettings } from "../ai/settings";
import type { ClaudeModelChoice } from "../ai/claude";
import type { AiProvider, ChromeAiAvailability } from "../ai/types";

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const enabled = $<HTMLInputElement>("enabled");
const providerBox = $<HTMLFieldSetElement>("providerBox");
const radios = [...document.querySelectorAll<HTMLInputElement>("input[name=provider]")];
const chromePanel = $<HTMLDivElement>("chromePanel");
const claudePanel = $<HTMLDivElement>("claudePanel");
const geminiPanel = $<HTMLDivElement>("geminiPanel");
const phishguardPanel = $<HTMLDivElement>("phishguardPanel");
const balanceBox = $<HTMLDivElement>("balance");
const packsBox = $<HTMLDivElement>("packs");
const refreshBalance = $<HTMLButtonElement>("refreshBalance");
const donatePresets = $<HTMLDivElement>("donatePresets");
const donateAmount = $<HTMLInputElement>("donateAmount");
const donateOther = $<HTMLButtonElement>("donateOther");
const donateStatus = $<HTMLSpanElement>("donateStatus");
const geminiKey = $<HTMLInputElement>("geminiKey");
const toggleGeminiKey = $<HTMLButtonElement>("toggleGeminiKey");
const chromeStatus = $<HTMLDivElement>("chromeStatus");
const download = $<HTMLButtonElement>("download");
const progress = $<HTMLProgressElement>("progress");
const apiKey = $<HTMLInputElement>("apiKey");
const toggleKey = $<HTMLButtonElement>("toggleKey");
const autoRun = $<HTMLInputElement>("autoRun");
const save = $<HTMLButtonElement>("save");
const remove = $<HTMLButtonElement>("remove");
const status = $<HTMLSpanElement>("status");

let chromeState: ChromeAiAvailability = "unsupported";

const modelRadios = [...document.querySelectorAll<HTMLInputElement>("input[name=claudeModel]")];
const claudeSkill = $<HTMLSpanElement>("claudeSkill");
const claudeModel = (): ClaudeModelChoice => (modelRadios.find((r) => r.checked)?.value as ClaudeModelChoice) ?? "haiku";

/** Keeps the tag next to "Anthropic's Claude" in line with the chosen model. */
const CLAUDE_SKILL: Record<ClaudeModelChoice, [string, string]> = {
  haiku: ["Fast · good answers", "skill-good"],
  sonnet: ["Medium · very good answers", "skill-good"],
  opus: ["Slower · best answers", "skill-best"],
};
function updateClaudeSkill() {
  const [text, cls] = CLAUDE_SKILL[claudeModel()];
  claudeSkill.textContent = text;
  claudeSkill.className = `tag skill ${cls}`;
}
for (const r of modelRadios) r.addEventListener("change", updateClaudeSkill);

const provider = (): AiProvider => (radios.find((r) => r.checked)?.value as AiProvider) ?? "chrome";

function say(text: string, kind: "ok" | "err") {
  status.textContent = text;
  status.className = kind;
}

function updateVisibility() {
  providerBox.disabled = !enabled.checked;
  chromePanel.hidden = provider() !== "chrome";
  claudePanel.hidden = provider() !== "claude";
  geminiPanel.hidden = provider() !== "gemini";
  phishguardPanel.hidden = provider() !== "phishguard";
  if (!phishguardPanel.hidden && enabled.checked && !balanceLoaded) void loadBalance();
}

// ---------------------------------------------------------------- PhishGuard AI credits and donations

let balanceLoaded = false;

function button(label: string, onClick: () => void, className = ""): HTMLButtonElement {
  const b = document.createElement("button");
  b.type = "button";
  b.textContent = label;
  if (className) b.className = className;
  b.addEventListener("click", onClick);
  return b;
}

async function openCheckout(body: Parameters<typeof startCheckout>[0], statusEl: HTMLElement) {
  statusEl.textContent = "Opening secure checkout…";
  statusEl.className = "";
  try {
    await chrome.tabs.create({ url: await startCheckout(body) });
    statusEl.textContent = body.kind === "donation" ? "Thank you! Finish the donation in the new tab." : "Finish paying in the new tab, then click refresh.";
  } catch (e) {
    statusEl.textContent = e instanceof Error ? e.message : String(e);
    statusEl.className = "err";
  }
}

function showBalance(b: Balance) {
  balanceBox.className = "balance";
  balanceBox.textContent = `You have ${b.credits} PhishGuard AI check${b.credits === 1 ? "" : "s"} left.`;
  packsBox.replaceChildren(...b.packs.map((p) => {
    const row = document.createElement("div");
    row.className = "pack";
    const text = document.createElement("div");
    const name = document.createElement("div");
    name.className = "pack-name";
    name.textContent = p.name;
    const each = document.createElement("div");
    each.className = "pack-each";
    each.textContent = `about ${(p.priceCents / p.credits).toFixed(2)}¢ per check`;
    text.append(name, each);
    const buy = button(`Buy for ${formatPrice(p.priceCents)}`, () => void openCheckout({ kind: "credits", packId: p.id }, balanceBox));
    buy.disabled = !b.paymentsEnabled;
    row.append(text, buy);
    return row;
  }));
  if (!b.paymentsEnabled) balanceBox.textContent += " (Buying more isn't available on this server yet.)";
  showDonationPresets(b.donationPresets);
}

async function loadBalance() {
  balanceLoaded = true;
  balanceBox.className = "balance";
  balanceBox.textContent = "Loading your balance…";
  try {
    showBalance(await getBalance());
  } catch (e) {
    balanceLoaded = false;
    balanceBox.className = "balance err";
    balanceBox.textContent = `Couldn't reach PhishGuard AI: ${e instanceof Error ? e.message : String(e)}`;
  }
}

function showDonationPresets(presets: number[]) {
  donatePresets.replaceChildren(...presets.map((cents) =>
    button(`Donate ${formatPrice(cents)}`, () => void openCheckout({ kind: "donation", amountCents: cents }, donateStatus), "secondary")));
}

refreshBalance.addEventListener("click", () => void loadBalance());
showDonationPresets([200, 500, 1000]); // replaced by the server's list once the balance loads

donateOther.addEventListener("click", () => {
  const dollars = Number(donateAmount.value);
  if (!Number.isFinite(dollars) || dollars < 1 || dollars > 500) {
    donateStatus.textContent = "Enter an amount from $1 to $500.";
    donateStatus.className = "err";
    return;
  }
  void openCheckout({ kind: "donation", amountCents: Math.round(dollars * 100) }, donateStatus);
});

const CHROME_MESSAGES: Record<ChromeAiAvailability, [string, "ok" | "err" | ""]> = {
  available: ["Ready. Chrome's AI model is downloaded on this computer.", "ok"],
  downloadable: ["Your computer supports it. Download the model once to start using it.", ""],
  downloading: ["The model is downloading…", ""],
  unavailable: ["This computer doesn't meet the requirements for Chrome's built-in AI (storage, memory or graphics). Pick Gemini or Claude instead.", "err"],
  unsupported: ["This version of Chrome doesn't have built-in AI. Update to Chrome 138 or newer, or pick another AI below.", "err"],
};

function showChromeState(state: ChromeAiAvailability) {
  chromeState = state;
  const [text, kind] = CHROME_MESSAGES[state];
  chromeStatus.textContent = text;
  chromeStatus.className = kind;
  download.hidden = state !== "downloadable" && state !== "downloading";
  download.disabled = state === "downloading";
}

download.addEventListener("click", async () => {
  // This click is what Chrome requires before it will start the download.
  download.disabled = true;
  progress.hidden = false;
  showChromeState("downloading");
  try {
    await downloadChromeAi((fraction) => {
      progress.value = fraction;
      chromeStatus.textContent = `The model is downloading… ${Math.round(fraction * 100)}%`;
    });
    showChromeState(await chromeAiAvailability());
  } catch (e) {
    chromeStatus.textContent = `Download failed: ${e instanceof Error ? e.message : String(e)}`;
    chromeStatus.className = "err";
    download.disabled = false;
  } finally {
    progress.hidden = true;
  }
});

updateVisibility(); // correct initial state even before saved settings load
void loadSettings().then((s) => {
  enabled.checked = s.enabled;
  for (const r of radios) r.checked = r.value === s.provider;
  apiKey.value = s.apiKey;
  for (const r of modelRadios) r.checked = r.value === s.claudeModel;
  updateClaudeSkill();
  geminiKey.value = s.geminiApiKey;
  autoRun.checked = s.autoRun;
  updateVisibility();
});
void chromeAiAvailability().then(showChromeState);

enabled.addEventListener("change", updateVisibility);
for (const r of radios) r.addEventListener("change", updateVisibility);

function showHide(input: HTMLInputElement, btn: HTMLButtonElement) {
  btn.addEventListener("click", () => {
    const show = input.type === "password";
    input.type = show ? "text" : "password";
    btn.textContent = show ? "Hide" : "Show";
  });
}
showHide(apiKey, toggleKey);
showHide(geminiKey, toggleGeminiKey);

save.addEventListener("click", async () => {
  const key = apiKey.value.trim();
  const gKey = geminiKey.value.trim();
  const p = provider();
  if (enabled.checked && p === "claude" && !key) return say("Add your API key to use Claude.", "err");
  if (enabled.checked && p === "gemini" && !gKey) return say("Add your free Gemini API key to use Gemini.", "err");
  if (key && !looksLikeApiKey(key)) return say("That doesn't look like an Anthropic API key (they start with sk-ant-).", "err");
  if (gKey && !looksLikeGeminiKey(gKey)) return say("That doesn't look like a Gemini API key. Copy the whole key from AI Studio (it usually starts with AQ.).", "err");
  await saveSettings({ enabled: enabled.checked, provider: p, apiKey: key, claudeModel: claudeModel(), geminiApiKey: gKey, autoRun: autoRun.checked });

  if (!enabled.checked) return say("Saved. AI second opinion is off.", "ok");
  if (p === "phishguard") void loadBalance();
  if (p === "chrome" && chromeState !== "available")
    return say(chromeState === "downloadable" || chromeState === "downloading"
      ? "Saved. Download the model above to start using it."
      : "Saved, but Chrome's built-in AI won't work on this computer. Consider Gemini or Claude instead.", "err");
  say("Saved. Open an email to try it.", "ok");
});

remove.addEventListener("click", async () => {
  await saveSettings(DEFAULT_SETTINGS);
  enabled.checked = false;
  for (const r of radios) r.checked = r.value === DEFAULT_SETTINGS.provider;
  apiKey.value = "";
  for (const r of modelRadios) r.checked = r.value === DEFAULT_SETTINGS.claudeModel;
  updateClaudeSkill();
  geminiKey.value = "";
  autoRun.checked = false;
  updateVisibility();
  say("AI settings reset and API keys removed.", "ok");
});
