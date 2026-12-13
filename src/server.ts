import { createServer } from "node:http";
import { addAccount, LedgerError, openLedger, postEntry, totalsMatch, trialBalance } from "./ledger.ts";

const db = openLedger(process.env.LEDGER_DB ?? "ledger.db");
for (const account of [
  { code: "CASH", name: "Casă", type: "asset" as const },
  { code: "SALES", name: "Vânzări", type: "income" as const },
  { code: "RENT", name: "Chirie", type: "expense" as const },
]) {
  try {
    addAccount(db, account);
  } catch (error) {
    if (!(error instanceof Error) || !/UNIQUE/.test(error.message)) throw error;
  }
}

const port = Number(process.env.PORT ?? 8787);
const server = createServer(async (req, res) => {
  const send = (status: number, body: unknown) => {
    res.writeHead(status, { "content-type": "application/json; charset=utf-8" });
    res.end(JSON.stringify(body));
  };
  try {
    if (req.method === "GET" && req.url === "/health") return send(200, { ok: true });
    if (req.method === "GET" && req.url === "/trial-balance") {
      const rows = trialBalance(db);
      return send(200, { rows, balanced: totalsMatch(rows) });
    }
    if (req.method === "POST" && req.url === "/entries") {
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(chunk as Buffer);
      const body = JSON.parse(Buffer.concat(chunks).toString() || "{}");
      const posted = postEntry(db, body);
      return send(posted.replayed ? 200 : 201, posted);
    }
    return send(404, { error: "Nu există." });
  } catch (error) {
    const message = error instanceof LedgerError || error instanceof SyntaxError
      ? error.message
      : "Eroare internă.";
    return send(error instanceof LedgerError || error instanceof SyntaxError ? 400 : 500, { error: message });
  }
});

server.listen(port, () => {
  console.log(`ledger http://127.0.0.1:${port}`);
});
