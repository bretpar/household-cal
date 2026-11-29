CREATE OR REPLACE FUNCTION public.block_self_babysitter_profile()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF auth.uid() IS NOT NULL AND EXISTS (
    SELECT 1 FROM public.family_users WHERE id = NEW.family_user_id AND user_id = auth.uid()
  ) THEN
    RAISE EXCEPTION 'You cannot make your own sign-in a babysitter';
  END IF;
  RETURN NEW;
END $$;
REVOKE EXECUTE ON FUNCTION public.block_self_babysitter_profile() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS block_self_babysitter_profile ON public.babysitter_access_profiles;
CREATE TRIGGER block_self_babysitter_profile BEFORE INSERT OR UPDATE ON public.babysitter_access_profiles
FOR EACH ROW EXECUTE FUNCTION public.block_self_babysitter_profile();

CREATE OR REPLACE FUNCTION public.block_self_role_change()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF auth.uid() IS NOT NULL AND OLD.user_id = auth.uid()
     AND (NEW.role IS DISTINCT FROM OLD.role OR NEW.user_id IS DISTINCT FROM OLD.user_id) THEN
    RAISE EXCEPTION 'You cannot change your own household role';
  END IF;
  RETURN NEW;
END $$;
REVOKE EXECUTE ON FUNCTION public.block_self_role_change() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS block_self_role_change ON public.family_users;
CREATE TRIGGER block_self_role_change BEFORE UPDATE ON public.family_users
FOR EACH ROW EXECUTE FUNCTION public.block_self_role_change();

CREATE OR REPLACE FUNCTION public.my_caregiver_member_id(_family_id uuid)
RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT fu.family_member_id FROM public.family_users fu
  JOIN public.babysitter_access_profiles p ON p.family_user_id = fu.id
  WHERE fu.family_id = _family_id AND fu.user_id = auth.uid()
    AND fu.role = 'viewer' AND fu.family_member_id IS NOT NULL
  LIMIT 1
$$;