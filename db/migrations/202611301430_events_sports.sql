-- events.sports: the sports of an event that has several sports.
--   NULL            a single-sport event (every existing event)
--   [{key, sport, format, order}, ...]
-- Adds one empty column; no existing row is changed. Safe to run twice.

alter table public.events
    add column if not exists sports jsonb;

-- PostgREST caches the schema; make it see the new column straight away.
notify pgrst, 'reload schema';
