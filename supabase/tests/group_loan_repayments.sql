-- Disposable local Supabase only. Every fixture is rolled back.
begin;
do $$
declare
  u uuid := gen_random_uuid();
  other_user uuid := gen_random_uuid();
  command uuid := gen_random_uuid();
  a uuid;
  b uuid;
  c uuid;
  request jsonb;
begin
  insert into auth.users(id) values (u),(other_user);
  perform set_config('request.jwt.claim.sub',u::text,true);
  a := (public.create_personal_transaction(null,'borrowed_funds',100000,now(),current_date,null,'A',
    gen_random_uuid(),true,null,null,'An','A',false,null,false,false)->>'id')::uuid;
  b := (public.create_personal_transaction(null,'borrowed_funds',200000,now(),current_date,null,'B',
    gen_random_uuid(),true,null,null,'An','B',false,null,false,false)->>'id')::uuid;
  c := (public.create_personal_transaction(null,'borrowed_funds',300000,now(),current_date,null,'C',
    gen_random_uuid(),true,null,null,'Vy','C',false,null,false,false)->>'id')::uuid;
  request := jsonb_build_array(jsonb_build_object('id',a,'amount','100000'),
                               jsonb_build_object('id',b,'amount','50000'));
  perform set_config('request.jwt.claim.sub',other_user::text,true);
  begin
    perform public.repay_private_loans(command,current_date,request);
    raise exception 'cross-owner request accepted';
  exception when invalid_parameter_value then null;
  end;
  perform set_config('request.jwt.claim.sub',u::text,true);
  begin
    perform public.repay_private_loans(command,current_date,
      jsonb_set(request,'{1,id}',to_jsonb(c)));
    raise exception 'mixed lenders accepted';
  exception when invalid_parameter_value then null;
  end;
  begin
    perform public.repay_private_loans(command,current_date,
      jsonb_set(request,'{1,amount}','"200001"'::jsonb));
    raise exception 'overpayment accepted';
  exception when check_violation then null;
  end;
  assert not exists(select from public.transactions where owner_id=u and kind='loan_principal_payment');
  perform public.repay_private_loans(command,current_date,request);
  perform public.repay_private_loans(command,current_date,request);
  assert (select count(*) from public.transactions where owner_id=u and kind='loan_principal_payment')=2;
  assert exists(select from public.transactions where owner_id=u and loan_origin_transaction_id=a
    and amount_bigint=100000 and affects_outstanding);
  assert exists(select from public.transactions where owner_id=u and loan_origin_transaction_id=b
    and amount_bigint=50000 and affects_outstanding);
  begin
    perform public.repay_private_loans(command,current_date+1,request);
    raise exception 'changed command accepted';
  exception when unique_violation then null;
  end;
end;
$$;
rollback;
