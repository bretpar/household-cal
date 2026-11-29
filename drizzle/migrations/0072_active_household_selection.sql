ALTER TABLE public.family_users ADD COLUMN IF NOT EXISTS selected_at timestamptz;

CREATE OR REPLACE FUNCTION public.set_active_household(_family_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Sign in first'; END IF;
  UPDATE public.family_users SET selected_at = now()
   WHERE family_id = _family_id AND user_id = auth.uid();
  IF NOT FOUND THEN RAISE EXCEPTION 'You are not a member of that household'; END IF;
END $$;
REVOKE EXECUTE ON FUNCTION public.set_active_household(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_active_household(uuid) TO authenticated;