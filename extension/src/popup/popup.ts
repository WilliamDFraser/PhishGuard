import { analyze } from "../core/analyzer";
import type { EmailData } from "../core/models";
import { parseEml, parseText } from "../core/parser";
import { RESULT_CSS, renderResult } from "../ui/render";
import { AI_CSS } from "../ui/aiRender";
import { mountAiSection } from "../ui/aiSection";

const input = document.getElementById("input") as HTMLTextAreaElement;
const button = document.getElementById("analyze") as HTMLButtonElement;
const file = document.getElementById("file") as HTMLInputElement;
const resultBox = document.getElementById("result") as HTMLDivElement;
const errorBox = document.getElementById("error") as HTMLDivElement;

const style = document.createElement("style");
style.textContent = RESULT_CSS + AI_CSS;
document.head.append(style);

let checks = 0;

function show(email: EmailData) {
  errorBox.hidden = true;
  const result = analyze(email);
  const note = result.limited
    ? "Sender authentication (SPF/DKIM/DMARC) couldn't be checked. Open the saved .eml file for the most complete result."
    : undefined;
  const card = renderResult(result, { note });
  const ai = document.createElement("div");
  card.append(ai);
  resultBox.replaceChildren(card);
  void mountAiSection(ai, email, result, `popup-${++checks}`);
}

function fail(message: string) {
  errorBox.textContent = message;
  errorBox.hidden = false;
}

async function run(parse: () => Promise<EmailData>) {
  button.disabled = true;
  try {
    show(await parse());
  } catch (e) {
    fail(`Couldn't read that email: ${e instanceof Error ? e.message : String(e)}`);
  } finally {
    button.disabled = false;
  }
}

button.addEventListener("click", () => {
  const text = input.value.trim();
  if (!text) return fail("Paste an email first.");
  void run(() => parseText(text));
});

file.addEventListener("change", () => {
  const f = file.files?.[0];
  if (!f) return;
  input.value = "";
  void run(async () => parseEml(await f.arrayBuffer()));
  file.value = "";
});

// Always-available shortcut to the AI settings page (the popup is an extension page, so it can open it directly).
document.getElementById("aiSettings")!.addEventListener("click", () => void chrome.runtime.openOptionsPage());
