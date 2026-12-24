# Agent 3 report – Financial Data

**Scope:** Debt/payment calculations, imports, and reconciliation. No live data or Hashavshevet export was accessed.

## Current behavior

- `web/src/lib/calc.ts:29-75` computes customer totals from debts and payments; FIFO applies payments to oldest dated debts and produces remaining open debts.
- `calc.ts:110-113` uses those open-debt results for period totals. Types in `web/src/lib/types.ts:8-15` define amounts as numeric values and dates as dates.
- Imported balance reports are converted into a synthetic debt or payment dated today for the difference (`web/src/components/ImportPage.tsx:257-269`). This reconciles the total but does not preserve the age or original transactions represented by the balance.
- Import deduplication can use transaction ID for Hashavshevet ledger rows; otherwise the fallback key is customer + date + amount + reference (`ImportPage.tsx:235-253`), which may not uniquely identify a transaction.

## Risks to validate

1. **Payment dates:** FIFO does not appear to exclude payments dated before a debt. Confirm expected accounting semantics before altering this behavior.
2. **Amount validation:** UI forms accept negative amounts, and the reviewed schema does not enforce positive debt/payment amounts (`CustomerPanel.tsx:96-117`; `schema.sql:27-47`).
3. **Balance import aging/audit:** synthetic current-day adjustments can distort debt age and obscure the original transaction composition. Prefer a reconciliation preview and explicit approval before applying adjustments.
4. **Deduplication:** fallback keys can collide for distinct movements or fail to detect repeat imports with inconsistent references.
5. **Test coverage:** no focused financial unit/integration tests were identified; there is no test script in the reviewed package manifest.
6. **Current accuracy:** prior reconciliation figures in project history are historical and do not establish current balances.

## Suggested reconciliation protocol

Using an approved export from **ORGANZA_DEMO only**, compare by account and cutoff date:

- opening balance + debits - credits = closing balance per account;
- application balance against closing balance, with a defined tolerance (for example, ₪0.01);
- partial settlement, closed debt, overpayment/credit, refunds, and opening balances separately;
- repeated import behavior and transaction identifiers;
- aging/FIFO behavior against the source ledger and its date rules.

Get the accounting owner to confirm the semantics of credits, payment dates, and opening balances before changing calculations. No code or data was changed.
