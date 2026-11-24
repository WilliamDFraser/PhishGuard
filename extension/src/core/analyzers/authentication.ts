import type { Analyzer, EmailData, Finding } from "../models";

/**
 * Reads the SPF / DKIM / DMARC results the receiving mail server recorded in the headers.
 * Only available for full .eml files; webmail pages don't show these headers.
 */
export const authenticationAnalyzer: Analyzer = {
  category: "Authentication",
  maxPenalty: 40,

  analyze(email: EmailData): Finding[] {
    if (email.authenticationResults.length === 0) return [];
    const all = email.authenticationResults.join(" ").toLowerCase();
    const out: Finding[] = [];
    const evidence = email.authenticationResults.map((text) => ({ kind: "Headers recorded by your mail server", text }));
    const f = (title: string, detail: string, penalty: number) =>
      out.push({ category: "Authentication", title, detail, penalty, evidence });

    if (has(all, "dmarc", "fail")) f("DMARC failed", "The sender's domain says it didn't send this email.", 30);
    if (has(all, "spf", "fail"))
      f("SPF failed", "The server that sent this isn't allowed to send for the sender's domain.", 20);
    else if (has(all, "spf", "softfail"))
      f("SPF soft-failed", "The sending server is probably not authorized for this domain.", 10);
    if (has(all, "dkim", "fail"))
      f("DKIM failed", "The email's digital signature is invalid; it may have been altered or forged.", 15);
    return out;
  },
};

function has(text: string, mechanism: string, result: string): boolean {
  return (
    new RegExp(`\\b${mechanism}\\s*=\\s*${result}\\b`).test(text) ||
    (mechanism === "spf" && new RegExp(`received-spf:\\s*${result}\\b`).test(text))
  );
}
