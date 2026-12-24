import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { after, before, describe, test } from 'node:test';

const requireFromWeb = createRequire(new URL('../../web/package.json', import.meta.url));
const { PGlite } = requireFromWeb('@electric-sql/pglite');

const MIGRATIONS = [
  new URL('../migrations/schema.sql', import.meta.url),
  new URL('../migrations/migration_002_roles.sql', import.meta.url),
  new URL('../migrations/migration_003_auth_user_id.sql', import.meta.url),
];
const BOOTSTRAP_TEMPLATE = new URL(
  '../migrations/bootstrap_first_admin.local.template.sql',
  import.meta.url,
);

const ids = {
  admin: 'a0000000-0000-4000-8000-000000000001',
  secretary: 'a0000000-0000-4000-8000-000000000002',
  agentA: 'a0000000-0000-4000-8000-000000000003',
  agentB: 'a0000000-0000-4000-8000-000000000004',
  noProfile: 'a0000000-0000-4000-8000-000000000005',
  unlinked: 'a0000000-0000-4000-8000-000000000006',
  agentIdA: 'b0000000-0000-4000-8000-000000000001',
  agentIdB: 'b0000000-0000-4000-8000-000000000002',
  customerA: 'c0000000-0000-4000-8000-000000000001',
  customerB: 'c0000000-0000-4000-8000-000000000002',
};

const protectedTables = [
  'agents', 'customers', 'debts', 'payments', 'reminders', 'settings',
  'profiles', 'activities',
];

const harmlessUpdates = {
  agents: "name = 'blocked'",
  customers: "name = 'blocked'",
  debts: "description = 'blocked'",
  payments: "note = 'blocked'",
  reminders: "body = 'blocked'",
  settings: "value = 'blocked'",
  profiles: "role = 'admin'",
  activities: "body = 'blocked'",
};

let db;

test('PGlite supports PostgreSQL roles, SET ROLE, and RLS', async () => {
  const probe = new PGlite();
  try {
    await probe.exec(`
      CREATE ROLE app_test;
      CREATE TABLE rls_probe(owner text);
      GRANT SELECT ON rls_probe TO app_test;
      ALTER TABLE rls_probe ENABLE ROW LEVEL SECURITY;
      CREATE POLICY own_row ON rls_probe USING (owner = current_user);
      INSERT INTO rls_probe VALUES ('app_test'), ('postgres');
      SET ROLE app_test;
    `);
    const result = await probe.query('SELECT owner FROM rls_probe');
    assert.deepEqual(result.rows, [{ owner: 'app_test' }]);
  } finally {
    await probe.close();
  }
});

function stripUnsupportedExtensions(sql) {
  // PGlite does not ship Supabase's extension binaries. Remove only top-level
  // CREATE EXTENSION statements; policy, trigger, function, and table SQL stays intact.
  return sql.replace(/^[\t ]*CREATE\s+EXTENSION\b[^;]*;[\t ]*(?:\r?\n)?/gim, '');
}

async function asUser(userId, action, jwtOverrides = {}) {
  await db.exec('RESET ROLE');
  await db.query(
    `select set_config('request.jwt.claim.sub', $1, false),
            set_config('request.jwt.claims', $2, false)`,
    [userId, JSON.stringify({ sub: userId, role: 'authenticated', ...jwtOverrides })],
  );
  await db.exec('SET ROLE authenticated');
  try {
    return await action();
  } finally {
    await db.exec('RESET ROLE');
    await db.query(
      `select set_config('request.jwt.claim.sub', '', false),
              set_config('request.jwt.claims', '', false)`,
    );
  }
}

async function insertFixture(table, values) {
  const columns = Object.keys(values);
  const params = Object.values(values);
  const slots = params.map((_, i) => `$${i + 1}`).join(', ');
  return db.query(
    `insert into public.${table} (${columns.join(', ')}) values (${slots})`,
    params,
  );
}

async function createMigratedDatabase() {
  const instance = new PGlite();
  await instance.exec(`
    CREATE ROLE anon;
    CREATE ROLE authenticated;
    CREATE ROLE service_role;
    CREATE SCHEMA IF NOT EXISTS auth;
    CREATE TABLE auth.users (
      id uuid PRIMARY KEY,
      email text,
      email_confirmed_at timestamptz
    );
    CREATE PUBLICATION supabase_realtime;
    CREATE OR REPLACE FUNCTION auth.uid()
    RETURNS uuid LANGUAGE sql STABLE
    AS $$ SELECT nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
    CREATE OR REPLACE FUNCTION auth.jwt()
    RETURNS jsonb LANGUAGE sql STABLE
    AS $$ SELECT coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb, '{}'::jsonb) $$;
  `);
  for (const migration of MIGRATIONS) {
    const sql = await readFile(migration, 'utf8');
    try {
      await instance.exec(stripUnsupportedExtensions(sql));
    } catch (error) {
      await instance.close();
      throw new Error(`Could not apply ${migration.pathname.split('/').pop()}: ${error.message}`);
    }
  }
  return instance;
}

function bindBootstrapTemplate(sql, authUserId, email) {
  let uuidPlaceholder = false;
  let emailPlaceholder = false;
  const bound = sql.replace(/REPLACE_WITH_[A-Z0-9_]+/g, placeholder => {
    if (placeholder.includes('UUID')) {
      uuidPlaceholder = true;
      return authUserId;
    }
    if (placeholder.includes('EMAIL')) {
      emailPlaceholder = true;
      return email;
    }
    assert.fail(`Unhandled bootstrap template input: ${placeholder}`);
  });
  assert.ok(uuidPlaceholder, 'bootstrap template must require an explicit Auth UUID');
  assert.ok(emailPlaceholder, 'bootstrap template must require an explicit profile email');
  return bound;
}

async function assertDeniedOrNoRows(operation, message) {
  try {
    const result = await operation;
    assert.equal(result.rows.length, 0, message);
  } catch (error) {
    assert.equal(error.code, '42501', `${message}: unexpected SQL error`);
  }
}

function safeInsertFor(table, suffix) {
  const requiredByTable = {
    agents: { name: `Synthetic ${suffix}` },
    customers: { name: `Synthetic ${suffix}` },
    debts: { customer_id: ids.customerA, doc_date: '2030-01-02', amount: 1 },
    payments: { customer_id: ids.customerA, pay_date: '2030-01-02', amount: 1 },
    reminders: { customer_id: ids.customerA, channel: 'call' },
    settings: { key: `test-${suffix}` },
    profiles: { email: `${suffix}@example.test` },
    activities: { customer_id: ids.customerA, kind: 'note' },
  };
  return requiredByTable[table];
}

async function seedData() {
  for (const id of Object.values(ids).filter(value => value.startsWith('a'))) {
    await db.query(
      'insert into auth.users(id, email, email_confirmed_at) values ($1, $2, now())',
      [id, `${id}@example.test`],
    );
  }

  await insertFixture('agents', { id: ids.agentIdA, name: 'Synthetic Agent A' });
  await insertFixture('agents', { id: ids.agentIdB, name: 'Synthetic Agent B' });
  await insertFixture('profiles', {
    email: 'admin@example.test', auth_user_id: ids.admin, role: 'admin',
  });
  await insertFixture('profiles', {
    email: 'secretary@example.test', auth_user_id: ids.secretary, role: 'secretary',
  });
  await insertFixture('profiles', {
    email: 'agent-a@example.test', auth_user_id: ids.agentA, role: 'agent', agent_id: ids.agentIdA,
  });
  await insertFixture('profiles', {
    email: 'agent-b@example.test', auth_user_id: ids.agentB, role: 'agent', agent_id: ids.agentIdB,
  });
  await insertFixture('profiles', {
    email: 'unlinked@example.test', role: 'agent', agent_id: ids.agentIdA,
  });
  await insertFixture('customers', {
    id: ids.customerA, name: 'Synthetic Customer A', agent_id: ids.agentIdA,
  });
  await insertFixture('customers', {
    id: ids.customerB, name: 'Synthetic Customer B', agent_id: ids.agentIdB,
  });
  await insertFixture('debts', {
    customer_id: ids.customerA, doc_date: '2030-01-02', amount: 10,
  });
  await insertFixture('debts', {
    customer_id: ids.customerB, doc_date: '2030-01-03', amount: 20,
  });
  await insertFixture('payments', {
    customer_id: ids.customerA, pay_date: '2030-01-02', amount: 2,
  });
  await insertFixture('payments', {
    customer_id: ids.customerB, pay_date: '2030-01-03', amount: 4,
  });
  await insertFixture('reminders', {
    customer_id: ids.customerA, channel: 'call', body: 'Synthetic reminder',
  });
  await insertFixture('reminders', {
    customer_id: ids.customerB, channel: 'call', body: 'Synthetic customer B reminder',
  });
  await insertFixture('settings', { key: 'synthetic-setting', value: 'isolated' });
  await insertFixture('activities', {
    customer_id: ids.customerA, kind: 'note', body: 'Synthetic seed activity',
  });
  await insertFixture('activities', {
    customer_id: ids.customerB, kind: 'note', body: 'Synthetic customer B activity',
  });
}

describe('repository RLS, triggers, and bootstrap template', () => {
  before(async () => {
    db = await createMigratedDatabase();
    const initiallyEmpty = await db.query('select count(*)::int as count from public.profiles');
    assert.equal(initiallyEmpty.rows[0].count, 0, 'migrations must not bootstrap an admin automatically');
    await seedData();
  });

  after(async () => {
    if (db) await db.close();
  });

  test('repository migrations enable RLS and agent A sees only their own customer', async () => {
    const result = await db.query(`
      select
        (select rolname from pg_roles where rolname = 'authenticated') as role_name,
        (select relrowsecurity from pg_class where oid = 'public.customers'::regclass) as rls_enabled
    `);
    assert.deepEqual(result.rows[0], { role_name: 'authenticated', rls_enabled: true });

    const visible = await asUser(ids.agentA, async () => {
      return db.query('select id from public.customers order by id');
    });
    assert.deepEqual(visible.rows.map(row => row.id), [ids.customerA]);
  });

  test('ACLs match the explicit grants; RLS does not substitute for TRUNCATE privilege checks', async () => {
    const tablePrivileges = ['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE'];
    const authenticatedGrants = {
      agents: ['SELECT', 'INSERT', 'UPDATE', 'DELETE'],
      customers: ['SELECT', 'INSERT', 'UPDATE', 'DELETE'],
      debts: ['SELECT', 'INSERT', 'UPDATE', 'DELETE'],
      payments: ['SELECT', 'INSERT', 'UPDATE', 'DELETE'],
      reminders: ['SELECT', 'INSERT', 'UPDATE', 'DELETE'],
      settings: ['SELECT', 'INSERT', 'UPDATE', 'DELETE'],
      profiles: ['SELECT', 'INSERT', 'UPDATE', 'DELETE'],
      activities: ['SELECT', 'INSERT'],
    };

    for (const table of protectedTables) {
      for (const privilege of ['SELECT', 'INSERT']) {
        const anon = await db.query(
          'select has_table_privilege($1, $2, $3) as granted',
          ['anon', `public.${table}`, privilege],
        );
        assert.equal(anon.rows[0].granted, false, `anon has ${privilege} on ${table}`);
      }

      for (const privilege of tablePrivileges) {
        const actual = await db.query(
          'select has_table_privilege($1, $2, $3) as granted',
          ['authenticated', `public.${table}`, privilege],
        );
        const expected = authenticatedGrants[table].includes(privilege);
        assert.equal(
          actual.rows[0].granted,
          expected,
          `authenticated ${expected ? 'must' : 'must not'} have ${privilege} on ${table}`,
        );
      }
    }

    await asUser(ids.noProfile, async () => {
      await assert.rejects(
        db.query('TRUNCATE TABLE public.customers'),
        error => error.code === '42501',
        'no-profile authenticated user must not TRUNCATE customers',
      );
    });
  });

  test('activity UPDATE/DELETE and direct trigger-function EXECUTE are not granted', async () => {
    await asUser(ids.agentA, async () => {
      await assert.rejects(
        db.query(
          `update public.activities set body = 'blocked direct edit'
           where customer_id = $1 returning id`,
          [ids.customerA],
        ),
        error => error.code === '42501',
      );
      await assert.rejects(
        db.query(
          'delete from public.activities where customer_id = $1 returning id',
          [ids.customerA],
        ),
        error => error.code === '42501',
      );
    });

    const functions = [
      ['activities_stamp', 'activities'],
      ['activities_touch', 'activities'],
      ['customers_guard', 'customers'],
      ['customers_log', 'customers'],
    ];
    for (const [functionName, tableName] of functions) {
      const metadata = await db.query(
        `select p.prosecdef as security_definer,
                p.proconfig as settings,
                pg_get_userbyid(p.proowner) as function_owner,
                pg_get_userbyid(c.relowner) as table_owner,
                has_function_privilege('authenticated', p.oid, 'EXECUTE') as authenticated_execute,
                has_function_privilege('anon', p.oid, 'EXECUTE') as anon_execute
         from pg_proc p
         join pg_namespace n on n.oid = p.pronamespace
         join pg_class c on c.oid = to_regclass('public.' || $2)
         where n.nspname = 'public' and p.proname = $1`,
        [functionName, tableName],
      );
      assert.equal(metadata.rows.length, 1, `expected one ${functionName} function`);
      const fn = metadata.rows[0];
      assert.equal(fn.security_definer, true, `${functionName} must be SECURITY DEFINER`);
      assert.ok(
        fn.settings?.includes('search_path=""'),
        `${functionName} must pin an empty search_path`,
      );
      assert.equal(fn.function_owner, fn.table_owner, `${functionName} owner must match its trigger table`);
      assert.equal(fn.authenticated_execute, false, `${functionName} EXECUTE leaked to authenticated`);
      assert.equal(fn.anon_execute, false, `${functionName} EXECUTE leaked to anon`);
    }
  });

  test('no-profile and unlinked Auth users are denied across every exposed protected table', async () => {
  for (const userId of [ids.noProfile, ids.unlinked]) {
    await asUser(userId, async () => {
      for (const table of protectedTables) {
        const selected = await db.query(`select * from public.${table}`);
        assert.equal(selected.rows.length, 0, `${userId} can SELECT ${table}`);

        await assert.rejects(
          db.query(
            `insert into public.${table} (${Object.keys(safeInsertFor(table, `denied-${table}`)).join(', ')}) values (${Object.keys(safeInsertFor(table, `denied-${table}`)).map((_, i) => `$${i + 1}`).join(', ')})`,
            Object.values(safeInsertFor(table, `denied-${table}`)),
          ),
          undefined,
          `${userId} can INSERT ${table}`,
        );

        await assertDeniedOrNoRows(
          db.query(`update public.${table} set ${harmlessUpdates[table]} returning *`),
          `${userId} can UPDATE ${table}`,
        );
        await assertDeniedOrNoRows(
          db.query(`delete from public.${table} returning *`),
          `${userId} can DELETE ${table}`,
        );
      }

      const helpers = await db.query(`
        select public.my_role() as role,
               public.my_agent_id() as agent_id,
               public.is_admin() as admin,
               public.is_staff() as staff,
               public.can_see_customer($1::uuid) as sees_customer
      `, [ids.customerA]);
      assert.deepEqual(helpers.rows[0], {
        role: null, agent_id: null, admin: false, staff: false, sees_customer: false,
      });

      const profileInsert = await db.query(
        `insert into public.profiles(email, role) values ($1, 'admin') returning email`,
        [`cannot-escalate-${userId}@example.test`],
      ).catch(error => ({ error }));
      assert.ok(profileInsert.error || profileInsert.rows.length === 0,
        `${userId} inserted a profile to escalate privileges`);
      await assertDeniedOrNoRows(
        db.query(`update public.profiles set role = 'admin' where email = 'admin@example.test' returning email`),
        `${userId} escalated an existing profile`,
      );
      await assertDeniedOrNoRows(
        db.query(`delete from public.profiles where email = 'admin@example.test' returning email`),
        `${userId} deleted a profile`,
      );
    });
  }
  });

  test('duplicate auth_user_id links are rejected', async () => {
  await assert.rejects(
    insertFixture('profiles', {
      email: 'duplicate-link@example.test',
      auth_user_id: ids.agentA,
      role: 'admin',
    }),
    error => error.code === '23505',
  );
  });

  test('duplicate UID mappings fail closed even if the unique index is absent', async () => {
  const duplicateEmail = 'duplicate-uid-defense@example.test';
  await db.exec('DROP INDEX public.profiles_auth_user_id_uidx');
  try {
    await insertFixture('profiles', {
      email: duplicateEmail,
      auth_user_id: ids.agentA,
      role: 'admin',
    });
    const count = await db.query(
      'select count(*)::int as count from public.profiles where auth_user_id = $1',
      [ids.agentA],
    );
    assert.equal(count.rows[0].count, 2, 'fixture must contain an ambiguous UID mapping');

    await asUser(ids.agentA, async () => {
      const helpers = await db.query(
        `select public.my_role() as role,
                public.is_admin() as admin,
                public.can_see_customer($1::uuid) as sees_customer`,
        [ids.customerA],
      );
      assert.deepEqual(helpers.rows[0], {
        role: null, admin: false, sees_customer: false,
      });

      const customer = await db.query(
        'select id from public.customers where id = $1',
        [ids.customerA],
      );
      assert.equal(customer.rows.length, 0);
    });
  } finally {
    await db.exec('RESET ROLE');
    await db.query('delete from public.profiles where email = $1', [duplicateEmail]);
    await db.exec(`
      CREATE UNIQUE INDEX IF NOT EXISTS profiles_auth_user_id_uidx
      ON public.profiles(auth_user_id)
      WHERE auth_user_id IS NOT NULL
    `);
  }
  });

  test('local first-admin bootstrap requires the explicit verified Auth identity and unambiguous empty state', async () => {
  const suppliedId = 'a1000000-0000-4000-8000-000000000001';
  const otherId = 'a1000000-0000-4000-8000-000000000002';
  const suppliedEmail = 'bootstrap@example.test';
  const template = await readFile(BOOTSTRAP_TEMPLATE, 'utf8');

  async function runCase({
    authUser = { id: suppliedId, email: suppliedEmail, verified: true },
    extraAuthUsers = [],
    selectedId = suppliedId,
    selectedEmail = suppliedEmail,
    jwtUser = suppliedId,
    jwtEmail = suppliedEmail,
    emailVerified = true,
    existingProfiles = [],
    dropEmailUniqueIndex = false,
  } = {}) {
    const isolated = await createMigratedDatabase();
    try {
      for (const user of [authUser, ...extraAuthUsers].filter(Boolean)) {
        await isolated.query(
          `insert into auth.users(id, email, email_confirmed_at)
           values ($1, $2, $3)`,
          [user.id, user.email, user.verified ? new Date().toISOString() : null],
        );
      }
      if (dropEmailUniqueIndex) {
        await isolated.exec('drop index public.profiles_email_lower_uidx');
      }
      for (const profile of existingProfiles) {
        await isolated.query(
          `insert into public.profiles(email, role, auth_user_id)
           values ($1, $2, $3)`,
          [profile.email, profile.role ?? 'agent', profile.authUserId ?? null],
        );
      }
      await isolated.query(
        `select set_config('request.jwt.claim.sub', $1, false),
                set_config('request.jwt.claims', $2, false)`,
        [
          jwtUser ?? '',
          JSON.stringify({
            sub: jwtUser,
            email: jwtEmail,
            email_verified: emailVerified,
            role: 'authenticated',
          }),
        ],
      );
      const boundTemplate = bindBootstrapTemplate(template, selectedId, selectedEmail);
      let error = null;
      try {
        await isolated.exec(stripUnsupportedExtensions(boundTemplate));
      } catch (caught) {
        error = caught;
        // A rejected SQL guard aborts the current transaction in PostgreSQL.
        // This database is scenario-local, so roll it back before checking that
        // the failed bootstrap left no admin profile behind.
        await isolated.exec('ROLLBACK').catch(() => {});
      }
      const profiles = await isolated.query(
        'select email, auth_user_id, role from public.profiles order by email',
      );
      return { error, profiles: profiles.rows };
    } finally {
      await isolated.close();
    }
  }

  const accepted = await runCase();
  assert.equal(accepted.error, null);
  assert.deepEqual(accepted.profiles, [{
    email: suppliedEmail, auth_user_id: suppliedId, role: 'admin',
  }]);

  for (const [label, invalid] of [
    ['mismatched email', {
      authUser: { id: suppliedId, email: 'different@example.test', verified: true },
      jwtEmail: 'different@example.test',
    }],
    ['unverified Auth user', { authUser: { id: suppliedId, email: suppliedEmail, verified: false }, emailVerified: false }],
    ['missing Auth user', { authUser: null }],
    ['ambiguous duplicate profiles', {
      dropEmailUniqueIndex: true,
      existingProfiles: [
        { email: suppliedEmail, role: 'agent' },
        { email: suppliedEmail.toUpperCase(), role: 'agent' },
      ],
    }],
    ['already-linked profile', {
      extraAuthUsers: [{ id: otherId, email: 'other@example.test', verified: true }],
      existingProfiles: [{ email: suppliedEmail, role: 'agent', authUserId: otherId }],
    }],
  ]) {
    const rejected = await runCase(invalid);
    assert.ok(rejected.error, `${label} unexpectedly bootstrapped an admin`);
    assert.ok(
      !rejected.profiles.some(profile => profile.auth_user_id === suppliedId && profile.role === 'admin'),
      `${label} left a bootstrapped admin profile behind`,
    );
  }
  });

  test('agent A cannot read or mutate agent B customers; staff roles see both customers', async () => {
  await asUser(ids.agentA, async () => {
    const selected = await db.query(
      'select id from public.customers where id = $1', [ids.customerB],
    );
    assert.equal(selected.rows.length, 0);
    const updated = await db.query(
      `update public.customers set name = 'blocked' where id = $1 returning id`, [ids.customerB],
    );
    assert.equal(updated.rows.length, 0);
    const deleted = await db.query(
      'delete from public.customers where id = $1 returning id', [ids.customerB],
    );
    assert.equal(deleted.rows.length, 0);
    await assert.rejects(
      db.query(
        `insert into public.customers(name, agent_id) values ('Cross-agent insert', $1) returning id`,
        [ids.agentIdB],
      ),
    );
  });

  for (const [userId, expectedRole] of [[ids.secretary, 'secretary'], [ids.admin, 'admin']]) {
    await asUser(userId, async () => {
      const result = await db.query(`
        select (select count(*)::int from public.customers) as customer_count,
               public.my_role() as role,
               public.is_admin() as admin,
               public.is_staff() as staff
      `);
      assert.equal(result.rows[0].customer_count, 2);
      assert.equal(result.rows[0].role, expectedRole);
      assert.equal(result.rows[0].admin, expectedRole === 'admin');
      assert.equal(result.rows[0].staff, true);
    });
  }
  });

  test('agent A cannot read or mutate B-owned debts, payments, reminders, or activities', async () => {
    const childTables = {
      debts: {
        update: "description = 'blocked'",
        insert: `insert into public.debts(customer_id, doc_date, amount)
                 values ($1, '2030-01-04', 1) returning id`,
      },
      payments: {
        update: "note = 'blocked'",
        insert: `insert into public.payments(customer_id, pay_date, amount)
                 values ($1, '2030-01-04', 1) returning id`,
      },
      reminders: {
        update: "body = 'blocked'",
        insert: `insert into public.reminders(customer_id, channel)
                 values ($1, 'call') returning id`,
      },
      activities: {
        update: "body = 'blocked'",
        insert: `insert into public.activities(customer_id, kind, body)
                 values ($1, 'note', 'cross-agent insert') returning id`,
      },
    };

    await asUser(ids.agentA, async () => {
      for (const [table, statements] of Object.entries(childTables)) {
        const selected = await db.query(
          `select id from public.${table} where customer_id = $1`,
          [ids.customerB],
        );
        assert.equal(selected.rows.length, 0, `agent A can SELECT B's ${table}`);

        await assertDeniedOrNoRows(
          db.query(
            `update public.${table} set ${statements.update}
             where customer_id = $1 returning id`,
            [ids.customerB],
          ),
          `agent A can UPDATE B's ${table}`,
        );
        await assertDeniedOrNoRows(
          db.query(
            `delete from public.${table} where customer_id = $1 returning id`,
            [ids.customerB],
          ),
          `agent A can DELETE B's ${table}`,
        );
        await assert.rejects(
          db.query(statements.insert, [ids.customerB]),
          undefined,
          `agent A can INSERT ${table} for B's customer`,
        );
      }
    });

    for (const table of Object.keys(childTables)) {
      const persisted = await db.query(
        `select count(*)::int as count from public.${table} where customer_id = $1`,
        [ids.customerB],
      );
      assert.equal(persisted.rows[0].count, 1, `cross-agent operation changed B's ${table}`);
    }
  });

  test('agents and secretaries can read customer payments but cannot write them; admins can write', async () => {
    const ownPayment = await db.query(
      `select id, customer_id, amount
       from public.payments
       where customer_id = $1 and pay_date = '2030-01-02'`,
      [ids.customerA],
    );
    assert.equal(ownPayment.rows.length, 1, 'synthetic payment fixture is present');
    const paymentId = ownPayment.rows[0].id;

    for (const [userId, label] of [
      [ids.agentA, 'agent'],
      [ids.secretary, 'secretary'],
    ]) {
      await asUser(userId, async () => {
        const readable = await db.query(
          `select id, customer_id, amount from public.payments where id = $1`,
          [paymentId],
        );
        assert.deepEqual(readable.rows, [{
          id: paymentId, customer_id: ids.customerA, amount: '2.00',
        }], `${label} cannot read their customer's payment`);

        await assert.rejects(
          db.query(
            `insert into public.payments(customer_id, pay_date, amount, note)
             values ($1, '2030-01-04', 1, 'Synthetic denied insert') returning id`,
            [ids.customerA],
          ),
          error => error.code === '42501',
          `${label} must not INSERT payments`,
        );
        await assertDeniedOrNoRows(
          db.query(
            `update public.payments set note = 'Synthetic denied update'
             where id = $1 returning id`,
            [paymentId],
          ),
          `${label} must not UPDATE payments`,
        );
        await assertDeniedOrNoRows(
          db.query('delete from public.payments where id = $1 returning id', [paymentId]),
          `${label} must not DELETE payments`,
        );
      });
    }

    const unchanged = await db.query(
      'select amount, note from public.payments where id = $1',
      [paymentId],
    );
    assert.deepEqual(unchanged.rows, [{ amount: '2.00', note: null }],
      'denied payment writes must not change the seeded row');

    const adminWrite = await asUser(ids.admin, async () => {
      const inserted = await db.query(
        `insert into public.payments(customer_id, pay_date, amount, note)
         values ($1, '2030-01-05', 6.25, 'Synthetic admin payment') returning id`,
        [ids.customerA],
      );
      const id = inserted.rows[0].id;
      const updated = await db.query(
        `update public.payments set amount = 7.25
         where id = $1 returning amount`,
        [id],
      );
      assert.deepEqual(updated.rows, [{ amount: '7.25' }], 'admin UPDATE should succeed');
      const deleted = await db.query(
        'delete from public.payments where id = $1 returning id',
        [id],
      );
      assert.deepEqual(deleted.rows, [{ id }], 'admin DELETE should succeed');
      return id;
    });
    const adminRow = await db.query('select id from public.payments where id = $1', [adminWrite]);
    assert.equal(adminRow.rows.length, 0, 'admin-deleted synthetic payment must be absent');
  });

  test('profile emails are unique regardless of case', async () => {
    const email = 'Synthetic.CaseCheck@example.test';
    await insertFixture('profiles', { email, role: 'agent' });
    await assert.rejects(
      insertFixture('profiles', { email: email.toUpperCase(), role: 'secretary' }),
      error => error.code === '23505',
      'case-variant duplicate profile email must violate the unique index',
    );
    const persisted = await db.query(
      'select email from public.profiles where lower(email) = lower($1)',
      [email],
    );
    assert.deepEqual(persisted.rows, [{ email }], 'rejected duplicate must not persist');
  });

  test('linked profiles resolve agent, secretary, and administrator helpers', async () => {
  for (const [userId, expectedRole, expectedAgent] of [
    [ids.agentA, 'agent', ids.agentIdA],
    [ids.secretary, 'secretary', null],
    [ids.admin, 'admin', null],
  ]) {
    await asUser(userId, async () => {
      const result = await db.query(
        'select public.my_role() as role, public.my_agent_id() as agent_id',
      );
      assert.equal(result.rows[0].role, expectedRole);
      assert.equal(result.rows[0].agent_id, expectedAgent);
    });
  }
  });

  test('customer updates generate status, follow_up, and assign activity events', async () => {
  await asUser(ids.admin, async () => {
    await db.query(
      `update public.customers
       set handling_status = 'Synthetic status',
           follow_up_date = '2031-02-03',
           agent_id = $1
       where id = $2`,
      [ids.agentIdB, ids.customerA],
    );
    const events = await db.query(
      `select kind from public.activities
       where customer_id = $1 and kind in ('status', 'follow_up', 'assign')
       order by kind`,
      [ids.customerA],
    );
    assert.deepEqual(events.rows.map(row => row.kind), ['assign', 'follow_up', 'status']);
  });
  });

  test('system activity kinds cannot be forged, while call/note/reminder and reminders are allowed', async () => {
  await asUser(ids.agentB, async () => {
    for (const kind of ['status', 'follow_up', 'assign']) {
      await assert.rejects(
        db.query(
          `insert into public.activities(customer_id, kind, body)
           values ($1, $2, 'forged system event')`,
          [ids.customerB, kind],
        ),
        undefined,
        `direct ${kind} activity insert was allowed`,
      );
    }

    for (const kind of ['call', 'note', 'reminder']) {
      const inserted = await db.query(
        `insert into public.activities(customer_id, kind, body)
         values ($1, $2, 'Synthetic allowed activity') returning kind`,
        [ids.customerB, kind],
      );
      assert.equal(inserted.rows[0].kind, kind);
    }

    const reminder = await db.query(
      `insert into public.reminders(customer_id, channel, body)
       values ($1, 'call', 'Synthetic allowed reminder') returning customer_id`,
      [ids.customerB],
    );
    assert.equal(reminder.rows[0].customer_id, ids.customerB);
    });
  });

    test('activity attribution uses the linked profile email, not a mismatched JWT email', async () => {
      const inserted = await asUser(
        ids.admin,
        () => db.query(
          `insert into public.activities(customer_id, kind, body, created_by)
           values ($1, 'note', 'Synthetic mismatched-JWT attribution', 'spoofed-payload@example.test')
           returning created_by`,
          [ids.customerA],
        ),
        { email: 'spoofed@example.test', email_verified: true },
      );
      assert.equal(inserted.rows[0].created_by, 'admin@example.test');
    });

    test('unlinked Auth user cannot create activity attribution', async () => {
      const body = 'Synthetic unlinked attribution attempt';
      await asUser(ids.unlinked, async () => {
        await assert.rejects(
          db.query(
            `insert into public.activities(customer_id, kind, body)
             values ($1, 'note', $2) returning id`,
            [ids.customerA, body],
          ),
        );
      });
      const persisted = await db.query(
        'select id from public.activities where body = $1',
        [body],
      );
      assert.equal(persisted.rows.length, 0);
    });
});
