# gvia Phase 1 – Implementation Sequence

**Status:** Proposal approved as a basis for local-only test preparation; implementation and production changes remain unapproved.  
**Scope:** Existing gvia security and financial validation only.  
**Production safety:** No production database, RLS policy, customer record, or financial calculation was changed.

## Access determination

Live Supabase access is **unavailable in this workspace**:

- No `SUPABASE_ACCESS_TOKEN`, `SUPABASE_DB_PASSWORD`, `VITE_SUPABASE_URL`, or `VITE_SUPABASE_ANON_KEY` environment values were present (presence checked only; no values were read).
- No root or `web/` `.env` file was present; only `web/.env.example`.
- No `supabase` CLI, PostgreSQL client/server, Docker, or Supabase database MCP tool was available.

The previous project notes report missing live SQL read access and an older database backup. This does not establish current backup status. Production auth settings, profiles, policies, grants, customer/payment data, and current balances remain **unverified**. Manual checks are required before any proposed SQL can be considered for application.

## Phase gates and file ownership

| Gate | Owner | Files / artifacts | Exit condition |
|---|---|---|---|
| 0. Approvals and access | Project Lead + system owner/IT | No code files | Local test preparation approved; approved read-only access or verified exports; current backup identified; owners decide unresolved role/accounting rules |
| 1. Review design | Project Lead; Agent 2 reviews DB; Agent 3 reviews financial behavior | `docs/phase-1/*.md` | Security and accounting plans reviewed; secretary assignment set to manager-only; payment/reminder scope and accounting rules remain pending |
| 2. Local security tests | Agent 2 | New SQL tests under `supabase/tests/` only, if approved | Tests run against isolated local Postgres/Supabase; expected allow/deny matrix passes |
| 3. Security migration draft | Agent 2 owns `supabase/migrations/` and matching rollback | No migration until Gate 1 approval | Manual policy inventory; backup/restore rehearsal; forward and rollback tests pass locally |
| 4. Financial regression tests | Agent 3 | New test files only; coordinate exact paths before writing | Deterministic cases pass; expected outcomes for ambiguous accounting cases are approved |
| 5. Financial corrections | Agent 3 owns calculation/import files only after approval | `web/src/lib/calc.ts`, import/parser files only as scoped in an approved task | Tests protect agreed semantics; Project Lead reviews diff; no overlap with migration ownership |
| 6. Reconciliation | Agent 3 + accounting owner | Local-only test workbook/report; ORGANZA_DEMO data only | Matching keys, cutoff, totals, variance tolerance, and duplicate handling are signed off |
| 7. Final review | Project Lead; Agent 2 for DB; Agent 3 for financial behavior | All proposed diffs | Build/tests pass; scope and approvals verified; explicit deployment decision recorded |

Agents must not edit the same files at the same time. Agent 2 is the sole owner of proposed database/migration/test files; Agent 3 is the sole owner of proposed financial calculation/import/test files. Project Lead owns the phase documents and reviews every change before it is accepted, merged, or deployed. If a financial correction requires a schema change, stop and obtain Agent 2 review before proceeding.

## Ordered work

1. **Keep the current phase read-only.** Review the prepared security and financial proposals. Do not execute SQL, import customer data, or alter calculations.
2. **Record confirmed and pending policy decisions:**
   - Secretary assignment changes are explicitly set to **manager-only**.
   - Payment and reminder write scopes remain undecided. Until approved, the draft uses manager-only writes; do not make a runnable migration from the draft while staff/agent scope is unresolved.
   - The accounting owner must decide FIFO/tie order and treatment of payments before debts, refunds/credits, zero/negative transactions, opening balances, synthetic balance imports, transaction identity, and rounding/tolerance.
   - Confirm activity retention: current `activities.customer_id` foreign key cascades on customer deletion, which can remove audit history. Decide whether customer deletion should be restricted/soft-deleted or whether another retention design is required.
3. **Request manual Supabase checks** from an authorized administrator: live project/environment identity; current backup and restore path; Auth open-signup setting; manager profile; schema migration history; policies and grants for all relevant tables; function definitions/execute grants; row counts only if approved. Do not provide or paste secrets in chat.
4. **Only after approval, establish an isolated local test database.** Install/start local Supabase/Postgres through the approved repository procedure; run schema and migrations on synthetic fixtures, then the security tests. This environment currently lacks those tools.
5. **Review and test a security migration and rollback** in local isolation. Inventory existing policy names first; remove broad policies before adding operation-specific policies; verify both grants and RLS. Do not push to production.
6. **Create and run financial regression tests** with synthetic fixtures only. Record both current-code behavior and the accountant-approved expected behavior; do not encode an unresolved accounting assumption as a passing expected result.
7. **Reconcile only in ORGANZA_DEMO** using an approved export with stable account and transaction identifiers. Compare account-level opening balance, debits, credits, closing balance, aging, and repeat-import behavior. Never use ORGANZA_PLUS for test imports. Relevant cases stay `BLOCKED – ACCOUNTING APPROVAL REQUIRED` until written decisions are recorded.
8. **Present results and proposed diffs to the user/system owner** for approval. Production migration, production data changes, and deployment require separate explicit approval, backup confirmation, and rollback readiness.

## Blockers

- No live Supabase access or local PostgreSQL/Supabase test tooling.
- No confirmed current production backup/restore status.
- No approved current customer/financial export or ORGANZA_DEMO reconciliation fixture.
- Payment/reminder write scope is undecided.
- Accounting owner decisions are required for listed financial edge cases; prepared tests remain blocked.
- Audit-log retention behavior on customer deletion requires an explicit policy decision.

## No-go conditions

Stop without implementing if live project identity is uncertain, backup/rollback is not verified, RLS policy inventory is incomplete, a test relies on production data, or the accounting owner has not confirmed the relevant financial semantics.
