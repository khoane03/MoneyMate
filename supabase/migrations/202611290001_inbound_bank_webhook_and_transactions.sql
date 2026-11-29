-- Inbound bank transactions from iPhone Shortcuts Webhook
-- Staging queue: pending items DO NOT affect wallets or financial balances until approved.

create table if not exists public.user_bank_webhook_keys (
  owner_id uuid primary key references auth.users(id) on delete cascade,
  token_hash text not null unique check (token_hash ~ '^[0-9a-f]{64}$'),
  key_prefix text not null check (char_length(key_prefix) = 8),
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.user_bank_webhook_keys enable row level security;
drop policy if exists "users read own webhook key" on public.user_bank_webhook_keys;
create policy "users read own webhook key" on public.user_bank_webhook_keys
  for select to authenticated using (owner_id = (select auth.uid()));

create table if not exists public.wallet_bank_mappings (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  account_number_hint text not null check (char_length(btrim(account_number_hint)) between 2 and 30),
  bank_code text,
  wallet_id uuid not null,
  created_at timestamptz not null default now(),
  foreign key (owner_id, wallet_id) references public.wallets(owner_id, id) on delete cascade,
  unique (owner_id, account_number_hint, bank_code)
);

alter table public.wallet_bank_mappings enable row level security;
drop policy if exists "users manage own wallet bank mappings" on public.wallet_bank_mappings;
create policy "users manage own wallet bank mappings" on public.wallet_bank_mappings
  for all to authenticated using (owner_id = (select auth.uid())) with check (owner_id = (select auth.uid()));

create table if not exists public.inbound_bank_transactions (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  bank_code text,
  account_number_hint text,
  raw_message text not null,
  raw_hash text not null check (raw_hash ~ '^[0-9a-f]{64}$'),
  amount_bigint bigint not null check (amount_bigint > 0),
  kind text not null check (kind in ('income', 'expense')),
  description text not null check (char_length(btrim(description)) <= 500),
  occurred_at timestamptz not null,
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  suggested_wallet_id uuid,
  suggested_category_id uuid references public.categories(id) on delete set null,
  matched_transaction_id uuid references public.transactions(id) on delete set null,
  rejection_reason text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (owner_id, suggested_wallet_id) references public.wallets(owner_id, id) on delete set null,
  unique (owner_id, raw_hash)
);

create index if not exists inbound_bank_tx_owner_status_idx
  on public.inbound_bank_transactions(owner_id, status, occurred_at desc);

alter table public.inbound_bank_transactions enable row level security;
drop policy if exists "users read own inbound bank transactions" on public.inbound_bank_transactions;
create policy "users read own inbound bank transactions" on public.inbound_bank_transactions
  for select to authenticated using (owner_id = (select auth.uid()));

-- RPC to rotate / generate Webhook key for authenticated user
create or replace function public.rotate_bank_webhook_key(
  p_token_hash text,
  p_key_prefix text
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_actor uuid := (select auth.uid());
  v_res public.user_bank_webhook_keys%rowtype;
begin
  if v_actor is null then raise exception 'authentication required' using errcode = '28000'; end if;
  if p_token_hash is null or p_token_hash !~ '^[0-9a-f]{64}$'
    or p_key_prefix is null or char_length(p_key_prefix) <> 8 then
    raise exception 'invalid webhook key parameters' using errcode = '22023';
  end if;

  insert into public.user_bank_webhook_keys (owner_id, token_hash, key_prefix, is_active, updated_at)
  values (v_actor, p_token_hash, p_key_prefix, true, now())
  on conflict (owner_id) do update
  set token_hash = excluded.token_hash,
      key_prefix = excluded.key_prefix,
      is_active = true,
      updated_at = now()
  returning * into v_res;

  return jsonb_build_object(
    'owner_id', v_res.owner_id,
    'key_prefix', v_res.key_prefix,
    'is_active', v_res.is_active,
    'updated_at', v_res.updated_at
  );
end;
$$;
revoke all on function public.rotate_bank_webhook_key(text, text) from public, anon;
grant execute on function public.rotate_bank_webhook_key(text, text) to authenticated;

-- RPC to ingest inbound transaction from Edge Function (service role or token verified)
create or replace function public.ingest_inbound_bank_transaction(
  p_user_id uuid,
  p_bank_code text,
  p_account_hint text,
  p_raw_message text,
  p_raw_hash text,
  p_amount_bigint bigint,
  p_kind text,
  p_description text,
  p_occurred_at timestamptz
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_wallet_id uuid;
  v_category_id uuid;
  v_inserted public.inbound_bank_transactions%rowtype;
  v_existing public.inbound_bank_transactions%rowtype;
begin
  if p_user_id is null or p_amount_bigint is null or p_amount_bigint <= 0
    or p_kind not in ('income', 'expense') or p_occurred_at is null
    or p_raw_hash is null or p_raw_hash !~ '^[0-9a-f]{64}$' then
    raise exception 'invalid inbound bank payload' using errcode = '22023';
  end if;

  -- Check existing duplicate notification
  select * into v_existing from public.inbound_bank_transactions
  where owner_id = p_user_id and raw_hash = p_raw_hash;
  if found then
    return jsonb_build_object('id', v_existing.id, 'status', v_existing.status, 'duplicated', true);
  end if;

  -- Auto-resolve wallet from mapping
  if p_account_hint is not null and btrim(p_account_hint) <> '' then
    select wallet_id into v_wallet_id
    from public.wallet_bank_mappings
    where owner_id = p_user_id
      and (bank_code is null or upper(bank_code) = upper(p_bank_code))
      and account_number_hint = btrim(p_account_hint)
    limit 1;
  end if;

  -- Fallback to default active wallet if single active wallet exists
  if v_wallet_id is null then
    select id into v_wallet_id
    from public.wallets
    where owner_id = p_user_id and status = 'active'
    order by created_at asc
    limit 1;
  end if;

  -- Smart category matching based on keywords in description
  if p_description is not null and btrim(p_description) <> '' then
    select id into v_category_id
    from public.categories
    where (owner_id is null or owner_id = p_user_id)
      and kind = p_kind
      and position(lower(name) in lower(p_description)) > 0
    order by owner_id nulls last
    limit 1;
  end if;

  insert into public.inbound_bank_transactions (
    owner_id, bank_code, account_number_hint, raw_message, raw_hash,
    amount_bigint, kind, description, occurred_at, status,
    suggested_wallet_id, suggested_category_id
  ) values (
    p_user_id, p_bank_code, p_account_hint, p_raw_message, p_raw_hash,
    p_amount_bigint, p_kind, coalesce(btrim(p_description), 'Chuyển khoản ' || coalesce(p_bank_code, '')),
    p_occurred_at, 'pending', v_wallet_id, v_category_id
  ) returning * into v_inserted;

  return jsonb_build_object('id', v_inserted.id, 'status', v_inserted.status, 'duplicated', false);
end;
$$;
grant execute on function public.ingest_inbound_bank_transaction(uuid, text, text, text, text, bigint, text, text, timestamptz) to authenticated;

-- RPC for authenticated user to approve an inbound bank transaction
create or replace function public.approve_inbound_bank_transaction(
  p_inbound_id uuid,
  p_wallet_id uuid,
  p_category_id uuid,
  p_accounting_date date,
  p_amount_bigint bigint,
  p_note text,
  p_idempotency_key uuid
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_actor uuid := (select auth.uid());
  v_inbound public.inbound_bank_transactions%rowtype;
  v_tx public.transactions%rowtype;
  v_category_kind text;
begin
  if v_actor is null then raise exception 'authentication required' using errcode = '28000'; end if;
  if p_inbound_id is null or p_wallet_id is null or p_amount_bigint is null or p_amount_bigint <= 0
    or p_accounting_date is null or p_idempotency_key is null then
    raise exception 'invalid approval parameters' using errcode = '22023';
  end if;

  select * into v_inbound from public.inbound_bank_transactions
  where id = p_inbound_id and owner_id = v_actor for update;
  if not found then raise exception 'inbound bank transaction not found' using errcode = '42501'; end if;

  if v_inbound.status = 'approved' then
    select * into v_tx from public.transactions where id = v_inbound.matched_transaction_id and owner_id = v_actor;
    return jsonb_build_object('inbound_id', v_inbound.id, 'transaction_id', v_tx.id, 'already_approved', true);
  end if;

  if v_inbound.status <> 'pending' then
    raise exception 'inbound bank transaction is not pending' using errcode = '23514';
  end if;

  if not exists (select 1 from public.wallets where id = p_wallet_id and owner_id = v_actor and status = 'active') then
    raise exception 'wallet unavailable' using errcode = '42501';
  end if;

  if p_category_id is not null then
    select kind into v_category_kind from public.categories
    where id = p_category_id and (owner_id is null or owner_id = v_actor);
    if not found then raise exception 'category unavailable' using errcode = '42501'; end if;
    if v_category_kind <> v_inbound.kind then
      raise exception 'category kind mismatch' using errcode = '23514';
    end if;
  end if;

  -- Create canonical personal transaction
  insert into public.transactions (
    owner_id, wallet_id, kind, amount_bigint, occurred_at, accounting_date,
    category_id, note, idempotency_key
  ) values (
    v_actor, p_wallet_id, v_inbound.kind, p_amount_bigint, v_inbound.occurred_at,
    p_accounting_date, p_category_id, coalesce(p_note, v_inbound.description), p_idempotency_key
  ) on conflict (owner_id, idempotency_key) do nothing
  returning * into v_tx;

  if not found then
    select * into v_tx from public.transactions where owner_id = v_actor and idempotency_key = p_idempotency_key;
  end if;

  -- Update staging record
  update public.inbound_bank_transactions
  set status = 'approved',
      matched_transaction_id = v_tx.id,
      updated_at = now()
  where id = v_inbound.id;

  return jsonb_build_object(
    'inbound_id', v_inbound.id,
    'transaction_id', v_tx.id,
    'already_approved', false
  );
end;
$$;
revoke all on function public.approve_inbound_bank_transaction(uuid, uuid, uuid, date, bigint, text, uuid) from public, anon;
grant execute on function public.approve_inbound_bank_transaction(uuid, uuid, uuid, date, bigint, text, uuid) to authenticated;

-- RPC for authenticated user to reject an inbound bank transaction
create or replace function public.reject_inbound_bank_transaction(
  p_inbound_id uuid,
  p_reason text
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_actor uuid := (select auth.uid());
  v_inbound public.inbound_bank_transactions%rowtype;
begin
  if v_actor is null then raise exception 'authentication required' using errcode = '28000'; end if;
  if p_inbound_id is null then raise exception 'invalid parameters' using errcode = '22023'; end if;

  select * into v_inbound from public.inbound_bank_transactions
  where id = p_inbound_id and owner_id = v_actor for update;
  if not found then raise exception 'inbound bank transaction not found' using errcode = '42501'; end if;

  update public.inbound_bank_transactions
  set status = 'rejected',
      rejection_reason = p_reason,
      updated_at = now()
  where id = v_inbound.id;

  return jsonb_build_object('inbound_id', v_inbound.id, 'status', 'rejected');
end;
$$;
revoke all on function public.reject_inbound_bank_transaction(uuid, text) from public, anon;
grant execute on function public.reject_inbound_bank_transaction(uuid, text) to authenticated;
