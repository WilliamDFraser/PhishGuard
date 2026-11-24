# PhishGuard AI server

A small Cloudflare Worker that runs the **PhishGuard AI** option in the extension: pay-as-you-go credit packs
for AI checks with Claude Haiku 5.5, plus optional donations. Payments go through Stripe Checkout.

- Every install gets an anonymous account the first time it uses PhishGuard AI. There's no sign-up; the
  extension keeps a random token, and the server stores only a hash of it.
- New accounts get **10 free checks**, limited to 3 accounts per IP per day to stop trial farming.
- Each check costs **1 credit**. If the AI fails, the credit is given back.
- Credit packs and prices live in [`src/config.ts`](src/config.ts): $1.99 for 250, $4.99 for 1,000, $9.99 for 3,000.
- Donations are pay-what-you-want ($1–$500) and don't add credits.
- Email contents go to Anthropic for analysis and are **never stored or logged** by the server.

## Will it make money?

| | Approx. per 1,000 checks |
|---|---|
| Claude Haiku 5.5 (`low` effort, ~4k tokens in, ~1–2k out, cached instructions) | $1.00–1.50 |
| Cloudflare Workers + D1 | $0 on the free tier (100k requests/day), then $5/month |
| Revenue from the $4.99 Standard pack, after Stripe's ~2.9% + 30¢ | ≈ $4.55 |

So a Standard pack makes roughly $3 profit. Free trial checks cost about 1–1.5¢ per new user, and donations
are nearly all profit. These are estimates: check your real costs in the Anthropic Console after launch.

## Run it locally (no accounts needed)

```powershell
cd server
npm install
copy .dev.vars.example .dev.vars    # FAKE_AI=1: canned answers, no Anthropic calls, no cost
npm run db:init                     # creates the local database
npm run dev                         # http://127.0.0.1:8787
```

Build the extension normally (`npm run build` in `extension/`). By default it talks to `http://127.0.0.1:8787`.
Pick **PhishGuard AI** in the extension's AI settings to try it.

To test real AI locally, put `ANTHROPIC_API_KEY=sk-ant-...` in `.dev.vars` and remove `FAKE_AI=1`.
To test payments locally, add Stripe **test** keys (below) and run
`stripe listen --forward-to 127.0.0.1:8787/v1/stripe/webhook` with the [Stripe CLI](https://docs.stripe.com/stripe-cli);
it prints the `whsec_...` webhook secret to use. Pay with Stripe's test card `4242 4242 4242 4242`.

```powershell
npm test          # 22 tests: accounts, credits, refunds, checkout validation, real Stripe signature checks
npm run typecheck
```

## Deploy for real users

You'll need accounts with **Cloudflare** (free), **Anthropic** (API key with credit), and **Stripe**.

1. **Database:** `npx wrangler login`, then `npx wrangler d1 create phishguard`. Paste the printed
   `database_id` into `wrangler.toml`, then run `npm run db:init:remote`.
2. **Anthropic key:** create a key just for this server at console.anthropic.com and **set a monthly spend
   limit** (Settings → Limits). Then: `npx wrangler secret put ANTHROPIC_API_KEY`.
3. **Deploy:** `npm run deploy`. Note the URL it prints, e.g. `https://phishguard-api.<you>.workers.dev`.
4. **Stripe:**
   - Dashboard → Developers → API keys → copy the secret key, then `npx wrangler secret put STRIPE_SECRET_KEY`.
     Use `sk_test_...` until you're ready, then switch to `sk_live_...`.
   - Developers → Webhooks → Add endpoint: `https://<your-worker-url>/v1/stripe/webhook`, with events
     `checkout.session.completed` and `checkout.session.async_payment_succeeded`. Copy its signing secret,
     then `npx wrangler secret put STRIPE_WEBHOOK_SECRET`.
5. **Point the extension at it:** build the extension with the server URL. This also adds the URL to the
   extension's permissions.
   ```powershell
   cd ../extension
   $env:PHISHGUARD_SERVER_URL = "https://phishguard-api.<you>.workers.dev"; npm run build
   ```

## Before charging real money

- **Taxes:** with Stripe you're the seller, so sales tax/VAT is your responsibility (Stripe Tax can calculate
  it). A "merchant of record" like Lemon Squeezy or Paddle handles tax for you; `src/stripe.ts` is the only
  file to replace.
- **Privacy policy and terms:** Chrome Web Store requires a privacy policy for extensions that read email.
  Say what's sent (sender, subject, text, links, attachment names), where (your server, then Anthropic), that
  it isn't stored, and how payments work. Add refund terms.
- **Chrome Web Store:** declare the data use in the listing's privacy section ("Limited Use" policy).
- **Lost credits:** credits belong to one install's token. Reinstalling the extension or clearing its data
  starts a new account. Handle refunds through the Stripe dashboard (payments are listed in the `payments`
  table by checkout session ID). Real accounts or a "restore purchases" code would be a good next step.

## Files

| File | What it does |
|---|---|
| `src/index.ts` | Worker entry: reads secrets, calls Claude Haiku (via the extension's `analyzeWithClaude`) or the fake AI |
| `src/app.ts` | All routes: accounts, balance, analyze (spend/refund credit), checkout, Stripe webhook, thank-you pages |
| `src/stripe.ts` | Stripe Checkout sessions and webhook signature verification |
| `src/store.ts` | Credit storage: D1 (real) and in-memory (tests); payment recording is idempotent |
| `src/config.ts` | Packs, prices, trial credits, donation limits, model, size limits |
| `schema.sql` | Database tables |
