# PhishGuard

Rates how safe an email is on a scale of **0 (definitely phishing) to 100 (no warning signs)** and explains why.

PhishGuard is a **Chrome extension**. Open an email in Gmail or Outlook on the web and a score card appears
above it. You can also click the toolbar icon to paste an email or open a saved `.eml` file.
The normal checks run entirely on your computer, so emails are never sent anywhere. An optional **AI second
opinion** can be turned on in the settings: Chrome's free built-in AI, Google Gemini with a free key, Claude with
your own Anthropic API key, or **PhishGuard AI**, pay-as-you-go credit packs served by our own server
([`server/`](server/README.md)), with optional donations. See below.

## Who it's for

PhishGuard is for everyday email users who aren't security experts: students, school and office staff, and
small business owners. A spam filter quietly hides some bad emails, but the ones that get through still look
convincing. PhishGuard puts a score right above the message and lists each warning sign in plain language
(a lookalike sender, a link that goes somewhere other than it says, pressure to act fast), with a **Show details**
link that points to the exact words or link that triggered it. People can decide before they click, and they
learn what to look for next time.

## Why we built it

PhishGuard was built by Team 9 as a team project for a course at John Abbott College in Fall 2026. Phishing is
one of the most common ways people lose passwords, and our goal was a tool that teaches as much as it protects.
We chose a browser extension so the check happens where people already read their mail, and we kept the main
checks on the user's own computer so no email has to leave it.

A flowchart of how an email moves through the checks is in [`docs/Team9_PhishGuard_Flowchart.png`](docs/Team9_PhishGuard_Flowchart.png).

## Install the extension (for development)

You need [Node.js](https://nodejs.org) 20 or newer.

```powershell
cd extension
npm install
npm run build
```

Then in Chrome:

1. Go to `chrome://extensions`
2. Turn on **Developer mode** (top right)
3. Click **Load unpacked** and select the `extension/dist` folder
4. Pin PhishGuard from the puzzle-piece menu so the icon stays in the toolbar

Open an email in Gmail or Outlook on the web and the score appears above it.
After changing code, run `npm run build` again (or keep `npm run watch` running), then click the reload ↻ icon
on PhishGuard's card in `chrome://extensions` and refresh the Gmail tab.

### Other commands (run inside `extension/`)

| Command | What it does |
|---|---|
| `npm test` | Runs the tests (analyzers, sample emails, Gmail/Outlook readers, AI prompt and answer handling) |
| `npm run typecheck` | Checks the TypeScript for type errors |
| `npm run watch` | Rebuilds `dist/` on every save |
| `npm run dev:mock` | Serves a fake Gmail page at http://127.0.0.1:8123/dev/mock-inbox.html to test the score card without a real inbox |

## AI second opinion (optional)

The rule-based checks can't judge context: whether a request makes sense for the claimed sender, or whether a
well-written email is a known scam pattern. The AI second opinion asks an AI to review the email and give its own
0–100 score, with plain-language reasons and quotes from the email. Users choose which AI:

| | Chrome's built-in AI (default) | Google Gemini | Anthropic's Claude |
|---|---|---|---|
| Cost | Free | Free (user's own AI Studio key; daily limits) | A few cents per check, on the user's own API key |
| Privacy | Runs on the user's computer; nothing is sent anywhere | Email is sent to Google; on the free tier Google may use it to improve its products | Email is sent to Anthropic's API |
| Requirements | Chrome 138+, Windows 10/11, macOS 13+, Linux or Chromebook Plus; ~22 GB free disk; GPU with more than 4 GB VRAM, or 16 GB RAM and 4+ CPU cores; one-time model download | Any computer; a key from [aistudio.google.com/apikey](https://aistudio.google.com/apikey) | Any computer; a key from [console.anthropic.com](https://console.anthropic.com/settings/keys) |
| Quality | Small model (Gemini Nano). Answers a few focused questions; PhishGuard builds the score from them | Good (`gemini-flash-latest`) | Best (`claude-opus-5-5`) |
| Long emails | First ~3,000 characters (retries with ~1,500 if needed) | First 30,000 characters | First 30,000 characters |

**Set it up:** right-click the PhishGuard icon → **Options** (or click "Set up AI analysis" under any score).
Turn it on and pick an AI. For Chrome's AI, click **Download Chrome's AI model** once (Chrome only allows the
download after a click); the page says if the computer doesn't support it. For Gemini or Claude, paste a key.
Then click **Ask AI for a second opinion** under any score, or tick "Check every email I open automatically".

**Good to know:**
- **Privacy:** AI is off by default. With Chrome's AI nothing leaves the computer. With Gemini or Claude, only when
  you use it, the email's sender, subject, text, links and attachment names are sent to that company's API, along
  with PhishGuard's findings. The settings page shows the privacy terms before the key box. Gemini requests are
  sent with `store: false` so Google doesn't keep them in your interaction history.
- **How Chrome's AI is used:** small models do badly with long, open-ended instructions, so Chrome's AI only answers
  focused questions (what the email asks you to do, whether that fits the sender, which scam type it looks like,
  up to 3 red flags). `src/ai/smallModel.ts` turns the answers into the card, keeping the score inside the band
  the AI's verdict implies and starting from the rule-based score.
- **Key storage (Gemini and Claude):** the key stays in this browser (`chrome.storage.local`, never synced). Only the
  background worker reads it; Gmail/Outlook pages never see it.
- **Where Chrome's AI runs:** in the background worker if Chrome exposes the Prompt API there, otherwise in a
  hidden offscreen extension page (`src/offscreen/`). Both use the same prompt and answer checks as Claude.
- **Prompt-injection defense:** the email is passed as untrusted data, and the model is told never to follow
  instructions inside it (an email that tries to talk to an AI counts as a red flag). The AI score is shown
  next to the rule-based score and never replaces it, and any "quote" the AI gives that isn't really in the
  email is removed before it's shown.
- When an email is cut off for the AI, the card says so.

Code: `src/ai/` (shared prompt and answer schema in `prompt.ts`/`types.ts`; `chromeAi.ts` + `smallModel.ts`; `gemini.ts`; `claude.ts`; settings),
`src/background/background.ts` (picks the AI; the only code that uses the keys), `src/offscreen/` (runs Chrome's AI
when the worker can't), `src/ui/aiSection.ts` + `src/ui/aiRender.ts` (button and result card), `src/options/` +
`public/options.html` (settings page). The mock inbox (`npm run dev:mock`) shows the AI card with a canned
sample answer, so you can work on the design without a key or spending money.

## How the score works

`Score = 100 − penalties`. Each category has a cap so one area can't dominate.

| Category       | Cap | What it checks |
|----------------|-----|----------------|
| Sender         | 50  | Lookalike domains (`paypa1.com`, `paypal-secure.com`), brand display name on a non-brand/free address, fake address in display name, Reply-To / Return-Path mismatch, odd TLDs, auto-generated addresses |
| Authentication | 40  | SPF / DKIM / DMARC failures recorded in `Authentication-Results` (only for `.eml` files; webmail pages hide these headers) |
| Links          | 50  | Link text ≠ real destination, raw IP links, punycode, lookalike/brand-decoy domains, `user@host` tricks, shorteners, odd TLDs, deep subdomains, http login pages. Looks through Gmail and Outlook Safe Links redirect wrappers. |
| Language       | 40  | Urgency, threats, requests for passwords/card numbers, prizes, crypto/wire/gift-card payments, generic greetings, secrecy |
| Grammar        | 25  | Common phishing misspellings, scam phrasing ("kindly", "your account have been"), repeated words, spacing/capitalization, `!!`, ALL CAPS (4 pts per issue) |
| Attachments    | 50  | Executables, disguised extensions (`invoice.pdf.exe`), HTML/SVG attachments, macro documents, archives |

| Score  | Verdict |
|--------|---------|
| 80–100 | Likely safe |
| 60–79  | Be cautious |
| 30–59  | Suspicious |
| 0–29   | Dangerous — likely phishing |

Every warning sign has a **Show details** link listing exactly what triggered it: each misspelled or
ALL-CAPS word, each pressure phrase, each suspicious link (real destination vs. the text shown), the raw
sender details, and so on, with the surrounding sentence and the matched words highlighted.
To add details to a new check, fill in the `evidence` array on the `Finding` (helpers are in `src/core/evidence.ts`).

## Project layout

```
extension/                    Chrome extension (TypeScript), the main project
  public/manifest.json        extension settings: which sites it runs on, popup
  public/popup.html, .css     toolbar popup page
  src/core/                   analysis library (no browser code; reusable for a website)
    parser.ts                 .eml / pasted text -> EmailData (uses postal-mime)
    domainUtils.ts            brand list, lookalike detection, domain helpers
    analyzer.ts               runs analyzers, computes score + verdict
    analyzers/                one file per category (implement Analyzer to add more)
  src/content/readers.ts      reads the open email out of Gmail / Outlook pages  <- update if those sites change
  src/content/content.ts      watches the page and inserts the score card
  src/ui/render.ts            score card shared by the popup and the in-page panel
  src/popup/popup.ts          popup logic
  tests/                      vitest tests
  dev/mock-inbox.html         fake Gmail page for local testing
  build.mjs                   bundles into dist/ (also draws the icons; PHISHGUARD_SERVER_URL sets the server)
server/                       PhishGuard AI server (Cloudflare Worker): credits, Claude Haiku, Stripe. See server/README.md
samples/                      example phishing and legitimate emails (used by the tests)
```

## PhishGuard AI credits and donations

The fifth AI option. Users pick **PhishGuard AI** in settings: no key or setup, 10 free checks, then credit packs
($1.99 for 250, $4.99 for 1,000, $9.99 for 3,000) through Stripe. A **Support PhishGuard** section at the bottom
of the settings page takes optional donations ($2/$5/$10 or any amount). It runs on a small server in
[`server/`](server/README.md) that calls Claude Haiku 5.5 (about $1–1.50 per 1,000 checks), so each pack is
profitable. That README covers costs, running it locally with fake AI, deploying, and what's needed before
charging real money (taxes, privacy policy).

## Known limitations

- **Webmail hides email headers**, so in Gmail/Outlook the Authentication checks (SPF/DKIM/DMARC) and Reply-To
  check can't run. For a full check, save the email as `.eml` (Gmail: ⋮ > Download message; Outlook: Save as)
  and open it in the popup.
- **Gmail and Outlook change their page structure** from time to time. If the score card stops appearing,
  update the selectors in `extension/src/content/readers.ts`. The Outlook reader is best-effort and still
  needs testing against a real Outlook inbox.
- The grammar check is a heuristic word list, not a real grammar checker. Penalty values are first guesses
  and should be tuned against real phishing and legitimate emails.

## Ideas for next steps

- Website version: a page that reuses `extension/src/core` (paste an email, see the score)
- Link reputation lookups (Google Safe Browsing, PhishTank) and domain age
- Gmail API sign-in to read real headers so the Authentication checks work in the extension
- Publish to the Chrome Web Store (one-time US$5 developer fee)
