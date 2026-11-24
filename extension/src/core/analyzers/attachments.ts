import type { Analyzer, EmailData, Finding } from "../models";

const EXECUTABLE = new Set([
  ".exe", ".scr", ".com", ".pif", ".bat", ".cmd", ".js", ".jse", ".vbs", ".vbe", ".wsf", ".ps1", ".jar", ".msi",
  ".hta", ".lnk", ".iso", ".img", ".vhd", ".dll", ".cpl", ".reg", ".appx", ".msix",
]);
const MACRO_DOCS = new Set([".docm", ".xlsm", ".pptm", ".dotm", ".xlam"]);
const WEB_PAGES = new Set([".html", ".htm", ".shtml", ".svg", ".xhtml"]);
const ARCHIVES = new Set([".zip", ".rar", ".7z", ".gz", ".tar", ".ace", ".cab"]);
const DECOY_EXTENSIONS = new Set([".pdf", ".doc", ".docx", ".xls", ".xlsx", ".jpg", ".png", ".txt"]);

/** ".pdf" from "invoice.pdf", "" if none. */
function extension(name: string): string {
  const dot = name.lastIndexOf(".");
  return dot <= 0 ? "" : name.slice(dot).toLowerCase();
}

/** Flags attachment types that can run code or host fake login forms. */
export const attachmentAnalyzer: Analyzer = {
  category: "Attachments",
  maxPenalty: 50,

  analyze(email: EmailData): Finding[] {
    const out: Finding[] = [];

    for (const name of email.attachmentNames) {
      const f = (title: string, detail: string, penalty: number) =>
        out.push({ category: "Attachments", title, detail, penalty, evidence: [{ kind: "File name", text: name }] });
      const ext = extension(name);
      const inner = extension(name.slice(0, name.length - ext.length));

      if (DECOY_EXTENSIONS.has(inner) && (EXECUTABLE.has(ext) || WEB_PAGES.has(ext)))
        f("Disguised file extension", `'${name}' pretends to be a ${inner} file but is really ${ext}.`, 45);
      else if (EXECUTABLE.has(ext))
        f("Dangerous attachment", `'${name}' is a program or script that can infect your computer.`, 45);
      else if (WEB_PAGES.has(ext))
        f("Web page attachment", `'${name}' can open a fake login page in your browser.`, 25);
      else if (MACRO_DOCS.has(ext))
        f("Document that may contain macros", `'${name}' can run hidden code if you enable editing/macros.`, 20);
      else if (ARCHIVES.has(ext))
        f("Compressed attachment", `'${name}' is an archive, often used to sneak malware past filters.`, 10);
    }
    return out;
  },
};
