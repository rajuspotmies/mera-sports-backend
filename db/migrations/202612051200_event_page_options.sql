-- Event page options: the organiser's yes/no settings for an event
-- (T-shirt required, address required, description, amenities, prize money,
-- organised by), kept together in one column.
--   events.page_options  null (every existing event) = everything off
-- Adds one column; no existing row changes. Safe to run twice.

alter table public.events
    add column if not exists page_options jsonb;

notify pgrst, 'reload schema';
