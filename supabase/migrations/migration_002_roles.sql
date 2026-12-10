-- שדרוג 002: שלושה תפקידים (מנהל / מזכירות / סוכן), יומן טיפול, פרטי קשר, תאריך חזרה וסטטוסים חדשים.
-- מריצים אחרי schema.sql. בטוח להרצה חוזרת. לא מוחק נתונים.

-- 1. תפקידים
alter table profiles drop constraint if exists profiles_role_check;
alter table profiles add constraint profiles_role_check check (role in ('admin','secretary','agent'));

-- 2. פרטי לקוח נוספים ותאריך חזרה
alter table customers add column if not exists phone2 text;
alter table customers add column if not exists contact_name text;
alter table customers add column if not exists contact_phone text;
alter table customers add column if not exists address text;
alter table customers add column if not exists city text;
alter table customers add column if not exists extra jsonb;            -- פרטי התקשרות נוספים מחשבשבת (פקס, טלפון 3...)
alter table customers add column if not exists follow_up_date date;   -- תאריך לחזור ללקוח
alter table customers add column if not exists last_contact_at timestamptz;

-- 3. סטטוסים חדשים (המרה מהישנים; "משפטי" ו"הסדר תשלומים" נשארים כמו שהם)
update customers set handling_status = case handling_status
  when 'רגיל' then 'טרם טופל'
  when 'בטיפול' then 'הסוכן מדבר עם הלקוח'
  when 'הבטיח לשלם' then 'הובטח תשלום'
  when 'לא עונה' then 'אין מענה'
  when 'מחלוקת' then 'יש מחלוקת על החוב'
  else handling_status end
where handling_status in ('רגיל','בטיפול','הבטיח לשלם','לא עונה','מחלוקת');
update customers set handling_status = 'טרם טופל' where handling_status is null;
alter table customers alter column handling_status set default 'טרם טופל';

-- 4. פונקציות הרשאה
-- כל עוד טבלת profiles ריקה, כל מחובר הוא מנהל (כדי שאפשר יהיה להתחיל). משתמש שאינו בטבלה לא רואה כלום.
create or replace function my_role() returns text language sql stable security definer set search_path = public as $$
  select case when not exists (select 1 from profiles) then 'admin'
              else (select role from profiles where lower(email) = lower(auth.jwt()->>'email')) end;
$$;
create or replace function is_admin() returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(my_role() = 'admin', false);
$$;
create or replace function is_staff() returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(my_role() in ('admin','secretary'), false);
$$;
create or replace function my_agent_id() returns uuid language sql stable security definer set search_path = public as $$
  select agent_id from profiles where lower(email) = lower(auth.jwt()->>'email') and role = 'agent';
$$;
create or replace function can_see_customer(cid uuid) returns boolean language sql stable security definer set search_path = public as $$
  select is_staff() or exists (select 1 from customers c where c.id = cid and c.agent_id is not null and c.agent_id = my_agent_id());
$$;

-- 5. יומן טיפול: כל שיחה, הערה, שינוי סטטוס, תאריך חזרה והעברה בין סוכנים. אי אפשר לערוך או למחוק.
create table if not exists activities (
  id uuid primary key default gen_random_uuid(),
  customer_id uuid not null references customers(id) on delete cascade,
  kind text not null check (kind in ('call','note','status','follow_up','assign','reminder')),
  body text,
  old_value text,
  new_value text,
  created_by text,
  created_at timestamptz not null default now()
);
create index if not exists activities_customer_idx on activities(customer_id, created_at desc);

-- מי ומתי נקבעים בשרת, לא בדפדפן
create or replace function activities_stamp() returns trigger language plpgsql as $$
begin
  new.created_by := coalesce(auth.jwt()->>'email', new.created_by);
  new.created_at := now();
  return new;
end $$;
drop trigger if exists activities_stamp on activities;
create trigger activities_stamp before insert on activities for each row execute function activities_stamp();

-- שיחה מעדכנת את "שיחה אחרונה" בכרטיס
create or replace function activities_touch() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.kind = 'call' then
    update customers set last_contact_at = new.created_at where id = new.customer_id;
  end if;
  return null;
end $$;
drop trigger if exists activities_touch on activities;
create trigger activities_touch after insert on activities for each row execute function activities_touch();

-- 6. הגנה על שדות: מזכירות וסוכן מעדכנים רק שדות טיפול. שיוך ופרטי לקוח - מנהל בלבד.
create or replace function customers_guard() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if not is_admin() and session_user <> 'postgres' and coalesce(auth.jwt()->>'role','') <> 'service_role' and (
       new.agent_id is distinct from old.agent_id or new.name is distinct from old.name
    or new.account_key is distinct from old.account_key or new.phone is distinct from old.phone
    or new.phone2 is distinct from old.phone2 or new.email is distinct from old.email
    or new.contact_name is distinct from old.contact_name or new.contact_phone is distinct from old.contact_phone
    or new.address is distinct from old.address or new.city is distinct from old.city
    or new.extra is distinct from old.extra or new.created_at is distinct from old.created_at) then
    raise exception 'אין הרשאה: רק מנהל יכול לשנות שיוך לסוכן או פרטי לקוח';
  end if;
  return new;
end $$;
drop trigger if exists customers_guard on customers;
create trigger customers_guard before update on customers for each row execute function customers_guard();

-- כל שינוי סטטוס, תאריך חזרה או שיוך נרשם ביומן אוטומטית (גם אם מישהו עוקף את המסך)
create or replace function customers_log() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.handling_status is distinct from old.handling_status then
    insert into activities(customer_id, kind, old_value, new_value) values (new.id, 'status', old.handling_status, new.handling_status);
  end if;
  if new.follow_up_date is distinct from old.follow_up_date then
    insert into activities(customer_id, kind, old_value, new_value) values (new.id, 'follow_up', old.follow_up_date::text, new.follow_up_date::text);
  end if;
  if new.agent_id is distinct from old.agent_id then
    insert into activities(customer_id, kind, old_value, new_value) values (new.id, 'assign',
      (select name from agents where id = old.agent_id), (select name from agents where id = new.agent_id));
  end if;
  return null;
end $$;
drop trigger if exists customers_log on customers;
create trigger customers_log after update on customers for each row execute function customers_log();

-- 7. מדיניות גישה
drop policy if exists p_read on customers;
drop policy if exists p_write on customers;
drop policy if exists p_insert on customers;
drop policy if exists p_update on customers;
drop policy if exists p_delete on customers;
create policy p_read on customers for select to authenticated using (is_staff() or (agent_id is not null and agent_id = my_agent_id()));
create policy p_insert on customers for insert to authenticated with check (is_admin());
create policy p_update on customers for update to authenticated
  using (is_staff() or (agent_id is not null and agent_id = my_agent_id()))
  with check (is_staff() or (agent_id is not null and agent_id = my_agent_id()));
create policy p_delete on customers for delete to authenticated using (is_admin());

alter table activities enable row level security;
drop policy if exists p_read on activities;
drop policy if exists p_insert on activities;
create policy p_read on activities for select to authenticated using (can_see_customer(customer_id));
-- מהמסך אפשר להוסיף רק שיחה, הערה או תזכורת. אין מדיניות עדכון ומחיקה = אי אפשר לשנות את היומן.
create policy p_insert on activities for insert to authenticated
  with check (can_see_customer(customer_id) and kind in ('call','note','reminder'));

grant select, insert on activities to authenticated;
revoke update, delete on activities from authenticated;
revoke all on activities from anon;
grant execute on function my_role(), is_staff() to authenticated;

do $$ begin
  begin execute 'alter publication supabase_realtime add table activities';
  exception when duplicate_object then null; end;
end $$;
