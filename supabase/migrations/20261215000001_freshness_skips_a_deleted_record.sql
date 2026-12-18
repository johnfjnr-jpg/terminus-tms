-- Terminus TMS: the freshness trigger skips a record that no longer exists.
-- STEADY_2 item 3 (migration C), John's ruling of 2026-12-15.
--
-- ─────────────────────────────────────────────────────────────
-- THE FAULT, measured (C-1, run by John 2026-12-15: RED as expected)
-- ─────────────────────────────────────────────────────────────
--
--   ERROR 23503 on record_freshness_record_id_fkey, from
--   touch_record_freshness() line 19, fired by "delete from public.records".
--
-- touch_record_freshness (20260902000002) fires AFTER DELETE on the seven
-- satellites, document_details among them, and upserts record_freshness for
-- old.record_id. When the satellite row goes BECAUSE its record is being
-- deleted (document_details is ON DELETE CASCADE from records), the record is
-- already gone inside that statement, so the upsert's foreign key refuses it
-- and takes the whole delete down. The STEADY_1 purge hit this (exit 1) and
-- Fix A works around it by deleting document_details first; Fix A's explicit
-- deletes STAY (ruled). This fixes the schema for every other hard delete.
--
-- ─────────────────────────────────────────────────────────────
-- THE CHANGE, and it is the only change
-- ─────────────────────────────────────────────────────────────
--
-- 1. An EXISTS guard before the upsert: no record, nothing to make fresh. A
--    deleted record has no freshness to report, and its record_freshness row
--    goes with it by its own ON DELETE CASCADE.
-- 2. `volatile` written out. It is already the default for a function declared
--    without a volatility, so this states the existing behaviour rather than
--    changing it.
--
-- EVERYTHING ELSE IS THE 20260902000002 DEFINITION, byte for byte: the name,
-- `returns trigger`, `language plpgsql`, `security definer`,
-- `set search_path = public`, the derivation of v_record_id, the null return,
-- the upsert and the return value. No later migration redefined this function
-- (grep of supabase/migrations: only 20260902000001 and 20260902000002 define
-- it, the second replacing the first).
--
-- OWNER AND GRANTS: the original carries no GRANT, REVOKE or OWNER statement,
-- so it holds whatever its creating role and the schema's default privileges
-- gave it. `create or replace function` on an existing function KEEPS its owner
-- and its privileges (PostgreSQL: "the ownership and permissions of the
-- function do not change"), so nothing is restated here: restating would be a
-- change, not a restatement. The triggers are untouched; they name the
-- function, and replacing it in place is what keeps them pointing at it.
--
-- WHY A GUARD AND NOT A DEFERRED CONSTRAINT: making the foreign key deferrable
-- would let a freshness row for a vanished record survive to commit and then
-- fail there, which moves the error rather than removing it. The guard is a
-- construct that cannot carry the error (CLAUDE.md build discipline 14(a)).
--
-- Idempotent: `create or replace` replays to the same definition.
--
-- NOT PARSE-CHECKED: this session reaches Postgres only through PostgREST
-- (build discipline 14). C-2, the rehearsal of this file, waits for John's
-- advisor to review the diff in the STEADY_2 report.
--
-- NO LEDGER ROW IN THIS FILE (Architecture 10, as corrected 2026-09-08): if
-- applied through the dashboard, record it afterwards as a separate statement:
--   insert into supabase_migrations.schema_migrations (version)
--   values ('20261215000001') on conflict (version) do nothing;

create or replace function public.touch_record_freshness()
returns trigger
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  v_record_id uuid;
begin
  -- Architecture 12: the function DERIVES what it acts on, from the row that
  -- fired it, never from an argument.
  if tg_op = 'DELETE' then
    v_record_id := old.record_id;
  elsif tg_table_name = 'records' then
    v_record_id := new.id;
  else
    v_record_id := new.record_id;
  end if;

  if v_record_id is null then
    return coalesce(new, old);
  end if;

  -- STEADY_2 item 3: a satellite deleted BECAUSE its record is being deleted
  -- fires this after the record is gone; there is nothing to make fresh, and
  -- the upsert below would violate record_freshness_record_id_fkey.
  if not exists (select 1 from public.records where id = v_record_id) then
    return coalesce(new, old);
  end if;

  insert into public.record_freshness (record_id, freshness_at)
  values (v_record_id, now())
  on conflict (record_id) do update set freshness_at = now();

  return coalesce(new, old);
end;
$$;
