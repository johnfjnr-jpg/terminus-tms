-- Terminus TMS: country_regions, the small admin-editable table that drives
-- the Country picklist and fills Region from it. TIDY_1 rulings CR, CR1, CR3
-- and D4 (John, 2026-11-26).
--
-- WHAT IT IS FOR. The Opportunity Reference tab's two Country fields (Terminus
-- Details and the customer address) become a picklist of this table's
-- countries, and choosing one fills its Region, which stays editable. A stored
-- free-text country not in the table shows as "custom: <text>" until somebody
-- chooses; NOTHING here or anywhere rewrites a stored value (D4, as CT5). The
-- view work waits for the mockup; this file is the data only.
--
-- ONE ROW PER COUNTRY, WHATEVER ITS CASE. Country has been free text, and
-- "Singapore" and "SINGAPORE" are both live. `country` is the name as it is
-- shown, and a unique index on lower(country) refuses a second spelling of
-- the same name.
--
-- THE REGION CHECK (CR3) lists the five REGION_OPTIONS of src/lib/regions.js,
-- in order. That makes this the seventh copy of the list, so
-- scripts/tests/tidy-1.test.mjs asserts the check EQUALS REGION_OPTIONS: a
-- copy that cannot drift unseen.
--
-- WHO MAY WRITE: AS term_pricing_settings (20261001000002), exactly. Select for
-- every signed-in user; insert and update for an admin (the caller's own
-- system_roles row), attributed to the caller; NO delete policy, so a mapping
-- is changed, never removed. An RLS refusal of an UPDATE returns success with
-- zero rows (Verification 8), so the admin route that edits this checks the
-- role itself and counts the rows it wrote.
--
-- THE SEED IS THE COUNTRIES IN USE, MEASURED, NOT TYPED FROM MEMORY.
-- scripts/tidy-1/countries-in-use.mjs read every country value on the latest
-- revision of every live record (131 records, 2026-11-26):
--   Singapore 38 (test beds, opportunities, contacts, an account's billing and
--     shipping), SINGAPORE 1, Singaore 1   -> one row, Singapore, APAC
--   Iceland 1                              -> Europe & UK
--   "eaf asef" 1, on a contact             -> not a country: left out
-- The two variants of Singapore are corrected spellings, and unambiguous, so
-- they add no rows. Corrected HERE ONLY: the records keep what they hold.
--
-- Idempotent (Architecture 7): if not exists on the table, the index and each
-- policy; the seed is on conflict do nothing, so a replay adds nothing and
-- never overwrites an admin's later change.
--
-- Not parse-checked (Build discipline 14). Does NOT write its own ledger row
-- (Architecture 10 as corrected); record it separately after the apply.

create table if not exists public.country_regions (
  country     text primary key check (btrim(country) <> ''),
  region      text not null check (region in ('Americas', 'Europe & UK', 'Middle East', 'APAC', 'Africa')),
  updated_at  timestamptz not null default now(),
  updated_by  uuid references auth.users(id)
);

create unique index if not exists country_regions_country_ci on public.country_regions (lower(country));

comment on table public.country_regions is
  'Country to Region, for the Opportunity Reference tab''s Country picklist and '
  'its Region auto-fill (TIDY_1 CR and D4). One row per country, case-insensitive. '
  'Admin-only writes (system_roles), as term_pricing_settings; no delete.';

alter table public.country_regions enable row level security;

do $$
begin
  if not exists (select 1 from pg_policies where schemaname = 'public'
      and tablename = 'country_regions' and policyname = 'country_regions_select') then
    create policy country_regions_select on public.country_regions
      for select to authenticated using (true);
  end if;

  if not exists (select 1 from pg_policies where schemaname = 'public'
      and tablename = 'country_regions' and policyname = 'country_regions_insert_admin') then
    create policy country_regions_insert_admin on public.country_regions
      for insert to authenticated
      with check (
        updated_by = auth.uid()
        and exists (select 1 from public.system_roles r where r.user_id = auth.uid() and r.role = 'admin')
      );
  end if;

  if not exists (select 1 from pg_policies where schemaname = 'public'
      and tablename = 'country_regions' and policyname = 'country_regions_update_admin') then
    create policy country_regions_update_admin on public.country_regions
      for update to authenticated
      using (exists (select 1 from public.system_roles r where r.user_id = auth.uid() and r.role = 'admin'))
      with check (
        updated_by = auth.uid()
        and exists (select 1 from public.system_roles r where r.user_id = auth.uid() and r.role = 'admin')
      );
  end if;
end $$;

insert into public.country_regions (country, region)
values
  ('Iceland', 'Europe & UK'),
  ('Singapore', 'APAC')
on conflict do nothing;

notify pgrst, 'reload schema';
