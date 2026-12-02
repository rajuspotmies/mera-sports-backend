-- 1. events.cancellation_last_date: the last day a player may cancel an entry.
--    NULL (every existing event) = until registration for the category closes.
-- 2. registration_requests: a player's change waiting for someone's yes
--      approver 'partner' : the new partner / team member must accept
--      approver 'admin'   : a singles cancel or replacement the admin approves
-- Adds one nullable column and one new table; no existing row changes.
-- Safe to run twice.

alter table public.events
    add column if not exists cancellation_last_date date;

create table if not exists public.registration_requests (
    id                uuid primary key default gen_random_uuid(),
    kind              text not null,                     -- 'cancel' | 'replace'
    approver          text not null,                     -- 'partner' | 'admin'
    status            text not null default 'pending',   -- pending | approved | declined | withdrawn
    event_id          bigint references public.events(id) on delete cascade,
    registration_id   uuid references public.event_registrations(id) on delete cascade,
    registration_no   text,
    category_label    text,
    requested_by      uuid references public.users(id) on delete cascade,
    requested_by_name text,
    old_player_id     uuid references public.users(id) on delete cascade,
    old_player_name   text,
    old_player_code   text,
    new_player_id     uuid references public.users(id) on delete cascade,
    new_player_name   text,
    new_player_code   text,
    reason            text,
    decided_by        uuid,
    decision_note     text,
    created_at        timestamptz not null default now(),
    decided_at        timestamptz
);

-- One open request per entry.
create unique index if not exists uq_registration_requests_pending
    on public.registration_requests (registration_id) where status = 'pending';
create index if not exists idx_registration_requests_event
    on public.registration_requests (event_id, status, created_at desc);
create index if not exists idx_registration_requests_new_player
    on public.registration_requests (new_player_id, status);
create index if not exists idx_registration_requests_requester
    on public.registration_requests (requested_by, status);

notify pgrst, 'reload schema';
