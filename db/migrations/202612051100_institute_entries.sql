-- Coach / institute entries: an account registers the players on its list.
--   event_registrations.entered_by       the account that made the entry
--   event_registrations.entered_by_name  its name at that moment
--   institute_checkouts                  online payments by an account
-- entered_by deliberately has no foreign key: a second link from
-- event_registrations to users would make PostgREST refuse the existing
-- "users" embeds as ambiguous.
-- Only adds columns and one table. Safe to run twice.

alter table public.event_registrations
    add column if not exists entered_by uuid;
alter table public.event_registrations
    add column if not exists entered_by_name text;
create index if not exists idx_event_registrations_entered_by
    on public.event_registrations (entered_by) where entered_by is not null;

create table if not exists public.institute_checkouts (
    id            uuid primary key default gen_random_uuid(),
    account_id    uuid not null references public.users(id) on delete cascade,
    order_id      text unique,
    amount        numeric not null,
    status        text not null default 'pending',  -- pending | recording | done
    items         jsonb not null,                   -- what was priced, per tournament
    registrations jsonb,                            -- what was recorded
    payment_id    text,
    claimed_at    timestamptz,
    created_at    timestamptz not null default now()
);
create index if not exists idx_institute_checkouts_account
    on public.institute_checkouts (account_id, status, created_at desc);

do $$
begin
    if exists (select 1 from pg_roles where rolname = 'merasports_api') then
        grant select, insert, update, delete on public.institute_checkouts to merasports_api;
    else
        raise notice 'Role merasports_api not found — GRANT skipped. Grant manually to your PostgREST role.';
    end if;
end $$;

notify pgrst, 'reload schema';
