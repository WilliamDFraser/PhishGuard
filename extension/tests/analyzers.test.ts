import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { analyzeEml, analyzeText, verdictFor } from "../src/core/analyzer";
import { findImitatedBrand, registrableDomain } from "../src/core/domainUtils";
import { emptyEmail, type Finding, type LinkInfo } from "../src/core/models";
import { senderAnalyzer } from "../src/core/analyzers/sender";
import { linkAnalyzer, unwrapRedirect } from "../src/core/analyzers/links";
import { languageAnalyzer } from "../src/core/analyzers/language";
import { grammarAnalyzer } from "../src/core/analyzers/grammar";
import { attachmentAnalyzer } from "../src/core/analyzers/attachments";

const sample = (name: string) => readFileSync(new URL(`../../samples/${name}`, import.meta.url), "utf8");
const titles = (fs: Finding[]) => fs.map((f) => f.title);

describe("domainUtils", () => {
  it.each([
    ["paypa1.com", "paypal"],
    ["paypal-secure.com", "paypal"],
    ["rnicrosoft.com", "microsoft"],
    ["amaz0n-support.net", "amazon"],
    ["netfiix.com", "netflix"],
  ])("detects lookalike %s", (host, brand) => expect(findImitatedBrand(host)).toBe(brand));

  it.each(["paypal.com", "www.paypal.com", "login.microsoftonline.com", "applebees.com", "github.com", "amazon.co.uk"])(
    "does not flag %s", (host) => expect(findImitatedBrand(host)).toBeUndefined());

  it.each([
    ["login.secure.paypal.com", "paypal.com"],
    ["www.bbc.co.uk", "bbc.co.uk"],
    ["paypal.com.evil.xyz", "evil.xyz"],
  ])("registrable domain of %s", (host, expected) => expect(registrableDomain(host)).toBe(expected));
});

describe("sender", () => {
  const run = (fromName: string | undefined, fromAddress: string, replyToAddress?: string) =>
    titles(senderAnalyzer.analyze(emptyEmail({ fromName, fromAddress, replyToAddress })));

  it("flags brand display name on free email", () =>
    expect(run("Netflix Billing", "netflix.billing99@gmail.com").join()).toContain("Display name"));
  it("passes a real brand sender", () => expect(run("PayPal", "service@paypal.com")).toEqual([]));
  it("flags different Reply-To", () => expect(run("Bob", "bob@company.com", "bob@other.net").join()).toContain("Reply-To"));
  it("flags fake address in display name", () =>
    expect(run("support@apple.com", "x@evil.ru").join()).toContain("Fake address"));
  it("skips when only body text is known", () =>
    expect(senderAnalyzer.analyze(emptyEmail({ hasHeaders: false }))).toEqual([]));
});

describe("links", () => {
  const run = (...links: LinkInfo[]) => titles(linkAnalyzer.analyze(emptyEmail({ links }))).join("|");

  it("flags mismatched link text", () =>
    expect(run({ href: "https://evil.com/login", displayText: "https://www.chase.com" })).toContain("doesn't match"));
  it("flags IP links", () => expect(run({ href: "http://10.0.0.5/bank" })).toContain("IP address"));
  it("flags the @ trick", () => expect(run({ href: "https://paypal.com@evil.com/" })).toContain("'@'"));
  it("flags shorteners", () => expect(run({ href: "https://bit.ly/abc" })).toContain("Shortened"));
  it("passes normal links", () =>
    expect(run({ href: "https://github.com/settings/keys", displayText: "review your keys" })).toBe(""));

  it("looks through Gmail and Outlook redirect wrappers", () => {
    expect(unwrapRedirect("https://www.google.com/url?q=http://paypa1.com/x&sa=D")).toBe("http://paypa1.com/x");
    expect(unwrapRedirect("https://nam02.safelinks.protection.outlook.com/?url=https%3A%2F%2Fevil.xyz%2F&data=1"))
      .toBe("https://evil.xyz/");
    expect(run({ href: "https://www.google.com/url?q=http://paypa1-login.com/" })).toContain("Lookalike");
  });
});

describe("language and grammar", () => {
  it("flags urgency, threats and credential requests", () => {
    const t = titles(languageAnalyzer.analyze(emptyEmail({
      textBody: "Act now! Verify your account within 24 hours or it will be closed.",
    })));
    expect(t).toContain("Pressure to act fast");
    expect(t).toContain("Asks for sensitive information");
    expect(t).toContain("Threatens consequences");
  });

  it("flags misspellings and caps the penalty", () => {
    const [f, ...rest] = grammarAnalyzer.analyze(emptyEmail({
      textBody: "kindly recieve the pasword for you acount. Your account have been suspend untill tomorow . ok . thanks!!",
    }));
    expect(rest).toEqual([]);
    expect(f.detail).toContain("recieve");
    expect(f.penalty).toBeGreaterThan(0);
    expect(f.penalty).toBeLessThanOrEqual(25);
  });

  it("passes clean text", () =>
    expect(grammarAnalyzer.analyze(emptyEmail({
      textBody: "Hi Sam, your order has shipped and should arrive on Friday. Thanks for shopping with us.",
    }))).toEqual([]));
});

describe("attachments", () => {
  it.each([
    ["report.pdf.exe", "Disguised"],
    ["setup.exe", "Dangerous"],
    ["login.html", "Web page"],
    ["budget.xlsm", "macros"],
  ])("flags %s", (file, part) =>
    expect(titles(attachmentAnalyzer.analyze(emptyEmail({ attachmentNames: [file] }))).join()).toContain(part));
});

describe("end to end", () => {
  it("phishing sample scores low", async () => expect((await analyzeEml(sample("phishing-paypal.eml"))).score).toBeLessThan(30));
  it("legit sample scores high", async () =>
    expect((await analyzeEml(sample("legit-newsletter.eml"))).score).toBeGreaterThanOrEqual(80));
  it("malicious attachment sample scores low", async () =>
    expect((await analyzeEml(sample("invoice-attachment.eml"))).score).toBeLessThan(60));
  // Body-only text can't lose Sender/Authentication points, so "Suspicious or worse" is the bar here.
  it("prize scam scores low", async () =>
    expect((await analyzeText(sample("prize-scam.txt"))).score).toBeLessThanOrEqual(30));
  it("pasted body without headers isn't penalized for missing sender", async () =>
    expect((await analyzeText("Hi Sam, lunch on Friday still works for me. See you then.")).score).toBe(100));

  it.each([
    [100, "Likely safe"],
    [65, "Be cautious"],
    [40, "Suspicious"],
    [5, "Dangerous — likely phishing"],
  ])("verdict for %i", (score, verdict) => expect(verdictFor(score)).toBe(verdict));
});
