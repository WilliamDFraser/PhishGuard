-- PhishGuard AI credits database (Cloudflare D1 / SQLite).
-- Apply with:  npx wrangler d1 execute phishguard --file=schema.sql   (add --remote for the deployed database)

-- One row per extension install. The install keeps a random token; only its SHA-256 hash is stored here.
CREATE TABLE IF NOT EXISTS accounts (
  id          TEXT PRIMARY KEY,
  token_hash  TEXT NOT NULL UNIQUE,
  credits     INTEGER NOT NULL DEFAULT 0 CHECK (credits >= 0),
  created_at  INTEGER NOT NULL
);

-- Every completed Stripe payment, keyed by checkout session so a repeated webhook never adds credits twice.
-- No card details or email contents are ever stored.
CREATE TABLE IF NOT EXISTS payments (
  session_id     TEXT PRIMARY KEY,
  account_id     TEXT NOT NULL,
  kind           TEXT NOT NULL CHECK (kind IN ('credits', 'donation')),
  credits_added  INTEGER NOT NULL DEFAULT 0,
  amount_cents   INTEGER NOT NULL,
  created_at     INTEGER NOT NULL
);

-- New accounts per (hashed) IP per day, to limit free-trial farming.
CREATE TABLE IF NOT EXISTS signups (
  ip_hash  TEXT NOT NULL,
  day      TEXT NOT NULL,
  count    INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (ip_hash, day)
);
