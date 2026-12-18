CREATE OR REPLACE FUNCTION public.create_order_with_stock(
  p_customer_name TEXT,
  p_customer_phone TEXT,
  p_customer_address TEXT,
  p_card_number TEXT,
  p_notes TEXT,
  p_items JSONB
) RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_member RECORD;
  v_is_member BOOLEAN := FALSE;
  v_member_id UUID := NULL;
  v_delivery_fee NUMERIC(10,2) := 0;
  v_subtotal NUMERIC(10,2) := 0;
  v_order_id UUID;
  v_order_number BIGINT;
  v_item JSONB;
  v_prod RECORD;
  v_qty INT;
  v_price NUMERIC(10,2);
  v_final_items JSONB := '[]'::jsonb;
BEGIN
  PERFORM store_private.throttle('create',8);
  IF coalesce(trim(p_customer_phone),'') !~ '^[0-9]{7,15}$' OR length(coalesce(trim(p_customer_name),'')) NOT BETWEEN 2 AND 120 THEN RAISE EXCEPTION 'تحقق من الاسم والهاتف'; END IF;
  IF p_items IS NULL OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'السلة فارغة';
  END IF;

  -- A supplied card is authoritative. Only a blank card allows phone lookup.
  p_card_number := NULLIF(regexp_replace(p_card_number, '^[[:space:]]+|[[:space:]]+$', '', 'g'), '');
  SELECT * INTO v_member
  FROM members
  WHERE status = 'approved'
    AND (
      card_number = p_card_number
      OR (p_card_number IS NULL AND phone = TRIM(p_customer_phone))
    )
  LIMIT 1;

  IF FOUND THEN
    v_is_member := TRUE;
    v_member_id := v_member.id;
  END IF;

  SELECT delivery_fee INTO v_delivery_fee FROM store_settings WHERE id = 1;

  INSERT INTO orders (
    customer_name, customer_phone, customer_address,
    member_id, card_number, is_member_pricing,
    delivery_fee, notes, status
  ) VALUES (
    TRIM(p_customer_name), TRIM(p_customer_phone), COALESCE(TRIM(p_customer_address), ''),
    v_member_id, v_member.card_number, v_is_member,
    COALESCE(v_delivery_fee, 0), COALESCE(p_notes, ''), 'pending'
  ) RETURNING id, order_number INTO v_order_id, v_order_number;

  FOR v_item IN SELECT * FROM jsonb_array_elements(p_items)
  LOOP
    v_qty := (v_item->>'quantity')::INT;
    IF v_qty <= 0 THEN RAISE EXCEPTION 'الكمية يجب أن تكون أكبر من صفر'; END IF;

    SELECT * INTO v_prod FROM products WHERE id = (v_item->>'product_id')::UUID AND is_active = TRUE FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'أحد المنتجات غير موجود أو غير متاح'; END IF;
    IF NOT FOUND OR NOT v_prod.is_active OR v_qty IS NULL OR v_qty <= 0 THEN RAISE EXCEPTION 'تحقق من المنتج والكمية'; END IF;
    IF v_prod.stock_quantity < v_qty THEN
      RAISE EXCEPTION 'الكمية المطلوبة غير متوفرة للمنتج: % (المتوفر: %)', v_prod.name, v_prod.stock_quantity;
    END IF;

    v_price := CASE WHEN v_is_member THEN v_prod.member_price ELSE v_prod.regular_price END;

    UPDATE products SET stock_quantity = stock_quantity - v_qty, updated_at = NOW() WHERE id = v_prod.id;

    INSERT INTO order_items (order_id, product_id, product_name, unit_price, quantity, line_total)
    VALUES (v_order_id, v_prod.id, v_prod.name, v_price, v_qty, v_price * v_qty);

    v_subtotal := v_subtotal + (v_price * v_qty);
    v_final_items := v_final_items || jsonb_build_object(
      'product_id', v_prod.id, 'product_name', v_prod.name,
      'unit_price', v_price, 'quantity', v_qty, 'line_total', v_price * v_qty
    );
  END LOOP;

  UPDATE orders SET subtotal = v_subtotal, total_amount = v_subtotal + COALESCE(v_delivery_fee, 0) WHERE id = v_order_id;

  RETURN jsonb_build_object(
    'order_id', v_order_id,
    'order_number', v_order_number,
    'customer_name', TRIM(p_customer_name),
    'customer_phone', TRIM(p_customer_phone),
    'card_number', v_member.card_number,
    'is_member_pricing', v_is_member,
    'subtotal', v_subtotal,
    'delivery_fee', COALESCE(v_delivery_fee, 0),
    'total_amount', v_subtotal + COALESCE(v_delivery_fee, 0),
    'items', v_final_items,
    'created_at', NOW()
  );
END;
$$;
