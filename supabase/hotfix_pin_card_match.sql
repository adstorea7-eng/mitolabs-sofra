-- Hotfix: smart phone & membership card normalization for first-time PIN setup
-- Zero real data deleted or modified.

-- 1. Normalize Libyan phone numbers (Arabic/Persian digits -> ASCII, strip spaces/symbols, +218/218/00218 -> 0)
CREATE OR REPLACE FUNCTION public.normalize_phone(p_raw TEXT)
RETURNS TEXT
LANGUAGE plpgsql
IMMUTABLE
SET search_path = public, pg_temp
AS $$
DECLARE
  v TEXT := TRIM(COALESCE(p_raw, ''));
BEGIN
  v := translate(v, '٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹', '01234567890123456789');
  v := regexp_replace(v, '[ ()+\-]', '', 'g');
  IF v ~ '^(00218|218)9[0-9]{8}$' THEN
    v := '0' || regexp_replace(v, '^(00218|218)', '');
  ELSIF v ~ '^9[0-9]{8}$' THEN
    v := '0' || v;
  END IF;
  RETURN v;
END;
$$;

-- 2. Normalize card number (Arabic/Persian digits -> ASCII, uppercase, strip spaces/dashes/underscores/slashes)
CREATE OR REPLACE FUNCTION public.normalize_card(p_raw TEXT)
RETURNS TEXT
LANGUAGE sql
IMMUTABLE
SET search_path = public, pg_temp
AS $$
  SELECT regexp_replace(
    UPPER(translate(TRIM(COALESCE(p_raw, '')), '٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹', '01234567890123456789')),
    '[\s\-–—−_/\\]+',
    '',
    'g'
  );
$$;

-- 3. Extract trailing numeric serial with leading zeros stripped (e.g., "Al -rawafed-2026-n-0544" -> "544")
CREATE OR REPLACE FUNCTION public.card_trailing_digits(p_raw TEXT)
RETURNS TEXT
LANGUAGE plpgsql
IMMUTABLE
SET search_path = public, pg_temp
AS $$
DECLARE
  v TEXT := translate(TRIM(COALESCE(p_raw, '')), '٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹', '01234567890123456789');
  v_digits TEXT;
BEGIN
  v_digits := substring(v FROM '([0-9]+)[^0-9]*$');
  IF v_digits IS NULL OR v_digits = '' THEN
    RETURN NULL;
  END IF;
  RETURN COALESCE(NULLIF(LTRIM(v_digits, '0'), ''), '0');
END;
$$;

-- 4. Smart card match for a verified same-phone member (never allows blank or wrong serial)
CREATE OR REPLACE FUNCTION public.cards_match(p_stored TEXT, p_input TEXT)
RETURNS BOOLEAN
LANGUAGE plpgsql
IMMUTABLE
SET search_path = public, pg_temp
AS $$
DECLARE
  v_s TEXT := public.normalize_card(p_stored);
  v_i TEXT := public.normalize_card(p_input);
  v_s_num TEXT;
  v_i_num TEXT;
BEGIN
  IF v_s = '' OR v_i = '' THEN
    RETURN FALSE;
  END IF;
  -- 1) Exact match after normalization
  IF v_s = v_i THEN
    RETURN TRUE;
  END IF;
  -- 2) Suffix match (e.g. input "2026-N-0544" matches stored "Al -rawafed-2026-n-0544")
  IF length(v_i) >= 4 AND (RIGHT(v_s, length(v_i)) = v_i OR RIGHT(v_i, length(v_s)) = v_s) THEN
    RETURN TRUE;
  END IF;
  -- 3) Trailing serial number match ignoring leading zeros (e.g. "0544", "544", "٠٥٤٤", "2026-N-0544")
  v_s_num := public.card_trailing_digits(p_stored);
  v_i_num := public.card_trailing_digits(p_input);
  IF v_s_num IS NOT NULL AND v_i_num IS NOT NULL AND v_s_num = v_i_num THEN
    RETURN TRUE;
  END IF;
  RETURN FALSE;
END;
$$;

-- 5. Updated check_phone_pin_status with normalized phone & newest approved member check
CREATE OR REPLACE FUNCTION public.check_phone_pin_status(p_phone TEXT)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_phone TEXT := public.normalize_phone(p_phone);
  v_has_pin BOOLEAN;
  v_requires_card BOOLEAN := FALSE;
BEGIN
  PERFORM store_private.throttle('pin_status', 60);
  IF v_phone !~ '^[0-9]{7,15}$' THEN
    RAISE EXCEPTION 'أدخل رقم هاتف صحيحًا';
  END IF;

  SELECT EXISTS(
    SELECT 1 FROM public.customer_pins
    WHERE public.normalize_phone(phone) = v_phone
  ) INTO v_has_pin;

  IF NOT v_has_pin THEN
    SELECT EXISTS(
      SELECT 1 FROM public.members
      WHERE status = 'approved'
        AND public.normalize_phone(phone) = v_phone
        AND NULLIF(TRIM(COALESCE(card_number, '')), '') IS NOT NULL
    ) INTO v_requires_card;
  END IF;

  RETURN jsonb_build_object(
    'has_pin', v_has_pin,
    'requires_card_for_first_pin', v_requires_card
  );
END;
$$;

-- 6. Updated verify_or_set_customer_pin with normalized phone + smart multi-row card match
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
  v_card TEXT := NULLIF(TRIM(COALESCE(p_card_number, '')), '');
  v_existing_hash TEXT;
  v_has_approved_with_card BOOLEAN := FALSE;
  v_card_matched BOOLEAN := FALSE;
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

  -- First time for this phone: protect pre-existing approved members that actually have a stored card_number
  SELECT EXISTS(
    SELECT 1 FROM public.members
    WHERE status = 'approved'
      AND public.normalize_phone(phone) = v_phone
      AND NULLIF(TRIM(COALESCE(card_number, '')), '') IS NOT NULL
  ) INTO v_has_approved_with_card;

  IF v_has_approved_with_card THEN
    IF v_card IS NULL THEN
      RAISE EXCEPTION 'هذا الرقم مسجّل لعضو معتمد — أدخل رقم البطاقة المطابق لإنشاء الرمز السري لأول مرة';
    END IF;

    SELECT EXISTS(
      SELECT 1 FROM public.members
      WHERE status = 'approved'
        AND public.normalize_phone(phone) = v_phone
        AND public.cards_match(card_number, v_card)
    ) INTO v_card_matched;

    IF NOT v_card_matched THEN
      RAISE EXCEPTION 'هذا الرقم مسجّل لعضو معتمد — أدخل رقم البطاقة المطابق لإنشاء الرمز السري لأول مرة';
    END IF;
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

-- 7. Updated verify_member_with_pin (normalized phone, prefers matched approved row ordered newest first)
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
  v_card TEXT := NULLIF(TRIM(COALESCE(p_card_number, '')), '');
  v_m RECORD;
BEGIN
  PERFORM store_private.throttle('member_pin', 30);
  IF v_phone !~ '^[0-9]{7,15}$' THEN
    RAISE EXCEPTION 'أدخل رقم هاتف صحيحًا';
  END IF;

  -- Enforce PIN first (smart card verification on first-time setup for approved members)
  PERFORM public.verify_or_set_customer_pin(v_phone, p_pin, v_card);

  -- Prefer approved row matching card (if supplied), newest first
  SELECT id, full_name, phone, card_number, status
  INTO v_m
  FROM public.members
  WHERE public.normalize_phone(phone) = v_phone
  ORDER BY
    (status = 'approved') DESC,
    (v_card IS NOT NULL AND public.cards_match(card_number, v_card)) DESC,
    created_at DESC NULLS LAST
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
    'card_number', v_m.card_number,
    'status', v_m.status
  );
END;
$$;

-- 8. Also normalize card matching in verify_member_lookup (case/space/dash insensitive for exact cards)
CREATE OR REPLACE FUNCTION public.verify_member_lookup(p_identifier TEXT)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_raw TEXT := TRIM(COALESCE(p_identifier, ''));
  v_norm_card TEXT := public.normalize_card(v_raw);
  v_norm_phone TEXT := public.normalize_phone(v_raw);
  v_m RECORD;
BEGIN
  PERFORM store_private.throttle('member', 30);
  IF v_raw = '' THEN
    RETURN jsonb_build_object('found', FALSE);
  END IF;

  SELECT id, full_name, card_number, status
  INTO v_m
  FROM public.members
  WHERE card_number = v_raw
     OR (v_norm_card <> '' AND public.normalize_card(card_number) = v_norm_card)
  ORDER BY (status = 'approved') DESC, created_at DESC NULLS LAST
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

  SELECT status
  INTO v_m
  FROM public.members
  WHERE public.normalize_phone(phone) = v_norm_phone
  ORDER BY (status = 'approved') DESC, created_at DESC NULLS LAST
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

-- 9. Update get_customer_orders to normalize phone & Arabic digits in PIN
CREATE OR REPLACE FUNCTION public.get_customer_orders(
  p_phone TEXT,
  p_pin TEXT DEFAULT NULL
) RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions, pg_temp
AS $$
DECLARE
  v_phone TEXT := public.normalize_phone(p_phone);
  v_pin TEXT := translate(TRIM(COALESCE(p_pin, '')), '٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹', '01234567890123456789');
  v_hash TEXT;
BEGIN
  PERFORM store_private.throttle('orders', 24);
  IF v_phone !~ '^[0-9]{7,15}$' THEN
    RAISE EXCEPTION 'أدخل رقم هاتف صحيحًا';
  END IF;
  IF v_pin !~ '^[0-9]{4,6}$' THEN
    RAISE EXCEPTION 'أدخل الرمز السري (4 إلى 6 أرقام) لعرض الطلبات';
  END IF;

  SELECT pin_hash INTO v_hash FROM public.customer_pins WHERE public.normalize_phone(phone) = v_phone LIMIT 1;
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
    WHERE public.normalize_phone(o.customer_phone) = v_phone
  ), '[]'::jsonb);
END;
$$;

GRANT EXECUTE ON FUNCTION
  public.normalize_phone(TEXT),
  public.normalize_card(TEXT),
  public.card_trailing_digits(TEXT),
  public.cards_match(TEXT, TEXT),
  public.check_phone_pin_status(TEXT),
  public.verify_or_set_customer_pin(TEXT, TEXT, TEXT),
  public.verify_member_with_pin(TEXT, TEXT, TEXT),
  public.verify_member_lookup(TEXT),
  public.get_customer_orders(TEXT, TEXT)
TO anon, authenticated;
