-- Compare roles server-side. An account created by a previous attempt may
-- still carry the provisioning default. Only the exact original target may
-- recover that incomplete account.
create function private.invite_role_conflict(
  p_email text, p_role public.app_role, p_claim_id uuid, p_company_id uuid
) returns boolean language sql stable security definer set search_path = '' as $fn$
  select exists (
    select 1 from auth.users u left join public.profiles p on p.id = u.id
    where lower(u.email) = p_email and (
      p.is_active is distinct from true or (
        (p.role is distinct from p_role or p.partner_company_id is distinct from p_company_id)
        and not exists (
          select 1 from public.invites i
          where i.id::text = u.raw_app_meta_data->>'cmg_invite_id'
            and i.acceptance_attempt_id::text = u.raw_app_meta_data->>'cmg_attempt_id'
            and i.accepted_at is null and i.email = p_email
            and i.role = p_role and i.claim_id is not distinct from p_claim_id
            and i.partner_company_id is not distinct from p_company_id
        )
      )
    )
  );
$fn$;
revoke all on function private.invite_role_conflict(text,public.app_role,uuid,uuid) from public,anon,authenticated;
grant execute on function private.invite_role_conflict(text,public.app_role,uuid,uuid) to service_role;

create or replace function public.issue_invite_transaction(
  p_email text,p_role public.app_role,p_claim_id uuid,p_partner_company_id uuid,
  p_invited_by uuid,p_token_hash text,p_expires_at timestamptz,p_payload jsonb,p_ip inet
) returns jsonb language plpgsql volatile security invoker set search_path='' as $fn$
declare v_email text:=lower(btrim(p_email)); v_invite public.invites%rowtype; v_outbox uuid;
begin
  if current_user<>'service_role' then raise exception 'service role required' using errcode='42501'; end if;
  if v_email='' or (p_role='customer' and (p_claim_id is null or p_partner_company_id is not null))
    or (p_role='partner' and (p_partner_company_id is null or p_claim_id is not null))
    or (p_role in ('owner','adjuster','assistant') and (p_claim_id is not null or p_partner_company_id is not null)) then
    raise exception 'invalid invite target' using errcode='22023';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('cmg-invite:'||v_email,0));
  if p_role='customer' and not exists (
    select 1 from public.claimants c join public.claims cl on cl.id=c.claim_id
    where c.claim_id=p_claim_id and lower(c.email)=v_email and c.user_id is null
      and cl.status not in ('new_intake','rejected') for update of c
  ) then
    raise exception 'claimant unavailable' using errcode='P0002';
  end if;
  if private.invite_role_conflict(v_email,p_role,p_claim_id,p_partner_company_id) or exists (
    select 1 from public.invites i where i.email=v_email and i.accepted_at is null and i.expires_at>now()
    and not (i.role in ('adjuster','assistant') and p_role in ('adjuster','assistant'))
    and (i.role <> p_role or i.partner_company_id is distinct from p_partner_company_id)
  ) then
    raise exception 'invite role conflict' using errcode='23514';
  end if;
  -- Acceptance locks the invite row itself. Taking the same row lock before
  -- inspecting reservation state closes both interleavings: begin-first makes
  -- issuance wait and refuse; issuance-first expires the old row before begin
  -- can reserve it.
  perform 1 from public.invites where email=v_email and (role=p_role or (role in ('adjuster','assistant') and p_role in ('adjuster','assistant')))
    and accepted_at is null and expires_at>now()
    and claim_id is not distinct from p_claim_id
    and partner_company_id is not distinct from p_partner_company_id
  order by id for update;
  if exists (
    select 1 from public.invites where email=v_email and (role=p_role or (role in ('adjuster','assistant') and p_role in ('adjuster','assistant')))
      and accepted_at is null and acceptance_attempt_id is not null and expires_at>now()
      and claim_id is not distinct from p_claim_id
      and partner_company_id is not distinct from p_partner_company_id
  ) then
    raise exception 'invite acceptance is in progress' using errcode='55000';
  end if;
  update public.invites set expires_at=now() where email=v_email and (role=p_role or (role in ('adjuster','assistant') and p_role in ('adjuster','assistant')))
    and accepted_at is null and acceptance_attempt_id is null and expires_at>now()
    and claim_id is not distinct from p_claim_id and partner_company_id is not distinct from p_partner_company_id;
  insert into public.invites(email,role,claim_id,partner_company_id,token_hash,expires_at,invited_by)
  values(v_email,p_role,p_claim_id,p_partner_company_id,p_token_hash,p_expires_at,p_invited_by) returning * into v_invite;
  insert into public.notifications_outbox(recipient_email,template,payload,dedupe_key)
  values(v_email,'invite',p_payload,'invite:'||v_invite.id::text) returning id into v_outbox;
  insert into public.audit_log(actor_id,action,entity,entity_id,meta,ip)
  values(p_invited_by,'invite.issued','invites',v_invite.id,jsonb_build_object(
    'email',v_email,'role',p_role,'claim_id',p_claim_id,'partner_company_id',p_partner_company_id,
    'token_hash',p_token_hash,'expires_at',p_expires_at),p_ip);
  return jsonb_build_object('invite_id',v_invite.id,'expires_at',v_invite.expires_at,'outbox_id',v_outbox);
end;
$fn$;
revoke all on function public.issue_invite_transaction(text,public.app_role,uuid,uuid,uuid,text,timestamptz,jsonb,inet) from public,anon,authenticated;
grant execute on function public.issue_invite_transaction(text,public.app_role,uuid,uuid,uuid,text,timestamptz,jsonb,inet) to service_role;

create or replace function public.begin_invite_acceptance(p_token_hash text,p_attempt_id uuid)
returns jsonb language plpgsql volatile security invoker set search_path='' as $fn$
declare v public.invites%rowtype;
begin
  if current_user<>'service_role' then raise exception 'service role required' using errcode='42501'; end if;
  select * into v from public.invites where token_hash=p_token_hash for update;
  if not found or v.accepted_at is not null or v.expires_at<=now() then return null; end if;
  if private.invite_role_conflict(v.email,v.role,v.claim_id,v.partner_company_id) then return null; end if;
  if v.acceptance_attempt_id is null then
    update public.invites set acceptance_attempt_id=p_attempt_id where id=v.id returning * into v;
  end if;
  return jsonb_build_object('invite_id',v.id,'attempt_id',v.acceptance_attempt_id,'email',v.email,
    'role',v.role,'claim_id',v.claim_id,'partner_company_id',v.partner_company_id);
end;
$fn$;
revoke all on function public.begin_invite_acceptance(text,uuid) from public,anon,authenticated;
grant execute on function public.begin_invite_acceptance(text,uuid) to service_role;

create or replace function public.finalize_invite_acceptance(
  p_invite_id uuid,
  p_attempt_id uuid,
  p_user_id uuid,
  p_first_name text,
  p_last_name text,
  p_ip inet
) returns jsonb
language plpgsql volatile security invoker set search_path = '' as $fn$
declare
  v public.invites%rowtype;
  prof public.profiles%rowtype;
  n integer;
  user_found boolean := false;
  marked boolean := false;
  recoverable boolean := false;
  marker_invite_id uuid;
  marker_attempt_id uuid;
  effective_role public.app_role;
begin
  if current_user <> 'service_role' then
    raise exception 'service role required' using errcode = '42501';
  end if;

  select * into v from public.invites where id = p_invite_id for update;
  if not found or v.acceptance_attempt_id is distinct from p_attempt_id then
    raise exception 'acceptance mismatch' using errcode = '42501';
  end if;
  if v.accepted_at is not null then
    return jsonb_build_object('state', 'completed', 'role', v.role);
  end if;
  if v.expires_at <= now() then
    raise exception 'invitation expired' using errcode = '55000';
  end if;

  select m.user_found, m.marker_invite_id, m.marker_attempt_id
  into user_found, marker_invite_id, marker_attempt_id
  from private.invite_account_marker(p_user_id, v.email) m;
  if not user_found then
    raise exception 'account mismatch' using errcode = '42501';
  end if;

  marked := marker_invite_id = v.id and marker_attempt_id = p_attempt_id;
  if not marked and marker_invite_id is not null and marker_attempt_id is not null then
    select exists (
      select 1
      from public.invites prior
      where prior.id = marker_invite_id
        and prior.id <> v.id
        and prior.acceptance_attempt_id = marker_attempt_id
        and prior.accepted_at is null
        and prior.expires_at <= now()
        and lower(btrim(prior.email)) = lower(btrim(v.email))
        and prior.role = v.role
        and prior.claim_id is not distinct from v.claim_id
        and prior.partner_company_id is not distinct from v.partner_company_id
    ) into recoverable;
  end if;

  select * into prof from public.profiles where id = p_user_id for update;
  if not found or not prof.is_active then
    return jsonb_build_object('state','blocked_existing','role',prof.role);
  end if;
  if marked or recoverable then
    update public.profiles
    set role = v.role,
        partner_company_id = v.partner_company_id,
        first_name = p_first_name,
        last_name = p_last_name
    where id = p_user_id;
  elsif (prof.role is distinct from v.role
      or prof.partner_company_id is distinct from v.partner_company_id) then
    return jsonb_build_object('state', 'blocked_existing', 'role', prof.role);
  end if;

  if v.role = 'customer' then
    update public.claimants
    set user_id = p_user_id
    where claim_id = v.claim_id
      and lower(email) = v.email
      and (user_id is null or user_id = p_user_id);
    get diagnostics n = row_count;
    if n <> 1 then
      raise exception 'claimant link missing or ambiguous' using errcode = 'P0002';
    end if;
  end if;

  update public.invites
  set accepted_at = now(), accepted_by = p_user_id
  where id = v.id;
  insert into public.audit_log(actor_id, action, entity, entity_id, meta, ip)
  values (
    p_user_id,
    'invite.accepted',
    'invites',
    v.id,
    jsonb_build_object(
      'email', v.email,
      'role', v.role,
      'claim_id', v.claim_id,
      'partner_company_id', v.partner_company_id,
      'attempt_id', p_attempt_id
    ),
    p_ip
  );
  select role into effective_role from public.profiles where id = p_user_id;
  return jsonb_build_object(
    'state', 'completed',
    'role', v.role,
    'effective_role', effective_role,
    'account_origin', case when marked or recoverable then 'invite_created' else 'existing' end
  );
end;
$fn$;

revoke all on function public.finalize_invite_acceptance(uuid, uuid, uuid, text, text, inet)
  from public, anon, authenticated;
grant execute on function public.finalize_invite_acceptance(uuid, uuid, uuid, text, text, inet)
  to service_role;

-- Staff only see the invitation details of claimants they can invite.
create function public.pending_homeowner_invites(p_claim_ids uuid[])
returns table(claim_id uuid,email text,expires_at timestamptz,acceptance_in_progress boolean)
language sql stable security definer set search_path = '' as $fn$
  select i.claim_id, i.email, i.expires_at, i.acceptance_attempt_id is not null
  from public.invites i join public.claims c on c.id = i.claim_id
  where i.claim_id = any(p_claim_ids) and i.role = 'customer'
    and i.accepted_at is null and i.expires_at > now()
    and (private.current_app_role() = 'owner' or
      (private.current_app_role() = 'adjuster' and c.assigned_adjuster_id = auth.uid()));
$fn$;
revoke all on function public.pending_homeowner_invites(uuid[]) from public,anon;
grant execute on function public.pending_homeowner_invites(uuid[]) to authenticated;

-- Never move an account or replace an invitation while someone is using it.
create function public.correct_unlinked_email(p_claimant_id uuid, p_previous text, p_email text)
returns void language plpgsql security definer set search_path = '' as $fn$
declare
  person public.claimants%rowtype;
  address text := lower(btrim(p_email));
begin
  if private.current_app_role() is distinct from 'owner'::public.app_role then
    raise exception 'owner required' using errcode='42501';
  end if;
  if address is null or length(address) > 254 or address !~ '^[^@[:space:]]+@[^@[:space:]]+[.][^@[:space:]]+$' then
    raise exception 'invalid address' using errcode='22023';
  end if;
  select * into person from public.claimants where id=p_claimant_id and user_id is null
    and email=p_previous for update;
  if not found then raise exception 'claimant unavailable' using errcode='P0002'; end if;
  if private.invite_role_conflict(address,'customer',person.claim_id,null) or exists (
    select 1 from public.invites where email=address and role<>'customer'
      and accepted_at is null and expires_at>now()
  ) then
    raise exception 'invite role conflict' using errcode='23514';
  end if;
  perform 1 from public.invites where claim_id=person.claim_id and role='customer'
    and email=lower(person.email) and accepted_at is null and expires_at>now() order by id for update;
  if exists(select 1 from public.invites where claim_id=person.claim_id and role='customer'
    and email=lower(person.email) and accepted_at is null and expires_at>now()
    and acceptance_attempt_id is not null) then
    raise exception 'invite acceptance is in progress' using errcode='55000';
  end if;
  update public.invites set expires_at=now() where claim_id=person.claim_id and role='customer'
    and email=lower(person.email) and accepted_at is null and expires_at>now();
  update public.claimants set email=address where id=p_claimant_id;
  insert into public.audit_log(actor_id,action,entity,entity_id,meta)
  values(auth.uid(),'claimant.email_corrected','claimants',p_claimant_id,jsonb_build_object('claim_id',person.claim_id));
end;
$fn$;
revoke all on function public.correct_unlinked_email(uuid,text,text) from public,anon;
grant execute on function public.correct_unlinked_email(uuid,text,text) to authenticated;
