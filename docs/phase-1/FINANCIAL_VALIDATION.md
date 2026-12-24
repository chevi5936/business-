# gvia Phase 1 – Financial Validation

**Status:** Test and reconciliation proposal only. No financial calculations, imports, or source data were changed or tested against a live export.  
**Source of truth:** [Agent 3 report](../agent-reports/financial-data.md), reviewed against current `calc.ts`, import mapping, and ledger parser.

## Access and boundaries

- Live Supabase access is unavailable and no current Hashavshevet export or ORGANZA_DEMO connection is present.
- No source reconciliation was performed. Prior reconciliation figures are historical only.
- All future accounting-system tests must use **ORGANZA_DEMO only**. Never use ORGANZA_PLUS without explicit authorization.
- The user explicitly directed that accounting rules listed below be deferred entirely to the accounting owner. No accounting rule is inferred here. Relevant tests are marked **BLOCKED – ACCOUNTING APPROVAL REQUIRED** and cannot be treated as validated until written decisions are recorded.
- No financial calculation or import behavior is changed in this phase.

## Current behavior observed

- `web/src/lib/calc.ts:29-75` computes `balance = round(totalDebt - totalPaid)` and allocates positive payments to oldest debts first, without excluding payments dated before a debt.
- Partial payments leave an open debt; excess payments can produce a negative balance/status `זכות`. Amounts near zero use a `0.001` tolerance.
- Manual entry rejects zero (`if (!n) return`) but permits negative amounts; database amounts are `numeric(14,2)` without positivity constraints (`CustomerPanel.tsx:96-117`, `schema.sql:27-47`).
- Hashavshevet ledger parsing turns opening balance into a synthetic dated debit or credit row based on sign (`web/src/lib/excel.ts:118-168`).
- Balance-only import creates a current-date synthetic debt/payment for the difference (`ImportPage.tsx:257-269`).
- Hash ledger deduplication uses `hash:<transaction id>` when available; fallback identity is customer/date/rounded amount/reference (`ImportPage.tsx:235-253`).

## Financial test cases

Test with synthetic fixtures first. Record **current implementation behavior** separately from the approved accounting result.

| ID / scenario | Fixture | Current-code check (not executed) | Status |
|---|---|---|---|
| F1 FIFO | Debt A ₪100 on Jan 1; Debt B ₪50 on Feb 1; payment ₪120 on Mar 1 | Source logic predicts A remaining ₪0; B remaining ₪30; balance ₪30 | **BLOCKED – ACCOUNTING APPROVAL REQUIRED** to treat FIFO as correct accounting behavior; behavior-only regression may be prepared |
| F2 Multiple partial payments | Debts ₪100/₪80; payments ₪60/₪70 in date order | Source logic predicts A closes after cumulative ₪100; B remains ₪50 | **BLOCKED – ACCOUNTING APPROVAL REQUIRED** for allocation order and same-day rules |
| F3 Payment before debt | Debt ₪100 dated Apr 1; payment ₪40 dated Mar 1 | Current code applies it to that debt; remaining ₪60 | **BLOCKED – ACCOUNTING APPROVAL REQUIRED** |
| F4 Negative/zero values | Zero debt/payment; negative manual debt/payment; negative import values | Manual form ignores zero but permits negative; import paths treat signs differently | **BLOCKED – ACCOUNTING APPROVAL REQUIRED** |
| F5 Overpayment/credit | Debt ₪100; payment ₪130 | Current balance becomes −₪30 (`זכות`) with no positive open debt | **BLOCKED – ACCOUNTING APPROVAL REQUIRED** |
| F6 Closed debt | Debt ₪100; payment ₪100 on/after document date | Source logic predicts zero balance, `שולם`, and no open amount | Prepared as code-regression case; not run; reconciliation acceptance still depends on approved tolerance |
| F7 Duplicate transaction import | Import the same transaction twice with stable transaction ID; repeat without one | Stable `hash:<id>` should skip repeat; fallback key may collide for distinct movements | **BLOCKED – ACCOUNTING APPROVAL REQUIRED** |
| F8 Same ID across accounts | Same source transaction ID on two account rows | Current `hash:<id>` key is not account-scoped | **BLOCKED – ACCOUNTING APPROVAL REQUIRED** |
| F9 Synthetic balance adjustment | App balance ₪80, imported target ₪100; re-import same target; then target ₪90 | Current importer adds a ₪20 current-date debt, then no-op, then creates a ₪10 current-date payment | **BLOCKED – ACCOUNTING APPROVAL REQUIRED** |
| F10 Opening balance | Export has signed opening balance and report-period start date | Parser maps negative balance to debt and positive to payment, dated at detected start | **BLOCKED – ACCOUNTING APPROVAL REQUIRED** |
| F11 Rounding/tolerance | Values around 0.001, 0.01, and half-cent boundaries | Source has cent rounding plus separate 0.001 / 0.01 thresholds | **BLOCKED – ACCOUNTING APPROVAL REQUIRED** |
| F12 Closed debt followed by credit | Pay debt fully, then an excess payment/credit | Check open-debt list, status, and balance consistency | **BLOCKED – ACCOUNTING APPROVAL REQUIRED** |

These are prepared fixtures and source-code predictions, not completed tests. No case has been run against live or demo accounting data.

## Required questions for the accounting owner

Record a written answer, effective date, and approver for every item before implementation. Until then, the corresponding cases stay **BLOCKED – ACCOUNTING APPROVAL REQUIRED**.

| Question | Current system behavior | Potential financial impact |
|---|---|---|
| 1. Is oldest-invoice FIFO the correct allocation rule? How are equal-date debts/payments ordered? | `summarize()` sorts debts and payments separately by date, then applies each positive payment across oldest debts. No explicit stable tie-breaker is defined. | Wrong allocation can misstate which invoices remain open, debt aging, and collection notices. |
| 2. What should happen when a payment date precedes the debt date? | The code does not prevent applying an earlier payment to a later-dated debt; negative close-days are clamped to zero. | Can close a future invoice early, distort aging/payment habits, or erase a prepayment/credit distinction. |
| 3. Are zero/negative debt or payment amounts valid, and how should refunds/credits be represented? | Manual UI ignores zero but accepts negative values; database has no positive-value check. Import paths differ: some skip zero, some flip/reclassify signs, and payment import uses an absolute amount. | Sign mistakes can convert a credit into a debt/payment, inflate balances, or make manual and imported records disagree. A blanket positivity rule could also reject a legitimate credit. |
| 4. How should overpayments and credits be carried/applied to future debts? | Excess payment makes the net balance negative and status `זכות`; there is no separate credit-ledger row. FIFO can still apply payment rows across the full debt list regardless of chronology. | The displayed credit, future invoice settlement, and aging may not match the accounting ledger. |
| 5. What is the authoritative opening-balance sign and date/cutoff? | Ledger parser maps a negative Hashavshevet opening balance to a debt and positive to a payment at the detected report-period start; absent start date means the opening row is not emitted. | A sign/date error changes every subsequent balance and can misstate period totals or age. |
| 6. May a balance-only import create synthetic current-day debt/payment rows, or must it remain a reconciliation exception? | Import currently creates a current-date debt/payment for the difference and uses a generic adjustment reference. | It can make an old balance look like a new invoice/payment, distort FIFO and aging, and obscure the actual source movements. |
| 7. Which transaction identifier is unique, and in what scope? What fallback is acceptable? | With a transaction ID the key is `hash:<id>` (not account-scoped); without it, key is customer + date + rounded amount + reference. | IDs reused across accounts can suppress a valid row; fallback collisions can drop distinct movements or changing references can duplicate a re-import. |
| 8. What rounding precision, threshold, and reconciliation tolerance are accepted? | Amounts are numeric(14,2); app rounds to cents, uses `0.001` for open/status checks, and balance import skips differences under `0.01`. | Small residuals can be hidden or shown inconsistently; the chosen tolerance affects closing balance and whether adjustments are created. |

Once written decisions are received, add them to this document and derive exact expected values before enabling the related tests. Every approved code change must have a regression test for the approved rule.

### Invariants to automate after policy approval

- `balance = round(sum(debts) - sum(payments))`.
- A payment allocation never makes a positive debt remaining negative; each remaining amount is within its approved range.
- `sum(open debt remaining)` equals the recognized open debt amount, with credits/overpayments handled under the approved rule.
- FIFO ordering is stable by document date; same-date ordering must be explicitly defined before asserting tie cases.
- Closed-debt status and threshold are consistent; `oldestOpen` equals the earliest open debt date.
- Period totals use the approved date basis and include only the approved interval.
- Re-import of unchanged source transactions does not change totals.
- Import parsing preserves account key, transaction identity, dates, debit/credit signs, and opening-balance cutoff.
- No synthetic adjustment is mistaken for a source transaction; any approved adjustment is traceable to its source export and reviewer.

These invariants check implementation consistency; they do not approve accounting treatment.

## Reconciliation workbook structure

Use one row per account for balance reconciliation and a second detail sheet with one row per source movement.

### Sheet 1 – Account reconciliation

| Column | Meaning |
|---|---|
| export_id / export_file | Exact source snapshot |
| company | Must be `ORGANZA_DEMO` for tests |
| cutoff_date / period_start | Agreed reconciliation window |
| account_key / customer_name | Stable account match and display context |
| source_opening_balance | Source opening balance |
| source_debits / source_credits | Source totals using a documented sign convention |
| source_closing_balance | Exported closing balance |
| app_opening_balance / app_debts / app_payments | gvia comparison values |
| app_balance | Calculated gvia balance |
| variance | Source closing minus app balance |
| tolerance / result | Approved tolerance and match/mismatch/blocked |
| duplicate_count / unmatched_count | Import quality indicators |
| reviewer / decision / notes | Human disposition and reason |

### Sheet 2 – Movement detail

Include `account_key`, source transaction ID, document ID, row type (opening/debit/credit/payment/adjustment), document date, due date, reference, description, debit, credit, source closing balance if supplied, gvia row ID/source, duplicate fingerprint, import result, aging bucket, and reviewer note.

Do not treat imported synthetic balance adjustments as genuine invoices/payments on the workbook; label them explicitly and reconcile them separately.

## Proposed corrections – pending owner decisions and tests

1. Add focused regression tests around `summarize`, `openInPeriod`, `flattenHashLedger`, and import deduplication before changing behavior.
2. Add input validation for zero/negative manual amounts only after the owner confirms whether negative entries represent valid credits/refunds. Consider DB constraints only after checking existing rows and import semantics.
3. Define a payment-before-debt policy before adding date-aware FIFO rules.
4. Replace or constrain balance-only synthetic rows only after deciding whether balance deltas are allowed; prefer a preview/reconciliation record with explicit human approval over silently creating an invoice/payment surrogate.
5. Confirm stable transaction identity and company/account scope. Add a unique constraint only if the upstream identifier semantics are verified and legacy duplicates are assessed.
6. Make opening balances explicit and repeatable, preserving source date and sign mapping; test imports twice and across different report periods.
7. Review rounding, tolerance, and same-date ordering only with approved accounting expectations.

No correction above should be implemented as part of this phase’s validation deliverables.

## Regression-test implementation plan

After approval, add small deterministic unit tests with synthetic customers and transactions. Cover F1–F12, including tie-ordering, mixed customers, repeated import, opening balance parsing, duplicate IDs across accounts, and threshold boundaries. Use a test runner already present if available; otherwise agree a minimal runner without changing dependency manifests until needed. Test files should be owned by Agent 3 and must not overlap Agent 2’s `supabase/tests/` or migration files.

## Blockers and approvals

- Accounting owner must define payment-before-debt treatment, negative/zero semantics, credits/refunds/overpayments, opening-balance sign/date, balance-only adjustments, transaction identity, same-date order, and tolerance.
- No current ORGANZA_DEMO export, Supabase rows, or accounting connection is available in this workspace.
- No regression test runner was identified in the earlier gvia audit; select/verify test tooling before adding executable tests.
- No imports, financial edits, or production/Hashavshevet changes are authorized by this document.
