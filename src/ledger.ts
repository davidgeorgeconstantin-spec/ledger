import { DatabaseSync } from "node:sqlite";

export type AccountType = "asset" | "liability" | "equity" | "income" | "expense";

export type LineInput = {
  accountCode: string;
  debitCents: number;
  creditCents: number;
};

export type EntryInput = {
  memo: string;
  lines: LineInput[];
  idempotencyKey: string;
};

export class LedgerError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "LedgerError";
  }
}

const TYPES = new Set<AccountType>(["asset", "liability", "equity", "income", "expense"]);

export function openLedger(path = ":memory:") {
  const db = new DatabaseSync(path);
  db.exec("PRAGMA foreign_keys = ON;");
  db.exec(`
    CREATE TABLE IF NOT EXISTS accounts (
      code TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      type TEXT NOT NULL CHECK (type IN ('asset','liability','equity','income','expense'))
    );
    CREATE TABLE IF NOT EXISTS entries (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      memo TEXT NOT NULL,
      idempotency_key TEXT NOT NULL UNIQUE,
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS lines (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      entry_id INTEGER NOT NULL REFERENCES entries(id),
      account_code TEXT NOT NULL REFERENCES accounts(code),
      debit_cents INTEGER NOT NULL CHECK (debit_cents >= 0),
      credit_cents INTEGER NOT NULL CHECK (credit_cents >= 0),
      CHECK (debit_cents = 0 OR credit_cents = 0),
      CHECK (debit_cents > 0 OR credit_cents > 0)
    );
  `);
  return db;
}

export function addAccount(
  db: DatabaseSync,
  account: { code: string; name: string; type: AccountType },
) {
  const code = account.code.trim().toUpperCase();
  const name = account.name.trim();
  if (!/^[A-Z0-9_]{2,16}$/.test(code)) throw new LedgerError("Cod de cont invalid.");
  if (name.length < 2) throw new LedgerError("Numele contului este prea scurt.");
  if (!TYPES.has(account.type)) throw new LedgerError("Tip de cont invalid.");
  db.prepare("INSERT INTO accounts (code, name, type) VALUES (?, ?, ?)").run(
    code,
    name,
    account.type,
  );
  return { code, name, type: account.type };
}

function assertBalanced(lines: LineInput[]) {
  if (lines.length < 2) throw new LedgerError("O înregistrare are cel puțin două linii.");
  let debit = 0;
  let credit = 0;
  for (const line of lines) {
    if (!Number.isInteger(line.debitCents) || !Number.isInteger(line.creditCents)) {
      throw new LedgerError("Sumele sunt în cenți, numere întregi.");
    }
    if (line.debitCents < 0 || line.creditCents < 0) throw new LedgerError("Suma nu poate fi negativă.");
    if (line.debitCents > 0 && line.creditCents > 0) {
      throw new LedgerError("O linie este fie debit, fie credit.");
    }
    if (line.debitCents === 0 && line.creditCents === 0) throw new LedgerError("Linia este goală.");
    debit += line.debitCents;
    credit += line.creditCents;
  }
  if (debit !== credit) throw new LedgerError("Înregistrarea nu se echilibrează.");
  if (debit === 0) throw new LedgerError("Înregistrarea este goală.");
}

export function postEntry(db: DatabaseSync, input: EntryInput) {
  const key = input.idempotencyKey.trim();
  const memo = input.memo.trim();
  if (key.length < 8) throw new LedgerError("Cheia de idempotență este prea scurtă.");
  if (memo.length < 3) throw new LedgerError("Descrierea este prea scurtă.");
  const existing = db.prepare("SELECT id FROM entries WHERE idempotency_key = ?").get(key) as
    | { id: number }
    | undefined;
  if (existing) return { id: existing.id, replayed: true };

  assertBalanced(input.lines);
  const codes = input.lines.map((line) => line.accountCode.trim().toUpperCase());
  const known = db.prepare("SELECT code FROM accounts").all() as { code: string }[];
  const knownCodes = new Set(known.map((row) => row.code));
  for (const code of codes) {
    if (!knownCodes.has(code)) throw new LedgerError(`Cont inexistent: ${code}.`);
  }

  db.exec("BEGIN");
  try {
    const info = db
      .prepare("INSERT INTO entries (memo, idempotency_key, created_at) VALUES (?, ?, ?)")
      .run(memo.slice(0, 200), key.slice(0, 80), new Date().toISOString());
    const entryId = Number(info.lastInsertRowid);
    const insertLine = db.prepare(
      "INSERT INTO lines (entry_id, account_code, debit_cents, credit_cents) VALUES (?, ?, ?, ?)",
    );
    for (const line of input.lines) {
      insertLine.run(
        entryId,
        line.accountCode.trim().toUpperCase(),
        line.debitCents,
        line.creditCents,
      );
    }
    db.exec("COMMIT");
    return { id: entryId, replayed: false };
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

export type TrialRow = {
  code: string;
  name: string;
  type: AccountType;
  debitCents: number;
  creditCents: number;
};

export function trialBalance(db: DatabaseSync): TrialRow[] {
  return db
    .prepare(
      `SELECT a.code, a.name, a.type,
              COALESCE(SUM(l.debit_cents), 0) AS debitCents,
              COALESCE(SUM(l.credit_cents), 0) AS creditCents
       FROM accounts a
       LEFT JOIN lines l ON l.account_code = a.code
       GROUP BY a.code
       ORDER BY a.code`,
    )
    .all() as TrialRow[];
}

export function totalsMatch(rows: TrialRow[]) {
  const debit = rows.reduce((sum, row) => sum + row.debitCents, 0);
  const credit = rows.reduce((sum, row) => sum + row.creditCents, 0);
  return debit === credit;
}
