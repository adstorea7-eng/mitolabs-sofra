-- Additive, non-destructive migration:
-- 1) Customer PIN protection (pgcrypto bcrypt hashes, never plaintext)
-- 2) Product low_stock_threshold + sold totals + Admin PIN reset
-- Zero tables dropped, zero data deleted or reset.

CREATE EXTENSION IF NOT EXISTS "pgcrypto" WITH SCHEMA extensions;

-- 1. Low stock threshold on products (additive)
ALTER TABLE public.products
  ADD COLUMN IF NOT EXISTS low_stock_threshold INT NOT NULL DEFAULT 10;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'products_low_stock_threshold_nonneg'
      AND conrelid = 'public.products'::regclass
  ) THEN
    ALTER TABLE public.products
      ADD CONSTRAINT products_low_stock_threshold_nonneg CHECK (low_stock_threshold >= 0);
  END IF;
END $$;

-- 2. Customer PINs table (hashed only, locked down via RLS)
CREATE TABLE IF NOT EXISTS public.customer_pins (
  phone TEXT PRIMARY KEY CHECK (phone ~ '^[0-9]{7,15}$'),
  pin_hash TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.customer_pins ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.customer_pins FROM PUBLIC, anon, authenticated;

-- 3. Check whether a phone already has a PIN and whether first PIN requires a matching card
CREATE OR REPLACE FUNCTION public.check_phone_pin_status(p_phone TEXT)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_phone TEXT := TRIM(COALESCE(p_phone, ''));
  v_has_pin BOOLEAN;
  v_requires_card BOOLEAN := FALSE;
BEGIN
  PERFORM store_private.throttle('pin_status', 40);
  IF v_phone !~ '^[0-9]{7,15}$' THEN
    RAISE EXCEPTION 'أدخل رقم هاتف صحيحًا';
  END IF;

  SELECT EXISTS(SELECT 1 FROM public.customer_pins WHERE phone = v_phone)
  INTO v_has_pin;

  IF NOT v_has_pin THEN
    SELECT EXISTS(
      SELECT 1 FROM public.members
      WHERE status = 'approved'
        AND phone = v_phone
        AND NULLIF(TRIM(card_number), '') IS NOT NULL
    ) INTO v_requires_card;
  END IF;

  RETURN jsonb_build_object(
    'has_pin', v_has_pin,
    'requires_card_for_first_pin', v_requires_card
  );
END;
$$;

-- 4. Verify existing PIN or set first-time PIN securely with bcrypt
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
  v_phone TEXT := TRIM(COALESCE(p_phone, ''));
  v_pin TEXT := TRIM(COALESCE(p_pin, ''));
  v_card TEXT := NULLIF(regexp_replace(COALESCE(p_card_number, ''), '^[[:space:]]+|[[:space:]]+$', '', 'g'), '');
  v_existing_hash TEXT;
  v_member_card TEXT;
  v_inserted INT;
BEGIN
  PERFORM store_private.throttle('pin_verify', 20);
  IF v_phone !~ '^[0-9]{7,15}$' THEN
    RAISE EXCEPTION 'أدخل رقم هاتف صحيحًا';
  END IF;
  IF v_pin !~ '^[0-9]{4,6}$' THEN
    RAISE EXCEPTION 'الرمز السري يجب أن يتكون من 4 إلى 6 أرقام فقط';
  END IF;

  SELECT pin_hash INTO v_existing_hash
  FROM public.customer_pins
  WHERE phone = v_phone;

  IF v_existing_hash IS NOT NULL THEN
    IF extensions.crypt(v_pin, v_existing_hash) <> v_existing_hash THEN
      RAISE EXCEPTION 'الرمز السري غير صحيح — لا يمكن استخدام هذا الرقم بدون رمزه السري';
    END IF;
    RETURN jsonb_build_object('ok', TRUE, 'created', FALSE);
  END IF;

  -- First time for this phone: protect pre-existing approved members with a card check
  SELECT NULLIF(TRIM(card_number), '') INTO v_member_card
  FROM public.members
  WHERE status = 'approved' AND phone = v_phone
  LIMIT 1;

  IF v_member_card IS NOT NULL AND (v_card IS NULL OR v_card <> v_member_card) THEN
    RAISE EXCEPTION 'هذا الرقم مسجّل لعضو معتمد — أدخل رقم البطاقة المطابق لإنشاء الرمز السري لأول مرة';
  END IF;

  INSERT INTO public.customer_pins (phone, pin_hash)
  VALUES (v_phone, extensions.crypt(v_pin, extensions.gen_salt('bf')))
  ON CONFLICT (phone) DO NOTHING;

  GET DIAGNOSTICS v_inserted = ROW_COUNT;
  IF v_inserted = 0 THEN
    -- Handle concurrent first-time write safely
    SELECT pin_hash INTO v_existing_hash FROM public.customer_pins WHERE phone = v_phone;
    IF v_existing_hash IS NULL OR extensions.crypt(v_pin, v_existing_hash) <> v_existing_hash THEN
      RAISE EXCEPTION 'الرمز السري غير صحيح — لا يمكن استخدام هذا الرقم بدون رمزه السري';
    END IF;
    RETURN jsonb_build_object('ok', TRUE, 'created', FALSE);
  END IF;

  RETURN jsonb_build_object('ok', TRUE, 'created', TRUE);
END;
$$;

-- 5. Member lookup without leaking full name/card for phone-only probes
CREATE OR REPLACE FUNCTION public.verify_member_lookup(p_identifier TEXT)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_id TEXT := TRIM(COALESCE(p_identifier, ''));
  v_m RECORD;
BEGIN
  PERFORM store_private.throttle('member', 25);
  IF v_id = '' THEN
    RETURN jsonb_build_object('found', FALSE);
  END IF;

  -- Exact card number match: returns card status (for Checkout validation)
  SELECT id, full_name, card_number, status
  INTO v_m
  FROM public.members
  WHERE card_number = v_id
  LIMIT 1;

  IF FOUND THEN
    RETURN jsonb_build_object(
      'found', TRUE,
      'matched_by', 'card',
      'full_name', v_m.full_name,
      'card_number', v_m.card_number,
      'status', v_m.status
    );
  END IF;

  -- Phone-only lookup: do NOT expose member name or card number without PIN
  SELECT status
  INTO v_m
  FROM public.members
  WHERE phone = v_id
  LIMIT 1;

  IF FOUND THEN
    RETURN jsonb_build_object(
      'found', TRUE,
      'matched_by', 'phone',
      'status', v_m.status
    );
  END IF;

  RETURN jsonb_build_object('found', FALSE);
END;
$$;

-- 6. Verify/activate approved membership using Phone + PIN (+ card number on first PIN)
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
  v_phone TEXT := TRIM(COALESCE(p_phone, ''));
  v_card TEXT := NULLIF(regexp_replace(COALESCE(p_card_number, ''), '^[[:space:]]+|[[:space:]]+$', '', 'g'), '');
  v_m RECORD;
BEGIN
  PERFORM store_private.throttle('member_pin', 15);
  IF v_phone !~ '^[0-9]{7,15}$' THEN
    RAISE EXCEPTION 'أدخل رقم هاتف صحيحًا';
  END IF;

  -- Always enforce PIN first (checks matching card if first time for an approved member)
  PERFORM public.verify_or_set_customer_pin(v_phone, p_pin, v_card);

  SELECT id, full_name, phone, card_number, status
  INTO v_m
  FROM public.members
  WHERE phone = v_phone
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
    'phone', v_m.phone,
    'card_number', v_m.card_number,
    'status', v_m.status
  );
END;
$$;

-- 7. Order creation with mandatory server-side PIN verification + card-priority pricing
DROP FUNCTION IF EXISTS public.create_order_with_stock(TEXT, TEXT, TEXT, TEXT, TEXT, JSONB);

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
BEGIN
  PERFORM store_private.throttle('create', 8);
  IF v_phone !~ '^[0-9]{7,15}$' OR length(coalesce(trim(p_customer_name), '')) NOT BETWEEN 2 AND 120 THEN
    RAISE EXCEPTION 'تحقق من الاسم والهاتف';
  END IF;
  IF p_items IS NULL OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'السلة فارغة';
  END IF;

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

  SELECT delivery_fee INTO v_delivery_fee FROM public.store_settings WHERE id = 1;

  INSERT INTO public.orders (
    customer_name, customer_phone, customer_address,
    member_id, card_number, is_member_pricing,
    delivery_fee, notes, status
  ) VALUES (
    TRIM(p_customer_name), v_phone, COALESCE(TRIM(p_customer_address), ''),
    v_member_id, v_member.card_number, v_is_member,
    COALESCE(v_delivery_fee, 0), COALESCE(p_notes, ''), 'pending'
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

  UPDATE public.orders SET subtotal = v_subtotal, total_amount = v_subtotal + COALESCE(v_delivery_fee, 0) WHERE id = v_order_id;

  RETURN jsonb_build_object(
    'order_id', v_order_id,
    'order_number', v_order_number,
    'customer_name', TRIM(p_customer_name),
    'customer_phone', v_phone,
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

-- 8. Customer orders lookup requires verified existing PIN (never phone alone)
DROP FUNCTION IF EXISTS public.get_customer_orders(TEXT);

CREATE OR REPLACE FUNCTION public.get_customer_orders(
  p_phone TEXT,
  p_pin TEXT DEFAULT NULL
) RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions, pg_temp
AS $$
DECLARE
  v_phone TEXT := TRIM(COALESCE(p_phone, ''));
  v_pin TEXT := TRIM(COALESCE(p_pin, ''));
  v_hash TEXT;
BEGIN
  PERFORM store_private.throttle('orders', 24);
  IF v_phone !~ '^[0-9]{7,15}$' THEN
    RAISE EXCEPTION 'أدخل رقم هاتف صحيحًا';
  END IF;
  IF v_pin !~ '^[0-9]{4,6}$' THEN
    RAISE EXCEPTION 'أدخل الرمز السري (4 إلى 6 أرقام) لعرض الطلبات';
  END IF;

  SELECT pin_hash INTO v_hash FROM public.customer_pins WHERE phone = v_phone;
  IF v_hash IS NULL THEN
    RAISE EXCEPTION 'لا يوجد رمز سري مسجّل لهذا الرقم بعد — يتم إنشاؤه تلقائياً عند أول طلب';
  END IF;
  IF extensions.crypt(v_pin, v_hash) <> v_hash THEN
    RAISE EXCEPTION 'الرمز السري غير صحيح — لا يمكن استخدام هذا الرقم بدون رمزه السري';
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
    WHERE o.customer_phone = v_phone
  ), '[]'::jsonb);
END;
$$;

-- 9. Protect customer update/cancel RPCs with PIN check as well (admin bypasses)
DROP FUNCTION IF EXISTS public.update_pending_order(UUID, TEXT, JSONB);

CREATE OR REPLACE FUNCTION public.update_pending_order(
  p_order_id UUID,
  p_customer_phone TEXT,
  p_items JSONB,
  p_pin TEXT DEFAULT NULL
) RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions, pg_temp
AS $$
DECLARE
  v_order RECORD;
  v_old RECORD;
  v_item JSONB;
  v_prod RECORD;
  v_qty INT;
  v_price NUMERIC(10,2);
  v_subtotal NUMERIC(10,2) := 0;
  v_phone TEXT := TRIM(COALESCE(p_customer_phone, ''));
  v_hash TEXT;
BEGIN
  PERFORM store_private.throttle('update', 12);
  IF NOT public.is_store_admin() THEN
    SELECT pin_hash INTO v_hash FROM public.customer_pins WHERE phone = v_phone;
    IF v_hash IS NULL OR TRIM(COALESCE(p_pin, '')) !~ '^[0-9]{4,6}$' OR extensions.crypt(TRIM(p_pin), v_hash) <> v_hash THEN
      RAISE EXCEPTION 'الرمز السري غير صحيح — لا يمكن تعديل الطلب بدون رمزه السري';
    END IF;
  END IF;

  SELECT * INTO v_order FROM public.orders
  WHERE id = p_order_id AND customer_phone = v_phone FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'الطلب غير موجود'; END IF;
  IF v_order.status <> 'pending' THEN RAISE EXCEPTION 'لا يمكن تعديل الطلب بعد تأكيده أو تجهيزه'; END IF;
  IF p_items IS NULL OR jsonb_array_length(p_items) = 0 THEN RAISE EXCEPTION 'السلة فارغة'; END IF;

  -- Restore old quantities first
  FOR v_old IN SELECT product_id, quantity FROM public.order_items WHERE order_id = v_order.id
  LOOP
    UPDATE public.products SET stock_quantity = stock_quantity + v_old.quantity, updated_at = NOW() WHERE id = v_old.product_id;
  END LOOP;
  DELETE FROM public.order_items WHERE order_id = v_order.id;

  -- Apply new quantities while preserving original pricing tier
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

DROP FUNCTION IF EXISTS public.cancel_order_restore_stock(UUID, BOOLEAN, TEXT);

CREATE OR REPLACE FUNCTION public.cancel_order_restore_stock(
  p_order_id UUID,
  p_by_customer BOOLEAN DEFAULT TRUE,
  p_customer_phone TEXT DEFAULT NULL,
  p_pin TEXT DEFAULT NULL
) RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions, pg_temp
AS $$
DECLARE
  v_order RECORD;
  v_item RECORD;
  v_phone TEXT := TRIM(COALESCE(p_customer_phone, ''));
  v_hash TEXT;
BEGIN
  IF p_by_customer THEN
    PERFORM store_private.throttle('cancel', 12);
    SELECT pin_hash INTO v_hash FROM public.customer_pins WHERE phone = v_phone;
    IF v_hash IS NULL OR TRIM(COALESCE(p_pin, '')) !~ '^[0-9]{4,6}$' OR extensions.crypt(TRIM(p_pin), v_hash) <> v_hash THEN
      RAISE EXCEPTION 'الرمز السري غير صحيح — لا يمكن إلغاء الطلب بدون رمزه السري';
    END IF;
    SELECT * INTO v_order FROM public.orders WHERE id = p_order_id AND customer_phone = v_phone FOR UPDATE;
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

-- 10. Admin helper RPCs (PIN reset + sold totals + pin presence badges + low stock stats)
CREATE OR REPLACE FUNCTION public.admin_reset_customer_pin(p_phone TEXT)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_deleted INT;
BEGIN
  IF NOT public.is_store_admin() THEN
    RAISE EXCEPTION 'غير مصرّح';
  END IF;
  DELETE FROM public.customer_pins WHERE phone = TRIM(COALESCE(p_phone, ''));
  GET DIAGNOSTICS v_deleted = ROW_COUNT;
  RETURN jsonb_build_object('ok', TRUE, 'deleted', v_deleted > 0);
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_phones_with_pins(p_phones TEXT[])
RETURNS TEXT[]
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF NOT public.is_store_admin() THEN
    RAISE EXCEPTION 'غير مصرّح';
  END IF;
  RETURN COALESCE((
    SELECT array_agg(phone) FROM public.customer_pins WHERE phone = ANY(p_phones)
  ), ARRAY[]::TEXT[]);
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_product_sold_totals()
RETURNS JSONB
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
  SELECT COALESCE(
    jsonb_object_agg(product_id::text, sold_qty),
    '{}'::jsonb
  )
  FROM (
    SELECT oi.product_id, SUM(oi.quantity)::INT AS sold_qty
    FROM public.order_items oi
    JOIN public.orders o ON o.id = oi.order_id
    WHERE o.status <> 'cancelled'
    GROUP BY oi.product_id
  ) t;
$$;

CREATE OR REPLACE FUNCTION public.store_stats()
RETURNS JSONB
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
  SELECT jsonb_build_object(
    'sales', (SELECT COALESCE(SUM(total_amount), 0) FROM public.orders WHERE status = 'completed'),
    'orders', (SELECT COUNT(*) FROM public.orders WHERE status = 'pending'),
    'members', (SELECT COUNT(*) FROM public.members WHERE status = 'pending'),
    'low', (SELECT COUNT(*) FROM public.products WHERE is_active AND stock_quantity <= low_stock_threshold)
  );
$$;

CREATE OR REPLACE FUNCTION public.bulk_products(changes jsonb)
RETURNS INT
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
DECLARE n INT;
BEGIN
  UPDATE public.products p
  SET regular_price = c.regular_price,
      member_price = c.member_price,
      stock_quantity = c.stock_quantity,
      low_stock_threshold = COALESCE(c.low_stock_threshold, p.low_stock_threshold),
      updated_at = NOW()
  FROM jsonb_to_recordset(changes) AS c(
    id UUID,
    regular_price NUMERIC,
    member_price NUMERIC,
    stock_quantity INT,
    low_stock_threshold INT,
    prior_stock INT,
    prior_regular NUMERIC,
    prior_member NUMERIC
  )
  WHERE p.id = c.id
    AND p.stock_quantity = c.prior_stock
    AND p.regular_price = c.prior_regular
    AND p.member_price = c.prior_member;
  GET DIAGNOSTICS n = ROW_COUNT;
  IF n <> jsonb_array_length(changes) THEN
    RAISE EXCEPTION 'تغيّر المخزون أو السعر أثناء التعديل. أعد تحميل الجدول أولاً';
  END IF;
  RETURN n;
END;
$$;

-- 11. Explicit execute grants
GRANT EXECUTE ON FUNCTION
  public.check_phone_pin_status(TEXT),
  public.verify_or_set_customer_pin(TEXT, TEXT, TEXT),
  public.verify_member_lookup(TEXT),
  public.verify_member_with_pin(TEXT, TEXT, TEXT),
  public.create_order_with_stock(TEXT, TEXT, TEXT, TEXT, TEXT, JSONB, TEXT),
  public.get_customer_orders(TEXT, TEXT),
  public.update_pending_order(UUID, TEXT, JSONB, TEXT),
  public.cancel_order_restore_stock(UUID, BOOLEAN, TEXT, TEXT)
TO anon, authenticated;

REVOKE EXECUTE ON FUNCTION
  public.admin_reset_customer_pin(TEXT),
  public.admin_phones_with_pins(TEXT[]),
  public.admin_product_sold_totals(),
  public.store_stats(),
  public.bulk_products(JSONB)
FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION
  public.admin_reset_customer_pin(TEXT),
  public.admin_phones_with_pins(TEXT[]),
  public.admin_product_sold_totals(),
  public.store_stats(),
  public.bulk_products(JSONB)
TO authenticated;
