begin;
do $$
declare
 u uuid:=gen_random_uuid(); other uuid:=gen_random_uuid(); cmd uuid:=gen_random_uuid();
 pair uuid:=gen_random_uuid(); shared_id uuid;
 a uuid; expected timestamptz; claims jsonb;
begin
 insert into auth.users(id) values(u),(other);
 perform set_config('request.jwt.claim.sub',u::text,true);
 insert into public.connections(id,member_a_id,member_b_id) values(pair,least(u,other),greatest(u,other));
 insert into public.connection_members(connection_id,user_id) values(pair,u),(pair,other) on conflict do nothing;
 a:=(public.create_personal_transaction(null,'borrowed_funds',1000000,now(),current_date,null,'A',
  gen_random_uuid(),true,pair,other,'An','A',false,null,true,true)->>'id')::uuid;
 select shared_loan_id into strict shared_id from private.shared_personal_loan_sources where source_transaction_id=a;
 if not exists(select from public.shared_personal_loans where id=shared_id and principal_bigint=1000000 and counterparty_user_id=other)
   then raise exception 'missing projection'; end if;
 select updated_at into expected from public.transactions where id=a;
 if not exists(select from public.opted_loan_income where id=a and amount_bigint='1000000') then raise exception 'missing inflow'; end if;
 perform set_config('request.jwt.claim.sub',other::text,true);
 if exists(select from public.opted_loan_income where id=a) then raise exception 'private inflow leaked'; end if;
 perform set_config('request.jwt.claim.sub',u::text,true);
 begin perform public.delete_personal_transaction(a); raise exception 'unguarded delete';
 exception when insufficient_privilege then null; end;
 claims:=jsonb_build_object('sub',u,'session_id',gen_random_uuid());
 perform set_config('request.jwt.claims',claims::text,true);
 begin perform public.correct_loan(a,expected,cmd,false,800000,'An','B',current_date,true); raise exception 'missing authentication';
 exception when insufficient_privilege then null; end;
 claims:=claims||jsonb_build_object('amr',jsonb_build_array(jsonb_build_object('method','password','timestamp',extract(epoch from now())::bigint)));
 perform set_config('request.jwt.claims',claims::text,true);
 perform public.correct_loan(a,expected,cmd,false,800000,'An','B',current_date,true,null,repeat('a',64));
 perform public.correct_loan(a,expected,cmd,false,800000,'An','B',current_date,true,null,repeat('a',64));
 if not exists(select from public.shared_personal_loans where id=shared_id and principal_bigint=800000 and purpose='B')
   then raise exception 'shared edit not synchronized'; end if;
 if not exists(select from public.opted_loan_income where id=a and amount_bigint='800000') then raise exception 'wrong inflow'; end if;
 select updated_at into expected from public.transactions where id=a;
 begin perform public.correct_loan(a,expected,gen_random_uuid(),true,800000,'An','B',current_date,true); raise exception 'reused authentication';
 exception when unique_violation then null; end;
 perform public.correct_loan(a,expected,gen_random_uuid(),true,800000,'An','B',current_date,true,repeat('a',64),repeat('b',64));
 if not exists(select from public.shared_personal_loans where id=shared_id and loan_voided_at is not null)
   then raise exception 'shared void missing'; end if;
 if exists(select from public.opted_loan_income where id=a) or (select count(*) from private.loan_corrections where actor=u)<>2
   then raise exception 'incorrect void'; end if;
end $$;
rollback;
