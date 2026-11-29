CREATE OR REPLACE FUNCTION public.configure_caregiver_calendar_access(_membership_id uuid,_family_member_id uuid,_date_scope public.babysitter_date_scope,_calendar_ids uuid[],_editable boolean)
RETURNS void LANGUAGE plpgsql SET search_path=public AS $$
BEGIN
 PERFORM public.set_caregiver_access(_membership_id,_family_member_id,_date_scope,_calendar_ids);
 IF _editable IS NOT NULL THEN
  UPDATE public.babysitter_access_profiles SET calendar_editable=_editable WHERE family_user_id=_membership_id;
 END IF;
END $$;
REVOKE ALL ON FUNCTION public.configure_caregiver_calendar_access(uuid,uuid,public.babysitter_date_scope,uuid[],boolean) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.configure_caregiver_calendar_access(uuid,uuid,public.babysitter_date_scope,uuid[],boolean) TO authenticated,service_role;