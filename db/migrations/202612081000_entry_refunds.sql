-- Coaches and institutes ask to cancel an entry; the admin approves; the fee
-- minus a deduction is refunded.
--   events.institute_cancel_enabled   off for every existing event
--   events.cancel_deduction_percent   kept back from the fee, 0 to 100
--   entry_refunds                     the request and what happened to the money
-- The last day to cancel is the existing events.cancellation_last_date.
-- entry_refunds is a money record, so it has no foreign keys: deleting an entry
-- or an account must not delete it.
-- Only adds columns and one table; no existing row changes. Safe to run twice.

alter table public.events
    add column if not exists institute_cancel_enabled boolean not null default false;
alter table public.events
    add column if not exists cancel_deduction_percent numeric not null default 0
        check (cancel_deduction_percent >= 0 and cancel_deduction_percent <= 100);

create table if not exists public.entry_refunds (
    id                  uuid primary key default gen_random_uuid(),
    -- requested | declined | withdrawn, then for an approved one:
    -- processing (sent to Razorpay) | due (to be paid) | refunded | no_refund
    status              text not null default 'requested',
    method              text not null,                  -- 'online' | 'qr' | 'none'
    event_id            bigint not null,
    registration_id     uuid not null,
    registration_no     text,
    category_label      text,
    player_name         text,
    account_id          uuid not null,
    account_name        text,
    reason              text,
    paid_amount         numeric not null,
    deduction_percent   numeric not null,
    refund_amount       numeric not null,
    razorpay_payment_id text,
    razorpay_refund_id  text,
    refund_reference    text,                           -- of a refund paid by hand
    failure_reason      text,
    decided_by          uuid,
    decision_note       text,
    created_at          timestamptz not null default now(),
    decided_at          timestamptz,
    claimed_at          timestamptz,
    refunded_at         timestamptz
);

-- One live request per entry; a declined or withdrawn one allows another.
create unique index if not exists uq_entry_refunds_live
    on public.entry_refunds (registration_id) where status not in ('declined', 'withdrawn');
create index if not exists idx_entry_refunds_account
    on public.entry_refunds (account_id, created_at desc);
create index if not exists idx_entry_refunds_event
    on public.entry_refunds (event_id, status, created_at desc);

do $$
begin
    if exists (select 1 from pg_roles where rolname = 'merasports_api') then
        grant select, insert, update, delete on public.entry_refunds to merasports_api;
    else
        raise notice 'Role merasports_api not found — GRANT skipped. Grant manually to your PostgREST role.';
    end if;
end $$;

notify pgrst, 'reload schema';
