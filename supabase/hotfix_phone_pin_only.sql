-- Hotfix: Make normalized phone + PIN the EXCLUSIVE member identifier.
-- Zero real data deleted or modified. Allows duplicate or NULL/empty card_number.

-- 1. Allow optional/duplicate card_number for display only
ALTER TABLE public.members
  ALTER COLUMN card_number DROP NOT NULL;

ALTER TABLE public.members
  DROP CONSTRAINT IF EXISTS members_card_number_key;

-- 2. check_phone_pin_status: ALWAYS requires_card_for_first_pin = false
CREATE OR REPLACE FUNCTION public.check_phone_pin_status(p_phone TEXT)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_phone TEXT := public.normalize_phone(p_phone);
  v_has_pin BOOLEAN;
BEGIN
  PERFORM store_private.throttle('pin_status', 60);
  IF v_phone !~ '^[0-9]{7,15}$' THEN
    RAISE EXCEPTION 'أدخل رقم هاتف صحيحًا';
  END IF;

  SELECT EXISTS(
    SELECT 1 FROM public.customer_pins
    WHERE public.normalize_phone(phone) = v_phone
  ) INTO v_has_pin;

  RETURN jsonb_build_object(
    'has_pin', v_has_pin,
    'requires_card_for_first_pin', FALSE
  );
END;
$$;

-- 3. verify_or_set_customer_pin: strictly phone + PIN only (ignores p_card_number completely)
CREATE OR REPLACE FUNCTION public.verify_or_set_customer_pin(
  p_phone TEXT,
  p_pin TEXT,
  p_card_number TEXT DEFAULT NULL
) RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions, pg_temp
AS $$
DECLARE
  v_phone TEXT := public.normalize_phone(p_phone);
  v_pin TEXT := translate(TRIM(COALESCE(p_pin, '')), '٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹', '01234567890123456789');
  v_existing_hash TEXT;
  v_inserted INT;
BEGIN
  PERFORM store_private.throttle('pin_verify', 30);
  IF v_phone !~ '^[0-9]{7,15}$' THEN
    RAISE EXCEPTION 'أدخل رقم هاتف صحيحًا';
  END IF;
  IF v_pin !~ '^[0-9]{4,6}$' THEN
    RAISE EXCEPTION 'الرمز السري يجب أن يتكون من 4 إلى 6 أرقام فقط';
  END IF;

  SELECT pin_hash INTO v_existing_hash
  FROM public.customer_pins
  WHERE public.normalize_phone(phone) = v_phone
  LIMIT 1;

  IF v_existing_hash IS NOT NULL THEN
    IF extensions.crypt(v_pin, v_existing_hash) <> v_existing_hash THEN
      RAISE EXCEPTION 'الرمز السري غير صحيح — لا يمكن استخدام هذا الرقم بدون رمزه السري';
    END IF;
    RETURN jsonb_build_object('ok', TRUE, 'created', FALSE);
  END IF;

  INSERT INTO public.customer_pins (phone, pin_hash)
  VALUES (v_phone, extensions.crypt(v_pin, extensions.gen_salt('bf')))
  ON CONFLICT (phone) DO NOTHING;

  GET DIAGNOSTICS v_inserted = ROW_COUNT;
  IF v_inserted = 0 THEN
    SELECT pin_hash INTO v_existing_hash
    FROM public.customer_pins
    WHERE public.normalize_phone(phone) = v_phone
    LIMIT 1;
    IF v_existing_hash IS NULL OR extensions.crypt(v_pin, v_existing_hash) <> v_existing_hash THEN
      RAISE EXCEPTION 'الرمز السري غير صحيح — لا يمكن استخدام هذا الرقم بدون رمزه السري';
    END IF;
    RETURN jsonb_build_object('ok', TRUE, 'created', FALSE);
  END IF;

  RETURN jsonb_build_object('ok', TRUE, 'created', TRUE);
END;
$$;

-- 4. verify_member_lookup: PHONE ONLY (never searches by card_number; never exposes name/card without PIN)
CREATE OR REPLACE FUNCTION public.verify_member_lookup(p_identifier TEXT)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_phone TEXT := public.normalize_phone(p_identifier);
  v_m RECORD;
BEGIN
  PERFORM store_private.throttle('member', 30);
  IF v_phone !~ '^[0-9]{7,15}$' THEN
    RETURN jsonb_build_object('found', FALSE);
  END IF;

  SELECT status
  INTO v_m
  FROM public.members
  WHERE public.normalize_phone(phone) = v_phone
  ORDER BY (status = 'approved') DESC, created_at DESC NULLS LAST
  LIMIT 1;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('found', FALSE);
  END IF;

  RETURN jsonb_build_object(
    'found', TRUE,
    'status', v_m.status
  );
END;
$$;

-- 5. verify_member_with_pin: strictly phone + PIN only (NEVER matches card_number!)
CREATE OR REPLACE FUNCTION public.verify_member_with_pin(
  p_phone TEXT,
  p_pin TEXT,
  p_card_number TEXT DEFAULT NULL
) RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions, pg_temp
AS $$
DECLARE
  v_phone TEXT := public.normalize_phone(p_phone);
  v_m RECORD;
BEGIN
  PERFORM store_private.throttle('member_pin', 30);
  IF v_phone !~ '^[0-9]{7,15}$' THEN
    RAISE EXCEPTION 'أدخل رقم هاتف صحيحًا';
  END IF;

  PERFORM public.verify_or_set_customer_pin(v_phone, p_pin, NULL);

  SELECT id, full_name, phone, card_number, status
  INTO v_m
  FROM public.members
  WHERE public.normalize_phone(phone) = v_phone
  ORDER BY (status = 'approved') DESC, created_at DESC NULLS LAST
  LIMIT 1;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('found', FALSE);
  END IF;

  IF v_m.status <> 'approved' THEN
    RETURN jsonb_build_object('found', TRUE, 'status', v_m.status);
  END IF;

  RETURN jsonb_build_object(
    'found', TRUE,
    'id', v_m.id,
    'full_name', v_m.full_name,
    'phone', v_phone,
    'card_number', NULLIF(TRIM(COALESCE(v_m.card_number, '')), ''),
    'status', v_m.status
  );
END;
$$;

-- 6. create_order_with_stock: membership & monthly limit strictly by normalized phone ONLY
-- (never looks up another member by card_number!)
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
  v_member_card TEXT := NULL;
  v_delivery_fee NUMERIC(10,2) := 0;
  v_subtotal NUMERIC(10,2) := 0;
  v_order_id UUID;
  v_order_number BIGINT;
  v_item JSONB;
  v_prod RECORD;
  v_qty INT;
  v_price NUMERIC(10,2);
  v_final_items JSONB := '[]'::jsonb;
  v_phone TEXT := public.normalize_phone(p_customer_phone);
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

  -- Dynamic approved city & pickup point validation
  v_address := public.resolve_pickup_address(p_customer_address);

  -- Mandatory phone + PIN check/creation
  PERFORM public.verify_or_set_customer_pin(v_phone, p_pin, NULL);

  -- Identify approved member STRICTLY by normalized phone (never by card_number!)
  SELECT id, card_number, phone
  INTO v_member
  FROM public.members
  WHERE status = 'approved'
    AND public.normalize_phone(phone) = v_phone
  ORDER BY created_at DESC NULLS LAST
  LIMIT 1;

  IF FOUND THEN
    v_is_member := TRUE;
    v_member_id := v_member.id;
    v_member_card := NULLIF(TRIM(COALESCE(v_member.card_number, '')), '');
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

  -- Enforce pause controls per category on server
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

  -- Enforce 1 order per approved member per calendar month STRICTLY by member_id / phone
  IF v_is_member THEN
    SELECT EXISTS (
      SELECT 1
      FROM public.orders
      WHERE status NOT IN ('cancelled', 'rejected')
        AND date_trunc('month', created_at AT TIME ZONE 'Africa/Tripoli')
          = date_trunc('month', NOW() AT TIME ZONE 'Africa/Tripoli')
        AND (
          member_id = v_member.id
          OR (is_member_pricing AND public.normalize_phone(customer_phone) = v_phone)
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
    v_member_id, v_member_card, v_is_member,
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
    'card_number', v_member_card,
    'is_member_pricing', v_is_member,
    'subtotal', v_subtotal,
    'delivery_fee', v_delivery_fee,
    'total_amount', v_subtotal + v_delivery_fee,
    'items', v_final_items,
    'created_at', NOW()
  );
END;
$$;

-- 7. Ensure admin_delete_rejected_member returns deleted id and runs cleanly as SECURITY DEFINER
CREATE OR REPLACE FUNCTION public.admin_delete_rejected_member(p_member_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_m RECORD;
BEGIN
  IF NOT public.is_store_admin() THEN
    RAISE EXCEPTION 'غير مصرّح';
  END IF;

  SELECT id, status INTO v_m FROM public.members WHERE id = p_member_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'العضوية غير موجودة';
  END IF;
  IF v_m.status <> 'rejected' THEN
    RAISE EXCEPTION 'يُسمح بالحذف النهائي للعضويات المرفوضة فقط';
  END IF;

  DELETE FROM public.members WHERE id = p_member_id;
  RETURN jsonb_build_object('ok', TRUE, 'deleted_id', p_member_id);
END;
$$;

GRANT EXECUTE ON FUNCTION
  public.check_phone_pin_status(TEXT),
  public.verify_or_set_customer_pin(TEXT, TEXT, TEXT),
  public.verify_member_lookup(TEXT),
  public.verify_member_with_pin(TEXT, TEXT, TEXT),
  public.create_order_with_stock(TEXT, TEXT, TEXT, TEXT, TEXT, JSONB, TEXT)
TO anon, authenticated;

REVOKE EXECUTE ON FUNCTION
  public.admin_delete_rejected_member(UUID)
FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION
  public.admin_delete_rejected_member(UUID)
TO authenticated;
