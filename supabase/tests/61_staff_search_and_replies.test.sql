-- The seeded claims and users are local fixtures. The rollback restores their assignments and preferences.
begin;
set local client_min_messages = warning;
create extension if not exists pgtap with schema extensions;
select plan(24);

select has_column('public', 'profiles', 'phone_preference_set', 'profile tracks an explicit contact choice');
select col_not_null('public', 'profiles', 'phone_preference_set', 'no ambiguous null preference flag');
select ok(not has_function_privilege('anon','public.staff_claims_search(text,boolean)','execute'),
  'anonymous callers cannot search staff claims');
select ok(has_function_privilege('authenticated','public.staff_claims_search(text,boolean)','execute'),
  'signed-in callers can reach the role-gated search');

set local request.jwt.claims =
  '{"sub":"00000000-0000-4000-a000-000000000004","role":"authenticated","aal":"aal1"}';
set local role authenticated;
select is((select phone_preference_set from public.profiles where id = auth.uid()), false,
  'an existing homeowner starts with the intake contact choice');
update public.profiles set phone=null, phone_preference_set=true where id=auth.uid();
select ok((select phone is null and phone_preference_set from public.profiles where id=auth.uid()),
  'a homeowner can explicitly choose email only');
select is_empty($$update public.profiles set phone_preference_set=true
  where id='00000000-0000-4000-a000-000000000005' returning id$$,
  'a homeowner cannot change another account preference');
select is_empty($$select * from public.staff_claims_search('Bell',false)$$,
  'a homeowner cannot use staff search even on their own claim');

reset role;
set local request.jwt.claims =
  '{"sub":"00000000-0000-4000-a000-000000000001","role":"authenticated","aal":"aal1"}';
set local role authenticated;
select is_empty($$select * from public.staff_claims_search('',false)$$, 'staff must complete MFA');

reset role;
set local request.jwt.claims =
  '{"sub":"00000000-0000-4000-a000-000000000001","role":"authenticated","aal":"aal2"}';
set local role authenticated;
select results_eq(
  $$select id::text from public.staff_claims_search('  mArCus,  beLL  ',false)$$,
  $$values ('20000000-0000-4000-a000-000000000001'::text)$$,
  'owner can search names with punctuation, extra spaces and mixed case');
select results_eq(
  $$select id::text from public.staff_claims_search('Universal Property',false)$$,
  $$values ('20000000-0000-4000-a000-000000000002'::text)$$,
  'carrier search returns only matching claims');
select results_eq(
  $$select id::text from public.staff_claims_search('Sandhill Crane',false)$$,
  $$values ('20000000-0000-4000-a000-000000000001'::text)$$,
  'address search returns only matching claims');
select is_empty($$select * from public.staff_claims_search('Bell',true)$$,
  'an active adjuster does not require reassignment');

select throws_ok(
  $$insert into public.claim_events(claim_id,type,body,author_id,visibility,reply_to_id)
    values ('20000000-0000-4000-a000-000000000002','reply','Other claim',auth.uid(),'customer',
            '40000000-0000-4000-a000-000000000004')$$,
  '23514'::char(5), 'invalid question reply'::text, 'a reply cannot cross claims');
select throws_ok(
  $$insert into public.claim_events(claim_id,type,body,author_id,visibility,reply_to_id)
    values ('20000000-0000-4000-a000-000000000001','reply','Internal answer',auth.uid(),'internal',
            '40000000-0000-4000-a000-000000000004')$$,
  '23514'::char(5), 'invalid question reply'::text, 'a staff-only entry cannot close a question');
select throws_ok(
  $$insert into public.claim_events(claim_id,type,body,author_id,visibility,reply_to_id)
    values ('20000000-0000-4000-a000-000000000001','reply','Shared answer',auth.uid(),'shared',
            '40000000-0000-4000-a000-000000000004')$$,
  '23514'::char(5), 'invalid question reply'::text, 'a reply cannot reveal a question to a partner');
select throws_ok(
  $$insert into public.claim_events(claim_id,type,body,author_id,visibility,reply_to_id)
    values ('20000000-0000-4000-a000-000000000001','reply','To a note',auth.uid(),'customer',
            '40000000-0000-4000-a000-000000000003')$$,
  '23514'::char(5), 'invalid question reply'::text, 'a reply must target a homeowner question');
select throws_ok(
  $$insert into public.claim_events(claim_id,type,body,author_id,visibility,reply_to_id)
    values ('20000000-0000-4000-a000-000000000001','note','Note',auth.uid(),'customer',
            '40000000-0000-4000-a000-000000000004')$$,
  '23514'::char(5), 'invalid question reply'::text, 'a note cannot mark a question answered');

reset role;
set local request.jwt.claims =
  '{"sub":"00000000-0000-4000-a000-000000000003","role":"authenticated","aal":"aal2"}';
set local role authenticated;
select lives_ok(
  $$insert into public.claim_events(claim_id,type,body,author_id,visibility,reply_to_id)
    values ('20000000-0000-4000-a000-000000000001','reply','Homeowner response',auth.uid(),'customer',
            '40000000-0000-4000-a000-000000000004')$$,
  'an assistant can answer a homeowner question');

reset role;
set local request.jwt.claims =
  '{"sub":"00000000-0000-4000-a000-000000000004","role":"authenticated","aal":"aal1"}';
set local role authenticated;
select isnt_empty($$select id from public.claim_events
  where reply_to_id='40000000-0000-4000-a000-000000000004'$$,
  'the homeowner can read the answer');

reset role;
set local request.jwt.claims =
  '{"sub":"00000000-0000-4000-a000-000000000005","role":"authenticated","aal":"aal2"}';
set local role authenticated;
select is_empty($$select id from public.claim_events
  where reply_to_id='40000000-0000-4000-a000-000000000004'$$,
  'the referring partner cannot read the answer');
select is_empty($$select * from public.staff_claims_search('',false)$$, 'partners cannot use staff search');

reset role;
set local request.jwt.claims =
  '{"sub":"00000000-0000-4000-a000-000000000001","role":"authenticated","aal":"aal2"}';
set local role service_role;
update public.claims set assigned_adjuster_id=null where id='20000000-0000-4000-a000-000000000002';
reset role;
set local request.jwt.claims =
  '{"sub":"00000000-0000-4000-a000-000000000002","role":"authenticated","aal":"aal2"}';
set local role authenticated;
select results_eq(
  $$select id::text from public.staff_claims_search('',false)$$,
  $$values ('20000000-0000-4000-a000-000000000001'::text)$$,
  'an adjuster sees only currently assigned claims');

reset role;
set local request.jwt.claims =
  '{"sub":"00000000-0000-4000-a000-000000000001","role":"authenticated","aal":"aal2"}';
set local role service_role;
update public.profiles set is_active=false where id='00000000-0000-4000-a000-000000000002';
reset role;
set local role authenticated;
select results_eq(
  $$select id::text from public.staff_claims_search('',true)$$,
  $$values ('20000000-0000-4000-a000-000000000001'::text)$$,
  'reassignment finds an inactive adjuster but excludes claims that were never assigned');

select * from finish();
rollback;
