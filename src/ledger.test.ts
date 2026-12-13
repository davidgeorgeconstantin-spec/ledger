import assert from "node:assert/strict";
import test from "node:test";
import { addAccount, LedgerError, openLedger, postEntry, totalsMatch, trialBalance } from "./ledger.ts";

function books() {
  const db = openLedger();
  addAccount(db, { code: "CASH", name: "Casă", type: "asset" });
  addAccount(db, { code: "SALES", name: "Vânzări", type: "income" });
  addAccount(db, { code: "RENT", name: "Chirie", type: "expense" });
  return db;
}

test("a balanced sale posts and the trial balance matches", () => {
  const db = books();
  const posted = postEntry(db, {
    memo: "Vânzare numerar",
    idempotencyKey: "sale-0001",
    lines: [
      { accountCode: "cash", debitCents: 15000, creditCents: 0 },
      { accountCode: "SALES", debitCents: 0, creditCents: 15000 },
    ],
  });
  assert.equal(posted.replayed, false);
  const rows = trialBalance(db);
  assert.equal(totalsMatch(rows), true);
  assert.equal(rows.find((row) => row.code === "CASH")?.debitCents, 15000);
});

test("an unbalanced entry is refused and nothing is stored", () => {
  const db = books();
  assert.throws(
    () =>
      postEntry(db, {
        memo: "Greșit",
        idempotencyKey: "bad-00001",
        lines: [
          { accountCode: "CASH", debitCents: 100, creditCents: 0 },
          { accountCode: "SALES", debitCents: 0, creditCents: 90 },
        ],
      }),
    (error: unknown) => error instanceof LedgerError && /echilibrează/.test(error.message),
  );
  assert.equal(trialBalance(db).every((row) => row.debitCents === 0 && row.creditCents === 0), true);
});

test("the same idempotency key does not post twice", () => {
  const db = books();
  const input = {
    memo: "Vânzare",
    idempotencyKey: "sale-0002",
    lines: [
      { accountCode: "CASH", debitCents: 500, creditCents: 0 },
      { accountCode: "SALES", debitCents: 0, creditCents: 500 },
    ],
  };
  const first = postEntry(db, input);
  const second = postEntry(db, input);
  assert.equal(second.replayed, true);
  assert.equal(second.id, first.id);
  assert.equal(trialBalance(db).find((row) => row.code === "CASH")?.debitCents, 500);
});

test("unknown account and a one-sided line are refused", () => {
  const db = books();
  assert.throws(
    () =>
      postEntry(db, {
        memo: "Cont lipsă",
        idempotencyKey: "missing-01",
        lines: [
          { accountCode: "BANK", debitCents: 100, creditCents: 0 },
          { accountCode: "SALES", debitCents: 0, creditCents: 100 },
        ],
      }),
    /inexistent/,
  );
  assert.throws(
    () =>
      postEntry(db, {
        memo: "Linie dublă",
        idempotencyKey: "both-0001",
        lines: [
          { accountCode: "CASH", debitCents: 100, creditCents: 100 },
          { accountCode: "SALES", debitCents: 0, creditCents: 100 },
        ],
      }),
    /debit, fie credit/,
  );
});
