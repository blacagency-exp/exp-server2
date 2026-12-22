-- Tourism & Travel booking requests (Experience Plateau PRD v1.0, phase 1).
-- Run once in the Supabase SQL editor. Safe to re-run.
--
-- RLS is on and there are deliberately no policies: only the server (service-role key) can read or
-- write these tables. Customer details must never be reachable with the public anon key.

create table if not exists public.tourism_booking_requests (
  id                       uuid primary key default gen_random_uuid(),
  reference                text not null unique,
  status                   text not null default 'new_request'
    check (status in ('new_request','under_review','awaiting_customer_response',
                      'quotation_sent','awaiting_payment','confirmed','cancelled')),

  package_slug             text not null,
  package_title            text not null,
  package_days             integer not null check (package_days > 0),
  start_date               date not null,
  end_date                 date not null,
  adults                   integer not null check (adults >= 1),
  children                 integer not null default 0 check (children >= 0),
  travellers               integer not null check (travellers >= 1),
  rate_applied             text not null check (rate_applied in ('solo','group')),
  estimated_amount         numeric(12,0) not null,   -- NGN, package only (no hotel, no add-ons)

  full_name                text not null,
  email                    text not null,
  phone                    text not null,
  country                  text not null,

  add_ons                  text[] not null default '{}',
  accommodation_needed     boolean not null default false,
  accommodation_category   text,
  accommodation_room_type  text,
  accommodation_rooms      integer,
  accommodation_notes      text,

  special_requests         text,
  dietary_requirements     text,
  other_info               text,

  admin_notes              text,
  created_at               timestamptz not null default now(),
  updated_at               timestamptz not null default now()
);

create index if not exists tourism_booking_requests_created_idx on public.tourism_booking_requests (created_at desc);
create index if not exists tourism_booking_requests_status_idx  on public.tourism_booking_requests (status);

create table if not exists public.tourism_booking_status_history (
  id          uuid primary key default gen_random_uuid(),
  request_id  uuid not null references public.tourism_booking_requests (id) on delete cascade,
  from_status text,
  to_status   text not null,
  changed_by  text not null,       -- 'customer' or the admin's email
  note        text,
  created_at  timestamptz not null default now()
);

create index if not exists tourism_status_history_request_idx on public.tourism_booking_status_history (request_id, created_at);

alter table public.tourism_booking_requests       enable row level security;
alter table public.tourism_booking_status_history enable row level security;
