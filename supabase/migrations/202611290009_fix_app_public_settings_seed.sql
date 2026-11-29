-- Ensure the singleton app_public_settings row exists and save_public_notice_and_fanout upserts safely.
insert into public.app_public_settings(id)
values (true)
on conflict (id) do nothing;

grant select on public.app_public_settings to authenticated;
grant all on public.app_public_settings to service_role;

create or replace function public.save_public_notice_and_fanout(
  p_actor_id uuid,
  p_active boolean,
  p_title text,
  p_body text
)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_notice_id uuid := gen_random_uuid();
  v_recipient_count integer := 0;
begin
  if p_actor_id is null or not exists (select 1 from public.admin_users a where a.user_id = p_actor_id) then
    raise exception 'admin access required' using errcode = '42501';
  end if;
  if p_active is null or p_title is null or p_body is null
     or char_length(p_title) > 100 or char_length(p_body) > 500
     or (p_active and (char_length(btrim(p_title)) = 0 or char_length(btrim(p_body)) = 0)) then
    raise exception 'invalid public notice' using errcode = '22023';
  end if;

  insert into public.app_public_settings (
    id, notice_active, notice_title, notice_body, notice_id, updated_by, updated_at
  )
  values (
    true, p_active, p_title, p_body, v_notice_id, p_actor_id, now()
  )
  on conflict (id) do update
    set notice_active = excluded.notice_active,
        notice_title = excluded.notice_title,
        notice_body = excluded.notice_body,
        notice_id = excluded.notice_id,
        updated_by = excluded.updated_by,
        updated_at = excluded.updated_at;

  if p_active then
    insert into public.notifications(
      recipient_id, connection_id, event_type, entity_type, entity_id, title, body, event_key
    )
    select u.id, null, 'admin_notice', 'admin_notice', v_notice_id, p_title, p_body,
      'admin_notice:' || v_notice_id::text || ':' || u.id::text
    from auth.users u
    on conflict (event_key) do nothing;
    get diagnostics v_recipient_count = row_count;
  end if;
  return v_recipient_count;
end;
$$;

revoke all on function public.save_public_notice_and_fanout(uuid, boolean, text, text) from public, anon, authenticated;
grant execute on function public.save_public_notice_and_fanout(uuid, boolean, text, text) to service_role;
