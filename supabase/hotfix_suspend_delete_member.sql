-- Hotfix: Stopping/suspending a member deletes it cleanly so the phone can re-submit immediately;
-- also allows deleting existing suspended members and allows suspended phones to re-submit.
-- Non-destructive: existing orders have ON DELETE SET NULL on member_id and stay 100% intact.

-- 1. General admin delete RPC for approved / suspended / rejected members
CREATE OR REPLACE FUNCTION public.admin_delete_member(p_member_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_m RECORD;
  v_phone TEXT;
  v_deleted INTEGER := 0;
  v_pin_deleted INTEGER := 0;
BEGIN
  IF NOT public.is_store_admin() THEN
    RAISE EXCEPTION 'غير مصرّح';
  END IF;

  SELECT id, status, phone
  INTO v_m
  FROM public.members
  WHERE id = p_member_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'العضوية غير موجودة';
  END IF;

  IF v_m.status NOT IN ('approved', 'suspended', 'rejected') THEN
    RAISE EXCEPTION 'لا يمكن حذف طلب قيد المراجعة — ارفضه أولاً';
  END IF;

  v_phone := public.normalize_phone(v_m.phone);

  DELETE FROM public.members WHERE id = p_member_id;
  GET DIAGNOSTICS v_deleted = ROW_COUNT;

  IF v_deleted = 0 THEN
    RAISE EXCEPTION 'تعذّر حذف العضوية من قاعدة البيانات';
  END IF;

  -- Clean up customer_pins only if this phone has no remaining approved membership and no prior orders
  IF v_phone <> ''
     AND NOT EXISTS (
       SELECT 1
       FROM public.members
       WHERE public.normalize_phone(phone) = v_phone
         AND status = 'approved'
     )
     AND NOT EXISTS (
       SELECT 1
       FROM public.orders
       WHERE public.normalize_phone(customer_phone) = v_phone
     )
  THEN
    DELETE FROM public.customer_pins
    WHERE public.normalize_phone(phone) = v_phone;
    GET DIAGNOSTICS v_pin_deleted = ROW_COUNT;
  END IF;

  RETURN jsonb_build_object(
    'ok', TRUE,
    'deleted_id', p_member_id,
    'deleted_count', v_deleted,
    'previous_status', v_m.status,
    'pin_deleted', (v_pin_deleted > 0)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.admin_delete_member(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_delete_member(UUID) TO authenticated;

-- 2. Keep admin_delete_rejected_member compatible for both rejected & suspended rows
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

  SELECT id, status
  INTO v_m
  FROM public.members
  WHERE id = p_member_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'العضوية غير موجودة';
  END IF;

  IF v_m.status NOT IN ('rejected', 'suspended') THEN
    RAISE EXCEPTION 'يُسمح بالحذف النهائي للعضويات المرفوضة أو الموقوفة فقط';
  END IF;

  RETURN public.admin_delete_member(p_member_id);
END;
$$;

REVOKE ALL ON FUNCTION public.admin_delete_rejected_member(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_delete_rejected_member(UUID) TO authenticated;

-- 3. Allow suspended members (just like rejected) to re-submit a fresh verification request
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
  v_m RECORD;
  v_id UUID;
BEGIN
  PERFORM store_private.throttle('join', 10);

  IF length(v_name) < 2 OR length(v_name) > 120 THEN
    RAISE EXCEPTION 'تحقق من الاسم الكامل (حرفان على الأقل)';
  END IF;

  IF v_phone !~ '^[0-9]{7,15}$' THEN
    RAISE EXCEPTION 'أدخل رقم هاتف صحيحًا';
  END IF;

  IF v_card IS NOT NULL AND length(v_card) > 60 THEN
    RAISE EXCEPTION 'رقم البطاقة طويل جدًا';
  END IF;

  IF v_img !~ '^[0-9a-f-]{36}\.(webp|jpg)$' THEN
    RAISE EXCEPTION 'صورة البطاقة غير صالحة — يرجى إعادة اختيار الصورة';
  END IF;

  -- Check existing member strictly by normalized phone (ignores customer_pins, orders, and card_number)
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
