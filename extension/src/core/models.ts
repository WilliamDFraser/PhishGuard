/** The area of the email a finding relates to. Each category has a maximum penalty. */
export type Category = "Sender" | "Authentication" | "Links" | "Language" | "Grammar" | "Attachments";

/** Where in the email something was found: the text around it, with the matched part separated out. */
export interface Snippet {
  before: string;
  match: string;
  after: string;
}

/** One concrete example behind a finding: a word, phrase, link or header, optionally with where it appears. */
export interface Evidence {
  /** Groups related evidence in the details view, e.g. "Misspelled words" or "ALL-CAPS words". */
  kind?: string;
  text: string;
  context?: Snippet;
}

/** One suspicious thing the analyzer noticed. Penalty is subtracted from 100. */
export interface Finding {
  category: Category;
  title: string;
  detail: string;
  penalty: number;
  /** The exact words, links or headers that triggered this finding, shown under "Show details". */
  evidence?: Evidence[];
}

/** A hyperlink found in the email. displayText is the visible text for HTML links. */
export interface LinkInfo {
  href: string;
  displayText?: string;
}

/** A parsed email, reduced to what the analyzers need. */
export interface EmailData {
  /** False when only the body is known (pasted text), so sender checks are skipped. */
  hasHeaders: boolean;
  fromName?: string;
  fromAddress?: string;
  replyToAddress?: string;
  returnPath?: string;
  subject: string;
  textBody: string;
  htmlBody?: string;
  links: LinkInfo[];
  attachmentNames: string[];
  /** Raw Authentication-Results / Received-SPF header values, if present. */
  authenticationResults: string[];
}

export interface CategoryScore {
  category: Category;
  penalty: number;
  maxPenalty: number;
}

export interface AnalysisResult {
  /** 0 = certainly phishing, 100 = no warning signs found. */
  score: number;
  verdict: string;
  findings: Finding[];
  categories: CategoryScore[];
  /** True when headers were unavailable, so sender/authentication checks could not run. */
  limited: boolean;
}

/**
 * One family of checks. To add a new check, implement this and register it in analyzer.ts.
 */
export interface Analyzer {
  category: Category;
  /** The most this category can take off the score, so one area can't dominate. */
  maxPenalty: number;
  analyze(email: EmailData): Finding[];
}

export function emptyEmail(overrides: Partial<EmailData> = {}): EmailData {
  return {
    hasHeaders: true,
    subject: "",
    textBody: "",
    links: [],
    attachmentNames: [],
    authenticationResults: [],
    ...overrides,
  };
}

/** Subject + plain-text body, used by the language and grammar checks. */
export const allText = (e: EmailData) => `${e.subject}\n${e.textBody}`;
