import type { Analyzer, EmailData, Evidence, Finding } from "../models";
import { allText } from "../models";
import { MAX_EVIDENCE_PER_KIND, evidenceForMatches, snippetAt } from "../evidence";

const MAX_PENALTY = 25;
const POINTS_PER_ISSUE = 4;

// Misspellings that show up constantly in phishing (word -> correct spelling).
const MISSPELLINGS: Record<string, string> = {
  recieve: "receive", recieved: "received", acount: "account", accout: "account", verfy: "verify",
  veryfy: "verify", pasword: "password", passwrod: "password", adress: "address", immediatly: "immediately",
  imediately: "immediately", securty: "security", secuirty: "security", informations: "information",
  suspened: "suspended", suspeneded: "suspended", untill: "until", seperate: "separate", occured: "occurred",
  costumer: "customer", custmer: "customer", payement: "payment", paymnet: "payment", transfered: "transferred",
  confirmaton: "confirmation", sucessful: "successful", succesful: "successful", unfortunatly: "unfortunately",
  definately: "definitely", beleive: "believe", wich: "which", thier: "their", acces: "access", updat: "update",
  detials: "details", oppurtunity: "opportunity", guarentee: "guarantee", garantee: "guarantee",
  reciept: "receipt", notifcation: "notification", temporarly: "temporarily", limted: "limited",
};

// Awkward phrasing typical of scam templates.
const AWKWARD_PHRASES: [RegExp, string][] = [
  [/\bkindly\b/i, '"kindly" as an instruction is a well-known scam-template word'],
  [/\bdo the needful\b/i, '"do the needful" is unusual phrasing in business email'],
  [/\brevert back\b/i, '"revert back" is redundant'],
  [/\byour account (have|are) been\b/i, "subject-verb disagreement"],
  [/\bwe (has|is) (been )?(detected|noticed|suspended)\b/i, "subject-verb disagreement"],
  [/\bhave been (suspend|lock|block|limit)\b/i, "missing past tense (-ed)"],
  [/\ba (account|email|update|unusual|order|invoice)\b/i, '"a" should be "an"'],
  [/\bplease to\b/i, '"please to" is ungrammatical'],
];

const SPACE_BEFORE_PUNCT = /\w( +)[,.!?;:](?=\s|$)/g;
const LOWERCASE_START = /[.!?]\s+[a-z]\w*/g;
const REPEATED_PUNCT = /[!?]{2,}/g;
const CAPS_WORD = /\b[A-Z]{4,}\b/g;

/**
 * Lightweight, offline grammar and spelling heuristics. Phishing emails are often written carelessly
 * or by non-native speakers. Each issue adds a few points, capped at MAX_PENALTY.
 * Every issue also records exactly where it was found, so the user can see the words in question.
 */
export const grammarAnalyzer: Analyzer = {
  category: "Grammar",
  maxPenalty: MAX_PENALTY,

  analyze(email: EmailData): Finding[] {
    const text = allText(email);
    if (!text.trim()) return [];
    const issues: string[] = [];
    const evidence: Evidence[] = [];

    for (const m of text.matchAll(/\b[A-Za-z]+\b/g)) {
      const fix = MISSPELLINGS[m[0].toLowerCase()];
      if (!fix) continue;
      issues.push(`"${m[0]}" should be "${fix}"`);
      evidence.push({ kind: "Misspelled words", text: `"${m[0]}" → "${fix}"`, context: snippetAt(text, m.index!, m[0].length) });
    }

    for (const [pattern, why] of AWKWARD_PHRASES) {
      if (!pattern.test(text)) continue;
      issues.push(why);
      evidence.push(...evidenceForMatches(text, pattern, "Awkward phrasing", () => why));
    }

    for (const m of text.matchAll(/\b(\w+)\s+\1\b/gi)) {
      const w = m[1].toLowerCase();
      if (/^\d+$/.test(w) || w === "that" || w === "had") continue;
      issues.push(`repeated word "${m[0]}"`);
      evidence.push({ kind: "Repeated words", text: `"${m[0]}"`, context: snippetAt(text, m.index!, m[0].length) });
    }

    const spaces = evidenceForMatches(text, SPACE_BEFORE_PUNCT, "Space before punctuation",
      (m) => `space before "${m[0].slice(-1)}"`);
    if (spaces.length >= 2) {
      issues.push(`space before punctuation (${count(text, SPACE_BEFORE_PUNCT)} times)`);
      evidence.push(...spaces);
    }

    const lowercase = evidenceForMatches(text, LOWERCASE_START, "Sentences starting with a lowercase letter",
      (m) => `"${m[0].replace(/^[.!?]\s+/, "")}" should start with a capital`);
    if (lowercase.length >= 2) {
      issues.push(`sentences starting with a lowercase letter (${count(text, LOWERCASE_START)} times)`);
      evidence.push(...lowercase);
    }

    const punct = evidenceForMatches(text, REPEATED_PUNCT, "Repeated punctuation", (m) => `"${m[0]}"`);
    if (punct.length >= 1) {
      issues.push(`repeated punctuation like "!!" (${count(text, REPEATED_PUNCT)} times)`);
      evidence.push(...punct);
    }

    const caps = capsWordEvidence(text);
    if (caps) {
      issues.push(`lots of ALL-CAPS words (${caps.total})`);
      evidence.push(...caps.evidence);
    }

    const distinct = [...new Set(issues)];
    if (distinct.length === 0) return [];

    return [{
      category: "Grammar",
      title: `${distinct.length} grammar/spelling issue(s)`,
      detail: distinct.slice(0, 6).join("; ") + (distinct.length > 6 ? `; and ${distinct.length - 6} more` : "") + ".",
      penalty: Math.min(MAX_PENALTY, distinct.length * POINTS_PER_ISSUE),
      evidence,
    }];
  },
};

const count = (text: string, re: RegExp) => text.match(re)?.length ?? 0;

/** Lists each distinct ALL-CAPS word once (with how often it appears), if there are enough to matter. */
function capsWordEvidence(text: string): { total: number; evidence: Evidence[] } | undefined {
  const words = text.match(/\b[A-Za-z]{3,}\b/g) ?? [];
  const caps = [...text.matchAll(CAPS_WORD)];
  if (words.length <= 20 || caps.length < 4 || (caps.length * 100) / words.length < 5) return undefined;

  const seen = new Map<string, { index: number; times: number }>();
  for (const m of caps) {
    const entry = seen.get(m[0]);
    if (entry) entry.times++;
    else seen.set(m[0], { index: m.index!, times: 1 });
  }
  const evidence = [...seen].slice(0, MAX_EVIDENCE_PER_KIND).map(([word, { index, times }]) => ({
    kind: "ALL-CAPS words",
    text: times > 1 ? `"${word}" (${times} times)` : `"${word}"`,
    context: snippetAt(text, index, word.length),
  }));
  return { total: caps.length, evidence };
}
