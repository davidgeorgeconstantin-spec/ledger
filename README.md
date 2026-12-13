# ledger

API de înregistrări contabile în partidă dublă. Fără dependențe externe.

O notă se salvează doar dacă debitele sunt egale cu creditele, fiecare linie este fie debit fie credit, conturile există, iar cheia de idempotență nu postează a doua oară. Balanța de verificare trebuie să iasă pe zero.

```bash
npm test
npm start
```

`POST /entries` cu sume în cenți:

```json
{
  "memo": "Vânzare numerar",
  "idempotencyKey": "sale-0001",
  "lines": [
    { "accountCode": "CASH", "debitCents": 15000, "creditCents": 0 },
    { "accountCode": "SALES", "debitCents": 0, "creditCents": 15000 }
  ]
}
```

`GET /trial-balance` întoarce liniile și `balanced: true` doar când totalul debitelor este egal cu totalul creditelor.

Node.js 22. Nu înlocuiește un contabil și nu mută bani reali.
