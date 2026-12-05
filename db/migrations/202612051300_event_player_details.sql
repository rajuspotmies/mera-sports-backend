-- Details collected at registration when the organiser asks for them.
--   users.corporate_name, users.institution_name   asked once, editable in the profile
--   event_tshirt_sizes                             one size per player per event
-- Adds two columns and one new table; no existing row changes. Safe to run twice.

alter table public.users add column if not exists corporate_name text;
alter table public.users add column if not exists institution_name text;

create table if not exists public.event_tshirt_sizes (
    event_id   bigint not null references public.events(id) on delete cascade,
    user_id    uuid not null references public.users(id) on delete cascade,
    size       text not null,
    updated_at timestamptz not null default now(),
    primary key (event_id, user_id)
);

do $$
begin
    if exists (select 1 from pg_roles where rolname = 'merasports_api') then
        grant select, insert, update, delete on public.event_tshirt_sizes to merasports_api;
    else
        raise notice 'Role merasports_api not found — GRANT skipped. Grant manually to your PostgREST role.';
    end if;
end $$;

notify pgrst, 'reload schema';
