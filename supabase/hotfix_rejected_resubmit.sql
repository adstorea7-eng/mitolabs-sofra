-- Hotfix: Allow rejected or hard-deleted members to re-submit verification requests
-- Non-destructive: NEVER modifies or deletes approved/pending members, orders, inventory, or valid PINs.

-- 1. Relax anon INSERT RLS policy so optional (NULL/empty) card_number is permitted
DROP POLICY IF EXISTS valid_submission ON public.members;
CREATE POLICY valid_submission
  ON public.members
  AS RESTRICTIVE
  FOR INSERT
  TO anon
  WITH CHECK (
    (status = 'pending'::text)
    AND (length(TRIM(BOTH FROM full_name)) >= 2)
    AND (length(TRIM(BOTH FROM full_name)) <= 120)
    AND (phone ~ '^[0-9]{7,15}$'::text)
    AND (
      card_number IS NULL
      OR length(TRIM(BOTH FROM card_number)) <= 60
    )
    AND (card_image_url ~ '^[0-9a-f-]{36}\.(webp|jpg)$'::text)
  );

-- 2. Dedicated atomic RPC for submitting / re-submitting a membership verification request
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
    (status = 'suspended') DESC,
    created_at DESC NULLS LAST
  LIMIT 1
  FOR UPDATE;

  IF FOUND THEN
    IF v_m.status = 'approved' THEN
      RAISE EXCEPTION 'هذا الرقم موثّق بالفعل — يمكنك الدخول مباشرة';
    ELSIF v_m.status = 'pending' THEN
      RAISE EXCEPTION 'لديك طلب توثيق قيد المراجعة حالياً';
    ELSIF v_m.status = 'suspended' THEN
      RAISE EXCEPTION 'هذا الرقم موقوف حالياً — تواصل مع إدارة المتجر';
    ELSIF v_m.status = 'rejected' THEN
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

-- 3. Strengthen admin_delete_rejected_member with explicit deleted_count & safe orphan PIN cleanup
CREATE OR REPLACE FUNCTION public.admin_delete_rejected_member(p_member_id UUID)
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

  IF v_m.status <> 'rejected' THEN
    RAISE EXCEPTION 'يُسمح بالحذف النهائي للعضويات المرفوضة فقط';
  END IF;

  v_phone := public.normalize_phone(v_m.phone);

  DELETE FROM public.members WHERE id = p_member_id;
  GET DIAGNOSTICS v_deleted = ROW_COUNT;

  IF v_deleted = 0 THEN
    RAISE EXCEPTION 'تعذّر حذف العضوية المرفوضة من قاعدة البيانات';
  END IF;

  -- Remove customer_pins only if this phone has no approved membership and no orders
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
    'pin_deleted', (v_pin_deleted > 0)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.admin_delete_rejected_member(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_delete_rejected_member(UUID) TO authenticated;
