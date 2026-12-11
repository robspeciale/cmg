begin;
set local client_min_messages = warning;
create extension if not exists pgtap with schema extensions;
select plan(37);

select ok(not has_function_privilege('anon','public.pending_homeowner_invites(uuid[])','execute'),
  'anonymous callers cannot read pending invitations');
select ok(has_function_privilege('authenticated','public.pending_homeowner_invites(uuid[])','execute'),
  'authenticated callers can use the scoped projection');
select ok(not has_function_privilege('authenticated',
  'private.invite_role_conflict(text,public.app_role,uuid,uuid)','execute'),
  'a user cannot probe arbitrary email accounts');
select ok(not has_function_privilege('anon','public.correct_unlinked_email(uuid,text,text)','execute'),
  'anonymous callers cannot change an address');

-- A claimant who already has a partner login must not receive a broken portal.
update public.claimants set email='partner@cmg.test'
where id='30000000-0000-4000-a000-000000000002';
set local role service_role;
select throws_ok($$select public.issue_invite_transaction(' PARTNER@cmg.test ','customer',
  '20000000-0000-4000-a000-000000000001',null,'00000000-0000-4000-a000-000000000001',
  'conflict-62',now()+interval '1 day','{}',null)$$,
  '23514','invite role conflict','issuance checks the normalized existing account');
select is((select count(*)::int from public.invites where token_hash='conflict-62'),0,
  'conflicting issuance creates no invitation');
select throws_ok($$select public.issue_invite_transaction('customer@cmg.test','partner',
  null,'10000000-0000-4000-a000-000000000001','00000000-0000-4000-a000-000000000001',
  'reverse-62',now()+interval '1 day','{}',null)$$,
  '23514','invite role conflict','a homeowner login cannot become a partner');

-- Simulate an invitation issued before the conflicting account existed.
insert into public.invites(id,email,role,claim_id,token_hash,expires_at,invited_by)
values ('62000000-0000-4000-a000-000000000001','partner@cmg.test','customer',
  '20000000-0000-4000-a000-000000000001','legacy-62',now()+interval '1 day',
  '00000000-0000-4000-a000-000000000001');
select is(public.begin_invite_acceptance('legacy-62','62000000-0000-4000-a000-000000000002'),
  null::jsonb,'a now-conflicting link cannot be reserved');
update public.invites set acceptance_attempt_id='62000000-0000-4000-a000-000000000002'
where token_hash='legacy-62';
select is(public.finalize_invite_acceptance('62000000-0000-4000-a000-000000000001',
  '62000000-0000-4000-a000-000000000002','00000000-0000-4000-a000-000000000005',
  'Test','Person',null)->>'state','blocked_existing','a conflict arising after reservation is refused');
select is((select user_id from public.claimants where id='30000000-0000-4000-a000-000000000002'),
  null::uuid,'the wrong account is never linked');
select is((select accepted_at from public.invites where token_hash='legacy-62'),
  null::timestamptz,'the blocked attempt does not mark the invitation accepted');
update public.invites set expires_at=now() where token_hash='legacy-62';
update public.claimants set email='original62@example.test'
where id='30000000-0000-4000-a000-000000000002';

select lives_ok($$select public.issue_invite_transaction('staff62@example.test','assistant',null,null,
  '00000000-0000-4000-a000-000000000001','assistant-62',now()+interval '1 day','{}',null)$$,
  'issue an initial staff invitation');
select lives_ok($$select public.issue_invite_transaction('Staff62@example.test','adjuster',null,null,
  '00000000-0000-4000-a000-000000000001','adjuster-62',now()+interval '1 day','{}',null)$$,
  'a corrected staff role replaces the unreserved invitation');
select is(public.begin_invite_acceptance('assistant-62','62000000-0000-4000-a000-000000000003'),
  null::jsonb,'the old role cannot be claimed');
select is(public.begin_invite_acceptance('adjuster-62','62000000-0000-4000-a000-000000000004')->>'role',
  'adjuster','the replacement grants only the new role');
select throws_ok($$select public.issue_invite_transaction('staff62@example.test','assistant',null,null,
  '00000000-0000-4000-a000-000000000001','blocked-62',now()+interval '1 day','{}',null)$$,
  '55000','invite acceptance is in progress','a reserved invitation cannot change staff roles');
select is(public.begin_invite_acceptance('adjuster-62','62000000-0000-4000-a000-000000000005')->>'attempt_id',
  '62000000-0000-4000-a000-000000000004','the original reservation remains usable');
select lives_ok($$select public.issue_invite_transaction('original62@example.test','customer',
  '20000000-0000-4000-a000-000000000001',null,'00000000-0000-4000-a000-000000000001',
  'original-62',now()+interval '1 day','{}',null)$$,'an unlinked homeowner can be invited');
select throws_ok($$select public.issue_invite_transaction('original62@example.test','partner',
  null,'10000000-0000-4000-a000-000000000001','00000000-0000-4000-a000-000000000001',
  'conflict-pending-62',now()+interval '1 day','{}',null)$$,
  '23514','invite role conflict','a pending customer cannot receive a conflicting partner invitation');
update public.claimants set email='original62@example.test'
where id='30000000-0000-4000-a000-000000000003';
select lives_ok($$select public.issue_invite_transaction('original62@example.test','customer',
  '20000000-0000-4000-a000-000000000002',null,'00000000-0000-4000-a000-000000000001',
  'second-claim-62',now()+interval '1 day','{}',null)$$,
  'one homeowner may hold invitations to distinct claims');
select is((select count(*)::int from public.invites where email='original62@example.test'
  and accepted_at is null and expires_at>now()),2,'both claim invitations stay valid');
select lives_ok($$select public.issue_invite_transaction('company62@example.test','partner',
  null,'10000000-0000-4000-a000-000000000001','00000000-0000-4000-a000-000000000001',
  'company-62',now()+interval '1 day','{}',null)$$,'an initial partner invitation is valid');
select throws_ok($$select public.issue_invite_transaction('company62@example.test','partner',
  null,'62000000-0000-4000-a000-000000000006','00000000-0000-4000-a000-000000000001',
  'conflict-company-62',now()+interval '1 day','{}',null)$$,
  '23514','invite role conflict','a second company cannot claim the same pending partner');
reset role;

set local role authenticated;
select set_config('request.jwt.claims','{"sub":"00000000-0000-4000-a000-000000000001","role":"authenticated","aal":"aal1"}',true);
select is((select count(*)::int from public.pending_homeowner_invites(
  array['20000000-0000-4000-a000-000000000001']::uuid[])),0,'an owner without MFA sees nothing');
select set_config('request.jwt.claims','{"sub":"00000000-0000-4000-a000-000000000004","role":"authenticated","aal":"aal1"}',true);
select is((select count(*)::int from public.pending_homeowner_invites(
  array['20000000-0000-4000-a000-000000000001']::uuid[])),0,'a linked customer sees no invitation addresses');
select set_config('request.jwt.claims','{"sub":"00000000-0000-4000-a000-000000000003","role":"authenticated","aal":"aal2"}',true);
select is((select count(*)::int from public.pending_homeowner_invites(
  array['20000000-0000-4000-a000-000000000001']::uuid[])),0,'assistants cannot see invitations');
select set_config('request.jwt.claims','{"sub":"00000000-0000-4000-a000-000000000002","role":"authenticated","aal":"aal2"}',true);
select is((select email from public.pending_homeowner_invites(
  array['20000000-0000-4000-a000-000000000001']::uuid[])),'original62@example.test',
  'the assigned adjuster sees only the live invitation');
select throws_ok($$select public.correct_unlinked_email('30000000-0000-4000-a000-000000000002',
  'original62@example.test','corrected62@example.test')$$,'42501','owner required',
  'even the assigned adjuster cannot correct the address');
select set_config('request.jwt.claims','{"sub":"00000000-0000-4000-a000-000000000001","role":"authenticated","aal":"aal2"}',true);
select throws_ok($$select public.correct_unlinked_email('30000000-0000-4000-a000-000000000001',
  'customer@cmg.test','corrected62@example.test')$$,'P0002','claimant unavailable',
  'correction never moves a linked account');
select throws_ok($$select public.correct_unlinked_email('30000000-0000-4000-a000-000000000002',
  'original62@example.test','partner@cmg.test')$$,'23514','invite role conflict',
  'a correction cannot target an incompatible account');
select lives_ok($$select public.correct_unlinked_email('30000000-0000-4000-a000-000000000002',
  'original62@example.test',' Corrected62@example.test ')$$,
  'the owner can correct the current address of an unlinked claimant');
select is((select email from public.claimants where id='30000000-0000-4000-a000-000000000002'),
  'corrected62@example.test','the corrected address is normalized');
select is((select count(*)::int from public.pending_homeowner_invites(
  array['20000000-0000-4000-a000-000000000001']::uuid[])),0,'correction cancels the earlier link');
select throws_ok($$select public.correct_unlinked_email('30000000-0000-4000-a000-000000000002',
  'original62@example.test','stale62@example.test')$$,'P0002','claimant unavailable',
  'a stale owner form cannot replace the newer address');
reset role;
set local role service_role;
select is(public.begin_invite_acceptance('second-claim-62','62000000-0000-4000-a000-000000000007')->>'role',
  'customer','correcting the first claim leaves the second invitation usable');
reset role;
set local role authenticated;
select set_config('request.jwt.claims','{"sub":"00000000-0000-4000-a000-000000000001","role":"authenticated","aal":"aal2"}',true);
select is((select acceptance_in_progress from public.pending_homeowner_invites(
  array['20000000-0000-4000-a000-000000000002']::uuid[])),true,'the owner can see an active reservation');
select throws_ok($$select public.correct_unlinked_email('30000000-0000-4000-a000-000000000003',
  'original62@example.test','reserved62@example.test')$$,'55000','invite acceptance is in progress',
  'even an owner cannot move an address with acceptance in progress');
select * from finish();
rollback;
