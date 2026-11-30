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
-- writes none. Ruled AT1 (John, 2026-11-26): the four writes that exist.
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
