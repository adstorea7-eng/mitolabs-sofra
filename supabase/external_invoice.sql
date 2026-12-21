-- Additive-only update for external_sales electronic invoices.
-- Zero tables dropped, zero existing rows deleted or modified.

ALTER TABLE public.external_sales
  ADD COLUMN IF NOT EXISTS customer_name TEXT DEFAULT '',
  ADD COLUMN IF NOT EXISTS customer_phone TEXT DEFAULT '',
  ADD COLUMN IF NOT EXISTS customer_address TEXT DEFAULT '';

CREATE OR REPLACE FUNCTION public.admin_create_external_sale(
  p_sale_type TEXT,
  p_sale_date DATE,
  p_note TEXT,
  p_items JSONB,
  p_customer_name TEXT DEFAULT '',
  p_customer_phone TEXT DEFAULT '',
  p_customer_address TEXT DEFAULT ''
) RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_sale_id UUID;
  v_sale_number BIGINT;
  v_created_at TIMESTAMPTZ;
  v_item JSONB;
  v_prod RECORD;
  v_qty INT;
  v_unit_price NUMERIC(10,2);
  v_line_total NUMERIC(10,2);
  v_total_qty INT := 0;
  v_total_amt NUMERIC(10,2) := 0;
  v_low_items JSONB := '[]'::jsonb;
  v_final_items JSONB := '[]'::jsonb;
  v_date DATE := COALESCE(p_sale_date, (NOW() AT TIME ZONE 'Africa/Tripoli')::DATE);
  v_cname TEXT := COALESCE(TRIM(p_customer_name), '');
  v_cphone TEXT := COALESCE(TRIM(p_customer_phone), '');
  v_caddr TEXT := COALESCE(TRIM(p_customer_address), '');
  v_note TEXT := COALESCE(TRIM(p_note), '');
BEGIN
  IF NOT public.is_store_admin() THEN
    RAISE EXCEPTION 'غير مصرّح';
  END IF;
  IF p_sale_type NOT IN ('retail', 'wholesale') THEN
    RAISE EXCEPTION 'نوع البيع يجب أن يكون قطاعي أو جملة';
  END IF;
  IF p_items IS NULL OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'أضف منتجاً واحداً على الأقل';
  END IF;

  INSERT INTO public.external_sales (
    sale_type, sale_date, note, customer_name, customer_phone, customer_address
  )
  VALUES (p_sale_type, v_date, v_note, v_cname, v_cphone, v_caddr)
  RETURNING id, sale_number, created_at INTO v_sale_id, v_sale_number, v_created_at;

  FOR v_item IN SELECT * FROM jsonb_array_elements(p_items)
  LOOP
    v_qty := (v_item->>'quantity')::INT;
    v_unit_price := (v_item->>'unit_price')::NUMERIC(10,2);
    IF v_qty IS NULL OR v_qty <= 0 THEN
      RAISE EXCEPTION 'الكمية يجب أن تكون أكبر من صفر';
    END IF;
    IF v_unit_price IS NULL OR v_unit_price < 0 THEN
      RAISE EXCEPTION 'تحقق من السعر';
    END IF;

    SELECT * INTO v_prod FROM public.products WHERE id = (v_item->>'product_id')::UUID FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'أحد المنتجات غير موجود';
    END IF;
    IF v_prod.stock_quantity < v_qty THEN
      RAISE EXCEPTION 'الكمية المطلوبة غير متوفرة للمنتج: % (المتوفر: %)', v_prod.name, v_prod.stock_quantity;
    END IF;

    UPDATE public.products
    SET stock_quantity = stock_quantity - v_qty, updated_at = NOW()
    WHERE id = v_prod.id;

    v_line_total := v_qty * v_unit_price;
    INSERT INTO public.external_sale_items (sale_id, product_id, product_name, quantity, unit_price, line_total)
    VALUES (v_sale_id, v_prod.id, v_prod.name, v_qty, v_unit_price, v_line_total);

    v_total_qty := v_total_qty + v_qty;
    v_total_amt := v_total_amt + v_line_total;
    v_final_items := v_final_items || jsonb_build_object(
      'id', gen_random_uuid(),
      'product_id', v_prod.id,
      'product_name', v_prod.name,
      'quantity', v_qty,
      'unit_price', v_unit_price,
      'line_total', v_line_total,
      'remaining_stock', v_prod.stock_quantity - v_qty
    );

    IF (v_prod.stock_quantity - v_qty) <= COALESCE(v_prod.low_stock_threshold, 10) THEN
      v_low_items := v_low_items || jsonb_build_object(
        'name', v_prod.name,
        'stock', v_prod.stock_quantity - v_qty,
        'threshold', COALESCE(v_prod.low_stock_threshold, 10)
      );
    END IF;
  END LOOP;

  UPDATE public.external_sales
  SET total_quantity = v_total_qty, total_amount = v_total_amt
  WHERE id = v_sale_id;

  RETURN jsonb_build_object(
    'id', v_sale_id,
    'sale_number', v_sale_number,
    'sale_type', p_sale_type,
    'sale_date', v_date,
    'customer_name', v_cname,
    'customer_phone', v_cphone,
    'customer_address', v_caddr,
    'note', v_note,
    'total_quantity', v_total_qty,
    'total_amount', v_total_amt,
    'created_at', v_created_at,
    'items', v_final_items,
    'low_stock_items', v_low_items
  );
END;
$$;

-- Remove old 4-arg overload so PostgREST resolves cleanly without ambiguity
DROP FUNCTION IF EXISTS public.admin_create_external_sale(TEXT, DATE, TEXT, JSONB);

REVOKE EXECUTE ON FUNCTION
  public.admin_create_external_sale(TEXT, DATE, TEXT, JSONB, TEXT, TEXT, TEXT)
FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION
  public.admin_create_external_sale(TEXT, DATE, TEXT, JSONB, TEXT, TEXT, TEXT)
TO authenticated;
