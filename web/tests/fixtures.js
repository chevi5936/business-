import { today } from '../src/lib/calc.ts';

export function emptyDb() {
  return {
    agents: [],
    customers: [],
    debts: [],
    payments: [],
    reminders: [],
    settings: [],
    profiles: [],
    activities: [],
    promises: [],
    disputes: [],
    bank_tx: [],
    bank_matches: [],
    import_runs: [],
    agent_log: [],
  };
}

export function customer(id, overrides = {}) {
  return { id, name: `Fixture ${id}`, ...overrides };
}

export function debt(id, customerId, docDate, amount, overrides = {}) {
  return { id, customer_id: customerId, doc_date: docDate, amount, ...overrides };
}

export function payment(id, customerId, payDate, amount, overrides = {}) {
  return { id, customer_id: customerId, pay_date: payDate, amount, ...overrides };
}

export function dateDaysAgo(days) {
  const date = today();
  date.setUTCDate(date.getUTCDate() - days);
  return date.toISOString().slice(0, 10);
}
