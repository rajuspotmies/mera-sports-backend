-- registration_changes: history of changes an admin makes to an existing
-- registration. First use: "replace player" (kind = 'replace_player'), where
-- one player takes over another player's entry before registration closes.
-- Adds one new table; no existing row or table is changed. Safe to run twice.
-- migrate:skip-if: select to_regclass('public.registration_changes') is not null as ok

create table if not exists public.registration_changes (
    id                uuid primary key default gen_random_uuid(),
    kind              text not null default 'replace_player',
    event_id          bigint references public.events(id) on delete cascade,
    registration_id   uuid references public.event_registrations(id) on delete set null,
    registration_no   text,
    category_id       text,
    category_label    text,
    from_player_id    uuid references public.users(id) on delete set null,
    from_player_name  text,
    from_player_code  text,
    to_player_id      uuid references public.users(id) on delete set null,
    to_player_name    text,
    to_player_code    text,
    reason            text,
    changed_by        uuid,
    changed_by_name   text,
    created_at        timestamptz not null default now()
);

create index if not exists idx_registration_changes_registration
    on public.registration_changes (registration_id);
create index if not exists idx_registration_changes_reg_no
    on public.registration_changes (registration_no);
create index if not exists idx_registration_changes_event
    on public.registration_changes (event_id, created_at desc);

-- PostgREST caches the schema; make it see the new table straight away.
notify pgrst, 'reload schema';
