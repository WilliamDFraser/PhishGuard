import type { Analyzer, EmailData, Finding } from "../models";
import { allText } from "../models";
import { evidenceForMatches, phrasePattern } from "../evidence";

interface Rule {
  title: string;
  explanation: string;
  penalty: number;
  phrases: string[];
}

const RULES: Rule[] = [
  {
    title: "Pressure to act fast", explanation: "Phishing creates urgency so you don't stop to think.", penalty: 15,
    phrases: [
      "urgent", "immediately", "act now", "right away", "within 24 hours", "within 48 hours", "expires today",
      "final notice", "last warning", "as soon as possible", "time sensitive", "limited time",
      "before it's too late", "respond now",
    ],
  },
  {
    title: "Threatens consequences", explanation: "Threats of losing access or legal trouble are a classic scare tactic.", penalty: 15,
    phrases: [
      "suspended", "will be closed", "will be deleted", "locked", "deactivated", "terminated", "legal action",
      "arrest", "warrant", "unusual activity", "unauthorized access", "suspicious activity", "unusual sign-in",
      "compromised",
    ],
  },
  {
    title: "Asks for sensitive information",
    explanation: "Real companies don't ask you to confirm passwords or card numbers by email.", penalty: 20,
    phrases: [
      "verify your account", "verify your identity", "confirm your password", "confirm your identity",
      "update your payment", "update your billing", "enter your password", "login credentials",
      "social security number", "social insurance number", "credit card number", "card details", "bank details",
      "bank account number", "security questions", "one-time code", "pin number", "confirm your details",
      "validate your account",
    ],
  },
  {
    title: "Too-good-to-be-true offer", explanation: "Unexpected prizes and money are bait.", penalty: 15,
    phrases: [
      "you have won", "you've won", "congratulations you", "lottery", "inheritance", "claim your prize",
      "claim your reward", "free gift", "gift card", "cash prize", "million dollars", "beneficiary",
      "unclaimed funds", "refund is pending", "you are eligible",
    ],
  },
  {
    title: "Unusual payment request", explanation: "Requests for crypto, wire transfers or gift cards are hard to reverse.", penalty: 20,
    phrases: [
      "bitcoin", "crypto wallet", "wire transfer", "western union", "moneygram", "buy gift cards", "itunes card",
      "steam card", "send payment to",
    ],
  },
  {
    title: "Generic greeting", explanation: "Companies you deal with usually use your name.", penalty: 10,
    phrases: [
      "dear customer", "dear user", "dear valued customer", "dear valued member", "dear account holder",
      "dear client", "dear sir/madam", "dear sir or madam", "dear member", "hello user", "dear friend",
    ],
  },
  {
    title: "Asks you to keep it secret", explanation: "Scammers ask for secrecy so no one warns you.", penalty: 10,
    phrases: ["keep this confidential", "do not tell", "don't tell anyone", "strictly confidential", "between us"],
  },
];



/** Looks for the pressure tactics phishing emails use: urgency, threats, prizes, requests for secrets. */
export const languageAnalyzer: Analyzer = {
  category: "Language",
  maxPenalty: 40,

  analyze(email: EmailData): Finding[] {
    const original = allText(email);
    const out: Finding[] = [];

    for (const rule of RULES) {
      const hits = rule.phrases.filter((p) => phrasePattern(p).test(original));
      if (hits.length === 0) continue;
      const quoted = hits.slice(0, 3).map((h) => `"${h}"`).join(", ") + (hits.length > 3 ? ` and ${hits.length - 3} more` : "");
      const evidence = hits.flatMap((p) => evidenceForMatches(original, phrasePattern(p), undefined, (m) => `"${m[0]}"`));
      out.push({
        category: "Language", title: rule.title, detail: `${rule.explanation} Found: ${quoted}.`, penalty: rule.penalty, evidence,
      });
    }

    // Shouty subject line
    const letters = [...email.subject].filter((c) => /\p{L}/u.test(c));
    if ((letters.length >= 8 && letters.every((c) => c === c.toUpperCase())) || email.subject.includes("!!"))
      out.push({
        category: "Language", title: "Shouting subject line",
        detail: `The subject "${email.subject}" uses all caps or repeated exclamation marks.`, penalty: 5,
      });

    return out;
  },
};
