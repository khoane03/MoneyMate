-- One command per owner. Its receipt is committed with all child payments.
create table private.loan_repayment_batches (
  owner_id uuid not null references auth.users(id) on delete cascade,
  command_id uuid not null,
  accounting_date date not null,
  allocations jsonb not null,
  primary key (owner_id, command_id)
);
alter table private.loan_repayment_batches enable row level security;
revoke all on private.loan_repayment_batches from public, anon, authenticated;

create function public.repay_private_loans(p_command uuid, p_day date, p_allocations jsonb)
returns uuid language plpgsql security definer set search_path='' as $$
declare
  actor uuid := auth.uid();
  prior private.loan_repayment_batches%rowtype;
  origin public.transactions%rowtype;
  item jsonb;
  lender text;
  amount bigint;
  seen uuid[] := '{}';
begin
  if actor is null or private.loan_data_access_allowed() is not true then
    raise exception 'loan access required' using errcode='42501';
  end if;
  if p_command is null or p_day is null or not isfinite(p_day)
      or jsonb_typeof(p_allocations) is distinct from 'array'
      or jsonb_array_length(p_allocations) not between 1 and 100 then
    raise exception 'invalid payment batch' using errcode='22023';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(actor::text || p_command::text, 0));
  select * into prior from private.loan_repayment_batches where owner_id=actor and command_id=p_command;
  if found then
    if prior.allocations <> p_allocations or prior.accounting_date <> p_day then
      raise exception 'payment command changed' using errcode='23505';
    end if;
    return p_command;
  end if;
  -- Stable lock order across competing partial payments. The existing writer
  -- rechecks each balance under the same lock and rejects overpayment.
  for item in select value from jsonb_array_elements(p_allocations) order by (value->>'id')::uuid loop
    if jsonb_typeof(item->'amount') is distinct from 'string'
        or (item->>'amount') !~ '^[1-9][0-9]{0,18}$'
        or item <> jsonb_build_object('id',item->>'id','amount',item->>'amount') then
      raise exception 'invalid allocation' using errcode='22023';
    end if;
    amount := (item->>'amount')::bigint;
    select * into origin from public.transactions where owner_id=actor and id=(item->>'id')::uuid
      and kind='borrowed_funds' and affects_outstanding and loan_connection_id is null
      and loan_counterparty_id is null and not coalesce(loan_share_opt_in,false)
      and nullif(btrim(loan_lender_name),'') is not null for update;
    if not found or origin.id=any(seen) or (lender is not null and lender<>origin.loan_lender_name) then
      raise exception 'unavailable loan or mixed lenders' using errcode='22023';
    end if;
    lender := origin.loan_lender_name;
    seen := array_append(seen,origin.id);
    perform public.create_personal_transaction(null,'loan_principal_payment',amount,
      (p_day + time '12:00') at time zone 'Asia/Ho_Chi_Minh',p_day,null,origin.loan_purpose,
      gen_random_uuid(),true,null,null,lender,origin.loan_purpose,false,origin.id,false,false);
  end loop;
  insert into private.loan_repayment_batches(owner_id,command_id,accounting_date,allocations)
    values(actor,p_command,p_day,p_allocations);
  return p_command;
end;
$$;
revoke all on function public.repay_private_loans(uuid,date,jsonb) from public,anon;
grant execute on function public.repay_private_loans(uuid,date,jsonb) to authenticated;
