-- Fix column name in reset_all_user_data(): public.notifications uses recipient_id, not user_id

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
