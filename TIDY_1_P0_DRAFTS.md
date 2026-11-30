# TIDY_1 Phase 0: the AT and RC migrations, drafted and NOT applied

These are drafts for John's review. They are not applied, not parse-checked (Build discipline 14), and not in `supabase/migrations`, so nothing can apply them by accident.

At the build they become:
- `supabase/migrations/20261126000001_create_test_bed_is_one_transaction.sql` (A);
- `supabase/migrations/20261126000002_create_opportunity_issues_its_own_code.sql` (B);
- each with a rollback under `supabase/rollbacks/`, the convention 20261122000001 set.

B's rollback restores 20261122000001's function text. Here it is lifted from that file by script. At the build it is generated, and a test compares it byte for byte.

## A. create-test-bed, one transaction (AT and RC)

```sql
-- Terminus TMS: creating a Test Bed from a contact is ONE transaction, and its
-- reference code is issued inside it. TIDY_1 rulings AT and RC (John,
-- 2026-11-26).
--
-- WHAT THE ROUTE DOES TODAY (src/routes/contacts.js, POST
-- /contacts/:id/create-test-bed), five separate requests, each its own
-- transaction:
--   1. issue_reference_number          (commits: the counter moves)
--   2. insert records                  (a failure here burns the code)
--   3. insert record_revisions         (a failure leaves a bed with no revision)
--   4. insert record_contacts          (a failure leaves a bed with no link)
--   5. insert audit_log                (its error is not checked at all)
-- This function does all five in one transaction, so any failure rolls back
-- every write, including the counter.
--
-- SHAPED AS create_opportunity_from_contact (20261122000001): SECURITY
-- INVOKER, so every insert is admitted by the caller's own policies; no
-- exception block, so nothing is swallowed into a partial create; the audit
-- row goes on the bed only, never on the contact.
--
-- THE REFERENCE CODE (RC). The industry segment is DERIVED here from the
-- contact's own industry_id, never accepted. The country code is passed,
-- because the one country-to-code mapping is src/lib/country-code.js and a
-- second copy in SQL would be a second reader (Verification 20). When either
-- is absent the bed gets no code, exactly as today. issue_reference_number is
-- SECURITY DEFINER and granted to authenticated; called from here, its counter
-- write is inside this transaction and rolls back with it.
--
-- NO TEST BED DETAILS ROW. The ruling names "details"; no test_bed_details
-- table exists (every table in supabase/migrations was listed) and the route
-- writes none. Reported as P6-AT1.
--
-- Not parse-checked (Build discipline 14). No self-recording ledger row
-- (Architecture 10 as corrected); record it separately after the apply.

create or replace function public.create_test_bed_from_contact(
  p_contact_id   uuid,
  p_payload      jsonb,
  p_country_code text
)
returns jsonb
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_actor    uuid := auth.uid();
  v_contact  public.records%rowtype;
  v_industry text;
  v_ref      text;
  v_bed      public.records%rowtype;
begin
  if p_contact_id is null then
    raise exception 'create_test_bed_from_contact: p_contact_id is required' using errcode = 'PT400';
  end if;
  if p_payload is null then
    raise exception 'create_test_bed_from_contact: p_payload is required' using errcode = 'PT400';
  end if;

  select * into v_contact
    from public.records
   where id = p_contact_id
     and record_type = 'contact'
     and deleted_at is null;

  if not found then
    raise exception 'contact not found' using errcode = 'PT404';
  end if;

  -- The route refuses this with its own 422 first; restated here because the
  -- account is READ from the contact, never accepted, and a bed without one
  -- breaks Test Bed's creation rule (Milestone 3).
  if v_contact.parent_record_id is null then
    raise exception 'Contact must be linked to an Account before creating a Test Bed' using errcode = 'PT422';
  end if;

  if v_contact.industry_id is not null and p_country_code is not null and p_country_code <> '' then
    select short_code into v_industry from public.industries where id = v_contact.industry_id;
    if v_industry is not null then
      v_ref := public.issue_reference_number(p_country_code, v_industry);
    end if;
  end if;

  insert into public.records (
    record_type, status, owner_id, account_id, industry_id, reference_code
  ) values (
    'test_bed', 'Qualification', v_actor, v_contact.parent_record_id, v_contact.industry_id, v_ref
  )
  returning * into v_bed;

  insert into public.record_revisions (
    record_id, revision_number, payload, created_by
  ) values (
    v_bed.id, 1, p_payload, v_actor
  );

  -- The link, in the shape linkContact writes it (num_nonnulls(role, role_id,
  -- role_other) = 1 by the text role). Verification 46: this insert inherits
  -- record_contacts' constraints and the frozen guard.
  insert into public.record_contacts (
    record_id, contact_id, role, created_by
  ) values (
    v_bed.id, p_contact_id, 'commercial buyer', v_actor
  );

  -- ONE audit row, on the BED, with today's detail exactly.
  insert into public.audit_log (record_id, record_type, action, actor_id, detail)
  values
    (v_bed.id, 'test_bed', 'created_from_contact', v_actor,
     jsonb_build_object('contact_id', p_contact_id, 'initial_stage', 'Qualification',
                        'account_id', v_contact.parent_record_id));

  return to_jsonb(v_bed);
end;
$$;

comment on function public.create_test_bed_from_contact(uuid, jsonb, text) is
  'Creates a Test Bed from a Contact as ONE transaction: the reference code '
  '(industry derived from the Contact, country code passed from the one JS '
  'mapping), the record, its revision, its record_contacts link and one audit '
  'row on the bed. SECURITY INVOKER; writes nothing on the Contact or its '
  'Account. TIDY_1 AT and RC, 2026-11-26.';

grant execute on function public.create_test_bed_from_contact(uuid, jsonb, text) to authenticated;

notify pgrst, 'reload schema';
```

### Rollback of A

```sql
-- ROLLBACK of 20261126000001_create_test_bed_is_one_transaction.sql
--
-- Drops the function. The route must be reverted with it (the previous
-- route makes the five writes itself), or create-test-bed answers 404 from
-- PostgREST. Test Beds created through the function stay as they are: each is
-- an ordinary record, revision, link and audit row, and nothing depends on the
-- function's body.
--
-- Not parse-checked (Build discipline 14). One transaction.

begin;

drop function if exists public.create_test_bed_from_contact(uuid, jsonb, text);

notify pgrst, 'reload schema';

commit;
```

## B. create-opportunity issues its own code (RC)

```sql
-- Terminus TMS: creating an Opportunity from a contact burns no reference code
-- when it fails. TIDY_1 ruling RC (John, 2026-11-26).
--
-- WHAT THE ROUTE DOES TODAY (POST /contacts/:id/create-opportunity): it calls
-- issue_reference_number as its own request, which COMMITS the counter, and
-- then passes the code to create_opportunity_from_contact. A refusal in the
-- function (a policy, a constraint, the frozen guard) rolls back the
-- Opportunity and leaves the counter one higher: the code is burned.
--
-- THE CHANGE, and nothing else: the code is issued INSIDE the function, so it
-- rolls back with everything else. The body is otherwise 20261122000001's,
-- lifted by script for the build, not retyped.
--   - p_reference_code goes; p_country_code takes its place.
--   - The industry segment is derived from the contact's own industry_id.
--   - No exception block, as before (convert-atomicity.test.mjs pins it).
--
-- THE SIGNATURE CHANGES, so this DROPS and recreates. A parameter cannot be
-- renamed by create or replace, and keeping the old name for a new meaning
-- would be a lie in the interface. The grant is restated. THE ROUTE MUST
-- CHANGE IN LOCKSTEP: from the apply until the route ships, the old route's
-- call (p_reference_code) finds no function. Reported as P6-RC1.
--
-- Not parse-checked (Build discipline 14). No self-recording ledger row.

begin;

drop function if exists public.create_opportunity_from_contact(uuid, jsonb, text, numeric);

create function public.create_opportunity_from_contact(
  p_contact_id      uuid,
  p_payload         jsonb,
  p_country_code    text,
  p_probability_pct numeric
)
returns jsonb
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_actor    uuid := auth.uid();
  v_contact  public.records%rowtype;
  v_industry text;
  v_ref      text;
  v_opp      public.records%rowtype;
begin
  if p_contact_id is null then
    raise exception 'create_opportunity_from_contact: p_contact_id is required' using errcode = 'PT400';
  end if;
  if p_payload is null then
    raise exception 'create_opportunity_from_contact: p_payload is required' using errcode = 'PT400';
  end if;

  select * into v_contact
    from public.records
   where id = p_contact_id
     and record_type = 'contact';

  if not found then
    raise exception 'contact not found' using errcode = 'PT404';
  end if;

  -- No ownership check on the source (John's ruling 2026-11-22, unchanged).

  -- RC: the code is issued here, inside this transaction. Same conditions as
  -- the route used: an industry on the contact and a country code.
  if v_contact.industry_id is not null and p_country_code is not null and p_country_code <> '' then
    select short_code into v_industry from public.industries where id = v_contact.industry_id;
    if v_industry is not null then
      v_ref := public.issue_reference_number(p_country_code, v_industry);
    end if;
  end if;

  insert into public.records (
    record_type, status, owner_id, reference_code, account_id
  ) values (
    'opportunity', 'Qualification', v_actor, v_ref, v_contact.parent_record_id
  )
  returning * into v_opp;

  insert into public.record_revisions (
    record_id, revision_number, payload, created_by
  ) values (
    v_opp.id, 1, p_payload, v_actor
  );

  insert into public.opportunity_details (
    record_id, probability_pct
  ) values (
    v_opp.id, p_probability_pct
  );

  insert into public.record_contacts (
    record_id, contact_id, role, created_by
  ) values (
    v_opp.id, p_contact_id, 'commercial buyer', v_actor
  );

  insert into public.audit_log (record_id, record_type, action, actor_id, detail)
  values
    (v_opp.id, 'opportunity', 'created_from_contact', v_actor,
     jsonb_build_object('contact_id', p_contact_id, 'initial_stage', 'Qualification'));

  return to_jsonb(v_opp);
end;
$$;

comment on function public.create_opportunity_from_contact(uuid, jsonb, text, numeric) is
  'Creates an Opportunity from a qualified Contact as ONE transaction, issuing '
  'its reference code inside it (industry derived from the Contact, country '
  'code passed from the one JS mapping), so a failed create burns no code. Any '
  'signed-in user who can see the Contact may call it; the caller owns the new '
  'Opportunity. Writes nothing on the Contact or its Account. TIDY_1 RC, '
  '2026-11-26; the source rule of 20261122000001 unchanged.';

grant execute on function public.create_opportunity_from_contact(uuid, jsonb, text, numeric) to authenticated;

commit;

notify pgrst, 'reload schema';
```

### Rollback of B (the function text lifted from 20261122000001)

```sql
-- ROLLBACK of 20261126000002_create_opportunity_issues_its_own_code.sql
--
-- Restores create_opportunity_from_contact, its comment and its grant exactly
-- as 20261122000001_create_opportunity_from_any_visible_contact.sql left them.
-- The function text below is LIFTED from that file by script, not retyped; in
-- the build it is generated, and a test compares it byte for byte, as
-- scripts/tests/create-from-any-contact-rollback.test.mjs does today.
--
-- The route must be reverted with it (back to issuing the code itself and
-- passing p_reference_code). Opportunities created meanwhile keep their codes.
--
-- Not parse-checked (Build discipline 14). One transaction.

begin;

drop function if exists public.create_opportunity_from_contact(uuid, jsonb, text, numeric);

create function public.create_opportunity_from_contact(
  p_contact_id      uuid,
  p_payload         jsonb,
  p_reference_code  text,
  p_probability_pct numeric
)
returns jsonb
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_actor   uuid := auth.uid();
  v_contact public.records%rowtype;
  v_opp     public.records%rowtype;
begin
  if p_contact_id is null then
    raise exception 'create_opportunity_from_contact: p_contact_id is required' using errcode = 'PT400';
  end if;
  if p_payload is null then
    raise exception 'create_opportunity_from_contact: p_payload is required' using errcode = 'PT400';
  end if;

  select * into v_contact
    from public.records
   where id = p_contact_id
     and record_type = 'contact';

  if not found then
    raise exception 'contact not found' using errcode = 'PT404';
  end if;

  -- ── NO OWNERSHIP CHECK ON THE SOURCE. John's ruling 2026-11-22 ───────────
  --
  -- Any signed-in user may create an Opportunity from any contact they can
  -- see. The creator owns the new Opportunity; nothing below writes to the
  -- contact or its Account. Editing the contact stays owner-only: that is
  -- enforced by the write policies on the contact's own rows, which this
  -- function does not touch. Supersedes R5 of 20260908000003 for this path
  -- only; convert_test_bed keeps its check.

  insert into public.records (
    record_type, status, owner_id, reference_code, account_id
  ) values (
    'opportunity', 'Qualification', v_actor, p_reference_code, v_contact.parent_record_id
  )
  returning * into v_opp;

  insert into public.record_revisions (
    record_id, revision_number, payload, created_by
  ) values (
    v_opp.id, 1, p_payload, v_actor
  );

  insert into public.opportunity_details (
    record_id, probability_pct
  ) values (
    v_opp.id, p_probability_pct
  );

  -- The link, in the shape linkContact writes it. role is the text column and
  -- role_id and role_other stay null, which is what
  -- record_contacts_one_role_source requires: num_nonnulls(role, role_id,
  -- role_other) = 1. Verification 46 - this insert inherits that constraint and
  -- the frozen guard whether or not either was written for this path.
  insert into public.record_contacts (
    record_id, contact_id, role, created_by
  ) values (
    v_opp.id, p_contact_id, 'commercial buyer', v_actor
  );

  -- ONE audit row, on the NEW record. The row keyed on the contact is gone:
  -- it was a write on the contact's history, and its trigger bumped the
  -- contact's record_freshness. The contact is named in this row's detail, so
  -- the fact is still recorded, on the record the creator owns.
  insert into public.audit_log (record_id, record_type, action, actor_id, detail)
  values
    (v_opp.id, 'opportunity', 'created_from_contact', v_actor,
     jsonb_build_object('contact_id', p_contact_id, 'initial_stage', 'Qualification'));

  -- The route sends the record itself, so that is what comes back.
  return to_jsonb(v_opp);
end;
$$;

comment on function public.create_opportunity_from_contact(uuid, jsonb, text, numeric) is
  'Creates an Opportunity from a qualified Contact as ONE transaction. Any '
  'signed-in user who can see the Contact may call it; the caller owns the new '
  'Opportunity. Writes the Opportunity, its revision, its details, its '
  'record_contacts link and one audit row on the Opportunity; writes nothing '
  'on the Contact or its Account. Ruled 2026-11-22, superseding the source-owner '
  'check of 20260908000003 for this function only.';

grant execute on function public.create_opportunity_from_contact(uuid, jsonb, text, numeric) to authenticated;


commit;

notify pgrst, 'reload schema';
```

## The route changes that go with them (at the build, not now)

- **create-test-bed** keeps its own preconditions in the route:
  - the qualified contact (`loadQualifiedContact`);
  - the account requirement (422);
  - the name rules.

  Then it computes `countryToCode(contactPayload.country)` and makes **one** call:

  `rpc('create_test_bed_from_contact', { p_contact_id, p_payload, p_country_code })`

  The route's own five writes and its `industries` read go. That read is unchecked today (Verification 8).
- **create-opportunity** computes the same country code. It passes `p_country_code` in place of `p_reference_code`, and its own `issueReferenceNumber` call and `industries` read go.
- **Errors:** both send any error from the call through `sendWriteError`, as the opportunity route does today.
