import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { after, before, test } from 'node:test';

const { PGlite } = createRequire(new URL('../../web/package.json', import.meta.url))('@electric-sql/pglite');
const sql = async f => (await readFile(new URL(`../migrations/${f}`, import.meta.url), 'utf8')).replace(/^[\t ]*CREATE\s+EXTENSION\b[^;]*;/gim, '');
const U = { admin: 'a0000000-0000-4000-8000-000000000001', sec: 'a0000000-0000-4000-8000-000000000002', a: 'a0000000-0000-4000-8000-000000000003', b: 'a0000000-0000-4000-8000-000000000004', none: 'a0000000-0000-4000-8000-000000000005' };
const AG = ['b0000000-0000-4000-8000-000000000001', 'b0000000-0000-4000-8000-000000000002'];
const C = ['c0000000-0000-4000-8000-000000000001', 'c0000000-0000-4000-8000-000000000002'];
const D = ['d0000000-0000-4000-8000-000000000001', 'd0000000-0000-4000-8000-000000000002'];
const NEW = ['promises', 'disputes', 'bank_tx', 'bank_matches', 'import_runs', 'agent_log', 'audit_log'];
let db;

async function as(user, q, args = []) {
  await db.query(`select set_config('request.jwt.claim.sub',$1,false), set_config('request.jwt.claims',$2,false)`, [U[user], JSON.stringify({ sub: U[user], role: 'authenticated' })]);
  await db.exec('SET SESSION AUTHORIZATION authenticator; SET ROLE authenticated');
  try { return (await db.query(q, args)).rows; } finally { await db.exec('RESET ROLE; SET SESSION AUTHORIZATION postgres'); await db.exec(`select set_config('request.jwt.claim.sub','',false), set_config('request.jwt.claims','',false)`); }
}
const denied = (p, m) => assert.rejects(p, e => e.code === '42501' || /אין הרשאה/.test(e.message), m);

before(async () => {
  db = new PGlite();
  await db.exec(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role; CREATE ROLE authenticator LOGIN; GRANT authenticated TO authenticator; CREATE SCHEMA auth;
    CREATE TABLE auth.users(id uuid PRIMARY KEY, email text, email_confirmed_at timestamptz); CREATE PUBLICATION supabase_realtime;
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
    CREATE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql STABLE AS $$ SELECT coalesce(nullif(current_setting('request.jwt.claims',true),'')::jsonb,'{}'::jsonb) $$; GRANT USAGE ON SCHEMA auth TO authenticated;`);
  for (const f of ['schema.sql', 'migration_002_roles.sql', 'migration_003_auth_user_id.sql', 'migration_004_collections.sql', 'migration_004_collections.sql']) await db.exec(await sql(f));
  for (const [k, id] of Object.entries(U)) await db.query('insert into auth.users values($1,$2,now())', [id, `${k}@example.test`]);
  await db.exec(`insert into agents(id,name) values('${AG[0]}','A'),('${AG[1]}','B');
    insert into profiles(email,auth_user_id,role,agent_id) values('admin@example.test','${U.admin}','admin',null),('sec@example.test','${U.sec}','secretary',null),('a@example.test','${U.a}','agent','${AG[0]}'),('b@example.test','${U.b}','agent','${AG[1]}');
    insert into customers(id,name,agent_id) values('${C[0]}','CA','${AG[0]}'),('${C[1]}','CB','${AG[1]}');
    insert into debts(id,customer_id,doc_date,amount) values('${D[0]}','${C[0]}','2026-01-01',100),('${D[1]}','${C[1]}','2026-01-01',100);`);
});
after(() => db.close());

test('new tables: RLS on, nothing for anon or a user without a role', async () => {
  for (const t of NEW) {
    const [r] = (await db.query(`select relrowsecurity r, has_table_privilege('anon',oid,'select') a, has_table_privilege('authenticated',oid,'delete') d, has_table_privilege('authenticated',oid,'truncate') t from pg_class where oid=$1::regclass`, [`public.${t}`])).rows;
    assert.deepEqual(r, { r: true, a: false, d: false, t: false }, t);
    assert.equal((await as('none', `select * from ${t}`)).length, 0, t);
  }
  await denied(as('none', `insert into promises(customer_id,amount,due_date) values($1,5,'2026-02-01')`, [C[0]]));
  await denied(as('none', `insert into import_runs(kind) values('ledger')`));
});

test('promises: agent works only on own customers, identity is stamped, amount and date are fixed', async () => {
  const [p] = await as('a', `insert into promises(customer_id,amount,due_date,taken_by) values($1,50,'2026-02-01','boss@fake') returning *`, [C[0]]);
  assert.equal(p.taken_by, 'a@example.test');
  await denied(as('a', `insert into promises(customer_id,amount,due_date) values($1,50,'2026-02-01')`, [C[1]]));
  assert.equal((await as('b', 'select * from promises')).length, 0);
  assert.equal((await as('sec', 'select * from promises')).length, 1);
  await denied(as('a', `update promises set amount=1 where id=$1`, [p.id]));
  await denied(as('admin', `update promises set due_date='2030-01-01' where id=$1`, [p.id]));
  await assert.rejects(as('a', `insert into promises(customer_id,amount,due_date) values($1,0,'2026-02-01')`, [C[0]]), e => e.code === '23514');
  const [c] = await as('a', `update promises set cancelled_at='2000-01-01', cancel_reason='x' where id=$1 returning cancelled_by, cancelled_at > '2020-01-01' fresh`, [p.id]);
  assert.deepEqual(c, { cancelled_by: 'a@example.test', fresh: true });
  assert.equal((await as('b', `update promises set cancel_reason='y' where id=$1 returning id`, [p.id])).length, 0);
});

test('disputes: invoice must belong to the customer, closing needs a resolution, and it is logged', async () => {
  await assert.rejects(as('sec', `insert into disputes(customer_id,debt_id,reason) values($1,$2,'amount')`, [C[0], D[1]]), /אינה של הלקוח/);
  const [x] = await as('a', `insert into disputes(customer_id,debt_id,reason,description) values($1,$2,'goods','חסר ארגז') returning *`, [C[0], D[0]]);
  assert.equal(x.owner, 'a@example.test');
  await assert.rejects(as('sec', `update disputes set status='resolved' where id=$1`, [x.id]), e => e.code === '23514');
  const [r] = await as('sec', `update disputes set status='resolved', resolution='הופק זיכוי' where id=$1 returning closed_by`, [x.id]);
  assert.equal(r.closed_by, 'sec@example.test');
  assert.equal((await as('a', `select * from activities where kind='dispute'`)).length, 2);
  await denied(as('a', `insert into activities(customer_id,kind) values($1,'dispute')`, [C[0]]));
  assert.equal((await as('b', 'select * from disputes')).length, 0);
});

test('bank: staff only, never matches more than the money that came in', async () => {
  const [t] = await as('sec', `insert into bank_tx(tx_date,amount,fingerprint) values('2026-02-01',100,'f1') returning id`);
  assert.equal((await as('a', 'select * from bank_tx')).length, 0);
  await denied(as('a', `insert into bank_tx(tx_date,amount,fingerprint) values('2026-02-01',1,'f2')`));
  await denied(as('a', `insert into bank_matches(bank_tx_id,customer_id,amount,confidence) values($1,$2,1,'manual')`, [t.id, C[0]]));
  const [m] = await as('sec', `insert into bank_matches(bank_tx_id,customer_id,amount,confidence) values($1,$2,70,'high') returning id, decided_by`, [t.id, C[0]]);
  assert.equal(m.decided_by, 'sec@example.test');
  await assert.rejects(as('sec', `insert into bank_matches(bank_tx_id,customer_id,amount,confidence) values($1,$2,40,'manual')`, [t.id, C[1]]), /גדול מסכום/);
  await denied(as('sec', `update bank_tx set amount=500 where id=$1`, [t.id]));
  await as('sec', `update bank_matches set status='cancelled' where id=$1`, [m.id]);
  await as('sec', `insert into bank_matches(bank_tx_id,customer_id,amount,confidence) values($1,$2,100,'manual')`, [t.id, C[1]]);
  assert.equal((await db.query('select count(*)::int n from payments')).rows[0].n, 0);
});

test('reminders are a record: stamped, and nobody edits or deletes them', async () => {
  const [r] = await as('a', `insert into reminders(customer_id,channel,created_by,sent_at) values($1,'whatsapp','fake','2001-01-01') returning id, created_by, sent_at > '2020-01-01' fresh`, [C[0]]);
  assert.deepEqual([r.created_by, r.fresh], ['a@example.test', true]);
  await denied(as('a', 'delete from reminders where id=$1', [r.id]));
  await denied(as('admin', `update reminders set body='x' where id=$1`, [r.id]));
});

test('import log: financial imports are admin only, bank also for the secretary', async () => {
  await denied(as('sec', `insert into import_runs(kind) values('ledger')`));
  await as('sec', `insert into import_runs(kind) values('bank')`);
  const [i] = await as('admin', `insert into import_runs(kind) values('ledger') returning id`);
  assert.equal((await as('sec', `update import_runs set status='done' where id=$1 returning id`, [i.id])).length, 0);
  assert.equal((await as('a', 'select * from import_runs')).length, 2);
});

test('audit log: written for sensitive changes, visible to admin only, cannot be forged', async () => {
  await as('admin', `insert into payments(customer_id,pay_date,amount,source) values($1,'2026-02-01',10,'manual')`, [C[0]]);
  await as('admin', `insert into payments(customer_id,pay_date,amount,source) values($1,'2026-02-01',11,'import')`, [C[0]]);
  await as('admin', `delete from payments where amount=11`);
  await as('admin', `update customers set agent_id=$2 where id=$1`, [C[1], AG[0]]);
  await as('admin', `update customers set agent_id=$2 where id=$1`, [C[1], AG[1]]);
  const rows = await as('admin', `select table_name t, action a, actor from audit_log where table_name in ('payments','customers') order by id`);
  assert.deepEqual(rows.map(r => `${r.t}:${r.a}:${r.actor}`), ['payments:insert', 'payments:delete', 'customers:update', 'customers:update'].map(x => `${x}:admin@example.test`));
  assert.equal((await as('sec', 'select * from audit_log')).length, 0);
  await denied(as('admin', `insert into audit_log(table_name,action) values('x','y')`));
  await denied(as('admin', 'delete from audit_log'));
});

test('collection track is set by the admin only', async () => {
  await denied(as('a', `update customers set track='vip' where id=$1`, [C[0]]));
  await as('admin', `update customers set track='vip' where id=$1`, [C[0]]);
  await as('a', `update customers set handling_status='אין מענה' where id=$1`, [C[0]]);
});

test('rollback keeps the data out of reach and restores the previous permissions', async () => {
  await db.exec(await sql('rollback_004_collections.local.sql'));
  assert.ok((await db.query('select count(*)::int n from gvia_rollback_004.promises')).rows[0].n > 0);
  assert.equal((await db.query(`select to_regclass('public.promises') t`)).rows[0].t, null);
  await denied(as('admin', 'select * from gvia_rollback_004.promises'));
  await as('a', `insert into reminders(customer_id,channel) values($1,'call')`, [C[0]]);
  await as('admin', `update customers set name='CA2' where id=$1`, [C[0]]);
  assert.equal((await db.query('select count(*)::int n from debts')).rows[0].n, 2);
});
