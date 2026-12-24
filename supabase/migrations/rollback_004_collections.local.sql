-- חזרה לאחור מ-migration_004. לא מוחק נתונים: הטבלאות החדשות עוברות לסכמה gvia_rollback_004 ונשארות שם.
-- העמודות debts.import_id, payments.import_id, customers.track ורשימת סוגי האירועים המורחבת נשארות; הגרסה הקודמת מתעלמת מהן.
begin;
create schema if not exists gvia_rollback_004;
revoke all on schema gvia_rollback_004 from public, anon, authenticated;
do $$ declare t text; begin
  foreach t in array array['profiles','settings','agents','debts','payments','customers','promises','disputes','bank_matches'] loop
    execute format('drop trigger if exists audit on public.%I', t);
    execute format('drop trigger if exists audit_manual on public.%I', t);
    execute format('drop trigger if exists audit_fields on public.%I', t);
  end loop;
  foreach t in array array['bank_matches','bank_tx','disputes','promises','agent_log','import_runs','audit_log'] loop
    begin execute format('alter publication supabase_realtime drop table public.%I', t); exception when undefined_object then null; end;
    execute format('drop policy if exists p_read on public.%I', t);
    execute format('drop policy if exists p_insert on public.%I', t);
    execute format('drop policy if exists p_update on public.%I', t);
    execute format('revoke all on table public.%I from public, anon, authenticated', t);
    execute format('alter table public.%I set schema gvia_rollback_004', t);
  end loop;
end $$;
drop trigger if exists customers_guard_track on public.customers;
-- מחזיר את הרשאות התזכורות למצב שלפני 004
drop trigger if exists stamp on public.reminders;
drop policy if exists p_insert on public.reminders;
create policy p_write on public.reminders for all to authenticated
  using (public.can_see_customer(customer_id)) with check (public.can_see_customer(customer_id));
grant update, delete on public.reminders to authenticated;
commit;
