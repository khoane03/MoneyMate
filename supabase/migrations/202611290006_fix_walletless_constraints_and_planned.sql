-- Fix remaining wallet constraints and RPC checks across all flows:
-- 1. Drop legacy wallet check constraints on public.transactions
-- 2. Update convert_planned_expense so p_wallet_id can be NULL
-- 3. Make reset_all_user_data() safe against loan_origin_transaction_id RESTRICT FK

alter table public.transactions
  drop constraint if exists transactions_wallet_effect_kind_check,
  drop constraint if exists transactions_walletless_old_loan_check;

alter table public.transactions
  alter column affects_wallet set default false;

create or replace function public.convert_planned_expense(
  p_id uuid, p_expected_version integer, p_wallet_id uuid, p_amount_bigint bigint, p_occurred_at timestamptz,
  p_accounting_date date, p_category_id uuid, p_note text, p_idempotency_key uuid
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
  v_actor uuid := (select auth.uid());
  v_plan public.planned_expenses%rowtype;
  v_transaction public.transactions%rowtype;
  v_hash text;
begin
  if v_actor is null then raise exception 'authentication required' using errcode='28000'; end if;
  if p_id is null or p_expected_version is null or p_amount_bigint is null or p_amount_bigint<=0
    or p_occurred_at is null or p_accounting_date is null or p_idempotency_key is null
    or char_length(coalesce(p_note,''))>1000 then
    raise exception 'invalid actual expense values' using errcode='22023';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(v_actor::text||p_idempotency_key::text,0));
  select * into v_plan from public.planned_expenses where id=p_id and owner_id=v_actor for update;
  if not found then raise exception 'planned expense unavailable' using errcode='42501'; end if;
  if v_plan.status='converted' then
    select * into v_transaction from public.transactions where id=v_plan.converted_transaction_id and owner_id=v_actor;
    if v_transaction.idempotency_key<>p_idempotency_key
      or v_transaction.wallet_id is distinct from p_wallet_id or v_transaction.amount_bigint<>p_amount_bigint
      or v_transaction.occurred_at<>p_occurred_at or v_transaction.accounting_date<>p_accounting_date
      or v_transaction.category_id is distinct from p_category_id or v_transaction.note<>coalesce(p_note,'') then
      raise exception 'planned expense already converted with different values' using errcode='23505';
    end if;
    return jsonb_build_object('planned_expense_id',v_plan.id,'transaction_id',v_transaction.id,'created',false);
  end if;
  if v_plan.status<>'planned' then raise exception 'planned expense is not active' using errcode='23514'; end if;
  if v_plan.version<>p_expected_version then raise exception 'planned expense version conflict' using errcode='40001'; end if;
  if p_wallet_id is not null and not exists(select 1 from public.wallets w where w.id=p_wallet_id and w.owner_id=v_actor and w.status='active') then
    raise exception 'wallet unavailable' using errcode='42501';
  end if;
  if p_category_id is not null and not exists(select 1 from public.categories c
    where c.id=p_category_id and c.kind='expense' and (c.owner_id is null or c.owner_id=v_actor)) then
    raise exception 'expense category unavailable' using errcode='42501';
  end if;
  if exists(select 1 from public.transactions where owner_id=v_actor and idempotency_key=p_idempotency_key) then
    raise exception 'idempotency key already used by another transaction' using errcode='23505';
  end if;
  insert into public.transactions(owner_id,wallet_id,kind,amount_bigint,occurred_at,accounting_date,category_id,note,idempotency_key,affects_wallet)
    values(v_actor,p_wallet_id,'expense',p_amount_bigint,p_occurred_at,p_accounting_date,p_category_id,coalesce(p_note,''),p_idempotency_key,false)
    returning * into v_transaction;
  update public.planned_expenses set status='converted',converted_transaction_id=v_transaction.id,version=version+1
    where id=v_plan.id returning * into v_plan;
  v_hash:=encode(extensions.digest(convert_to(jsonb_build_object('plan',v_plan.id,'transaction',v_transaction.id,
    'planned_amount',v_plan.amount_bigint::text,'actual_amount',v_transaction.amount_bigint::text)::text,'UTF8'),'sha256'),'hex');
  insert into public.audit_events(actor_id,entity,entity_id,action,new_hash)
    values(v_actor,'planned_expense',v_plan.id,'converted',v_hash);
  return jsonb_build_object('planned_expense_id',v_plan.id,'transaction_id',v_transaction.id,'created',true);
end;
$$;
revoke all on function public.convert_planned_expense(uuid,integer,uuid,bigint,timestamptz,date,uuid,text,uuid) from public,anon;
grant execute on function public.convert_planned_expense(uuid,integer,uuid,bigint,timestamptz,date,uuid,text,uuid) to authenticated;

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

  delete from private.shared_loan_repayment_drafts
    where shared_payment_id in (
      select p.id from public.shared_personal_loan_payments p
      join public.shared_personal_loans l on l.id = p.shared_loan_id
      where l.borrower_user_id = v_actor
    );
  delete from public.shared_personal_loan_payments
    where shared_loan_id in (select id from public.shared_personal_loans where borrower_user_id = v_actor);
  delete from private.shared_personal_loan_sources
    where source_transaction_id in (select id from public.transactions where owner_id = v_actor);
  delete from public.shared_personal_loans where borrower_user_id = v_actor;

  -- Delete child loan repayment transactions before parent borrowed_funds to satisfy RESTRICT FK
  delete from public.transactions where owner_id = v_actor and loan_origin_transaction_id is not null;
  delete from public.transactions where owner_id = v_actor;
  delete from public.transfers where owner_id = v_actor;
  delete from public.notifications where recipient_id = v_actor;

  return jsonb_build_object('success', true);
end;
$$;
revoke all on function public.reset_all_user_data() from public, anon;
grant execute on function public.reset_all_user_data() to authenticated;
