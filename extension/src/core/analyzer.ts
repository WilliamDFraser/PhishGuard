import type { AnalysisResult, Analyzer, CategoryScore, EmailData, Finding } from "./models";
import { senderAnalyzer } from "./analyzers/sender";
import { authenticationAnalyzer } from "./analyzers/authentication";
import { linkAnalyzer } from "./analyzers/links";
import { languageAnalyzer } from "./analyzers/language";
import { grammarAnalyzer } from "./analyzers/grammar";
import { attachmentAnalyzer } from "./analyzers/attachments";
import { parseEml, parseText } from "./parser";

export const DEFAULT_ANALYZERS: Analyzer[] = [
  senderAnalyzer,
  authenticationAnalyzer,
  linkAnalyzer,
  languageAnalyzer,
  grammarAnalyzer,
  attachmentAnalyzer,
];

/**
 * Runs every analyzer and turns their findings into a 0–100 safety score.
 * Score = 100 − (sum of penalties, each category capped at its maxPenalty).
 */
export function analyze(email: EmailData, analyzers: Analyzer[] = DEFAULT_ANALYZERS): AnalysisResult {
  const findings: Finding[] = [];
  const categories: CategoryScore[] = [];

  for (const a of analyzers) {
    const found = a.analyze(email);
    findings.push(...found);
    const penalty = Math.min(a.maxPenalty, found.reduce((sum, f) => sum + f.penalty, 0));
    categories.push({ category: a.category, penalty, maxPenalty: a.maxPenalty });
  }

  const score = Math.max(0, Math.min(100, 100 - categories.reduce((sum, c) => sum + c.penalty, 0)));
  return {
    score,
    verdict: verdictFor(score),
    findings: findings.sort((x, y) => y.penalty - x.penalty),
    categories,
    limited: !email.hasHeaders || email.authenticationResults.length === 0,
  };
}

export const analyzeEml = async (raw: string | ArrayBuffer) => analyze(await parseEml(raw));
export const analyzeText = async (text: string) => analyze(await parseText(text));

export function verdictFor(score: number): string {
  if (score >= 80) return "Likely safe";
  if (score >= 60) return "Be cautious";
  if (score >= 30) return "Suspicious";
  return "Dangerous — likely phishing";
}
