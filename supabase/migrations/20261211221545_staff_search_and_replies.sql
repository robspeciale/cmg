-- Preserve the phone from intake. A saved NULL means the homeowner wants email only.
alter table public.profiles add column phone_preference_set boolean not null default false;

alter table public.claim_events add column reply_to_id uuid
  references public.claim_events(id) on delete set null;
create index claim_events_reply_to_idx on public.claim_events(reply_to_id)
  where reply_to_id is not null;

-- Check through the caller's own policies. A reply never exposes the ID of
-- a question on a different claim or a staff-only comment.
create function private.check_question_reply() returns trigger
language plpgsql security invoker set search_path = '' as $fn$
begin
  if new.reply_to_id is not null and (
    new.type <> 'reply' or new.visibility <> 'customer'
    or not exists (
      select 1 from public.claim_events q
      where q.id = new.reply_to_id and q.claim_id = new.claim_id
        and q.type = 'question' and q.visibility = 'customer'
    )
  ) then
    raise exception 'invalid question reply' using errcode = '23514';
  end if;
  return new;
end
$fn$;
revoke all on function private.check_question_reply() from public, anon, authenticated;
create trigger check_question_reply before insert or update of reply_to_id,claim_id,type,visibility
on public.claim_events for each row execute function private.check_question_reply();

-- Keep personal search text out of GET requests. The existing projection
-- remains the sole source of visible claims, including its AAL and role checks.
create function public.staff_claims_search(p_query text,p_needs_reassignment boolean)
returns table (
  id uuid,
  claim_ref text,
  status public.claim_status,
  loss_date date,
  updated_at timestamptz,
  property_street text,
  property_city text,
  property_state text,
  property_zip text,
  assigned_adjuster_id uuid,
  partner_company_id uuid,
  adjuster_name text,
  partner_name text,
  intake_referral_partner_id uuid,
  intake_referral_partner_name text,
  search_text text
)
language sql stable security invoker set search_path = '' as $fn$
  with query as (
    select btrim(regexp_replace(lower(coalesce(p_query,'')), '[^[:alnum:]-]+',' ','g')) as term
  )
  select c.* from public.staff_claims_projection() c cross join query q
  where (q.term = '' or strpos(
    regexp_replace(lower(c.search_text), '[^[:alnum:]-]+',' ','g'), q.term
  ) > 0)
    and (not p_needs_reassignment or (
      c.assigned_adjuster_id is not null and not exists (
        select 1 from public.profiles p where p.id = c.assigned_adjuster_id
          and p.is_active and p.role = 'adjuster'
      )
    ));
$fn$;
revoke all on function public.staff_claims_search(text,boolean) from public,anon;
grant execute on function public.staff_claims_search(text,boolean) to authenticated;
