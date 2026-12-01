-- registration_changes: extra columns for replacing a player inside a doubles
-- or team entry (the entry is re-pointed to a copy of the team that has the new
-- player; the saved team itself, which other entries may use, is not edited).
-- Adds nullable columns only; no existing row changes. Safe to run twice.
-- migrate:skip-if: select exists (select 1 from information_schema.columns where table_schema='public' and table_name='registration_changes' and column_name='payer_id') as ok

alter table public.registration_changes
    add column if not exists role           text,   -- 'single' | 'captain' | 'partner' | 'member'
    add column if not exists team_id_before uuid,
    add column if not exists team_id_after  uuid,
    add column if not exists payer_id       uuid;   -- who holds the entry after the change

notify pgrst, 'reload schema';
