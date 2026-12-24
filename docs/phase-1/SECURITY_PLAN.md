# gvia Phase 1 – Security and Permissions Plan

**Status:** Review proposal only. No SQL was executed and no migration file was created.  
**Source of truth:** [Agent 2 report](../agent-reports/database-security.md), reviewed against the repository migration source and current Supabase RLS guidance.

## Live access check

Live Supabase access is **not available from this workspace**:

- No Supabase access token, DB password, project URL, or frontend Supabase URL/key is set in the process environment (presence only was checked; no values were read).
- No `.env` file exists at the repository root or under `web/`; only `web/.env.example` exists.
- The Supabase CLI, `psql`, Postgres server, Docker, and a Supabase MCP database tool are unavailable.

Therefore production Auth settings, profiles, migration history, RLS policies, grants, data, and backup status are **not verified**. Project notes report that public signup had been left enabled and that read access was blocked, but those notes are historical, not live verification. A database backup recorded for 2026-12-09 is not a verified current backup.

## Proposed role and permission matrix

This is a least-privilege proposal for approval, not a claim about live access. Every visible-row rule must be enforced by RLS; UI hiding is supplementary.

| Resource / action | Admin / manager | Secretary | Agent | Anonymous |
|---|---|---|---|---|
| Customers: read | All | All | Assigned customers only | None |
| Customer treatment status / follow-up | All | All | Assigned only | None |
| Customer identity/contact fields | All | No | No | None |
| Assign / reassign customers | All | No (user-approved) | No | None |
| Create/delete customers | All | No | No | None |
| Debts | Read/write all | Read all; no writes proposed | Read assigned only; no writes | None |
| Payments | Read/create/correct/delete | Read all; write scope pending | Read assigned; write scope pending | None |
| Reminders | Read/write all | Read all; write scope pending | Read assigned; write scope pending | None |
| Activities | Read all; permitted inserts | Read/insert all | Read/insert for assigned only | None |
| Edit/delete activities | No client role | No | No | None |
| Agents/settings | Full | Read | Read | None |
| Profiles | Manage all | Own profile read only | Own profile read only | None |

**Authorization decisions:**

1. **Assignment rights resolved:** the user explicitly selected manager-only assignment changes. This matches the existing `customers_guard()` intent. Secretary and agents must not assign/reassign customers.
2. Payment write scope remains **undecided**. The draft below uses admin-only writes as a safe baseline; do not treat it as the final business policy. Decide whether secretary/assigned agents may insert payments. Corrections/deletes should remain manager-only unless separately approved.
3. Reminder write/edit/delete scope remains **undecided**. The draft below uses admin-only writes as a safe baseline. Decide whether reminders are append-only for secretary/agents or require another workflow.
4. Confirm activity retention. `activities.customer_id` currently references customers with `ON DELETE CASCADE`; hard-deleting a customer can therefore erase its audit history even though activity rows themselves have no update/delete policy. Decide on retention/soft-delete/restrict behavior before treating the log as immutable.

The user approved these documents as a basis for **local-only test preparation**. This is not approval to apply a migration or change production. Payment/reminder policy decisions and the live/manual checks remain blockers.

## Risky source policies and functions

- **Missing profile becomes admin (critical):** `my_role()` returns `admin` when `profiles` is empty (`schema.sql:82-91`, `migration_002_roles.sql:31-46`). Replace with fail-closed behavior: no matching profile (or ambiguous duplicate email) returns `NULL`; `is_admin()` then returns false. Bootstrap the first authorized manager out-of-band after verification; do not make an empty table grant access.
- **Payments/reminders are broader than needed (high):** `schema.sql:122-125` creates `p_write FOR ALL` with `can_see_customer()`. Migration 002 does not replace these policies. Because permissive RLS policies combine with OR semantics, an added restrictive-looking policy will not narrow access while the old policy remains.
- **Policy inventory is unknown:** Source has known policy names `p_read`, `p_write`, `p_insert`, `p_update`, `p_delete`, and `team_all`. Before migration, inspect live `pg_policies`; drop every superseded policy by its actual name. Do not assume the live database matches these files.
- **Customer assignment protection:** migration 002’s `customers_guard()` trigger restricts identity/contact/assignment edits to admin, while `customers` update policy allows staff/treatment updates. Verify both the trigger and RLS are installed. Missing trigger plus broad update policy could allow edits the UI hides.
- **Activities:** migration 002 grants only select/insert and has no update/delete policies (`migration_002_roles.sql:119-142`), but verify live grants and policies. The FK cascade on customer delete is a separate audit-retention gap.
- **Definer functions:** role helpers and triggers use `SECURITY DEFINER`. Inventory their owners, `search_path`, and `EXECUTE` grants. Revoke direct execution from `PUBLIC`/`anon` for helpers and grant only what policy evaluation needs; trigger-only functions should not become public APIs.
- **Secretary assignment policy:** the user resolved the earlier requirements conflict in this phase and selected manager-only assignment changes. Preserve that rule in both RLS and `customers_guard()`; do not broaden it.

## Proposed migration – draft only, not executable yet

This illustrates the intended direction, not an approved migration. It is **not ready to run** until live policy/grant/function inventory is obtained and the permission decisions above are approved. SQL name/versioning must follow the repository’s migration workflow after approval. The proposal does not change the activity foreign key until its retention policy is decided.

```sql
begin;

-- Fail closed for missing or case-insensitive duplicate profile rows.
create or replace function public.my_role() returns text
language sql stable security definer set search_path = ''
as $$
  select case when count(*) = 1 then min(p.role) else null end
  from public.profiles p
  where lower(p.email) = lower(auth.jwt()->>'email');
$$;

create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = ''
as $$ select coalesce(public.my_role() = 'admin', false); $$;

create or replace function public.is_staff() returns boolean
language sql stable security definer set search_path = ''
as $$ select coalesce(public.my_role() in ('admin','secretary'), false); $$;

create or replace function public.my_agent_id() returns uuid
language sql stable security definer set search_path = ''
as $$
  select case when count(*) = 1 then (array_agg(p.agent_id))[1] else null end
  from public.profiles p
  where lower(p.email) = lower(auth.jwt()->>'email')
    and p.role = 'agent'
    and public.my_role() = 'agent';
$$;

create or replace function public.can_see_customer(cid uuid) returns boolean
language sql stable security definer set search_path = ''
as $$
  select public.is_staff() or exists (
    select 1 from public.customers c
    where c.id = cid
      and c.agent_id is not null
      and c.agent_id = public.my_agent_id()
  );
$$;

revoke all on function public.my_role(), public.is_admin(), public.is_staff(),
  public.my_agent_id(), public.can_see_customer(uuid) from PUBLIC, anon;
grant execute on function public.my_role(), public.is_admin(), public.is_staff(),
  public.my_agent_id(), public.can_see_customer(uuid) to authenticated;

alter table public.customers enable row level security;
alter table public.debts enable row level security;
alter table public.payments enable row level security;
alter table public.reminders enable row level security;
alter table public.activities enable row level security;
alter table public.agents enable row level security;
alter table public.settings enable row level security;
alter table public.profiles enable row level security;

-- Remove known legacy policy names only after checking pg_policies for all others.
drop policy if exists team_all on public.agents;
drop policy if exists p_read on public.agents;
drop policy if exists p_write on public.agents;
create policy p_read on public.agents for select to authenticated using (true);
create policy p_write on public.agents for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

drop policy if exists team_all on public.settings;
drop policy if exists p_read on public.settings;
drop policy if exists p_write on public.settings;
create policy p_read on public.settings for select to authenticated using (true);
create policy p_write on public.settings for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

drop policy if exists team_all on public.profiles;
drop policy if exists p_read on public.profiles;
drop policy if exists p_write on public.profiles;
create policy p_read on public.profiles for select to authenticated
  using (public.is_admin() or lower(email) = lower(auth.jwt()->>'email'));
create policy p_write on public.profiles for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

drop policy if exists team_all on public.customers;
drop policy if exists p_read on public.customers;
drop policy if exists p_write on public.customers;
drop policy if exists p_insert on public.customers;
drop policy if exists p_update on public.customers;
drop policy if exists p_delete on public.customers;
create policy p_read on public.customers for select to authenticated
  using (public.is_staff() or
    (agent_id is not null and agent_id = public.my_agent_id()));
create policy p_insert on public.customers for insert to authenticated
  with check (public.is_admin());
create policy p_update on public.customers for update to authenticated
  using (public.is_staff() or
    (agent_id is not null and agent_id = public.my_agent_id()))
  with check (public.is_staff() or
    (agent_id is not null and agent_id = public.my_agent_id()));
create policy p_delete on public.customers for delete to authenticated
  using (public.is_admin());
-- Existing customers_guard() must remain present; it restricts sensitive fields.

drop policy if exists team_all on public.debts;
drop policy if exists p_read on public.debts;
drop policy if exists p_write on public.debts;
create policy p_read on public.debts for select to authenticated
  using (public.can_see_customer(customer_id));
create policy p_write on public.debts for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

drop policy if exists team_all on public.payments;
drop policy if exists p_read on public.payments;
drop policy if exists p_write on public.payments;
drop policy if exists p_insert on public.payments;
drop policy if exists p_update on public.payments;
drop policy if exists p_delete on public.payments;
create policy p_read on public.payments for select to authenticated
  using (public.can_see_customer(customer_id));
create policy p_insert on public.payments for insert to authenticated
  with check (public.is_admin());
create policy p_update on public.payments for update to authenticated
  using (public.is_admin()) with check (public.is_admin());
create policy p_delete on public.payments for delete to authenticated
  using (public.is_admin());

drop policy if exists team_all on public.reminders;
drop policy if exists p_read on public.reminders;
drop policy if exists p_write on public.reminders;
drop policy if exists p_insert on public.reminders;
drop policy if exists p_update on public.reminders;
drop policy if exists p_delete on public.reminders;
create policy p_read on public.reminders for select to authenticated
  using (public.can_see_customer(customer_id));
create policy p_insert on public.reminders for insert to authenticated
  with check (public.is_admin());
create policy p_update on public.reminders for update to authenticated
  using (public.is_admin()) with check (public.is_admin());
create policy p_delete on public.reminders for delete to authenticated
  using (public.is_admin());

drop policy if exists team_all on public.activities;
drop policy if exists p_read on public.activities;
drop policy if exists p_insert on public.activities;
drop policy if exists p_update on public.activities;
drop policy if exists p_delete on public.activities;
drop policy if exists p_write on public.activities;
create policy p_read on public.activities for select to authenticated
  using (public.can_see_customer(customer_id));
create policy p_insert on public.activities for insert to authenticated
  with check (
    public.can_see_customer(customer_id)
    and kind in ('call','note','reminder')
  );

-- Reassert client-role grants after confirming all relevant table requirements.
revoke all on table public.agents, public.settings, public.profiles,
  public.customers, public.debts, public.payments, public.reminders,
  public.activities from PUBLIC, anon, authenticated;
grant select, insert, update, delete on public.agents, public.settings,
  public.profiles, public.customers, public.debts, public.payments,
  public.reminders to authenticated;
grant select, insert on public.activities to authenticated;
revoke update, delete on table public.activities from authenticated;

commit;
```

**Review notes:** The draft assumes `customers_guard()` exists and is correct; it does not resolve payment/reminder write scope, changes to `agents/settings/profiles` grants, audit retention, or all possible live policy names. Until payment/reminder permissions are approved, only admins can write those records; agents/secretaries retain scoped reads. Activities are append-only for client roles. If the business chooses another scope, revise the draft before testing and explicitly test each allowed and denied operation.

## Rollback / containment plan

- A failed local migration runs inside a transaction and can be rolled back without touching production.
- Do **not** roll back to the existing empty-profiles-admin fallback or restore the broad `payments/reminders FOR ALL` policies. That would deliberately reinstate known risks.
- If an approved hardened migration breaks an operation, prefer a tested forward fix. Emergency containment may temporarily make affected tables read-only for `authenticated`, while keeping fail-closed role helpers, scoped reads, and append-only audit behavior. This is a safe degraded-mode rollback, not a restoration of the insecure source policy.
- Before any production migration, prepare a separate, tested rollback/containment migration against the exact live policy inventory and rehearse it against a current backup. No such backup or live inventory is available here.

## Local security tests to prepare

Create a transaction-scoped SQL/pgTAP suite under `supabase/tests/` after an isolated test database is available. Seed synthetic agents, profiles, customers, debts, payments, reminders, and activities; never use production rows.

| Test | Expected result under approved matrix |
|---|---|
| Authenticated user with no profile | `my_role()` is NULL; sees/changes no protected customer data; cannot become admin |
| Duplicate case-insensitive profile email | Role resolves NULL/fails closed; migration preflight flags the duplicate |
| Admin | Can read/write permitted business rows; cannot update/delete activities as an application role |
| Secretary | Reads all customers; can update treatment fields; cannot change identity/assignment; payment/reminder writes remain blocked until the final matrix is approved |
| Agent A / Agent B | Each sees only assigned customers and child rows; cannot read or modify the other agent’s records |
| Assignment tampering | Agent and secretary cannot move an assigned customer; admin succeeds and the change is logged |
| Payments | Scoped reads; manager-only writes under the current safe draft. Repeat insert/update/delete tests when the secretary/agent write scope is approved |
| Reminders | Scoped reads; manager-only writes under the current safe draft. Repeat insert/update/delete tests when the secretary/agent write scope is approved |
| Activities | Scoped read and allowed note/call/reminder insert; direct status/assignment insert denied; update/delete denied for every client role |
| Anon | No table/function access to protected data |
| Audit retention | Customer hard-delete does not erase activities if the approved retention policy requires preservation |

Run with the repository-supported local Postgres/Supabase test workflow (Supabase documentation recommends `supabase test db`). The local environment presently has no Supabase CLI, PostgreSQL, or Docker, so tests cannot be run here. The prior project status mentions 27 historical RLS checks, but they are not executable in this workspace and do not establish current policy behavior.

## Manual checks required before any DB work

An authorized owner/administrator or IT must verify and record:

1. Exact Supabase project/environment and current migration history.
2. Current backup timestamp, included tables, and tested restore/recovery path.
3. Auth signup setting and approved manager profile; no unapproved profiles.
4. Policies from `pg_policies`, grants from the catalog, RLS enabled state, helper/trigger definitions, `SECURITY DEFINER` owners/search paths, and execute privileges.
5. Case-insensitive duplicate emails in `profiles`.
6. Expected secretary assignment rights and payment/reminder CRUD.
7. Activity retention on customer deletion.

Read-only inventory queries for an authorized administrator to run in the correct project:

```sql
select tablename, policyname, roles, cmd, qual, with_check
from pg_policies
where schemaname = 'public'
  and tablename in ('agents','customers','debts','payments','reminders',
                    'activities','profiles','settings')
order by tablename, policyname;

select table_name, grantee, privilege_type
from information_schema.role_table_grants
where table_schema = 'public'
  and table_name in ('agents','customers','debts','payments','reminders',
                     'activities','profiles','settings')
order by table_name, grantee, privilege_type;

select p.proname, p.prosecdef, p.proconfig,
       pg_get_function_identity_arguments(p.oid) as arguments
from pg_proc p
join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public'
  and p.proname in ('my_role','is_admin','is_staff','my_agent_id',
                    'can_see_customer','customers_guard','customers_log',
                    'activities_touch','activities_stamp');

select lower(email) as normalized_email, count(*)
from public.profiles
group by lower(email)
having count(*) > 1;
```

The current Supabase RLS guide emphasizes grants and policies together and recommends per-table allow/deny tests; no relevant Supabase database/RLS breaking change was found in the fetched changelog.

**Approval gate:** No production SQL, migration, role change, or data access until the live inventory, backup/rollback, role decisions, and local test plan are approved.
