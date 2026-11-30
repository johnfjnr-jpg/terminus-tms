-- ROLLBACK of 20261126000001_create_test_bed_is_one_transaction.sql
--
-- Drops the function and its ledger row. The ROUTE MUST BE REVERTED WITH IT:
-- the previous create-test-bed made its five writes itself, and the new one
-- calls this function, so without it the route answers PostgREST's
-- function-not-found. Test Beds created through the function stay as they
-- are: each is an ordinary record, revision, link and audit row, and nothing
-- depends on the function's body.
--
-- Not parse-checked (Build discipline 14). Pasted as one file into the SQL
-- Editor; one transaction.

begin;

drop function if exists public.create_test_bed_from_contact(uuid, jsonb, text);

-- ── THE LEDGER ROW ───────────────────────────────────────────────────────

delete from supabase_migrations.schema_migrations where version = '20261126000001';

notify pgrst, 'reload schema';

commit;
