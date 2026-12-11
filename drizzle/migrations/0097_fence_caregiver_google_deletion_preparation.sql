CREATE OR REPLACE FUNCTION public.prepare_caregiver_google_deletion(_user uuid, _attempt_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE j public.account_deletion_jobs%ROWTYPE;
BEGIN
 SELECT * INTO j FROM public.account_deletion_jobs WHERE user_id=_user FOR UPDATE;
 IF NOT FOUND OR j.status <> 'data_removed' OR _attempt_id IS NULL OR j.attempt_id IS DISTINCT FROM _attempt_id THEN
  RAISE EXCEPTION 'Account deletion attempt is not committed';
 END IF;
 PERFORM public.lock_caregiver_user(_user);
 IF EXISTS (SELECT 1 FROM public.caregiver_google_connections WHERE user_id=_user AND calendar_id IS NOT NULL) THEN
  IF EXISTS (SELECT 1 FROM public.caregiver_google_connections WHERE user_id=_user AND calendar_id IS NOT NULL AND (status<>'connected' OR connection_key_ciphertext='')) THEN RAISE EXCEPTION 'Personal Google cleanup is unavailable'; END IF;
  IF EXISTS (SELECT 1 FROM public.caregiver_google_deliveries WHERE user_id=_user AND lease_until>now()) THEN RAISE EXCEPTION 'Google sync is still running'; END IF;
  UPDATE public.caregiver_work_shifts SET deleted_at=clock_timestamp() WHERE user_id=_user AND deleted_at IS NULL;
  INSERT INTO public.caregiver_google_deliveries(user_id,shift_id,calendar_id,version)
  SELECT s.user_id,s.id,c.calendar_id,s.version FROM public.caregiver_work_shifts s JOIN public.caregiver_google_connections c ON c.user_id=s.user_id WHERE s.user_id=_user AND c.calendar_id IS NOT NULL
  ON CONFLICT (shift_id,calendar_id) DO UPDATE SET version=EXCLUDED.version,reconciliation_version=gen_random_uuid(),status='pending',last_error=NULL,updated_at=clock_timestamp()
  WHERE caregiver_google_deliveries.version IS DISTINCT FROM EXCLUDED.version;
 END IF;
END $$;
REVOKE ALL ON FUNCTION public.prepare_caregiver_google_deletion(uuid,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.prepare_caregiver_google_deletion(uuid,uuid) TO service_role;
CREATE OR REPLACE FUNCTION public.prepare_caregiver_google_deletion(_user uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
BEGIN RAISE EXCEPTION 'Account deletion attempt id required'; END $$;
COMMENT ON FUNCTION public.prepare_caregiver_google_deletion(uuid) IS 'DEPRECATED: unfenced preparation retired; use the two-argument committed-attempt operation.';
REVOKE ALL ON FUNCTION public.prepare_caregiver_google_deletion(uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.prepare_caregiver_google_deletion(uuid) TO service_role;