-- Run against a disposable local Supabase database after migrations.
begin;
do $$
declare
  u uuid := gen_random_uuid();
  bank_in uuid := gen_random_uuid();
  bank_out uuid := gen_random_uuid();
  loan uuid;
  payment uuid;
begin
  insert into auth.users(id) values (u);
  perform set_config('request.jwt.claim.sub',u::text,true);
  insert into public.inbound_bank_transactions(id,owner_id,raw_message,raw_hash,amount_bigint,kind,description,occurred_at)
  values (bank_in,u,'test',repeat('a',64),100000,'income','test',now()),
         (bank_out,u,'test',repeat('b',64),40000,'expense','test',now());
  loan := public.approve_bank_loan_cashflow(bank_in,null,'An','Học phí');
  assert loan = public.approve_bank_loan_cashflow(bank_in,null,'An','Học phí');
  payment := public.approve_bank_loan_cashflow(bank_out,loan,'','');
  assert payment = public.approve_bank_loan_cashflow(bank_out,loan,'','');
  assert exists(select from public.transactions where id=payment and loan_origin_transaction_id=loan
    and kind='loan_principal_payment' and amount_bigint=40000);
  assert (select sum(amount_bigint) from public.transactions where owner_id=u and kind='borrowed_funds' and include_in_income)=100000;
  assert (select sum(amount_bigint) from public.transactions where owner_id=u and kind='loan_principal_payment' and not include_in_income)=40000;
  assert (select count(*) from public.transactions where owner_id=u)=2;
end;
$$;
rollback;
