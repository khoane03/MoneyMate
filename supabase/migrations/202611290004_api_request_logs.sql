-- API Request Logs table for Admin API Inspector (service_role / admin Edge Function access only)

create table if not exists public.api_request_logs (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  user_id uuid references auth.users(id) on delete set null,
  method text not null,
  url text not null,
  ip_address text,
  status_code integer not null default 200,
  duration_ms integer,
  request_headers jsonb,
  query_params jsonb,
  request_body jsonb,
  response_body jsonb,
  user_agent text,
  source text not null default 'edge_function'
);

create index if not exists idx_api_request_logs_created_at
  on public.api_request_logs (created_at desc);

create index if not exists idx_api_request_logs_method_status
  on public.api_request_logs (method, status_code, created_at desc);

alter table public.api_request_logs enable row level security;

-- No public/authenticated SELECT policies; only service_role (Edge Functions) reads/writes logs.
revoke all on table public.api_request_logs from public, anon, authenticated;
grant all on table public.api_request_logs to service_role;
