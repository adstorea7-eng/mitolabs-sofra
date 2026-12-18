-- Apply in the same transaction as schema.sql, before the seed file.
create or replace function public.is_store_admin() returns boolean
language sql stable set search_path = '' as $$
 select coalesce(auth.jwt()->'app_metadata'->>'store_admin' = 'true', false);
$$;

-- Keep the original business policies, with additional restrictive role checks.
do $$
declare t text;
begin
 foreach t in array array['orders','members','order_items','products','store_settings'] loop
   execute format('create policy admin_only on public.%I as restrictive for all to authenticated using (public.is_store_admin()) with check (public.is_store_admin())',t);
   execute format('revoke all on public.%I from anon, authenticated',t);
   execute format('grant select, insert, update, delete on public.%I to authenticated',t);
 end loop;
end $$;
grant select on public.store_settings,public.products to anon;
grant insert (full_name,phone,card_number,card_image_url,status) on public.members to anon;
create policy visible_only on public.products as restrictive for select to anon using (is_active);
create policy valid_submission on public.members as restrictive for insert to anon with check
 (status='pending' and length(trim(full_name)) between 2 and 120 and phone ~ '^[0-9]{7,15}$' and length(trim(card_number)) between 2 and 60
 and card_image_url ~ '^[0-9a-f-]{36}\.(webp|jpg)$');

create policy storage_admin on storage.objects as restrictive for all to authenticated using (public.is_store_admin()) with check (public.is_store_admin());
create policy public_catalog on storage.objects as restrictive for select to anon using (bucket_id='product-images');
create policy card_filenames on storage.objects as restrictive for insert to anon with check (bucket_id='membership-cards' and name ~ '^[0-9a-f-]{36}\.(webp|jpg)$');
update storage.buckets set public=false,file_size_limit=1500000,allowed_mime_types=array['image/webp','image/jpeg'] where id='membership-cards';
update storage.buckets set file_size_limit=4000000,allowed_mime_types=array['image/webp','image/jpeg','image/png'] where id='product-images';

-- No public accounts. Customers use membership cards independently of Auth.
create schema if not exists store_private;
revoke all on schema store_private from public,anon,authenticated;
create function store_private.limit_accounts() returns trigger language plpgsql set search_path='' as $$
begin
 if (new.raw_app_meta_data->>'store_admin') is distinct from 'true' then
  raise exception 'تسجيل الحسابات غير متاح';
 end if;
 return new;
end $$;
create trigger only_store_admin before insert on auth.users for each row execute function store_private.limit_accounts();

-- Short-lived counters only. Do not retain phone numbers or client addresses here.
create table store_private.calls (bucket text primary key, hits int not null, expires timestamptz not null);
create function store_private.throttle(action text, max_hits integer) returns void language plpgsql set search_path='' as $$
declare k text; h int; ip text;
begin
 if public.is_store_admin() then return; end if;
 ip:=coalesce(nullif(current_setting('request.headers',true),'')::jsonb->>'cf-connecting-ip',
 split_part(nullif(current_setting('request.headers',true),'')::jsonb->>'x-forwarded-for',',',1),'local');
 k:=md5(action||ip||floor(extract(epoch from now())/60)::text);
 delete from store_private.calls where expires < now();
 insert into store_private.calls values(k,1,now()+interval '2 minutes') on conflict(bucket) do update set hits=store_private.calls.hits+1 returning hits into h;
 if h>max_hits then raise exception 'طلبات كثيرة. حاول مجددًا بعد دقيقة'; end if;
end $$;

alter function public.verify_member_lookup(text) set search_path=public,pg_temp;
alter function public.create_order_with_stock(text,text,text,text,text,jsonb) set search_path=public,pg_temp;
alter function public.update_pending_order(uuid,text,jsonb) set search_path=public,pg_temp;
alter function public.get_customer_orders(text) set search_path=public,pg_temp;
alter function public.cancel_order_restore_stock(uuid,boolean,text) set search_path=public,pg_temp;
grant execute on function public.verify_member_lookup(text),public.create_order_with_stock(text,text,text,text,text,jsonb),public.update_pending_order(uuid,text,jsonb),public.get_customer_orders(text),public.cancel_order_restore_stock(uuid,boolean,text) to anon,authenticated;
create index idx_items_order on public.order_items(order_id);
create index idx_orders_created on public.orders(created_at desc);
alter table store_settings add constraint nonnegative_delivery check (delivery_fee>=0);
alter publication supabase_realtime add table public.store_settings;

create or replace function public.store_stats() returns jsonb language sql stable security invoker set search_path=public,pg_temp as $$
 select jsonb_build_object('sales',(select coalesce(sum(total_amount),0) from orders where status='completed'),
  'orders',(select count(*) from orders where status='pending'),
  'members',(select count(*) from members where status='pending'),
  'low',(select count(*) from products where is_active and stock_quantity<=5))
$$;
create or replace function public.bulk_products(changes jsonb) returns int language plpgsql security invoker set search_path=public,pg_temp as $$
declare n int;
begin
 update products p set regular_price=c.regular_price,member_price=c.member_price,stock_quantity=c.stock_quantity,updated_at=now()
 from jsonb_to_recordset(changes) as c(id uuid, regular_price numeric, member_price numeric, stock_quantity integer, prior_stock integer, prior_regular numeric, prior_member numeric)
 where p.id=c.id and p.stock_quantity=c.prior_stock and p.regular_price=c.prior_regular and p.member_price=c.prior_member;
 get diagnostics n = row_count;
 if n<>jsonb_array_length(changes) then raise exception 'تغيّر المخزون أو السعر أثناء التعديل. أعد تحميل الجدول أولاً'; end if;
 return n;
end $$;
revoke execute on function public.store_stats(),public.bulk_products(jsonb) from public, anon;
grant execute on function public.store_stats(),public.bulk_products(jsonb),public.is_store_admin() to authenticated;
