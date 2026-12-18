-- A single status-change signal keeps customer pages fresh without publishing order rows.
create table public.order_updates(id int primary key check (id=1), refreshed_at timestamptz not null default now());
alter table public.order_updates enable row level security;
revoke all on public.order_updates from public, anon, authenticated;
grant select on public.order_updates to anon, authenticated;
insert into public.order_updates(id) values(1);
create policy status_signal on public.order_updates for select using (true);
create function store_private.signal_orders() returns trigger language plpgsql security definer set search_path='' as $$
begin
 update public.order_updates set refreshed_at=clock_timestamp() where id=1;
 return null;
end $$;
create trigger status_signal after update of status on public.orders for each statement execute function store_private.signal_orders();
alter publication supabase_realtime add table public.order_updates;
