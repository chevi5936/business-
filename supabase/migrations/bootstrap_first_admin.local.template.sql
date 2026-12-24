-- Explicit local first-admin bootstrap template.
-- Before use, a human must verify the account in Auth and replace BOTH placeholders
-- with that existing Auth user's UUID and verified email.
-- If profiles has no case-insensitive match, a profile row is inserted; otherwise only
-- one existing unlinked profile may be linked. No Auth account is created or auto-matched.
-- This template requires auth.users.email_confirmed_at to be set.

begin;

do $$
declare
  v_auth_user_id uuid := 'REPLACE_WITH_EXISTING_AUTH_UUID'::uuid;
  v_profile_email text := 'REPLACE_WITH_EXACT_EXISTING_PROFILE_EMAIL';
  v_auth_email text;
  v_confirmed_at timestamptz;
  v_profile_count integer;
  v_existing_auth_user_id uuid;
  v_existing_role text;
  v_updated integer;
begin
  select u.email, u.email_confirmed_at
    into v_auth_email, v_confirmed_at
    from auth.users as u
    where u.id = v_auth_user_id;

  if not found then
    raise exception 'Bootstrap refused: supplied UUID does not identify an existing Auth user';
  end if;
  if v_confirmed_at is null or v_auth_email is null then
    raise exception 'Bootstrap refused: supplied Auth account is not email-verified';
  end if;
  if lower(v_auth_email) <> lower(v_profile_email) then
    raise exception 'Bootstrap refused: verified Auth email does not match the human-selected profile';
  end if;

  select count(*) into v_profile_count
    from public.profiles as p
    where lower(p.email) = lower(v_profile_email);
  if v_profile_count > 1 then
    raise exception 'Bootstrap refused: selected profile email is case-insensitively ambiguous';
  end if;

  if v_profile_count = 0 then
    insert into public.profiles (email, auth_user_id, role)
      values (v_profile_email, v_auth_user_id, 'admin');
  else
    select p.auth_user_id, p.role
      into v_existing_auth_user_id, v_existing_role
      from public.profiles as p
      where lower(p.email) = lower(v_profile_email);

    if v_existing_auth_user_id is null then
      update public.profiles
        set auth_user_id = v_auth_user_id,
            role = 'admin'
        where lower(email) = lower(v_profile_email)
          and auth_user_id is null;
      get diagnostics v_updated = row_count;
      if v_updated <> 1 then
        raise exception 'Bootstrap refused: selected unlinked profile could not be updated';
      end if;
    elsif v_existing_auth_user_id = v_auth_user_id and v_existing_role = 'admin' then
      -- Safe no-op on a repeated run; do not promote an already-linked non-admin profile.
      null;
    else
      raise exception 'Bootstrap refused: selected profile is already linked differently or has a non-admin role';
    end if;
  end if;
end $$;

commit;
