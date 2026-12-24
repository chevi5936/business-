# Agent 5 report – Collections Operations

**Scope:** Assignment, follow-up, treatment history, promises, reminders, and employee workflows. Database policy details are referred to Agent 2.

## Implemented in source

- Role-aware navigation and agent customer filtering: `web/src/App.tsx:13-21,43-49`; `web/src/lib/useDb.ts:38-58`.
- Assignment from customer create/edit UI appears admin-only: `web/src/components/CustomerCare.tsx:45-58`; `Customers.tsx:70-72`.
- User/agent setup exists in `web/src/components/SettingsPage.tsx:64-94`.
- Spreadsheet import can map account number and agent name, create missing agents, and reassign based on account key: `web/src/components/ImportPage.tsx:61-73,203-223`.
- Daily reminder candidates consider balance, aging, follow-up dates, cooldown, and promise signals: `web/src/lib/collector.ts:36-91`.
- Treatment notes/status/follow-up and activity history exist in `web/src/components/CustomerCare.tsx:68-149`.
- Reminder actions and channels are available in `web/src/components/SmartAgent.tsx:74-91,112-136`.
- Migration source records assignment/status changes in audit activity: `migration_002_roles.sql:86-116`.

## Gaps against requested daily workflow

- No durable collection-task queue with explicit task status and outcome was identified; some completion state is local/partial.
- Payment promises are text-based rather than structured amount/date fields.
- No dedicated assignment-history screen, import history, duplicate/conflict report, or approval preview for assignments was identified.
- The target requirements allow the manager **and secretary** to manage assignments, while current assignment UI appears admin-only. This is a requirements mismatch to resolve; do not broaden access until Agent 2 verifies corresponding RLS.
- The PDF rosters cannot be matched from the available workspace. A debtor export is not a full customer roster (`Debtors.tsx:21-38`), and the import screen is for file imports rather than reviewable PDF matching (`ImportPage.tsx:340-342`). No assignments should be made until an authorized full customer export and agent identities are confirmed.

## Handoff / safety

Agent 2 must validate profiles, live RLS, and permitted CRUD before changing workflows. No customer assignment, database update, or real reminder was performed.
