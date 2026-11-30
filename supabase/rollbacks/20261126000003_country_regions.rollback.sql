-- ROLLBACK of 20261126000003_country_regions.sql
--
-- Drops the table, with its index, policies and rows, and its ledger row.
-- NOTHING ELSE READS IT until the CR view work lands; after that, revert the
-- view first, or the Country picklist has no source. No record's stored
-- country or region is touched by the table or by dropping it: the table never
-- rewrote one (D4).
--
-- Not parse-checked (Build discipline 14). Pasted as one file into the SQL
-- Editor; one transaction.

begin;

drop table if exists public.country_regions;

-- ── THE LEDGER ROW ───────────────────────────────────────────────────────

delete from supabase_migrations.schema_migrations where version = '20261126000003';

notify pgrst, 'reload schema';

commit;
