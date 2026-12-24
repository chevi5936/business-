# Agent 2 report – Database and Security

**Scope:** Static review of gvia schema, roles, and RLS source. No database or live environment was accessed.

## Confirmed in repository

- **High priority:** `my_role()` returns `admin` for an authenticated user when no `profiles` row exists. This behavior appears in [schema.sql](../../supabase/migrations/schema.sql) and [migration_002_roles.sql](../../supabase/migrations/migration_002_roles.sql), with corresponding UI fallback in `web/src/lib/useDb.ts`. The production consequence depends on live signup settings and current profiles; neither was verified.
- **High priority:** The original `payments` and `reminders` policies permit operations on records whose customers are visible to the user. Migration 002 does not replace these policies. This can allow a collection agent to modify/delete payments or reminders for assigned customers, subject to the live policies and grants.
- `activities` is intended to be append-only: migration 002 removes update/delete grants/policies.
- Customer field/assignment protections use both RLS and a trigger. The secretary role has broad customer visibility but is restricted from editing customer identity/assignment; verify operation-by-operation against the intended role matrix.

Relevant locations: `schema.sql:82-91,122-125`; `migration_002_roles.sql:31-46,83-115,124-142`; `useDb.ts:44-46`.

## Unknown without live Supabase access

- Whether migration 002, its policies, and grants match the live project.
- Whether public signup is disabled and the intended manager profile exists.
- Which actual users/profiles/agents exist and whether RLS behaves as intended for them.
- Whether secretaries have the exact intended create/update/delete rights for payments and reminders.

## Safe next checks

1. Review live auth settings and profile/role mapping using approved access.
2. Compare live policies/grants to the migration for customers, debts, payments, reminders, activities, profiles, and agents.
3. Run local Postgres tests for `admin`, `secretary`, assigned/unassigned `agent`, and unauthenticated users, including CRUD and attempts to change `agent_id`.
4. Do not modify the live database without current backup, migration/rollback plan, and explicit approval.

No files or database state were changed.
