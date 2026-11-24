// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { readGmail, readOutlook } from "../src/content/readers";
import { analyze } from "../src/core/analyzer";
import { renderResult } from "../src/ui/render";

// Simplified copies of the Gmail / Outlook page structure the readers rely on.
const GMAIL = `
  <h2 class="hP">Your acount have been suspended</h2>
  <div class="adn">
    <span class="gD" email="security@paypa1-alerts.com" name="PayPal">PayPal</span>
    <div class="a3s">
      Dear customer, verify your account immediatly.
      <a href="http://paypal.com.secure-check.xyz/login" data-saferedirecturl="https://www.google.com/url?q=x">https://www.paypal.com</a>
    </div>
    <span class="aV3">statement.pdf.html</span>
  </div>`;

const OUTLOOK = `
  <div role="main">
    <div role="heading" aria-level="2">Invoice overdue</div>
    <div><span title="ap@northwind-billing.com">Accounts Payable</span></div>
    <div role="document">
      <div aria-label="Message body">Please pay <a href="https://bit.ly/xyz">here</a> as soon as possible.</div>
    </div>
  </div>`;

describe("readers", () => {
  it("reads a Gmail message", () => {
    document.body.innerHTML = GMAIL;
    const [open] = readGmail(document);
    expect(open.email.fromAddress).toBe("security@paypa1-alerts.com");
    expect(open.email.fromName).toBe("PayPal");
    expect(open.email.subject).toContain("suspended");
    expect(open.email.links[0]).toEqual({ href: "http://paypal.com.secure-check.xyz/login", displayText: "https://www.paypal.com" });
    expect(open.email.attachmentNames).toEqual(["statement.pdf.html"]);
    expect(analyze(open.email).score).toBeLessThan(30);
  });

  it("reads an Outlook message", () => {
    document.body.innerHTML = OUTLOOK;
    const [open] = readOutlook(document);
    expect(open.email.fromAddress).toBe("ap@northwind-billing.com");
    expect(open.email.fromName).toBe("Accounts Payable");
    expect(open.email.subject).toBe("Invoice overdue");
    expect(open.email.links.map((l) => l.href)).toEqual(["https://bit.ly/xyz"]);
  });

  it("renders attacker-controlled text as text, never HTML", () => {
    document.body.innerHTML = "";
    const card = renderResult({
      score: 10, verdict: "Dangerous", limited: false, categories: [],
      findings: [{ category: "Links", title: "<img src=x onerror=alert(1)>", detail: "<b>x</b>", penalty: 30 }],
    });
    expect(card.querySelector("img, b")).toBeNull();
    expect(card.textContent).toContain("<img src=x onerror=alert(1)>");
  });

  it("renders evidence under a collapsed 'Show details', grouped and highlighted, as plain text", () => {
    const card = renderResult({
      score: 60, verdict: "Be cautious", limited: false, categories: [],
      findings: [{
        category: "Grammar", title: "1 issue", detail: "lots of ALL-CAPS words", penalty: 4,
        evidence: [
          { kind: "ALL-CAPS words", text: '"URGENT"', context: { before: "This is ", match: "URGENT", after: " <script>x</script>" } },
          { kind: "ALL-CAPS words", text: '"NOW"' },
        ],
      }],
    });
    const more = card.querySelector<HTMLDetailsElement>("details.pg-more")!;
    expect(more.open).toBe(false);
    expect(more.querySelector("summary")!.textContent).toBe("Show details (2)");
    expect(more.querySelector(".pg-ev-kind")!.textContent).toBe("ALL-CAPS words (2)");
    expect(more.querySelector("mark")!.textContent).toBe("URGENT");
    expect(more.querySelector("script")).toBeNull();
  });
});
