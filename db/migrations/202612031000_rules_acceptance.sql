-- Rules and regulations: an event can require players to accept its rules.
--   events.rules_acceptance_required  false (every existing event) = nothing changes
--   rules_acceptances                 who accepted which text, and when
-- Adds one column and one new table; no existing row changes. Safe to run twice.

alter table public.events
    add column if not exists rules_acceptance_required boolean not null default false;

create table if not exists public.rules_acceptances (
    id              uuid primary key default gen_random_uuid(),
    user_id         uuid not null references public.users(id) on delete cascade,
    event_id        bigint not null references public.events(id) on delete cascade,
    -- Set when the acceptance was given for one existing entry (a replacement
    -- being accepted); empty when given while registering.
    registration_id uuid references public.event_registrations(id) on delete cascade,
    rules_text      text not null,                 -- exactly what was shown
    accepted_at     timestamptz not null default now()
);
create index if not exists idx_rules_acceptances_event
    on public.rules_acceptances (event_id, user_id, accepted_at desc);

do $$
begin
    if exists (select 1 from pg_roles where rolname = 'merasports_api') then
        grant select, insert, update, delete on public.rules_acceptances to merasports_api;
    else
        raise notice 'Role merasports_api not found — GRANT skipped. Grant manually to your PostgREST role.';
    end if;
end $$;

notify pgrst, 'reload schema';
