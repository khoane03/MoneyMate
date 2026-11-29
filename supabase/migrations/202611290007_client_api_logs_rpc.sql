-- Allow authenticated clients to record API calls (REST/RPC/Functions) into api_request_logs
-- so Admin API & Logs can inspect all traffic entering the system.

create or replace function public.log_api_request(
  p_method text,
  p_url text,
  p_status_code integer,
  p_duration_ms integer default null,
  p_query_params jsonb default null,
  p_request_body jsonb default null,
  p_response_body jsonb default null,
  p_user_agent text default null,
  p_source text default 'client_api'
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := (select auth.uid());
  v_source text := case when p_source in ('client_api', 'edge_function', 'webhook') then p_source else 'client_api' end;
begin
  if p_method is null or char_length(p_method) > 16 or p_url is null or char_length(p_url) > 2000 then
    return;
  end if;

  insert into public.api_request_logs (
    user_id,
    method,
    url,
    ip_address,
    status_code,
    duration_ms,
    query_params,
    request_body,
    response_body,
    user_agent,
    source
  ) values (
    v_actor,
    upper(btrim(p_method)),
    p_url,
    null,
    coalesce(p_status_code, 200),
    p_duration_ms,
    p_query_params,
    p_request_body,
    p_response_body,
    left(coalesce(p_user_agent, ''), 500),
    v_source
  );
end;
$$;

revoke all on function public.log_api_request(text, text, integer, integer, jsonb, jsonb, jsonb, text, text) from public;
grant execute on function public.log_api_request(text, text, integer, integer, jsonb, jsonb, jsonb, text, text) to anon, authenticated;
