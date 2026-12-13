-- A void keeps the original amount, command key and source link for audit.
alter table public.transactions add column loan_voided_at timestamptz;
alter table public.shared_personal_loans add column loan_voided_at timestamptz;
create policy loan_hide_void on public.transactions as restrictive for select to authenticated using (loan_voided_at is null);
create policy shared_loan_hide_void on public.shared_personal_loans as restrictive for select to authenticated using (loan_voided_at is null);

-- Intentional owner-only cashflow projection, even while the detail gate is locked.
-- No lender, note, purpose, wallet, connection or counterpart identifiers.
create view public.opted_loan_income with (security_barrier=true) as
select id,amount_bigint::text as amount_bigint,accounting_date
from public.transactions where owner_id=(select auth.uid()) and kind='borrowed_funds'
 and include_in_income and loan_voided_at is null;
revoke all on public.opted_loan_income from public,anon,authenticated;
grant select on public.opted_loan_income to authenticated;

create table private.loan_corrections(
 actor uuid not null references auth.users(id) on delete cascade, command uuid not null,
 loan_id uuid not null, proof text not null, previous jsonb not null, request jsonb not null,
 applied_at timestamptz not null default now(), primary key(actor,command), unique(actor,proof)
);
create table private.loan_device_keys(
 actor uuid primary key references auth.users(id) on delete cascade,
 digest bytea not null, valid_until timestamptz not null
);
revoke all on private.loan_corrections,private.loan_device_keys from public,anon,authenticated;

-- Legacy generic mutations cannot edit a loan or remove it behind the audit trail.
alter function public.update_personal_transaction(uuid,text,bigint,date,uuid,boolean,text,text,text,boolean) set schema private;
alter function public.delete_personal_transaction(uuid) set schema private;
revoke all on function private.update_personal_transaction(uuid,text,bigint,date,uuid,boolean,text,text,text,boolean),
 private.delete_personal_transaction(uuid) from public,anon,authenticated;
create function public.update_personal_transaction(p_id uuid,p_kind text default null,p_amount_bigint bigint default null,
 p_accounting_date date default null,p_category_id uuid default null,p_clear_category boolean default false,
 p_note text default null,p_loan_lender_name text default null,p_loan_purpose text default null,p_include_in_income boolean default null)
returns jsonb language plpgsql security definer set search_path='' as $$
begin
 perform 1 from public.transactions where id=p_id and owner_id=auth.uid() and kind in ('income','expense') for update;
 if not found then raise exception 'use protected loan actions' using errcode='42501'; end if;
 return private.update_personal_transaction(p_id,p_kind,p_amount_bigint,p_accounting_date,p_category_id,
   p_clear_category,p_note,p_loan_lender_name,p_loan_purpose,p_include_in_income);
end $$;
create function public.delete_personal_transaction(p_id uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
begin
 perform 1 from public.transactions where id=p_id and owner_id=auth.uid()
  and kind not in ('borrowed_funds','loan_principal_payment','loan_repayment_received') for update;
 if not found then raise exception 'use protected loan actions' using errcode='42501'; end if;
 return private.delete_personal_transaction(p_id);
end $$;
revoke all on function public.update_personal_transaction(uuid,text,bigint,date,uuid,boolean,text,text,text,boolean),
 public.delete_personal_transaction(uuid) from public,anon;
grant execute on function public.update_personal_transaction(uuid,text,bigint,date,uuid,boolean,text,text,text,boolean),
 public.delete_personal_transaction(uuid) to authenticated;
revoke update,delete on public.transactions from public,anon,authenticated;

create function public.correct_loan(p_id uuid,p_expected timestamptz,p_command uuid,p_void boolean,
 p_amount bigint,p_lender text,p_purpose text,p_day date,p_income boolean,
 p_device text default null,p_next_device text default null)
returns void language plpgsql security definer set search_path='' as $$
declare
 actor_id uuid:=auth.uid();
 sid uuid:=nullif(auth.jwt()->>'session_id','')::uuid;
 t public.transactions%rowtype;
 share_id uuid;
 evidence text;
 pass_time timestamptz;
 payload jsonb:=jsonb_build_array(p_id,p_expected,p_void,p_amount::text,p_lender,p_purpose,p_day,p_income);
 prior jsonb;
begin
 if actor_id is null or sid is null or p_command is null then raise exception 'authentication required' using errcode='42501'; end if;
 perform pg_advisory_xact_lock(hashtextextended(actor_id::text||p_command::text,0));
 select request into prior from private.loan_corrections where actor=actor_id and command=p_command;
 if found then
   if prior<>payload then raise exception 'conflicting command' using errcode='23505'; end if;
   return;
 end if;
 -- A renewed token (iat), an ordinary PIN or an extended unlock is not proof.
 if p_device is not null then
   if private.loan_data_access_allowed() is not true then raise exception 'locked' using errcode='42501'; end if;
   delete from private.loan_device_keys where actor=actor_id and valid_until>now()
     and digest=sha256(convert_to(p_device,'UTF8'));
   if not found then raise exception 'device authentication required' using errcode='42501'; end if;
   evidence:='device:'||encode(sha256(convert_to(p_device,'UTF8')),'hex');
 else
   select created_at into pass_time from private.loan_step_up_grants where user_id=actor_id and session_id=sid
     and method='passkey' and expires_at>now() and created_at>now()-interval '60 seconds' for update;
   if found then evidence:='passkey:'||sid::text||':'||extract(epoch from pass_time)::text;
   elsif exists(select 1 from jsonb_array_elements(auth.jwt()->'amr') a where a->>'method'='password'
     and (a->>'timestamp')::bigint between extract(epoch from now())-90 and extract(epoch from now())+5)
   then evidence:='password:'||sid::text;
   else raise exception 'fresh authentication required' using errcode='42501'; end if;
 end if;
 if p_next_device is not null then
   if length(p_next_device)<>64 or p_device=p_next_device then raise exception 'invalid device credential'; end if;
   insert into private.loan_device_keys values(actor_id,sha256(convert_to(p_next_device,'UTF8')),now()+interval '30 days')
     on conflict(actor) do update set digest=excluded.digest,valid_until=excluded.valid_until;
 end if;
 select * into t from public.transactions where id=p_id and owner_id=actor_id and kind='borrowed_funds'
   and loan_voided_at is null for update;
 if not found or t.updated_at is distinct from p_expected then raise exception 'stale loan' using errcode='40001'; end if;
 if p_void then
   p_lender:=coalesce(t.loan_lender_name,''); p_purpose:=coalesce(t.loan_purpose,'');
   p_amount:=t.amount_bigint; p_day:=t.accounting_date; p_income:=false;
 end if;
 if p_void is null or p_income is null or p_amount is null or p_amount<=0 or p_day is null
   or (not p_void and coalesce(length(trim(p_lender)),0) not between 1 and 120)
   or (not p_void and coalesce(length(trim(p_purpose)),0) not between 1 and 240) then raise exception 'invalid loan' using errcode='22023'; end if;
 select shared_loan_id into share_id from private.shared_personal_loan_sources where source_transaction_id=p_id;
 if (share_id is not null) is distinct from t.loan_share_opt_in then raise exception 'invalid sharing link'; end if;
 if exists(select 1 from public.transactions where loan_origin_transaction_id=p_id)
   or exists(select 1 from public.shared_personal_loan_payments where shared_loan_id=share_id)
   or exists(select 1 from public.inbound_bank_transactions where matched_transaction_id=p_id)
 then raise exception 'linked loan' using errcode='23514'; end if;
 insert into private.loan_corrections(actor,command,loan_id,proof,previous,request)
   values(actor_id,p_command,p_id,evidence,to_jsonb(t),payload);
 if share_id is not null then
   update public.shared_personal_loans set lender_name=case when p_void then lender_name else trim(p_lender) end,
     purpose=case when p_void then purpose else trim(p_purpose) end,
     principal_bigint=case when p_void then principal_bigint else p_amount end,
     accounting_date=case when p_void then accounting_date else p_day end,loan_voided_at=case when p_void then now() end
   where id=share_id and borrower_user_id=actor_id and counterparty_user_id=t.loan_counterparty_id
    and connection_id=t.loan_connection_id and public.is_active_connection_member(connection_id)
    and exists(select 1 from public.connection_members m where m.connection_id=t.loan_connection_id and m.user_id=t.loan_counterparty_id);
   if not found then raise exception 'inactive sharing' using errcode='42501'; end if;
 end if;
 update public.transactions set version=t.version+1,
   amount_bigint=case when p_void then t.amount_bigint else p_amount end,
   loan_lender_name=case when p_void then t.loan_lender_name else trim(p_lender) end,
   loan_purpose=case when p_void then t.loan_purpose else trim(p_purpose) end,accounting_date=p_day,
   occurred_at=case when p_day=t.accounting_date then t.occurred_at else (p_day+time '12:00') at time zone 'Asia/Ho_Chi_Minh' end,
   note=case when not p_void and t.note=t.loan_purpose then trim(p_purpose) else t.note end,
   include_in_income=p_income and not p_void,affects_outstanding=t.affects_outstanding and not p_void,
   affects_wallet=t.affects_wallet and not p_void,loan_voided_at=case when p_void then now() end,updated_at=now()
 where id=p_id;
end $$;
revoke all on function public.correct_loan(uuid,timestamptz,uuid,boolean,bigint,text,text,date,boolean,text,text) from public,anon;
grant execute on function public.correct_loan(uuid,timestamptz,uuid,boolean,bigint,text,text,date,boolean,text,text) to authenticated;
-- Some older deployments retained the nine-argument overload.
drop function if exists public.update_personal_transaction(uuid,text,bigint,date,uuid,boolean,text,text,text);
