-- Signer edits, acceptance, fee, audit and mail must commit together.
create function public.accept_reviewed_intake(
  p_claim_id uuid,p_adjuster_id uuid,p_partner_choice text,p_partner_company_id uuid,
  p_new_partner_name text,p_carrier text,p_policy_number text,
  p_carrier_tenure public.carrier_tenure,
  p_lor_contract_type public.lor_contract_type,p_note text,p_ip inet,
  p_portal_url text,p_default_fee_percent numeric,p_signers jsonb
) returns jsonb language plpgsql volatile security definer set search_path = '' as $fn$
declare v_claim public.claims%rowtype; v_partner_id uuid; v_actor uuid := auth.uid();
  v_fee numeric; v_referral_partner_id uuid; v_status_mail uuid;
  signer jsonb; signer_number integer := 0; given text; family text; address text; previous_address text;
begin
  if private.current_app_role() is distinct from 'owner'::public.app_role then
    raise exception 'owner required' using errcode='42501';
  end if;
  select * into v_claim from public.claims where id=p_claim_id for update;
  if not found or v_claim.status <> 'new_intake' then raise exception 'intake unavailable' using errcode='P0002'; end if;
  if not exists(select 1 from public.profiles where id=p_adjuster_id and role='adjuster' and is_active) then
    raise exception 'inactive adjuster' using errcode='23514';
  end if;
  if v_claim.partner_company_id is not null then
    if p_signers is null or jsonb_typeof(p_signers) <> 'array'
        or jsonb_array_length(p_signers) not in (1,2)
        or nullif(btrim(p_carrier),'') is null or nullif(btrim(p_policy_number),'') is null
        or p_carrier_tenure is null or p_lor_contract_type is null then
      raise exception 'confirm policyholders' using errcode='22023';
    end if;
    perform 1 from public.claimants where claim_id=p_claim_id order by id for update;
    if (select count(*) from public.claimants where claim_id=p_claim_id) <> 1
      or not exists (select 1 from public.claimants where claim_id=p_claim_id and is_primary and user_id is null)
      or exists (select 1 from public.invites where claim_id=p_claim_id and accepted_at is null and expires_at>now())
    then raise exception 'review claimant records' using errcode='55000'; end if;
    for signer in select value from jsonb_array_elements(p_signers) loop
      signer_number := signer_number+1;
      given := nullif(btrim(signer->>'firstName'),'');
      family := nullif(btrim(signer->>'lastName'),'');
      address := lower(btrim(signer->>'email'));
      if given is null or family is null or length(given)>80 or length(family)>80
        or address is null or length(address)>254 or address !~ '^[^@[:space:]]+@[^@[:space:]]+[.][^@[:space:]]+$'
        or address=previous_address then
        raise exception 'invalid signer' using errcode='22023';
      end if;
      if private.invite_role_conflict(address,'customer',p_claim_id,null) or exists (
        select 1 from public.invites where email=address and role<>'customer'
          and accepted_at is null and expires_at>now()
      ) then
        raise exception 'invite role conflict' using errcode='22023';
      end if;
      previous_address := address;
      if signer_number=1 then
        update public.claimants set first_name=given,last_name=family,email=address,
          initials=upper(left(given,1)||left(family,1))
        where claim_id=p_claim_id and is_primary;
      else
        insert into public.claimants(claim_id,first_name,last_name,email,initials,is_primary)
          values(p_claim_id,given,family,address,upper(left(given,1)||left(family,1)),false);
      end if;
    end loop;
  elsif p_signers is not null then
    raise exception 'unexpected signer change' using errcode='22023';
  end if;
  if p_partner_choice='existing' then
    if not exists(select 1 from public.partner_companies where id=p_partner_company_id and status='active') then
      raise exception 'invalid partner' using errcode='23503';
    end if; v_partner_id:=p_partner_company_id;
  elsif p_partner_choice='new' then
    if nullif(btrim(p_new_partner_name),'') is null then raise exception 'partner name required' using errcode='23514'; end if;
    insert into public.partner_companies(name,contact_name,contact_email)
    values(btrim(p_new_partner_name),v_claim.referrer_name,v_claim.referrer_email) returning id into v_partner_id;
  elsif p_partner_choice <> 'none' then raise exception 'invalid partner choice' using errcode='22023'; end if;
  update public.claims set assigned_adjuster_id=p_adjuster_id,partner_company_id=v_partner_id,
    carrier=coalesce(p_carrier,carrier),policy_number=coalesce(p_policy_number,policy_number),
    carrier_tenure=coalesce(p_carrier_tenure,carrier_tenure),
    lor_contract_type=coalesce(p_lor_contract_type,lor_contract_type),status='under_review'
  where id=p_claim_id;
  insert into public.claim_status_history(claim_id,from_status,to_status,note,changed_by)
  values(p_claim_id,'new_intake','under_review',p_note,v_actor);
  insert into public.claim_events(claim_id,type,body,author_id,visibility)
  values(p_claim_id,'status',coalesce(p_note,'Claim moved to Under review.'),v_actor,'customer');
  insert into public.audit_log(actor_id,action,entity,entity_id,meta,ip)
  values(v_actor,'claim.intake_accepted','claims',p_claim_id,
    jsonb_build_object('claim_ref',v_claim.claim_ref,'assigned_adjuster_id',p_adjuster_id,
      'signers_reviewed',signer_number,'partner_company_id',v_partner_id,'lor_contract_type',p_lor_contract_type),p_ip);

  -- The chosen company first, then the vendor whose public link produced the
  -- intake. A triage choice is a person stating who referred this claim, which
  -- outranks the link the homeowner happened to arrive through.
  v_referral_partner_id := coalesce(v_partner_id, v_claim.intake_referral_partner_id);
  if v_referral_partner_id is not null then
    select pc.default_fee_percent into v_fee
      from public.partner_companies pc where pc.id=v_referral_partner_id;
  end if;
  v_fee := coalesce(v_fee, p_default_fee_percent);
  if v_fee is not null and not exists(
    select 1 from public.claim_financials f where f.claim_id=p_claim_id
  ) then
    insert into public.claim_financials(claim_id,fee_percent,updated_by)
    values(p_claim_id,v_fee,v_actor)
    on conflict (claim_id) do nothing;
  end if;

  insert into public.notifications_outbox(recipient_email,template,payload,dedupe_key)
  select c.email,'claim_status_update',jsonb_build_object(
    'firstName',c.first_name,'claimRef',v_claim.claim_ref,'statusLabel','Under review',
    'statusMeaning','Assigned and being assessed before representation is offered.',
    'phase','Received','note',p_note,'portalUrl',p_portal_url),
    'intake-accepted-status:'||p_claim_id::text
  from public.claimants c where c.claim_id=p_claim_id and c.is_primary
  on conflict (dedupe_key) do nothing returning id into v_status_mail;
  return jsonb_build_object('claim_ref',v_claim.claim_ref,'partner_company_id',v_partner_id,
    'fee_percent',v_fee,'status_outbox_id',v_status_mail);
end;
$fn$;

revoke all on function public.accept_reviewed_intake(
  uuid,uuid,text,uuid,text,text,text,public.carrier_tenure,
  public.lor_contract_type,text,inet,text,numeric,jsonb
) from public,anon;
grant execute on function public.accept_reviewed_intake(
  uuid,uuid,text,uuid,text,text,text,public.carrier_tenure,
  public.lor_contract_type,text,inet,text,numeric,jsonb
) to authenticated;

-- Keep old clients working for homeowner submissions. A referral requires review.
create or replace function public.accept_intake_transaction(
  p_claim_id uuid,p_adjuster_id uuid,p_partner_choice text,p_partner_company_id uuid,
  p_new_partner_name text,p_carrier text,p_policy_number text,
  p_carrier_tenure public.carrier_tenure,
  p_lor_contract_type public.lor_contract_type,p_note text,p_ip inet,
  p_portal_url text,p_default_fee_percent numeric
) returns jsonb language sql volatile security invoker set search_path = '' as $fn$
  select public.accept_reviewed_intake(
    p_claim_id,p_adjuster_id,p_partner_choice,p_partner_company_id,p_new_partner_name,
    p_carrier,p_policy_number,p_carrier_tenure,p_lor_contract_type,p_note,p_ip,
    p_portal_url,p_default_fee_percent,null
  );
$fn$;
revoke all on function public.accept_intake_transaction(
  uuid,uuid,text,uuid,text,text,text,public.carrier_tenure,
  public.lor_contract_type,text,inet,text,numeric
) from public,anon;
grant execute on function public.accept_intake_transaction(
  uuid,uuid,text,uuid,text,text,text,public.carrier_tenure,
  public.lor_contract_type,text,inet,text,numeric
) to authenticated;
