-- The link in a confirmation email.
--
-- Supabase's sign-in service used to put the same fingerprint into the link and behind the code. It is getting ready to give links a longer key of their own, kept in
-- `link_token_hash`. Creed finds the account by either, so sign-up goes on working on the day that is switched on, and on a version without that column.

-- Whose account the link in a confirmation email belongs to. Looking does not use the link up.
create or replace function public.door_link(p_token text) returns jsonb
language plpgsql stable security definer set search_path to '' as $$
declare v_user uuid;
begin
  select t.user_id into v_user from auth.one_time_tokens t where t.token_hash = p_token and t.token_type = 'confirmation_token' limit 1;
  if v_user is null then
    begin
      execute 'select t.user_id from auth.one_time_tokens t where t.link_token_hash = $1 and t.token_type = ''confirmation_token'' limit 1' into v_user using p_token;
    exception when undefined_column then null;
    end;
  end if;
  return (select jsonb_build_object('id', u.id, 'email', u.email, 'join', u.raw_app_meta_data ->> 'join')
            from auth.users u where u.id = v_user and u.email_confirmed_at is null and u.banned_until is null and u.confirmation_sent_at > now() - interval '1 hour');
end $$;
