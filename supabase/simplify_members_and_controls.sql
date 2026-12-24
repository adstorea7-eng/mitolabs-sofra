-- Upgrade: Separate order pause vs. membership registration pause + simplify member login/orders (no PIN required)
-- 100% additive & non-destructive: preserves all existing members, orders, inventory, pickup points, and customer_pins table.

-- 1. Independent toggle for pausing/opening new membership registrations
ALTER TABLE public.store_settings
  ADD COLUMN IF NOT EXISTS pause_member_registration BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS pause_registration_message TEXT NOT NULL DEFAULT 'نعتذر، تم إيقاف استقبال طلبات تسجيل العضويات الجديدة حالياً. يُرجى المحاولة لاحقاً.';

-- 2. Update verify_member_lookup: strictly phone-based (never card_number), returns profile for approved members
-- so unified 1-button "تسجيل / دخول العضوية" logs in approved members immediately without a PIN.
CREATE OR REPLACE FUNCTION public.verify_member_lookup(p_identifier text)
RETURNS jsonb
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

  SELECT id, full_name, phone, card_number, status
  INTO v_m
  FROM public.members
  WHERE public.normalize_phone(phone) = v_phone
  ORDER BY
    (status = 'approved') DESC,
    (status = 'pending') DESC,
    created_at DESC NULLS LAST
  LIMIT 1;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('found', FALSE);
  END IF;

  IF v_m.status = 'approved' THEN
    RETURN jsonb_build_object(
      'found', TRUE,
      'id', v_m.id,
      'full_name', v_m.full_name,
      'phone', v_phone,
      'card_number', NULLIF(TRIM(COALESCE(v_m.card_number, '')), ''),
      'status', 'approved'
    );
  END IF;

  RETURN jsonb_build_object(
    'found', TRUE,
    'status', v_m.status
  );
END;
$$;

REVOKE ALL ON FUNCTION public.verify_member_lookup(TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.verify_member_lookup(TEXT) TO anon, authenticated;

-- 3. Update submit_membership_request: enforce independent pause_member_registration on server
CREATE OR REPLACE FUNCTION public.submit_membership_request(
  p_full_name TEXT,
  p_phone TEXT,
  p_card_number TEXT,
  p_card_image_url TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_name TEXT := TRIM(COALESCE(p_full_name, ''));
  v_phone TEXT := public.normalize_phone(p_phone);
  v_card TEXT := NULLIF(
    TRIM(
      translate(
        COALESCE(p_card_number, ''),
        '٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹',
        '01234567890123456789'
      )
    ),
    ''
  );
  v_img TEXT := TRIM(COALESCE(p_card_image_url, ''));
  v_reg_paused BOOLEAN := FALSE;
  v_reg_msg TEXT;
  v_m RECORD;
  v_id UUID;
BEGIN
  PERFORM store_private.throttle('join', 10);

  SELECT COALESCE(pause_member_registration, FALSE),
         COALESCE(
           NULLIF(TRIM(pause_registration_message), ''),
           'نعتذر، تم إيقاف استقبال طلبات تسجيل العضويات الجديدة حالياً. يُرجى المحاولة لاحقاً.'
         )
  INTO v_reg_paused, v_reg_msg
  FROM public.store_settings
  WHERE id = 1;

  IF v_reg_paused THEN
    RAISE EXCEPTION '%', v_reg_msg;
  END IF;

  IF length(v_name) < 2 OR length(v_name) > 120 THEN
    RAISE EXCEPTION 'تحقق من الاسم الكامل (حرفان على الأقل)';
  END IF;

  IF v_phone !~ '^[0-9]{7,15}$' THEN
    RAISE EXCEPTION 'أدخل رقم هاتف صحيحًا';
  END IF;

  IF v_card IS NOT NULL AND length(v_card) > 60 THEN
    RAISE EXCEPTION 'رقم عضوية شركة الروافد طويل جدًا';
  END IF;

  IF v_img !~ '^[0-9a-f-]{36}\.(webp|jpg)$' THEN
    RAISE EXCEPTION 'صورة بطاقة الحساسية غير صالحة — يرجى إعادة اختيار الصورة';
  END IF;

  -- Check existing member strictly by normalized phone
  SELECT id, status
  INTO v_m
  FROM public.members
  WHERE public.normalize_phone(phone) = v_phone
  ORDER BY
    (status = 'approved') DESC,
    (status = 'pending') DESC,
    created_at DESC NULLS LAST
  LIMIT 1
  FOR UPDATE;

  IF FOUND THEN
    IF v_m.status = 'approved' THEN
      RAISE EXCEPTION 'هذا الرقم موثّق بالفعل — يمكنك الدخول مباشرة';
    ELSIF v_m.status = 'pending' THEN
      RAISE EXCEPTION 'لديك طلب توثيق قيد المراجعة حالياً';
    ELSIF v_m.status IN ('rejected', 'suspended') THEN
      UPDATE public.members
      SET
        full_name = v_name,
        phone = v_phone,
        card_number = v_card,
        card_image_url = v_img,
        status = 'pending',
        notes = '',
        created_at = NOW(),
        reviewed_at = NULL
      WHERE id = v_m.id
      RETURNING id INTO v_id;

      RETURN jsonb_build_object(
        'ok', TRUE,
        'resubmitted', TRUE,
        'id', v_id
      );
    END IF;
  END IF;

  BEGIN
    INSERT INTO public.members (
      full_name,
      phone,
      card_number,
      card_image_url,
      status,
      notes,
      created_at,
      reviewed_at
    )
    VALUES (
      v_name,
      v_phone,
      v_card,
      v_img,
      'pending',
      '',
      NOW(),
      NULL
    )
    RETURNING id INTO v_id;
  EXCEPTION
    WHEN unique_violation THEN
      RAISE EXCEPTION 'لديك طلب توثيق قيد المراجعة حالياً';
  END;

  RETURN jsonb_build_object(
    'ok', TRUE,
    'resubmitted', FALSE,
    'id', v_id
  );
END;
$$;

REVOKE ALL ON FUNCTION public.submit_membership_request(TEXT, TEXT, TEXT, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.submit_membership_request(TEXT, TEXT, TEXT, TEXT) TO anon, authenticated;

-- 4. Update create_order_with_stock: remove PIN barrier (keeps p_pin param optional for backwards compatibility),
-- preserves dynamic active-city validation, phone-only member pricing, separate order pause checks, and 1-order/month limit.
CREATE OR REPLACE FUNCTION public.create_order_with_stock(
  p_customer_name text,
  p_customer_phone text,
  p_customer_address text,
  p_card_number text,
  p_notes text,
  p_items jsonb,
  p_pin text DEFAULT NULL::text
)
RETURNS jsonb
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

  -- Dynamic approved & active city / pickup point validation
  v_address := public.resolve_pickup_address(p_customer_address);

  -- Identify approved member STRICTLY by normalized phone (never by card_number)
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

  -- Fetch store settings (delivery fee + order pause controls)
  SELECT delivery_fee,
         pause_regular_orders,
         pause_member_orders,
         pause_regular_message,
         pause_member_message,
         pause_duration_text
  INTO v_settings
  FROM public.store_settings
  WHERE id = 1;

  -- Enforce order pause controls per category on server (independent of membership registration)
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

-- 5. Update get_customer_orders: phone-only (no PIN required)
CREATE OR REPLACE FUNCTION public.get_customer_orders(
  p_phone text,
  p_pin text DEFAULT NULL::text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_phone TEXT := public.normalize_phone(p_phone);
BEGIN
  PERFORM store_private.throttle('orders', 24);
  IF v_phone !~ '^[0-9]{7,15}$' THEN
    RAISE EXCEPTION 'أدخل رقم هاتف صحيحًا';
  END IF;

  RETURN COALESCE((
    SELECT jsonb_agg(
      jsonb_build_object(
        'id', o.id,
        'order_number', o.order_number,
        'customer_name', o.customer_name,
        'customer_phone', o.customer_phone,
        'customer_address', o.customer_address,
        'card_number', o.card_number,
        'is_member_pricing', o.is_member_pricing,
        'subtotal', o.subtotal,
        'delivery_fee', o.delivery_fee,
        'total_amount', o.total_amount,
        'status', o.status,
        'notes', o.notes,
        'created_at', o.created_at,
        'items', COALESCE((
          SELECT jsonb_agg(jsonb_build_object(
            'id', oi.id,
            'product_id', oi.product_id,
            'product_name', oi.product_name,
            'unit_price', oi.unit_price,
            'quantity', oi.quantity,
            'line_total', oi.line_total
          ))
          FROM public.order_items oi WHERE oi.order_id = o.id
        ), '[]'::jsonb)
      ) ORDER BY o.created_at DESC
    )
    FROM public.orders o
    WHERE public.normalize_phone(o.customer_phone) = v_phone
  ), '[]'::jsonb);
END;
$$;

-- 6. Update cancel_order_restore_stock: phone-only for pending customer cancellations (no PIN required)
CREATE OR REPLACE FUNCTION public.cancel_order_restore_stock(
  p_order_id uuid,
  p_by_customer boolean DEFAULT true,
  p_customer_phone text DEFAULT NULL::text,
  p_pin text DEFAULT NULL::text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_order RECORD;
  v_item RECORD;
  v_phone TEXT := public.normalize_phone(p_customer_phone);
BEGIN
  IF p_by_customer THEN
    PERFORM store_private.throttle('cancel', 12);
    IF v_phone !~ '^[0-9]{7,15}$' THEN
      RAISE EXCEPTION 'أدخل رقم هاتف صحيحًا';
    END IF;
    SELECT * INTO v_order
    FROM public.orders
    WHERE id = p_order_id
      AND public.normalize_phone(customer_phone) = v_phone
    FOR UPDATE;
  ELSE
    IF NOT public.is_store_admin() THEN
      RAISE EXCEPTION 'غير مصرّح';
    END IF;
    SELECT * INTO v_order FROM public.orders WHERE id = p_order_id FOR UPDATE;
  END IF;

  IF NOT FOUND THEN RAISE EXCEPTION 'الطلب غير موجود'; END IF;
  IF v_order.status = 'cancelled' THEN RETURN jsonb_build_object('ok', TRUE, 'already_cancelled', TRUE); END IF;
  IF p_by_customer AND v_order.status <> 'pending' THEN
    RAISE EXCEPTION 'لا يمكن إلغاء الطلب بعد تأكيده أو تجهيزه';
  END IF;

  FOR v_item IN SELECT product_id, quantity FROM public.order_items WHERE order_id = v_order.id
  LOOP
    UPDATE public.products SET stock_quantity = stock_quantity + v_item.quantity, updated_at = NOW() WHERE id = v_item.product_id;
  END LOOP;

  UPDATE public.orders SET status = 'cancelled', updated_at = NOW() WHERE id = v_order.id;
  RETURN jsonb_build_object('ok', TRUE);
END;
$$;

-- 7. Update update_pending_order: phone-only for pending customer edits (no PIN required)
CREATE OR REPLACE FUNCTION public.update_pending_order(
  p_order_id uuid,
  p_customer_phone text,
  p_items jsonb,
  p_pin text DEFAULT NULL::text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_order RECORD;
  v_old RECORD;
  v_item JSONB;
  v_prod RECORD;
  v_qty INT;
  v_price NUMERIC(10,2);
  v_subtotal NUMERIC(10,2) := 0;
  v_phone TEXT := public.normalize_phone(p_customer_phone);
BEGIN
  PERFORM store_private.throttle('update', 12);
  IF v_phone !~ '^[0-9]{7,15}$' THEN
    RAISE EXCEPTION 'أدخل رقم هاتف صحيحًا';
  END IF;

  SELECT * INTO v_order FROM public.orders
  WHERE id = p_order_id
    AND public.normalize_phone(customer_phone) = v_phone
  FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'الطلب غير موجود'; END IF;
  IF v_order.status <> 'pending' THEN RAISE EXCEPTION 'لا يمكن تعديل الطلب بعد تأكيده أو تجهيزه'; END IF;
  IF p_items IS NULL OR jsonb_array_length(p_items) = 0 THEN RAISE EXCEPTION 'السلة فارغة'; END IF;

  FOR v_old IN SELECT product_id, quantity FROM public.order_items WHERE order_id = v_order.id
  LOOP
    UPDATE public.products SET stock_quantity = stock_quantity + v_old.quantity, updated_at = NOW() WHERE id = v_old.product_id;
  END LOOP;
  DELETE FROM public.order_items WHERE order_id = v_order.id;

  FOR v_item IN SELECT * FROM jsonb_array_elements(p_items)
  LOOP
    v_qty := (v_item->>'quantity')::INT;
    IF v_qty IS NULL OR v_qty <= 0 THEN RAISE EXCEPTION 'الكمية يجب أن تكون أكبر من صفر'; END IF;
    SELECT * INTO v_prod FROM public.products WHERE id = (v_item->>'product_id')::UUID AND is_active = TRUE FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'أحد المنتجات غير موجود أو غير متاح'; END IF;
    IF v_prod.stock_quantity < v_qty THEN
      RAISE EXCEPTION 'الكمية المطلوبة غير متوفرة للمنتج: % (المتوفر: %)', v_prod.name, v_prod.stock_quantity;
    END IF;
    v_price := CASE WHEN v_order.is_member_pricing THEN v_prod.member_price ELSE v_prod.regular_price END;
    UPDATE public.products SET stock_quantity = stock_quantity - v_qty, updated_at = NOW() WHERE id = v_prod.id;
    INSERT INTO public.order_items (order_id, product_id, product_name, unit_price, quantity, line_total)
    VALUES (v_order.id, v_prod.id, v_prod.name, v_price, v_qty, v_price * v_qty);
    v_subtotal := v_subtotal + (v_price * v_qty);
  END LOOP;

  UPDATE public.orders
  SET subtotal = v_subtotal, total_amount = v_subtotal + COALESCE(v_order.delivery_fee, 0), updated_at = NOW()
  WHERE id = v_order.id;

  RETURN jsonb_build_object('ok', TRUE, 'subtotal', v_subtotal, 'total_amount', v_subtotal + COALESCE(v_order.delivery_fee, 0));
END;
$$;
