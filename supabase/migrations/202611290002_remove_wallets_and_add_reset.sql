-- Remove mandatory wallet dependencies, enhance transaction edit/delete, and add reset_all_user_data RPC

-- 1. Drop wallet-only views and RPCs
drop view if exists public.wallet_balances;
drop function if exists public.reconcile_wallet_balance(uuid, bigint, date, text, uuid);
drop function if exists public.update_wallet(uuid, text, text, bigint, text);
drop function if exists public.delete_wallet(uuid);
drop function if exists public.create_transfer(uuid, uuid, bigint, timestamptz, uuid);

-- 2. Allow wallet_id / payer_wallet_id to be NULL everywhere
alter table public.transactions alter column wallet_id drop not null;
alter table public.settlements alter column payer_wallet_id drop not null;
alter table private.shared_loan_repayment_drafts alter column payer_wallet_id drop not null;

-- 3. Update 15-arg create_personal_transaction so wallet_id is optional (NULL allowed)
create or replace function public.create_personal_transaction(
  p_wallet_id uuid, p_kind text, p_amount_bigint bigint, p_occurred_at timestamptz, p_accounting_date date,
  p_category_id uuid, p_note text, p_idempotency_key uuid, p_affects_outstanding boolean,
  p_loan_connection_id uuid, p_loan_counterparty_id uuid, p_loan_lender_name text, p_loan_purpose text,
  p_affects_wallet boolean, p_loan_origin_transaction_id uuid
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_actor uuid := (select auth.uid());
  v_transaction public.transactions%rowtype;
  v_category_kind text;
  v_origin public.transactions%rowtype;
  v_remaining numeric;
  v_effective_affects_wallet boolean := false;
  v_effective_affects_outstanding boolean := coalesce(p_affects_outstanding, false);
begin
  if v_actor is null then raise exception 'authentication required' using errcode = '28000'; end if;
  if p_kind not in ('income','expense','loan_disbursement','loan_repayment','borrowed_funds','loan_principal_payment')
    or p_amount_bigint is null or p_amount_bigint <= 0
    or p_occurred_at is null or p_accounting_date is null
    or p_idempotency_key is null or char_length(coalesce(p_note,'')) > 1000 then
    raise exception 'invalid transaction values' using errcode = '22023';
  end if;

  if p_wallet_id is not null and not exists(select 1 from public.wallets where id=p_wallet_id and owner_id=v_actor and status='active') then
    raise exception 'wallet unavailable' using errcode = '42501';
  end if;

  if p_category_id is not null then
    select kind into v_category_kind from public.categories where id=p_category_id and (owner_id is null or owner_id=v_actor);
    if not found then raise exception 'category unavailable' using errcode = '42501'; end if;
    if p_kind in ('income','expense') and v_category_kind <> p_kind then
      raise exception 'category kind mismatch' using errcode = '23514';
    end if;
  end if;

  if p_kind = 'borrowed_funds' then
    if char_length(btrim(coalesce(p_loan_lender_name,''))) not between 1 and 120
      or char_length(btrim(coalesce(p_loan_purpose,''))) not between 1 and 240 then
      raise exception 'lender name and purpose are required for borrowed funds' using errcode = '22023';
    end if;
    if p_loan_connection_id is not null and p_loan_counterparty_id is not null then
      if not exists(select 1 from public.connections c
        join public.connection_members m on m.connection_id=c.id
        where c.id=p_loan_connection_id and c.status='active'
          and public.is_active_connection_member(c.id)
          and m.user_id=p_loan_counterparty_id and m.user_id<>v_actor) then
        raise exception 'loan counterparty unavailable' using errcode = '42501';
      end if;
    end if;
  elsif p_kind = 'loan_principal_payment' then
    if p_loan_origin_transaction_id is null then
      raise exception 'select a loan to repay' using errcode = '22023';
    end if;
    select * into v_origin from public.transactions
      where id=p_loan_origin_transaction_id and owner_id=v_actor and kind='borrowed_funds' and affects_outstanding
      for update;
    if not found then raise exception 'loan unavailable for repayment' using errcode = '42501'; end if;
    select v_origin.amount_bigint::numeric
      - coalesce((select sum(t.amount_bigint::numeric) from public.transactions t
        where t.owner_id=v_actor and t.kind='loan_principal_payment'
          and t.loan_origin_transaction_id=v_origin.id and t.affects_outstanding), 0::numeric)
      into v_remaining;
    if v_effective_affects_outstanding and p_amount_bigint::numeric > v_remaining then
      raise exception 'repayment exceeds remaining loan balance' using errcode = '23514';
    end if;
  end if;

  insert into public.transactions(
    owner_id, wallet_id, kind, amount_bigint, occurred_at, accounting_date, category_id, note, idempotency_key,
    affects_outstanding, loan_connection_id, loan_counterparty_id, loan_lender_name, loan_purpose,
    affects_wallet, loan_origin_transaction_id
  ) values (
    v_actor, p_wallet_id, p_kind, p_amount_bigint, p_occurred_at, p_accounting_date, p_category_id, coalesce(p_note,''), p_idempotency_key,
    v_effective_affects_outstanding, p_loan_connection_id, p_loan_counterparty_id,
    nullif(btrim(coalesce(p_loan_lender_name,'')),''), nullif(btrim(coalesce(p_loan_purpose,'')),''),
    v_effective_affects_wallet, p_loan_origin_transaction_id
  ) on conflict(owner_id, idempotency_key) do nothing;

  select * into v_transaction from public.transactions where owner_id=v_actor and idempotency_key=p_idempotency_key;

  return jsonb_build_object(
    'id', v_transaction.id,
    'wallet_id', v_transaction.wallet_id,
    'kind', v_transaction.kind,
    'amount', v_transaction.amount_bigint::text,
    'occurred_at', v_transaction.occurred_at,
    'accounting_date', v_transaction.accounting_date,
    'category_id', v_transaction.category_id,
    'note', v_transaction.note,
    'version', v_transaction.version
  );
end;
$$;

-- 4. Update 16-arg create_personal_transaction (shared loan repayment) so wallet_id is optional
create or replace function public.create_personal_transaction(
  p_wallet_id uuid, p_kind text, p_amount_bigint bigint, p_occurred_at timestamptz, p_accounting_date date,
  p_category_id uuid, p_note text, p_idempotency_key uuid, p_affects_outstanding boolean,
  p_loan_connection_id uuid, p_loan_counterparty_id uuid, p_loan_lender_name text, p_loan_purpose text,
  p_affects_wallet boolean, p_loan_origin_transaction_id uuid, p_share_with_counterparty boolean
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_actor uuid := (select auth.uid());
  v_result jsonb;
  v_transaction_id uuid;
  v_preexisting boolean;
  v_saved_share_opt_in boolean;
  v_shared_loan_id uuid;
  v_shared_payment_id uuid;
  v_shared_loan public.shared_personal_loans%rowtype;
  v_shared_payment public.shared_personal_loan_payments%rowtype;
  v_draft private.shared_loan_repayment_drafts%rowtype;
  v_source_is_shared boolean := false;
  v_origin public.transactions%rowtype;
  v_remaining numeric;
begin
  if v_actor is null then raise exception 'authentication required' using errcode = '28000'; end if;
  if p_share_with_counterparty is null then raise exception 'sharing choice must be explicit' using errcode = '22023'; end if;
  if p_kind not in ('borrowed_funds','loan_principal_payment') and p_share_with_counterparty then
    raise exception 'only personal loan entries can be shared' using errcode = '22023';
  end if;
  if p_kind='loan_principal_payment' then
    select s.shared_loan_id into v_shared_loan_id from private.shared_personal_loan_sources s
      where s.source_transaction_id=p_loan_origin_transaction_id;
    v_source_is_shared := found;
    if p_share_with_counterparty is distinct from v_source_is_shared then
      raise exception 'repayment sharing must match the selected loan' using errcode = '22023';
    end if;
    if v_source_is_shared then
      select * into v_shared_loan from public.shared_personal_loans where id=v_shared_loan_id;
      if v_shared_loan.borrower_user_id<>v_actor or v_shared_loan.connection_id is distinct from p_loan_connection_id
        or v_shared_loan.counterparty_user_id is distinct from p_loan_counterparty_id then
        raise exception 'repayment must stay linked to the same loan participants' using errcode = '22023';
      end if;
      perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(v_actor::text || p_idempotency_key::text,0));
      select * into v_origin from public.transactions where id=p_loan_origin_transaction_id and owner_id=v_actor
        and kind='borrowed_funds' and affects_outstanding for update;
      if not found then raise exception 'loan unavailable for repayment' using errcode = '42501'; end if;
      select p.id into v_shared_payment_id from public.shared_personal_loan_payments p
        join private.shared_loan_repayment_drafts d on d.shared_payment_id=p.id
        where d.source_transaction_id=v_origin.id and d.payer_idempotency_key=p_idempotency_key;
      if found then
        select * into v_shared_payment from public.shared_personal_loan_payments where id=v_shared_payment_id;
        select * into v_draft from private.shared_loan_repayment_drafts where shared_payment_id=v_shared_payment_id;
        return jsonb_build_object('id',v_shared_payment.id,'status',v_shared_payment.status,'shared_payment_id',v_shared_payment.id);
      end if;
      select v_origin.amount_bigint::numeric
        - coalesce((select sum(t.amount_bigint::numeric) from public.transactions t where t.owner_id=v_actor
          and t.kind='loan_principal_payment' and t.loan_origin_transaction_id=v_origin.id and t.affects_outstanding),0::numeric)
        - coalesce((select sum(p.amount_bigint::numeric) from public.shared_personal_loan_payments p
          join private.shared_loan_repayment_drafts d on d.shared_payment_id=p.id
          where d.source_transaction_id=v_origin.id and p.status='pending' and p.reduces_balance),0::numeric)
        into v_remaining;
      if p_amount_bigint is null or p_amount_bigint<=0 or (coalesce(p_affects_outstanding,false) and p_amount_bigint::numeric>v_remaining) then
        raise exception 'repayment exceeds remaining loan balance' using errcode = '23514';
      end if;
      insert into public.shared_personal_loan_payments(shared_loan_id,amount_bigint,accounting_date,reduces_balance,created_by,status)
        values(v_shared_loan_id,p_amount_bigint,p_accounting_date,coalesce(p_affects_outstanding,false),v_actor,'pending') returning id into v_shared_payment_id;
      insert into private.shared_loan_repayment_drafts(shared_payment_id,source_transaction_id,payer_wallet_id,payer_occurred_at,
        payer_note,payer_idempotency_key)
        values(v_shared_payment_id,v_origin.id,p_wallet_id,p_occurred_at,coalesce(p_note,''),p_idempotency_key);
      return jsonb_build_object('id',v_shared_payment_id,'status','pending','shared_payment_id',v_shared_payment_id);
    end if;
    if p_loan_connection_id is not null or p_loan_counterparty_id is not null then
      raise exception 'a private loan repayment cannot be newly linked to another member' using errcode = '22023';
    end if;
  elsif p_kind='borrowed_funds' then
    if p_share_with_counterparty is distinct from (p_loan_connection_id is not null and p_loan_counterparty_id is not null) then
      raise exception 'choose a connected counterparty to share this loan' using errcode = '22023';
    end if;
    if p_share_with_counterparty and not coalesce(p_affects_outstanding,false) then
      raise exception 'a shared loan must be included in tracked outstanding debt' using errcode = '22023';
    end if;
  end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(v_actor::text || p_idempotency_key::text,0));
  select exists(select 1 from public.transactions where owner_id=v_actor and idempotency_key=p_idempotency_key) into v_preexisting;
  v_result := public.create_personal_transaction(p_wallet_id,p_kind,p_amount_bigint,p_occurred_at,p_accounting_date,
    p_category_id,p_note,p_idempotency_key,p_affects_outstanding,p_loan_connection_id,p_loan_counterparty_id,
    p_loan_lender_name,p_loan_purpose,p_affects_wallet,p_loan_origin_transaction_id);
  v_transaction_id := (v_result->>'id')::uuid;
  if v_preexisting then
    select loan_share_opt_in into v_saved_share_opt_in from public.transactions where id=v_transaction_id and owner_id=v_actor;
    if v_saved_share_opt_in is distinct from p_share_with_counterparty then raise exception 'idempotency key reused with a different sharing choice' using errcode = '23505'; end if;
  else
    update public.transactions set loan_share_opt_in=p_share_with_counterparty where id=v_transaction_id and owner_id=v_actor;
  end if;
  if p_kind='borrowed_funds' and p_share_with_counterparty then
    select s.shared_loan_id into v_shared_loan_id from private.shared_personal_loan_sources s where s.source_transaction_id=v_transaction_id;
    if not found then
      insert into public.shared_personal_loans(connection_id,borrower_user_id,counterparty_user_id,lender_name,purpose,principal_bigint,accounting_date)
        values(p_loan_connection_id,v_actor,p_loan_counterparty_id,btrim(p_loan_lender_name),btrim(p_loan_purpose),p_amount_bigint,p_accounting_date) returning id into v_shared_loan_id;
      insert into private.shared_personal_loan_sources(source_transaction_id,shared_loan_id) values(v_transaction_id,v_shared_loan_id);
    end if;
  end if;
  return v_result || jsonb_build_object('loan_share_opt_in',p_share_with_counterparty,
    'shared_loan_id',case when p_kind='borrowed_funds' and p_share_with_counterparty then v_shared_loan_id else null end);
end;
$$;

-- 5. Update resolve_shared_loan_repayment so receiver wallet is optional
create or replace function public.resolve_shared_loan_repayment(
  p_shared_payment_id uuid, p_receiver_wallet_id uuid, p_approve boolean
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_actor uuid := (select auth.uid()); v_payment public.shared_personal_loan_payments%rowtype;
  v_loan public.shared_personal_loans%rowtype; v_draft private.shared_loan_repayment_drafts%rowtype;
  v_origin public.transactions%rowtype; v_payer_result jsonb; v_receiver_result jsonb;
begin
  if v_actor is null then raise exception 'authentication required' using errcode='28000'; end if;
  select * into v_payment from public.shared_personal_loan_payments where id=p_shared_payment_id for update;
  if not found or v_payment.status<>'pending' then raise exception 'repayment is no longer pending' using errcode='23514'; end if;
  select * into v_loan from public.shared_personal_loans where id=v_payment.shared_loan_id for update;
  if v_loan.counterparty_user_id<>v_actor or not public.is_active_connection_member(v_loan.connection_id)
    or not exists(select 1 from public.connection_members m where m.connection_id=v_loan.connection_id and m.user_id=v_loan.borrower_user_id) then
    raise exception 'only the connected lender can resolve this repayment' using errcode='42501'; end if;
  if p_approve then
    select * into v_draft from private.shared_loan_repayment_drafts where shared_payment_id=v_payment.id for update;
    select * into v_origin from public.transactions where id=v_draft.source_transaction_id and owner_id=v_loan.borrower_user_id and kind='borrowed_funds' for update;
    if not found then raise exception 'source loan unavailable' using errcode='42501'; end if;
    insert into public.transactions(owner_id,wallet_id,kind,amount_bigint,occurred_at,accounting_date,category_id,note,
      idempotency_key,affects_outstanding,loan_connection_id,loan_counterparty_id,loan_lender_name,loan_purpose,affects_wallet,loan_origin_transaction_id,loan_share_opt_in)
      values(v_loan.borrower_user_id,null,'loan_principal_payment',v_payment.amount_bigint,v_draft.payer_occurred_at,v_payment.accounting_date,null,
        coalesce(v_draft.payer_note,''),v_draft.payer_idempotency_key,v_payment.reduces_balance,v_loan.connection_id,v_actor,v_loan.lender_name,
        v_loan.purpose,false,v_origin.id,true)
      on conflict(owner_id,idempotency_key) do nothing;
    insert into public.transactions(owner_id,wallet_id,kind,amount_bigint,occurred_at,accounting_date,category_id,note,
      idempotency_key,affects_outstanding,loan_connection_id,loan_counterparty_id,loan_lender_name,loan_purpose,affects_wallet,loan_share_opt_in)
      values(v_actor,p_receiver_wallet_id,'loan_repayment_received',v_payment.amount_bigint,pg_catalog.now(),v_payment.accounting_date,null,
        coalesce(nullif(v_draft.payer_note,''),v_loan.purpose),v_payment.id,false,v_loan.connection_id,v_loan.borrower_user_id,v_loan.lender_name,
        v_loan.purpose,false,true)
      on conflict(owner_id,idempotency_key) do nothing;
    update public.shared_personal_loan_payments set status='confirmed',confirmed_by=v_actor,confirmed_at=pg_catalog.now(),version=version+1 where id=v_payment.id;
    return jsonb_build_object('id',v_payment.id,'status','confirmed');
  else
    update public.shared_personal_loan_payments set status='rejected',confirmed_by=v_actor,confirmed_at=pg_catalog.now(),version=version+1 where id=v_payment.id;
    return jsonb_build_object('id',v_payment.id,'status','rejected');
  end if;
end;
$$;

-- 6. Update create_shared_group_expense & create_group_settlement so wallet_id is optional
create or replace function public.create_shared_group_expense(
  p_connection_id uuid, p_wallet_id uuid, p_description text, p_occurred_at timestamptz, p_accounting_date date,
  p_category_id uuid, p_items jsonb, p_idempotency_key uuid
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_actor uuid:=(select auth.uid()); v_expense public.shared_expenses%rowtype; v_existing public.shared_expenses%rowtype;
  v_item jsonb; v_alloc jsonb; v_item_id uuid; v_name text; v_qty numeric; v_price bigint; v_total bigint; v_alloc_total numeric;
  v_bill numeric:=0; v_position integer:=0; v_hash text; v_payload jsonb; v_alloc_count integer;
begin
  if v_actor is null then raise exception 'authentication required' using errcode='28000'; end if;
  if p_connection_id is null or p_idempotency_key is null or p_occurred_at is null or p_accounting_date is null
    or char_length(trim(coalesce(p_description,''))) not between 1 and 200 or jsonb_typeof(p_items)<>'array' or jsonb_array_length(p_items) not between 1 and 50 then
    raise exception 'invalid shared expense values' using errcode='22023'; end if;
  perform 1 from public.connections where id=p_connection_id and status='active' and public.is_active_connection_member(id) for key share;
  if not found then raise exception 'active connection unavailable' using errcode='42501'; end if;
  if p_category_id is not null and not exists(select 1 from public.categories where id=p_category_id and kind='expense' and (owner_id is null or owner_id=v_actor)) then raise exception 'expense category unavailable' using errcode='42501'; end if;
  v_payload:=jsonb_build_object('connection_id',p_connection_id,'wallet_id',p_wallet_id,'description',trim(p_description),'occurred_at',p_occurred_at,'accounting_date',p_accounting_date,'category_id',p_category_id,'items',p_items);
  v_hash:=encode(extensions.digest(convert_to(v_payload::text,'UTF8'),'sha256'),'hex');
  select * into v_existing from public.shared_expenses where created_by=v_actor and idempotency_key=p_idempotency_key for update;
  if found then
    if v_existing.request_hash<>v_hash then raise exception 'idempotency key reused with different values' using errcode='23505'; end if;
    return jsonb_build_object('id',v_existing.id,'total',v_existing.total_bigint::text,'status',v_existing.status,'created',false);
  end if;
  for v_item in select value from jsonb_array_elements(p_items) loop
    v_name:=trim(coalesce(v_item->>'name','')); v_qty:=coalesce(nullif(v_item->>'quantity','')::numeric,1); v_price:=(v_item->>'unit_price')::bigint;
    v_total:=round(v_qty*v_price)::bigint;
    if char_length(v_name) not between 1 and 120 or v_qty<=0 or v_qty>1000000 or v_qty<>round(v_qty,3) or v_price<=0 or v_total<=0
      or jsonb_typeof(v_item->'allocations')<>'array' or jsonb_array_length(v_item->'allocations') not between 1 and 20 then raise exception 'invalid shared expense item' using errcode='22023'; end if;
    select sum((x->>'amount')::numeric),count(*) into v_alloc_total,v_alloc_count from jsonb_array_elements(v_item->'allocations') x;
    if v_alloc_total<>v_total or v_alloc_count<>(select count(distinct x->>'participant_id') from jsonb_array_elements(v_item->'allocations') x) then raise exception 'item allocations must exactly match total and have unique members' using errcode='22023'; end if;
    if exists(select 1 from jsonb_array_elements(v_item->'allocations') x where nullif(x->>'amount','') is null
      or (x->>'amount')::numeric<>trunc((x->>'amount')::numeric) or (x->>'amount')::numeric<0 or (x->>'amount')::numeric>v_total
      or nullif(x->>'participant_id','') is null or ((x->>'amount')::numeric>0 and not exists(select 1 from public.connection_members m where m.connection_id=p_connection_id and m.user_id=(x->>'participant_id')::uuid))) then raise exception 'allocation member or amount unavailable' using errcode='42501'; end if;
    v_bill:=v_bill+v_total;
  end loop;
  insert into public.shared_expenses(connection_id,created_by,payer_user_id,description,total_bigint,idempotency_key,request_hash)
    values(p_connection_id,v_actor,v_actor,trim(p_description),v_bill,p_idempotency_key,v_hash)
    on conflict(created_by,idempotency_key) do nothing returning * into v_expense;
  if v_expense.id is null then
    select * into v_existing from public.shared_expenses where created_by=v_actor and idempotency_key=p_idempotency_key for update;
    if v_existing.request_hash<>v_hash then raise exception 'idempotency key reused with different values' using errcode='23505'; end if;
    return jsonb_build_object('id',v_existing.id,'total',v_existing.total_bigint::text,'status',v_existing.status,'created',false);
  end if;
  for v_item in select value from jsonb_array_elements(p_items) loop
    v_name:=trim(v_item->>'name'); v_qty:=coalesce(nullif(v_item->>'quantity','')::numeric,1); v_price:=(v_item->>'unit_price')::bigint; v_total:=round(v_qty*v_price)::bigint;
    insert into public.shared_expense_items(shared_expense_id,position,name,quantity,unit_price_bigint,final_total_bigint)
      values(v_expense.id,v_position,v_name,v_qty,v_price,v_total) returning id into v_item_id;
    for v_alloc in select value from jsonb_array_elements(v_item->'allocations') loop
      if (v_alloc->>'amount')::bigint>0 then insert into public.expense_allocations(shared_expense_id,expense_item_id,participant_id,split_mode,amount_bigint)
        values(v_expense.id,v_item_id,(v_alloc->>'participant_id')::uuid,'custom',(v_alloc->>'amount')::bigint); end if;
    end loop;
    v_position:=v_position+1;
  end loop;
  insert into public.transactions(owner_id,wallet_id,kind,amount_bigint,occurred_at,accounting_date,category_id,note,idempotency_key,shared_expense_id)
    values(v_actor,p_wallet_id,'expense',v_bill,p_occurred_at,p_accounting_date,p_category_id,trim(p_description),v_expense.id,v_expense.id);
  insert into public.audit_events(actor_id,scope_id,entity,entity_id,action,new_hash) values(v_actor,p_connection_id,'shared_expense',v_expense.id,'proposed',v_hash);
  return jsonb_build_object('id',v_expense.id,'total',v_bill::text,'status','pending','created',true);
end;
$$;

create or replace function public.create_group_settlement(
  p_connection_id uuid, p_receiver_id uuid, p_wallet_id uuid, p_amount_bigint bigint,
  p_occurred_at timestamptz, p_accounting_date date, p_idempotency_key uuid
) returns jsonb language plpgsql security definer set search_path='' as $$
declare v_actor uuid:=(select auth.uid()); v_outstanding numeric; v_settlement public.settlements%rowtype; v_existing public.settlements%rowtype; v_hash text;
begin
  if v_actor is null then raise exception 'authentication required' using errcode='28000'; end if;
  if p_amount_bigint is null or p_amount_bigint<=0 or p_idempotency_key is null then raise exception 'invalid settlement values' using errcode='22023'; end if;
  perform 1 from public.connections where id=p_connection_id and status='active' and public.is_active_connection_member(id) for update;
  if not found or p_receiver_id=v_actor or not exists(select 1 from public.connection_members where connection_id=p_connection_id and user_id=p_receiver_id) then raise exception 'settlement member unavailable' using errcode='42501'; end if;
  v_hash:=encode(extensions.digest(convert_to(jsonb_build_object('connection_id',p_connection_id,'receiver_id',p_receiver_id,'wallet_id',p_wallet_id,'amount',p_amount_bigint::text,'occurred_at',p_occurred_at,'accounting_date',p_accounting_date)::text,'UTF8'),'sha256'),'hex');
  select * into v_existing from public.settlements where payer_id=v_actor and idempotency_key=p_idempotency_key for update;
  if found then if v_existing.request_hash<>v_hash then raise exception 'idempotency key reused with different values' using errcode='23505'; end if; return jsonb_build_object('id',v_existing.id,'status',v_existing.status,'amount',v_existing.amount_bigint::text,'created',false); end if;
  select coalesce(sum(case when debtor_id=v_actor and creditor_id=p_receiver_id then amount_bigint::numeric when debtor_id=p_receiver_id and creditor_id=v_actor then -amount_bigint::numeric else 0 end),0) into v_outstanding from public.obligation_ledger where connection_id=p_connection_id;
  select v_outstanding-coalesce(sum(amount_bigint),0)::numeric into v_outstanding from public.settlements where connection_id=p_connection_id and payer_id=v_actor and receiver_id=p_receiver_id and status='pending';
  if v_outstanding<=0 or p_amount_bigint::numeric>v_outstanding then raise exception 'settlement exceeds confirmed outstanding debt' using errcode='22023'; end if;
  insert into public.settlements(connection_id,payer_id,receiver_id,amount_bigint,idempotency_key,request_hash,payer_wallet_id,occurred_at,accounting_date)
    values(p_connection_id,v_actor,p_receiver_id,p_amount_bigint,p_idempotency_key,v_hash,p_wallet_id,p_occurred_at,p_accounting_date) returning * into v_settlement;
  insert into public.audit_events(actor_id,scope_id,entity,entity_id,action,new_hash) values(v_actor,p_connection_id,'settlement',v_settlement.id,'proposed',v_hash);
  return jsonb_build_object('id',v_settlement.id,'status',v_settlement.status,'amount',v_settlement.amount_bigint::text,'version',v_settlement.version,'created',true);
end;
$$;

-- 7. Update create_receipt_expense, create_personal_bill_checkin, approve_inbound_bank_transaction so wallet_id is optional
create or replace function public.create_receipt_expense(
  p_receipt_id uuid, p_wallet_id uuid, p_category_id uuid, p_merchant text,
  p_occurred_at timestamptz, p_accounting_date date, p_total_bigint bigint,
  p_storage_path text, p_checksum text, p_original_name text, p_ocr_confidence numeric,
  p_items jsonb, p_idempotency_key uuid
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_actor uuid := (select auth.uid()); v_item jsonb; v_position integer := 0; v_quantity numeric;
  v_unit_price bigint; v_line_total bigint; v_calculated_total bigint := 0; v_kind text; v_hash text;
  v_payload jsonb; v_existing public.receipts%rowtype; v_transaction_id uuid; v_receipt public.receipts%rowtype;
begin
  if v_actor is null then raise exception 'authentication required' using errcode='28000'; end if;
  if p_receipt_id is null or p_occurred_at is null or p_accounting_date is null
    or p_total_bigint is null or p_total_bigint<=0 or p_idempotency_key is null
    or p_storage_path is null or p_storage_path !~ ('^moneymate/'||v_actor::text||'/receipt/[0-9a-f-]{36}$')
    or p_checksum is null or p_checksum !~ '^[0-9a-f]{64}$'
    or char_length(coalesce(p_original_name,'')) not between 1 and 255 or char_length(coalesce(p_merchant,''))>160
    or (p_ocr_confidence is not null and p_ocr_confidence not between 0 and 100)
    or jsonb_typeof(p_items)<>'array' or jsonb_array_length(p_items) not between 1 and 100 then
    raise exception 'invalid receipt values' using errcode='22023';
  end if;
  if not exists(select 1 from public.media_assets where public_id=p_storage_path and uploaded_by=v_actor
    and purpose='receipt' and state='ready' and checksum=p_checksum) then
    raise exception 'receipt image is not a verified private Cloudinary asset' using errcode='42501';
  end if;
  if p_category_id is not null then
    select kind into v_kind from public.categories where id=p_category_id and (owner_id is null or owner_id=v_actor);
    if not found or v_kind<>'expense' then raise exception 'expense category unavailable' using errcode='42501'; end if;
  end if;
  for v_item in select value from jsonb_array_elements(p_items) loop
    v_quantity := coalesce(nullif(v_item->>'quantity','')::numeric,1); v_unit_price := (v_item->>'unit_price')::bigint;
    v_line_total := round(v_quantity*v_unit_price)::bigint;
    if char_length(trim(coalesce(v_item->>'name',''))) not between 1 and 120 or v_quantity<=0 or v_quantity>1000000
      or v_quantity<>round(v_quantity,3) or v_unit_price<=0 or v_line_total<=0
      or (nullif(v_item->>'confidence','') is not null and (v_item->>'confidence')::numeric not between 0 and 100) then
      raise exception 'invalid receipt item' using errcode='22023';
    end if;
    v_calculated_total := v_calculated_total+v_line_total;
  end loop;
  if v_calculated_total<>p_total_bigint then raise exception 'receipt items must equal confirmed total' using errcode='23514'; end if;
  v_payload := jsonb_build_object('wallet',p_wallet_id,'category',p_category_id,'merchant',trim(coalesce(p_merchant,'')),
    'occurred_at',p_occurred_at,'date',p_accounting_date,'total',p_total_bigint::text,'path',p_storage_path,
    'checksum',p_checksum,'name',p_original_name,'confidence',p_ocr_confidence,'items',p_items);
  v_hash := encode(extensions.digest(convert_to(v_payload::text,'UTF8'),'sha256'),'hex');
  select * into v_existing from public.receipts where owner_id=v_actor and idempotency_key=p_idempotency_key for update;
  if found then
    if v_existing.request_hash<>v_hash then raise exception 'idempotency key reused with different receipt data' using errcode='23505'; end if;
    return jsonb_build_object('receipt_id',v_existing.id,'transaction_id',v_existing.transaction_id,'created',false);
  end if;
  insert into public.transactions(owner_id,wallet_id,kind,amount_bigint,occurred_at,accounting_date,category_id,note,idempotency_key)
  values(v_actor,p_wallet_id,'expense',p_total_bigint,p_occurred_at,p_accounting_date,p_category_id,
    case when trim(coalesce(p_merchant,''))='' then 'Hóa đơn' else 'Hóa đơn · '||trim(p_merchant) end,p_idempotency_key)
  returning id into v_transaction_id;
  insert into public.receipts(id,owner_id,transaction_id,storage_path,checksum,original_name,merchant,occurred_at,
    accounting_date,total_bigint,ocr_confidence,idempotency_key,request_hash)
  values(p_receipt_id,v_actor,v_transaction_id,p_storage_path,p_checksum,p_original_name,trim(coalesce(p_merchant,'')),
    p_occurred_at,p_accounting_date,p_total_bigint,p_ocr_confidence,p_idempotency_key,v_hash) returning * into v_receipt;
  for v_item in select value from jsonb_array_elements(p_items) loop
    v_quantity := coalesce(nullif(v_item->>'quantity','')::numeric,1); v_unit_price := (v_item->>'unit_price')::bigint;
    v_line_total := round(v_quantity*v_unit_price)::bigint;
    insert into public.receipt_items(receipt_id,position,name,quantity,unit_price_bigint,line_total_bigint,confidence)
    values(v_receipt.id,v_position,trim(v_item->>'name'),v_quantity,v_unit_price,v_line_total,nullif(v_item->>'confidence','')::numeric);
    v_position := v_position+1;
  end loop;
  insert into public.audit_events(actor_id,entity,entity_id,action,new_hash)
    values(v_actor,'receipt',v_receipt.id,'verified_and_expensed',v_hash);
  return jsonb_build_object('receipt_id',v_receipt.id,'transaction_id',v_transaction_id,'created',true);
end;
$$;

create or replace function public.create_personal_bill_checkin(
  p_checkin_id uuid, p_wallet_id uuid, p_amount_bigint bigint, p_occurred_at timestamptz,
  p_accounting_date date, p_category_id uuid, p_caption text, p_storage_path text, p_idempotency_key uuid
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_actor uuid := (select auth.uid()); v_category_kind text; v_transaction_id uuid; v_payload jsonb;
  v_hash text; v_existing public.personal_bill_checkins%rowtype;
begin
  if v_actor is null then raise exception 'authentication required' using errcode='28000'; end if;
  if p_checkin_id is null or p_amount_bigint is null or p_amount_bigint<=0
    or p_occurred_at is null or p_accounting_date is null or p_idempotency_key is null
    or char_length(trim(coalesce(p_caption,''))) not between 1 and 240
    or (p_storage_path is not null and p_storage_path !~ ('^moneymate/'||v_actor::text||'/bill-checkin/[0-9a-f-]{36}$')) then
    raise exception 'invalid bill check-in values' using errcode='22023';
  end if;
  if p_category_id is not null then
    select kind into v_category_kind from public.categories where id=p_category_id and (owner_id is null or owner_id=v_actor);
    if not found or v_category_kind<>'expense' then raise exception 'expense category unavailable' using errcode='42501'; end if;
  end if;
  if p_storage_path is not null and not exists(select 1 from public.media_assets where public_id=p_storage_path
    and uploaded_by=v_actor and purpose='bill-checkin' and state='ready') then
    raise exception 'bill image is not a verified private Cloudinary asset' using errcode='42501';
  end if;
  v_payload := jsonb_build_object('wallet',p_wallet_id,'amount',p_amount_bigint::text,'occurred_at',p_occurred_at,
    'date',p_accounting_date,'category',p_category_id,'caption',trim(p_caption),'path',p_storage_path);
  v_hash := encode(extensions.digest(convert_to(v_payload::text,'UTF8'),'sha256'),'hex');
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(v_actor::text||p_idempotency_key::text,0));
  select * into v_existing from public.personal_bill_checkins where owner_id=v_actor and idempotency_key=p_idempotency_key for update;
  if found then
    if v_existing.request_hash<>v_hash or v_existing.id<>p_checkin_id then
      raise exception 'idempotency key reused with different bill check-in values' using errcode='23505';
    end if;
    return jsonb_build_object('id',v_existing.id,'transaction_id',v_existing.transaction_id,'created',false);
  end if;
  if exists(select 1 from public.transactions where owner_id=v_actor and idempotency_key=p_idempotency_key) then
    raise exception 'idempotency key already used by another transaction' using errcode='23505';
  end if;
  insert into public.transactions(owner_id,wallet_id,kind,amount_bigint,occurred_at,accounting_date,category_id,note,idempotency_key)
    values(v_actor,p_wallet_id,'expense',p_amount_bigint,p_occurred_at,p_accounting_date,p_category_id,trim(p_caption),p_idempotency_key)
    returning id into v_transaction_id;
  insert into public.personal_bill_checkins(id,owner_id,transaction_id,idempotency_key,request_hash,caption,storage_path)
    values(p_checkin_id,v_actor,v_transaction_id,p_idempotency_key,v_hash,trim(p_caption),p_storage_path);
  if p_storage_path is not null then
    insert into public.transaction_evidence(transaction_id,owner_id,storage_path) values(v_transaction_id,v_actor,p_storage_path);
  end if;
  insert into public.audit_events(actor_id,entity,entity_id,action,new_hash)
    values(v_actor,'personal_bill_checkin',p_checkin_id,'created',v_hash);
  return jsonb_build_object('id',p_checkin_id,'transaction_id',v_transaction_id,'created',true);
end;
$$;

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
  if p_inbound_id is null or p_amount_bigint is null or p_amount_bigint <= 0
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

  if p_category_id is not null then
    select kind into v_category_kind from public.categories
    where id = p_category_id and (owner_id is null or owner_id = v_actor);
    if not found then raise exception 'category unavailable' using errcode = '42501'; end if;
    if v_category_kind <> v_inbound.kind then
      raise exception 'category kind mismatch' using errcode = '23514';
    end if;
  end if;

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

-- 8. Enhanced update_personal_transaction & delete_personal_transaction (no wallet required, supports editing any field including kind & note)
drop function if exists public.update_personal_transaction(uuid, uuid, bigint, date, uuid, text, text, text);
create or replace function public.update_personal_transaction(
  p_id uuid,
  p_kind text default null,
  p_amount_bigint bigint default null,
  p_accounting_date date default null,
  p_category_id uuid default null,
  p_clear_category boolean default false,
  p_note text default null,
  p_loan_lender_name text default null,
  p_loan_purpose text default null
)
returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  v_actor uuid := (select auth.uid());
  v_tx public.transactions%rowtype;
  v_next_kind text;
  v_next_amount bigint;
  v_next_date date;
  v_next_category uuid;
  v_cat_kind text;
begin
  if v_actor is null then raise exception 'authentication required' using errcode = '28000'; end if;
  if p_id is null then raise exception 'invalid parameters' using errcode = '22023'; end if;

  select * into v_tx from public.transactions where id = p_id and owner_id = v_actor for update;
  if not found then raise exception 'transaction not found' using errcode = '42501'; end if;

  v_next_kind := coalesce(nullif(btrim(p_kind), ''), v_tx.kind);
  if v_tx.kind in ('income', 'expense') and v_next_kind not in ('income', 'expense') then
    raise exception 'invalid transaction kind' using errcode = '22023';
  elsif v_tx.kind not in ('income', 'expense') then
    v_next_kind := v_tx.kind;
  end if;

  v_next_amount := coalesce(p_amount_bigint, v_tx.amount_bigint);
  if v_next_amount <= 0 then raise exception 'invalid amount' using errcode = '22023'; end if;

  v_next_date := coalesce(p_accounting_date, v_tx.accounting_date);

  if p_clear_category then
    v_next_category := null;
  elsif p_category_id is not null then
    select kind into v_cat_kind from public.categories where id = p_category_id and (owner_id is null or owner_id = v_actor);
    if not found then raise exception 'category unavailable' using errcode = '42501'; end if;
    if v_next_kind in ('income', 'expense') and v_cat_kind <> v_next_kind then
      v_next_category := null;
    else
      v_next_category := p_category_id;
    end if;
  else
    v_next_category := v_tx.category_id;
    if v_next_category is not null and v_next_kind in ('income', 'expense') then
      select kind into v_cat_kind from public.categories where id = v_next_category;
      if v_cat_kind is distinct from v_next_kind then
        v_next_category := null;
      end if;
    end if;
  end if;

  update public.transactions
    set kind = v_next_kind,
        amount_bigint = v_next_amount,
        accounting_date = v_next_date,
        occurred_at = (v_next_date::text || 'T12:00:00+07:00')::timestamptz,
        category_id = case when v_next_kind in ('borrowed_funds', 'loan_principal_payment') then null else v_next_category end,
        note = coalesce(p_note, note),
        loan_lender_name = case when v_next_kind in ('borrowed_funds', 'loan_principal_payment') then coalesce(p_loan_lender_name, loan_lender_name) else loan_lender_name end,
        loan_purpose = case when v_next_kind in ('borrowed_funds', 'loan_principal_payment') then coalesce(p_loan_purpose, loan_purpose) else loan_purpose end,
        updated_at = pg_catalog.now()
    where id = p_id and owner_id = v_actor;

  return jsonb_build_object('success', true, 'id', p_id);
end;
$$;
revoke all on function public.update_personal_transaction(uuid, text, bigint, date, uuid, boolean, text, text, text) from public, anon;
grant execute on function public.update_personal_transaction(uuid, text, bigint, date, uuid, boolean, text, text, text) to authenticated;

create or replace function public.delete_personal_transaction(p_id uuid)
returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  v_actor uuid := (select auth.uid());
  v_tx public.transactions%rowtype;
begin
  if v_actor is null then raise exception 'authentication required' using errcode = '28000'; end if;
  select * into v_tx from public.transactions where id = p_id and owner_id = v_actor for update;
  if not found then raise exception 'transaction not found' using errcode = '42501'; end if;

  if v_tx.transfer_id is not null then
    delete from public.transactions where transfer_id = v_tx.transfer_id and owner_id = v_actor;
    delete from public.transfers where id = v_tx.transfer_id and owner_id = v_actor;
    return jsonb_build_object('success', true, 'deleted_transfer', true);
  end if;

  delete from public.transaction_evidence where transaction_id = p_id and owner_id = v_actor;
  delete from public.personal_bill_checkins where transaction_id = p_id and owner_id = v_actor;
  delete from public.planned_expenses where converted_transaction_id = p_id and owner_id = v_actor;
  delete from public.transactions where id = p_id and owner_id = v_actor;

  return jsonb_build_object('success', true, 'id', p_id);
end;
$$;
revoke all on function public.delete_personal_transaction(uuid) from public, anon;
grant execute on function public.delete_personal_transaction(uuid) to authenticated;

-- 9. Reset All user financial data (transactions, loans, budgets, planned expenses, receipts, check-ins, inbound, notifications)
create or replace function public.reset_all_user_data()
returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  v_actor uuid := (select auth.uid());
begin
  if v_actor is null then raise exception 'authentication required' using errcode = '28000'; end if;

  delete from public.inbound_bank_transactions where owner_id = v_actor;
  delete from public.planned_expenses where owner_id = v_actor;
  delete from public.budgets where owner_id = v_actor;
  delete from public.personal_bill_checkins where owner_id = v_actor;
  delete from public.transaction_evidence where owner_id = v_actor;
  delete from public.receipt_items where receipt_id in (select id from public.receipts where owner_id = v_actor);
  delete from public.receipts where owner_id = v_actor;

  delete from public.shared_personal_loan_payments
    where shared_loan_id in (select id from public.shared_personal_loans where borrower_user_id = v_actor);
  delete from public.shared_personal_loans where borrower_user_id = v_actor;

  delete from public.transactions where owner_id = v_actor;
  delete from public.transfers where owner_id = v_actor;
  delete from public.notifications where recipient_id = v_actor;

  return jsonb_build_object('success', true);
end;
$$;
revoke all on function public.reset_all_user_data() from public, anon;
grant execute on function public.reset_all_user_data() to authenticated;
