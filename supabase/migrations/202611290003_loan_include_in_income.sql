-- Add include_in_income flag for borrowed_funds transactions so users can opt-in to counting a loan as income

alter table public.transactions
  add column if not exists include_in_income boolean not null default false;

-- Recreate 16/17-arg create_personal_transaction with p_include_in_income boolean default false
drop function if exists public.create_personal_transaction(
  uuid, text, bigint, timestamptz, date, uuid, text, uuid, boolean, uuid, uuid, text, text, boolean, uuid, boolean
);

create or replace function public.create_personal_transaction(
  p_wallet_id uuid, p_kind text, p_amount_bigint bigint, p_occurred_at timestamptz, p_accounting_date date,
  p_category_id uuid, p_note text, p_idempotency_key uuid, p_affects_outstanding boolean,
  p_loan_connection_id uuid, p_loan_counterparty_id uuid, p_loan_lender_name text, p_loan_purpose text,
  p_affects_wallet boolean, p_loan_origin_transaction_id uuid, p_share_with_counterparty boolean,
  p_include_in_income boolean default false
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
  v_effective_include_in_income boolean := (p_kind = 'borrowed_funds') and coalesce(p_include_in_income, false);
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
    update public.transactions
      set loan_share_opt_in = p_share_with_counterparty,
          include_in_income = v_effective_include_in_income
      where id=v_transaction_id and owner_id=v_actor;
  end if;
  if p_kind='borrowed_funds' and p_share_with_counterparty then
    select s.shared_loan_id into v_shared_loan_id from private.shared_personal_loan_sources s where s.source_transaction_id=v_transaction_id;
    if not found then
      insert into public.shared_personal_loans(connection_id,borrower_user_id,counterparty_user_id,lender_name,purpose,principal_bigint,accounting_date)
        values(p_loan_connection_id,v_actor,p_loan_counterparty_id,btrim(p_loan_lender_name),btrim(p_loan_purpose),p_amount_bigint,p_accounting_date) returning id into v_shared_loan_id;
      insert into private.shared_personal_loan_sources(source_transaction_id,shared_loan_id) values(v_transaction_id,v_shared_loan_id);
    end if;
  end if;
  return v_result || jsonb_build_object(
    'loan_share_opt_in', p_share_with_counterparty,
    'include_in_income', v_effective_include_in_income,
    'shared_loan_id', case when p_kind='borrowed_funds' and p_share_with_counterparty then v_shared_loan_id else null end
  );
end;
$$;

revoke all on function public.create_personal_transaction(
  uuid, text, bigint, timestamptz, date, uuid, text, uuid, boolean, uuid, uuid, text, text, boolean, uuid, boolean, boolean
) from public, anon;
grant execute on function public.create_personal_transaction(
  uuid, text, bigint, timestamptz, date, uuid, text, uuid, boolean, uuid, uuid, text, text, boolean, uuid, boolean, boolean
) to authenticated;

-- Update update_personal_transaction to support p_include_in_income
drop function if exists public.update_personal_transaction(uuid, text, bigint, date, uuid, boolean, text, text, text);
create or replace function public.update_personal_transaction(
  p_id uuid,
  p_kind text default null,
  p_amount_bigint bigint default null,
  p_accounting_date date default null,
  p_category_id uuid default null,
  p_clear_category boolean default false,
  p_note text default null,
  p_loan_lender_name text default null,
  p_loan_purpose text default null,
  p_include_in_income boolean default null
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
        include_in_income = case when v_next_kind = 'borrowed_funds' then coalesce(p_include_in_income, include_in_income) else false end,
        updated_at = pg_catalog.now()
    where id = p_id and owner_id = v_actor;

  return jsonb_build_object('success', true, 'id', p_id);
end;
$$;
revoke all on function public.update_personal_transaction(uuid, text, bigint, date, uuid, boolean, text, text, text, boolean) from public, anon;
grant execute on function public.update_personal_transaction(uuid, text, bigint, date, uuid, boolean, text, text, text, boolean) to authenticated;
