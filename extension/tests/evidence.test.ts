import { describe, expect, it } from "vitest";
import { emptyEmail } from "../src/core/models";
import { snippetAt } from "../src/core/evidence";
import { grammarAnalyzer } from "../src/core/analyzers/grammar";
import { languageAnalyzer } from "../src/core/analyzers/language";
import { linkAnalyzer } from "../src/core/analyzers/links";
import { senderAnalyzer } from "../src/core/analyzers/sender";

const SHOUTY =
  "Hello there. Your ACCOUNT needs attention today. Please VERIFY the details we sent before the end of " +
  "the week. This is IMPORTANT and you must ACT soon. We will send another ACCOUNT notice tomorrow morning.";

describe("evidence", () => {
  it("lists each ALL-CAPS word once, with how often it appears and where", () => {
    const [f] = grammarAnalyzer.analyze(emptyEmail({ textBody: SHOUTY }));
    const caps = f.evidence!.filter((e) => e.kind === "ALL-CAPS words");
    expect(caps.map((e) => e.text)).toEqual(['"ACCOUNT" (2 times)', '"VERIFY"', '"IMPORTANT"']);
    expect(caps[0].context).toMatchObject({ match: "ACCOUNT" });
    expect(caps[0].context!.before).toContain("Your");
  });

  it("shows each misspelling with its correction and surrounding text", () => {
    const [f] = grammarAnalyzer.analyze(emptyEmail({ textBody: "Please log in to your acount and update it untill Friday." }));
    const spelling = f.evidence!.filter((e) => e.kind === "Misspelled words");
    expect(spelling.map((e) => e.text)).toEqual(['"acount" → "account"', '"untill" → "until"']);
    expect(spelling[0].context).toEqual({ before: "Please log in to your ", match: "acount", after: " and update it untill Friday." });
  });

  it("shows every matched pressure phrase in context, in the email's original wording", () => {
    const [f] = languageAnalyzer.analyze(emptyEmail({ textBody: "Final notice.\nPlease reply\nIMMEDIATELY or act now." }))
      .filter((x) => x.title === "Pressure to act fast");
    expect(f.evidence!.map((e) => e.text)).toEqual(['"IMMEDIATELY"', '"act now"', '"Final notice"']);
  });

  it("shows the real destination and the text the email displayed for a link", () => {
    const [f] = linkAnalyzer.analyze(emptyEmail({
      links: [{ href: "https://evil.com/login", displayText: "https://www.chase.com" }],
    }));
    expect(f.evidence).toEqual([
      { kind: "Real destination", text: "https://evil.com/login" },
      { kind: "Text shown in the email", text: "https://www.chase.com" },
    ]);
  });

  it("collects every link that triggered the same rule on the same site", () => {
    const [f] = linkAnalyzer.analyze(emptyEmail({ links: [{ href: "http://10.0.0.5/a" }, { href: "http://10.0.0.5/b" }] }))
      .filter((x) => x.title.includes("IP address"));
    expect(f.evidence!.map((e) => e.text)).toEqual(["http://10.0.0.5/a", "http://10.0.0.5/b"]);
  });

  it("shows the sender details and the brand's real domains for a lookalike sender", () => {
    const [f] = senderAnalyzer.analyze(emptyEmail({ fromName: "PayPal", fromAddress: "help@paypa1.com" }))
      .filter((x) => x.title === "Lookalike sender domain");
    expect(f.evidence!.map((e) => e.text)).toEqual([
      "Display name: PayPal", "Address: help@paypa1.com", "paypal.com, paypal.ca, paypal.me",
    ]);
  });

  it("trims snippets to whole words and marks cut-offs with an ellipsis", () => {
    const text = "one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen";
    const s = snippetAt(text, text.indexOf("eight"), 5, 12);
    expect(s.match).toBe("eight");
    expect(s.before.startsWith("…")).toBe(true);
    expect(s.after.endsWith("…")).toBe(true);
    expect(s.before).not.toMatch(/…\S*ve /); // no half words like "ve"
  });
});
