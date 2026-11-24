/**
 * Credit storage. `D1Store` is the real one (Cloudflare D1); `MemoryStore` behaves the same and is used in tests.
 * Every change that matters for money is a single atomic SQL statement.
 */

export interface Account {
  id: string;
  credits: number;
}

export interface Payment {
  sessionId: string;
  accountId: string;
  kind: "credits" | "donation";
  creditsAdded: number;
  amountCents: number;
}

export interface CreditStore {
  createAccount(id: string, tokenHash: string, credits: number, now: number): Promise<void>;
  findByTokenHash(tokenHash: string): Promise<Account | null>;
  getAccount(id: string): Promise<Account | null>;
  /** Takes one credit if the account has any. Returns the new balance, or null if it had none. */
  spendOne(accountId: string): Promise<number | null>;
  /** Gives one credit back (used when the AI call fails, so users never pay for errors). */
  refundOne(accountId: string): Promise<void>;
  /** Records a payment and adds its credits. Returns false (and changes nothing) if this session was already recorded. */
  recordPayment(p: Payment, now: number): Promise<boolean>;
  /** Counts one signup for this IP today and returns the new count. */
  countSignup(ipHash: string, day: string): Promise<number>;
}

export class D1Store implements CreditStore {
  constructor(private db: D1Database) {}

  async createAccount(id: string, tokenHash: string, credits: number, now: number) {
    await this.db.prepare("INSERT INTO accounts (id, token_hash, credits, created_at) VALUES (?, ?, ?, ?)")
      .bind(id, tokenHash, credits, now).run();
  }

  findByTokenHash(tokenHash: string) {
    return this.db.prepare("SELECT id, credits FROM accounts WHERE token_hash = ?").bind(tokenHash).first<Account>();
  }

  getAccount(id: string) {
    return this.db.prepare("SELECT id, credits FROM accounts WHERE id = ?").bind(id).first<Account>();
  }

  async spendOne(accountId: string) {
    const row = await this.db
      .prepare("UPDATE accounts SET credits = credits - 1 WHERE id = ? AND credits > 0 RETURNING credits")
      .bind(accountId).first<{ credits: number }>();
    return row ? row.credits : null;
  }

  async refundOne(accountId: string) {
    await this.db.prepare("UPDATE accounts SET credits = credits + 1 WHERE id = ?").bind(accountId).run();
  }

  async recordPayment(p: Payment, now: number) {
    // Insert first: the primary key makes a duplicate webhook a no-op. Then add credits in the same batch.
    const results = await this.db.batch([
      this.db.prepare(
        "INSERT OR IGNORE INTO payments (session_id, account_id, kind, credits_added, amount_cents, created_at) VALUES (?, ?, ?, ?, ?, ?)",
      ).bind(p.sessionId, p.accountId, p.kind, p.creditsAdded, p.amountCents, now),
      this.db.prepare(
        "UPDATE accounts SET credits = credits + ? WHERE id = ? AND changes() = 1",
      ).bind(p.creditsAdded, p.accountId),
    ]);
    return (results[0].meta.changes ?? 0) === 1;
  }

  async countSignup(ipHash: string, day: string) {
    const row = await this.db.prepare(
      "INSERT INTO signups (ip_hash, day, count) VALUES (?, ?, 1) ON CONFLICT (ip_hash, day) DO UPDATE SET count = count + 1 RETURNING count",
    ).bind(ipHash, day).first<{ count: number }>();
    return row?.count ?? 1;
  }
}

export class MemoryStore implements CreditStore {
  accounts = new Map<string, { tokenHash: string; credits: number }>();
  payments = new Map<string, Payment>();
  signups = new Map<string, number>();

  async createAccount(id: string, tokenHash: string, credits: number) {
    this.accounts.set(id, { tokenHash, credits });
  }
  async findByTokenHash(tokenHash: string) {
    for (const [id, a] of this.accounts) if (a.tokenHash === tokenHash) return { id, credits: a.credits };
    return null;
  }
  async getAccount(id: string) {
    const a = this.accounts.get(id);
    return a ? { id, credits: a.credits } : null;
  }
  async spendOne(accountId: string) {
    const a = this.accounts.get(accountId);
    if (!a || a.credits <= 0) return null;
    return --a.credits;
  }
  async refundOne(accountId: string) {
    const a = this.accounts.get(accountId);
    if (a) a.credits++;
  }
  async recordPayment(p: Payment) {
    if (this.payments.has(p.sessionId)) return false;
    this.payments.set(p.sessionId, p);
    const a = this.accounts.get(p.accountId);
    if (a) a.credits += p.creditsAdded;
    return true;
  }
  async countSignup(ipHash: string, day: string) {
    const key = `${ipHash}|${day}`;
    const n = (this.signups.get(key) ?? 0) + 1;
    this.signups.set(key, n);
    return n;
  }
}
