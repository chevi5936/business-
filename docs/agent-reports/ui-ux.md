# Agent 4 report – UI/UX

**Scope:** Hebrew/RTL and daily workflow, with primary focus on the tagged `CustomerPanel.tsx`. No visual browser/device run was performed.

## Present

- Customer modal summarizes balance, debts, payments, last payment, agent, handling status, and follow-up date (`web/src/components/CustomerPanel.tsx:28-43`).
- Five tabs cover treatment/calls, contact details, debts, payments, and reminders (`CustomerPanel.tsx:52-58`).
- Hebrew and RTL are configured in `web/index.html` and `web/src/index.css`.
- Treatment logging and contact actions live in `web/src/components/CustomerCare.tsx`.

## Prioritized usability findings

**P1**
- Tab strip may overflow on narrow screens; `.tabs` has no explicit mobile wrap/scroll behavior (`web/src/index.css:99-101`).
- Debt/payment tables and add-row controls need deliberate small-screen layout and horizontal-scroll handling (`CustomerPanel.tsx:63-94,115-130`).
- Add-row fields rely on placeholders; persistent labels would be clearer and more accessible.
- Clarify that WhatsApp/email actions open an external app and require the employee to complete sending (`CustomerPanel.tsx:153-165`).
- Payment addition/removal controls are rendered without role-based UI gating. RLS must remain authoritative; UI should still communicate unavailable actions clearly.

**P2**
- Treatment timeline is dense; emphasize date, outcome, and next action (`CustomerCare.tsx:138-149`).
- Reminder history mostly shows channel/date, not delivery outcome or a useful message summary (`CustomerPanel.tsx:162-165`).
- Improve modal/tab keyboard accessibility, tab semantics, focus handling, and close behavior (`web/src/components/common.tsx:52-55`, `CustomerPanel.tsx:52-58`).

## Validation needed

Check RTL on 320–390px screens, long tables/templates, modal height, keyboard/focus behavior, and the complete flow from treatment through reminder/payment to history. These are recommendations only; no UI changes were made.
