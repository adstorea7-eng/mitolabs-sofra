-- Enforce approved Libyan cities & pickup hubs inside create_order_with_stock.
-- Zero existing orders or data are modified or deleted.

CREATE OR REPLACE FUNCTION public.resolve_pickup_address(p_raw_address TEXT)
RETURNS TEXT
LANGUAGE plpgsql
IMMUTABLE
SET search_path = public, pg_temp
AS $$
DECLARE
  v_raw TEXT := TRIM(COALESCE(p_raw_address, ''));
  v_city TEXT;
  v_rest TEXT;
  v_hub TEXT;
  v_prefix TEXT;
  v_hub_prefix TEXT;
BEGIN
  IF v_raw = '' THEN
    RAISE EXCEPTION 'يرجى اختيار المدينة / نقطة الاستلام من القائمة المعتمدة';
  END IF;

  -- Extract city before first " — " separator (if any)
  v_city := TRIM(split_part(v_raw, ' — ', 1));
  v_rest := TRIM(substring(v_raw FROM length(split_part(v_raw, ' — ', 1)) + 1));
  IF v_rest LIKE '— %' THEN
    v_rest := TRIM(substring(v_rest FROM 3));
  END IF;

  -- Canonical 7 pickup hubs & 20 approved cities
  v_hub := CASE v_city
    WHEN 'طرابلس' THEN 'طرابلس'
    WHEN 'صبراتة' THEN 'صبراتة'
    WHEN 'الزاوية' THEN 'صبراتة'
    WHEN 'مصراتة' THEN 'مصراتة'
    WHEN 'زليتن' THEN 'مصراتة'
    WHEN 'الخمس' THEN 'مصراتة'
    WHEN 'سرت' THEN 'مصراتة'
    WHEN 'بنغازي' THEN 'بنغازي'
    WHEN 'اجدابيا' THEN 'بنغازي'
    WHEN 'درنة' THEN 'بنغازي'
    WHEN 'البيضاء' THEN 'بنغازي'
    WHEN 'طبرق' THEN 'بنغازي'
    WHEN 'الكفرة' THEN 'بنغازي'
    WHEN 'سبها' THEN 'سبها'
    WHEN 'اوباري' THEN 'سبها'
    WHEN 'ترهونة' THEN 'ترهونة'
    WHEN 'بني وليد' THEN 'ترهونة'
    WHEN 'غريان - الجبل الغربي' THEN 'غريان - الجبل الغربي'
    WHEN 'جالو' THEN 'غريان - الجبل الغربي'
    WHEN 'الزنتان' THEN 'غريان - الجبل الغربي'
    ELSE NULL
  END;

  IF v_hub IS NULL THEN
    RAISE EXCEPTION 'يرجى اختيار المدينة / نقطة الاستلام من القائمة المعتمدة';
  END IF;

  IF v_city = v_hub THEN
    v_prefix := v_city;
  ELSE
    v_prefix := v_city || ' — نقطة استلام: ' || v_hub;
  END IF;

  -- Avoid duplicating "نقطة استلام: <hub>" if client already formatted it
  v_hub_prefix := 'نقطة استلام: ' || v_hub;
  IF v_rest = v_hub_prefix THEN
    v_rest := '';
  ELSIF v_rest LIKE v_hub_prefix || ' — %' THEN
    v_rest := TRIM(substring(v_rest FROM length(v_hub_prefix) + 4));
  END IF;

  IF v_rest <> '' THEN
    RETURN v_prefix || ' — ' || v_rest;
  END IF;
  RETURN v_prefix;
END;
$$;

CREATE OR REPLACE FUNCTION public.create_order_with_stock(
  p_customer_name TEXT,
  p_customer_phone TEXT,
  p_customer_address TEXT,
  p_card_number TEXT,
  p_notes TEXT,
  p_items JSONB,
  p_pin TEXT DEFAULT NULL
) RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions, pg_temp
AS $$
DECLARE
  v_member RECORD;
  v_settings RECORD;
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
  v_phone TEXT := TRIM(COALESCE(p_customer_phone, ''));
  v_address TEXT;
  v_pause_msg TEXT;
  v_has_monthly BOOLEAN := FALSE;
BEGIN
  PERFORM store_private.throttle('create', 8);
  IF v_phone !~ '^[0-9]{7,15}$' OR length(coalesce(trim(p_customer_name), '')) NOT BETWEEN 2 AND 120 THEN
    RAISE EXCEPTION 'تحقق من الاسم والهاتف';
  END IF;
  IF p_items IS NULL OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'السلة فارغة';
  END IF;

  -- Mandatory server-side validation against approved cities & pickup points
  v_address := public.resolve_pickup_address(p_customer_address);

  -- Mandatory server-side PIN check/creation before accepting any order
  PERFORM public.verify_or_set_customer_pin(v_phone, p_pin, p_card_number);

  -- A supplied card is authoritative. Only a blank card allows phone lookup.
  p_card_number := NULLIF(regexp_replace(p_card_number, '^[[:space:]]+|[[:space:]]+$', '', 'g'), '');
  SELECT * INTO v_member
  FROM public.members
  WHERE status = 'approved'
    AND (
      card_number = p_card_number
      OR (p_card_number IS NULL AND phone = v_phone)
    )
  LIMIT 1;

  IF FOUND THEN
    v_is_member := TRUE;
    v_member_id := v_member.id;
  END IF;

  -- Fetch store settings (delivery fee + pause controls)
  SELECT delivery_fee,
         pause_regular_orders,
         pause_member_orders,
         pause_regular_message,
         pause_member_message,
         pause_duration_text
  INTO v_settings
  FROM public.store_settings
  WHERE id = 1;

  -- Enforce store pause per customer category on the server
  IF v_is_member AND COALESCE(v_settings.pause_member_orders, FALSE) THEN
    v_pause_msg := COALESCE(
      NULLIF(TRIM(v_settings.pause_member_message), ''),
      'نعتذر، تم إيقاف استقبال طلبات الأعضاء حالياً.'
    );
    IF NULLIF(TRIM(COALESCE(v_settings.pause_duration_text, '')), '') IS NOT NULL THEN
      v_pause_msg := v_pause_msg || ' — المدة: ' || TRIM(v_settings.pause_duration_text);
    END IF;
    RAISE EXCEPTION '%', v_pause_msg;
  END IF;

  IF NOT v_is_member AND COALESCE(v_settings.pause_regular_orders, FALSE) THEN
    v_pause_msg := COALESCE(
      NULLIF(TRIM(v_settings.pause_regular_message), ''),
      'نعتذر، تم إيقاف استقبال الطلبات حالياً.'
    );
    IF NULLIF(TRIM(COALESCE(v_settings.pause_duration_text, '')), '') IS NOT NULL THEN
      v_pause_msg := v_pause_msg || ' — المدة: ' || TRIM(v_settings.pause_duration_text);
    END IF;
    RAISE EXCEPTION '%', v_pause_msg;
  END IF;

  -- Enforce 1 order per approved member per calendar month (Africa/Tripoli)
  IF v_is_member THEN
    SELECT EXISTS (
      SELECT 1
      FROM public.orders
      WHERE status NOT IN ('cancelled', 'rejected')
        AND date_trunc('month', created_at AT TIME ZONE 'Africa/Tripoli')
          = date_trunc('month', NOW() AT TIME ZONE 'Africa/Tripoli')
        AND (
          member_id = v_member.id
          OR (v_member.card_number IS NOT NULL AND card_number = v_member.card_number)
          OR (is_member_pricing AND customer_phone = v_member.phone)
        )
    ) INTO v_has_monthly;

    IF v_has_monthly THEN
      RAISE EXCEPTION 'عذراً، لقد استعملت حقك في الطلب لهذا الشهر بالفعل. يمكنك الطلب مجدداً في الشهر القادم';
    END IF;
  END IF;

  v_delivery_fee := COALESCE(v_settings.delivery_fee, 0);

  INSERT INTO public.orders (
    customer_name, customer_phone, customer_address,
    member_id, card_number, is_member_pricing,
    delivery_fee, notes, status
  ) VALUES (
    TRIM(p_customer_name), v_phone, v_address,
    v_member_id, v_member.card_number, v_is_member,
    v_delivery_fee, COALESCE(p_notes, ''), 'pending'
  ) RETURNING id, order_number INTO v_order_id, v_order_number;

  FOR v_item IN SELECT * FROM jsonb_array_elements(p_items)
  LOOP
    v_qty := (v_item->>'quantity')::INT;
    IF v_qty IS NULL OR v_qty <= 0 THEN RAISE EXCEPTION 'الكمية يجب أن تكون أكبر من صفر'; END IF;

    SELECT * INTO v_prod FROM public.products WHERE id = (v_item->>'product_id')::UUID AND is_active = TRUE FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'أحد المنتجات غير موجود أو غير متاح'; END IF;
    IF v_prod.stock_quantity < v_qty THEN
      RAISE EXCEPTION 'الكمية المطلوبة غير متوفرة للمنتج: % (المتوفر: %)', v_prod.name, v_prod.stock_quantity;
    END IF;

    v_price := CASE WHEN v_is_member THEN v_prod.member_price ELSE v_prod.regular_price END;

    UPDATE public.products SET stock_quantity = stock_quantity - v_qty, updated_at = NOW() WHERE id = v_prod.id;

    INSERT INTO public.order_items (order_id, product_id, product_name, unit_price, quantity, line_total)
    VALUES (v_order_id, v_prod.id, v_prod.name, v_price, v_qty, v_price * v_qty);

    v_subtotal := v_subtotal + (v_price * v_qty);
    v_final_items := v_final_items || jsonb_build_object(
      'product_id', v_prod.id, 'product_name', v_prod.name,
      'unit_price', v_price, 'quantity', v_qty, 'line_total', v_price * v_qty
    );
  END LOOP;

  UPDATE public.orders SET subtotal = v_subtotal, total_amount = v_subtotal + v_delivery_fee WHERE id = v_order_id;

  RETURN jsonb_build_object(
    'order_id', v_order_id,
    'order_number', v_order_number,
    'customer_name', TRIM(p_customer_name),
    'customer_phone', v_phone,
    'customer_address', v_address,
    'card_number', v_member.card_number,
    'is_member_pricing', v_is_member,
    'subtotal', v_subtotal,
    'delivery_fee', v_delivery_fee,
    'total_amount', v_subtotal + v_delivery_fee,
    'items', v_final_items,
    'created_at', NOW()
  );
END;
$$;

GRANT EXECUTE ON FUNCTION
  public.resolve_pickup_address(TEXT),
  public.create_order_with_stock(TEXT, TEXT, TEXT, TEXT, TEXT, JSONB, TEXT)
TO anon, authenticated;
