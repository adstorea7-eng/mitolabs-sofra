-- Dynamic pickup points & cities management (additive & non-destructive).
-- Removes "الزاوية" from initial seed. Existing orders are never modified.

CREATE TABLE IF NOT EXISTS public.pickup_points (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  hub_name TEXT NOT NULL,
  city_name TEXT NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  sort_order INT NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_pickup_points_hub_city
  ON public.pickup_points (hub_name, city_name);
CREATE INDEX IF NOT EXISTS idx_pickup_points_active_sort
  ON public.pickup_points (is_active, sort_order);

-- Seed only when empty (without "الزاوية")
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.pickup_points LIMIT 1) THEN
    INSERT INTO public.pickup_points (hub_name, city_name, is_active, sort_order) VALUES
      ('طرابلس', 'طرابلس', TRUE, 10),
      ('صبراتة', 'صبراتة', TRUE, 20),
      ('مصراتة', 'مصراتة', TRUE, 30),
      ('مصراتة', 'زليتن', TRUE, 31),
      ('مصراتة', 'الخمس', TRUE, 32),
      ('مصراتة', 'سرت', TRUE, 33),
      ('بنغازي', 'بنغازي', TRUE, 40),
      ('بنغازي', 'اجدابيا', TRUE, 41),
      ('بنغازي', 'درنة', TRUE, 42),
      ('بنغازي', 'البيضاء', TRUE, 43),
      ('بنغازي', 'طبرق', TRUE, 44),
      ('بنغازي', 'الكفرة', TRUE, 45),
      ('سبها', 'سبها', TRUE, 50),
      ('سبها', 'اوباري', TRUE, 51),
      ('ترهونة', 'ترهونة', TRUE, 60),
      ('ترهونة', 'بني وليد', TRUE, 61),
      ('غريان - الجبل الغربي', 'غريان - الجبل الغربي', TRUE, 70),
      ('غريان - الجبل الغربي', 'جالو', TRUE, 71),
      ('غريان - الجبل الغربي', 'الزنتان', TRUE, 72);
  END IF;
END $$;

-- Security: RLS enabled; anon reads active rows only; admin has full CRUD
ALTER TABLE public.pickup_points ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.pickup_points FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.pickup_points TO anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.pickup_points TO authenticated;

DROP POLICY IF EXISTS pickup_points_public_read ON public.pickup_points;
CREATE POLICY pickup_points_public_read ON public.pickup_points
  FOR SELECT TO anon
  USING (is_active = TRUE);

DROP POLICY IF EXISTS pickup_points_auth_read ON public.pickup_points;
CREATE POLICY pickup_points_auth_read ON public.pickup_points
  FOR SELECT TO authenticated
  USING (is_active = TRUE OR public.is_store_admin());

DROP POLICY IF EXISTS pickup_points_admin_manage ON public.pickup_points;
CREATE POLICY pickup_points_admin_manage ON public.pickup_points
  FOR ALL TO authenticated
  USING (public.is_store_admin())
  WITH CHECK (public.is_store_admin());

-- Dynamic validator used by create_order_with_stock (reads live pickup_points)
DROP FUNCTION IF EXISTS public.resolve_pickup_address(TEXT);

CREATE OR REPLACE FUNCTION public.resolve_pickup_address(p_raw_address TEXT)
RETURNS TEXT
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_raw TEXT := TRIM(COALESCE(p_raw_address, ''));
  v_city TEXT;
  v_rest TEXT;
  v_row RECORD;
  v_prefix TEXT;
  v_hub_prefix TEXT;
BEGIN
  IF v_raw = '' THEN
    RAISE EXCEPTION 'عذراً، هذه المدينة غير متاحة حالياً — يرجى اختيار مدينة من القائمة المعتمدة';
  END IF;

  -- Extract city before first " — " separator (if any)
  v_city := TRIM(split_part(v_raw, ' — ', 1));
  v_rest := TRIM(substring(v_raw FROM length(split_part(v_raw, ' — ', 1)) + 1));
  IF v_rest LIKE '— %' THEN
    v_rest := TRIM(substring(v_rest FROM 3));
  END IF;

  SELECT hub_name, city_name
  INTO v_row
  FROM public.pickup_points
  WHERE is_active = TRUE
    AND TRIM(city_name) = v_city
  ORDER BY sort_order ASC, created_at ASC
  LIMIT 1;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'عذراً، هذه المدينة غير متاحة حالياً — يرجى اختيار مدينة من القائمة المعتمدة';
  END IF;

  IF TRIM(v_row.city_name) = TRIM(v_row.hub_name) THEN
    v_prefix := TRIM(v_row.city_name);
  ELSE
    v_prefix := TRIM(v_row.city_name) || ' — نقطة استلام: ' || TRIM(v_row.hub_name);
  END IF;

  -- Avoid duplicating "نقطة استلام: <hub>" if client already formatted it
  v_hub_prefix := 'نقطة استلام: ' || TRIM(v_row.hub_name);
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

GRANT EXECUTE ON FUNCTION public.resolve_pickup_address(TEXT) TO anon, authenticated;
