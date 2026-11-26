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
-- THE PARAMETER IS RENAMED, so this DROPS and recreates (the argument TYPES are
-- unchanged: uuid, jsonb, text, numeric). create or replace cannot rename an
-- input parameter, and keeping p_reference_code for a country code would be a
-- lie in the interface. The grant is restated. The drop and the create are one
-- transaction under either path: the CLI wraps the file, and the SQL Editor
-- runs a pasted script as one implicit transaction. THE ROUTE MUST
-- CHANGE IN LOCKSTEP: from the apply until the route ships, the old route's
-- call (p_reference_code) finds no function. Ruled RC1 (John, 2026-11-26):
-- apply immediately before the merge, the route in the same merge, the
-- rollback rehearsed first, in a window when nobody uses the app.
--
-- Not parse-checked (Build discipline 14). No self-recording ledger row.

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

notify pgrst, 'reload schema';
