-- Institute portal: coaches, and each account's player list.
--   users.account_type   'coach' on a coach account; empty = institute head
--   users.academy_name   optional, coaches only
--   institute_players    who is on whose list. A player can be on several
--                        (a school and a coach).
--       source  'imported' = this account created the player (may edit them)
--               'invited'  = the player already existed and accepted
--       status  active | pending (invited, not answered) | declined | removed
--       import_name  the institute name written on an imported player
-- Only adds columns and one table. Safe to run twice.

alter table public.users
    add column if not exists account_type text
        check (account_type in ('institute', 'coach'));
alter table public.users
    add column if not exists academy_name text;

-- Players used to be matched to an institute by its NAME. The lists are filled
-- once from that name, in the same step that creates the table, so a second run
-- can never put back a player who was removed later.
-- A name held by more than one approved account is left out.
do $$
begin
    if to_regclass('public.institute_players') is null then
        create table public.institute_players (
            id          uuid primary key default gen_random_uuid(),
            account_id  uuid not null references public.users(id) on delete cascade,
            player_id   uuid not null references public.users(id) on delete cascade,
            source      text not null check (source in ('imported', 'invited')),
            status      text not null check (status in ('active', 'pending', 'declined', 'removed')),
            import_name text,
            created_at  timestamptz not null default now(),
            updated_at  timestamptz not null default now(),
            unique (account_id, player_id)
        );

        insert into public.institute_players (account_id, player_id, source, status, import_name)
        select a.id, p.id, 'imported', 'active', p.institute_name
          from public.users p
          join (
                select coalesce(nullif(institute_name, ''), name) as label,
                       (array_agg(id))[1] as id
                  from public.users
                 where role = 'institutehead' and verification = 'verified'
                 group by 1
                having count(*) = 1
               ) a on a.label = p.institute_name
         where p.role = 'player';
    end if;
end $$;

create index if not exists idx_institute_players_player
    on public.institute_players (player_id, status);

do $$
begin
    if exists (select 1 from pg_roles where rolname = 'merasports_api') then
        grant select, insert, update, delete on public.institute_players to merasports_api;
    else
        raise notice 'Role merasports_api not found — GRANT skipped. Grant manually to your PostgREST role.';
    end if;
end $$;

notify pgrst, 'reload schema';
