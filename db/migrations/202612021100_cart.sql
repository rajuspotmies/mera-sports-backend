-- Cart: entries a player has put aside (no place is held), and online
-- checkouts that pay several of them at once, across tournaments.
-- Adds two new tables; no existing table or row changes. Safe to run twice.

create table if not exists public.cart_items (
    id          uuid primary key default gen_random_uuid(),
    user_id     uuid not null references public.users(id) on delete cascade,
    event_id    bigint not null references public.events(id) on delete cascade,
    category_id text not null,
    team_id     uuid references public.player_teams(id) on delete cascade,
    created_at  timestamptz not null default now(),
    unique (user_id, event_id, category_id)
);

create table if not exists public.cart_checkouts (
    id            uuid primary key default gen_random_uuid(),
    user_id       uuid not null references public.users(id) on delete cascade,
    order_id      text unique,
    amount        numeric not null,
    status        text not null default 'pending',  -- pending | recording | done
    items         jsonb not null,                   -- what was priced, per tournament
    registrations jsonb,                            -- what was recorded
    payment_id    text,
    claimed_at    timestamptz,
    created_at    timestamptz not null default now()
);
create index if not exists idx_cart_checkouts_user
    on public.cart_checkouts (user_id, status, created_at desc);

notify pgrst, 'reload schema';
