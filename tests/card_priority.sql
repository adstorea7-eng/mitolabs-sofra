-- On the server, exercise the actual RPC with copies of the tables and a fresh identity.
-- The inner exception rolls back the temporary table routing in this session.
-- No test rows or sequence numbers are written to the live tables.
create temporary table pricing_report(test_case text, customer text, unit_price numeric, member_price boolean) on commit drop;

do $tests$
declare
  member_phone text := '0000010001';
  sample_product uuid := gen_random_uuid();
  fixture record;
  buyer record;
  expected text;
  expected_price numeric;
  invoice jsonb;
  saved record;
  results jsonb := '[]';
  original_config text[];
begin
  select proconfig into original_config from pg_proc where oid='public.create_order_with_stock(text,text,text,text,text,jsonb)'::regprocedure;
  begin
    create temporary table members (like public.members including all) on commit drop;
    create temporary table products (like public.products including all) on commit drop;
    create temporary table store_settings (like public.store_settings including all) on commit drop;
    create temporary table orders (like public.orders including all) on commit drop;
    create temporary table order_items (like public.order_items including all) on commit drop;
    insert into pg_temp.members (full_name, phone, card_number, status) values
     ('test A',member_phone,'A','approved'),
     ('test B','0000010002','B','approved'),
     ('test pending','0000010003','P','pending'),
     ('test suspended','0000010004','S','suspended'),
     ('test rejected','0000010005','R','rejected');
    insert into pg_temp.products (id,name,image_url,regular_price,member_price,stock_quantity)
     values (sample_product,'test','/test',20,12,10);
    insert into pg_temp.store_settings (id,delivery_fee) values (1,3);
    -- This change is never committed. No other session sees these test tables.
    alter function public.create_order_with_stock(text,text,text,text,text,jsonb) set search_path=pg_temp,public;
    for buyer in select * from (values
     ('approved A',member_phone,'A'),('approved B','0000010002','B'),
     ('nonmember','0000010099',null),('pending','0000010003',null),
     ('suspended','0000010004',null),('rejected','0000010005',null)
    ) as b(kind,num,phone_card) loop
      for fixture in select * from (values
        ('fake','FAKE',null), ('pending','P',null),('rejected','R',null),('suspended','S',null),
        ('approved A','A','A'),('approved B padded','  B  ','B'),
        ('null',null,buyer.phone_card),('empty','',buyer.phone_card),
        ('spaces','   ',buyer.phone_card),('whitespace',E'\t\n ',buyer.phone_card)
      ) as f(kind,card,expected_card) loop
        expected:=fixture.expected_card;
        expected_price:=case when expected is null then 20 else 12 end;
        begin
          invoice:=public.create_order_with_stock('test client',buyer.num,'test address',fixture.card,'',
             jsonb_build_array(jsonb_build_object('product_id',sample_product,'quantity',2)));
          select o.*, i.unit_price, i.line_total into strict saved
          from pg_temp.orders o join pg_temp.order_items i on i.order_id=o.id
          where o.id=(invoice->>'order_id')::uuid;
          if (invoice->>'is_member_pricing')::boolean is distinct from (expected is not null)
             or (invoice->>'card_number') is distinct from expected
             or saved.is_member_pricing is distinct from (expected is not null)
             or saved.card_number is distinct from expected
             or saved.member_id is distinct from (select id from pg_temp.members where card_number=expected)
             or saved.unit_price is distinct from expected_price
             or saved.line_total is distinct from expected_price*2
             or saved.subtotal is distinct from expected_price*2
             or saved.total_amount is distinct from expected_price*2+3
             or (invoice #>> '{items,0,unit_price}')::numeric is distinct from expected_price
             or (invoice->>'total_amount')::numeric is distinct from expected_price*2+3
             or (select stock_quantity from pg_temp.products where id=sample_product) is distinct from 8 then
            raise exception 'Pricing mismatch: %, %',buyer.kind,fixture.kind;
          end if;
          results:=results || jsonb_build_object('test_case',fixture.kind,'customer',buyer.kind,
                     'unit_price',saved.unit_price,'member_price',saved.is_member_pricing);
          raise sqlstate 'ZX101';
        exception when sqlstate 'ZX101' then null;
        end;
      end loop;
    end loop;
    raise sqlstate 'ZX102';
  exception when sqlstate 'ZX102' then null;
  end;
  if original_config is distinct from (select proconfig from pg_proc where oid='public.create_order_with_stock(text,text,text,text,text,jsonb)'::regprocedure)
     or jsonb_array_length(results)<>60 then raise exception 'Test session state mismatch'; end if;
  insert into pg_temp.pricing_report select * from jsonb_to_recordset(results)
       as t(test_case text,customer text,unit_price numeric,member_price boolean);
end
$tests$;
select test_case,count(*) as passed, count(*) filter(where member_price) as discounted,
       max(unit_price) filter(where customer='approved A') as approved_phone,
       max(unit_price) filter(where customer='nonmember') as unregistered_phone
from pg_temp.pricing_report group by test_case order by test_case;
