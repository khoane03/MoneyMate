-- Explicit approval from the cash flow confirmation screen. Preserve previous clients.
-- Private loans only. Shared repayments require a separate confirmation lifecycle.
create or replace function public.approve_bank_loan_cashflow(p_inbound uuid, p_origin uuid, p_lender text, p_purpose text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  b public.inbound_bank_transactions%rowtype;
  o public.transactions%rowtype;
  result_id uuid;
  op text;
begin
  if actor is null or private.loan_data_access_allowed() is not true then
    raise exception 'loan access required' using errcode='42501';
  end if;
  select * into strict b from public.inbound_bank_transactions
    where id=p_inbound and owner_id=actor for update;
  if b.kind='income' and p_origin is null then
    op := 'borrowed_funds';
  elsif b.kind='expense' and p_origin is not null then
    op := 'loan_principal_payment';
  else
    raise exception 'invalid loan direction';
  end if;
  if b.status='approved' and exists (
    select 1 from public.transactions where id=b.matched_transaction_id and owner_id=actor
    and kind=op and include_in_income = (op = 'borrowed_funds') and loan_origin_transaction_id is not distinct from p_origin
  ) then return b.matched_transaction_id; end if;
  if b.status <> 'pending' then raise exception 'already processed'; end if;
  if p_origin is not null then
    select * into strict o from public.transactions where id=p_origin and owner_id=actor
      and kind='borrowed_funds' and affects_outstanding and loan_connection_id is null
      and not coalesce(loan_share_opt_in,false) for update;
    if b.amount_bigint + (select coalesce(sum(amount_bigint),0) from public.transactions
        where owner_id=actor and loan_origin_transaction_id=o.id and affects_outstanding) > o.amount_bigint
      then raise exception 'payment exceeds balance'; end if;
    p_lender := o.loan_lender_name;
    p_purpose := o.loan_purpose;
  end if;
  if nullif(trim(p_lender),'') is null or nullif(trim(p_purpose),'') is null then
    raise exception 'loan details required';
  end if;
  result_id := (public.create_personal_transaction(null,op,b.amount_bigint,b.occurred_at,
    (b.occurred_at at time zone 'Asia/Ho_Chi_Minh')::date,null,trim(p_purpose),b.id,true,
    null,null,trim(p_lender),trim(p_purpose),false,p_origin,false,op = 'borrowed_funds')->>'id')::uuid;
  if not exists (select from public.transactions where id=result_id and owner_id=actor
      and kind=op and amount_bigint=b.amount_bigint and occurred_at=b.occurred_at
      and loan_origin_transaction_id is not distinct from p_origin and affects_outstanding
      and loan_lender_name=trim(p_lender) and loan_purpose=trim(p_purpose)
      and include_in_income = (op = 'borrowed_funds')) then raise exception 'conflicting transaction'; end if;
  update public.inbound_bank_transactions set status='approved',matched_transaction_id=result_id,
    updated_at=now() where id=b.id and owner_id=actor;
  return result_id;
end;
$$;
revoke all on function public.approve_bank_loan_cashflow(uuid,uuid,text,text) from public,anon;
grant execute on function public.approve_bank_loan_cashflow(uuid,uuid,text,text) to authenticated;
