-- Synthetic partner referrals only. All changes roll back.
begin;
set local client_min_messages = warning;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(14);

set local role service_role;
insert into public.claims(id,claim_ref,status,property_street,property_city,property_state,property_zip,
  loss_date,cause,description,partner_company_id)
select ('63000000-0000-4000-a000-00000000000'||n)::uuid, 'CMG-2063-630'||n,
  'new_intake', '1 Test Way', 'Oviedo','Florida','32765',current_date-10,
  'wind_hail','Synthetic partner submission','10000000-0000-4000-a000-000000000001'
from generate_series(1,2) n;
insert into public.claimants(claim_id,first_name,last_name,email,initials,is_primary)
select ('63000000-0000-4000-a000-00000000000'||n)::uuid, 'Test','Original','before@example.test','TO',true
from generate_series(1,2) n;
insert into public.invites(email,role,token_hash,expires_at,invited_by)
values('staff63@example.test','assistant','staff-63',now()+interval '1 day','00000000-0000-4000-a000-000000000001');
reset role;

create function pg_temp.accept_referral(n integer, signers jsonb) returns jsonb
language sql security invoker as $$
  select public.accept_reviewed_intake(
    ('63000000-0000-4000-a000-00000000000'||n)::uuid,'00000000-0000-4000-a000-000000000002','existing',
    '10000000-0000-4000-a000-000000000001',null,'Test Carrier','TEST-63',
    'three_plus_years','non_emergency',null,null,'https://example.test/portal',20,signers);
$$;
set local request.jwt.claims =
  '{"sub":"00000000-0000-4000-a000-000000000002","role":"authenticated","aal":"aal2"}';
set local role authenticated;
select throws_ok($$select pg_temp.accept_referral(1,null)$$,'42501',null,'only the owner can review a referral');
set local request.jwt.claims =
  '{"sub":"00000000-0000-4000-a000-000000000001","role":"authenticated","aal":"aal2"}';
select throws_ok($$select public.accept_intake_transaction(
  '63000000-0000-4000-a000-000000000001','00000000-0000-4000-a000-000000000002','none',
  null,null,'Test Carrier','TEST-63','three_plus_years','non_emergency',null,null,'https://example.test/portal',20)
$$,'22023','confirm policyholders','an older client cannot omit review');
select throws_ok($$select pg_temp.accept_referral(1,'[]')$$,'22023',null,'no signers fails');
select throws_ok($$select pg_temp.accept_referral(1,'[{}, {}, {}]')$$,'22023',null,'a third signer cannot be silently dropped');
select throws_ok($$select pg_temp.accept_referral(1,'[
  {"firstName":"Pat","lastName":"Test","email":"new@example.test"},
  {"firstName":"Lee","lastName":"Test","email":"NEW@example.test"}]')$$,'22023',null,'each signer needs a distinct address');
select is((select email from public.claimants where claim_id='63000000-0000-4000-a000-000000000001'),
  'before@example.test','a failed second signer rolls back first signer edits');
select is((select status::text from public.claims where id='63000000-0000-4000-a000-000000000001'),
  'new_intake','failed confirmation leaves the queue intact');
select throws_ok($$select pg_temp.accept_referral(1,'[{"firstName":"Pat","lastName":"Test","email":"staff63@example.test"}]')$$,
  '22023','invite role conflict','an incompatible pending role stops acceptance');
select ok(pg_temp.accept_referral(1,'[{"firstName":"Pat","lastName":"Test","email":"new@example.test"}]')
  ->>'status_outbox_id' is not null,'one signer returns the mail ID for immediate dispatch');
select is((select email from public.claimants where claim_id='63000000-0000-4000-a000-000000000001'),
  'new@example.test','the owner can correct the primary email');
select lives_ok($$select pg_temp.accept_referral(2,'[
  {"firstName":"Pat","lastName":"Test","email":"new@example.test"},
  {"firstName":"Lee","lastName":"Test","email":"other@example.test"}]')$$,'two valid signers accepted');
select is((select count(*) from public.claimants where claim_id='63000000-0000-4000-a000-000000000002'),
  2::bigint,'both policyholders available for invitations and signing');
select is((select count(*) from public.claimants where claim_id='63000000-0000-4000-a000-000000000002' and is_primary),
  1::bigint,'exactly one primary');
reset role;
select is((select recipient_email from public.notifications_outbox where dedupe_key='intake-accepted-status:63000000-0000-4000-a000-000000000002'),
  'new@example.test','acceptance goes to the confirmed address');
select * from finish();
rollback;
