ALTER TABLE public.account_deletion_jobs ADD COLUMN IF NOT EXISTS personal_google_cleanup_finished boolean NOT NULL DEFAULT false;

CREATE FUNCTION public.restore_account_deletion_ban(_user_id uuid, _expected_expires_at timestamptz, _legacy boolean DEFAULT false)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE j public.account_deletion_jobs%ROWTYPE; current_ban timestamptz;
BEGIN
  SELECT * INTO j FROM public.account_deletion_jobs WHERE user_id = _user_id FOR UPDATE;
  IF NOT FOUND OR j.status <> 'rolled_back' OR _expected_expires_at IS NULL THEN RETURN 'not_eligible'; END IF;
  IF _legacy THEN
    IF j.ban_provenance IS NOT NULL THEN RETURN 'not_eligible'; END IF;
  ELSIF j.sign_in_restored OR j.ban_provenance IS DISTINCT FROM 'deletion' OR j.deletion_ban_expires_at IS DISTINCT FROM _expected_expires_at THEN
    RETURN 'not_eligible';
  END IF;
  SELECT banned_until INTO current_ban FROM auth.users WHERE id = _user_id FOR UPDATE;
  IF NOT FOUND THEN RETURN 'user_not_found'; END IF;
  IF current_ban IS NULL OR current_ban <= clock_timestamp() THEN RETURN 'user_not_banned'; END IF;
  IF current_ban IS DISTINCT FROM _expected_expires_at THEN RETURN 'superseded_ban_preserved'; END IF;
  UPDATE auth.users SET banned_until = NULL, updated_at = clock_timestamp()
    WHERE id = _user_id AND banned_until = _expected_expires_at;
  IF NOT FOUND THEN RETURN 'superseded_ban_preserved'; END IF;
  RETURN CASE WHEN _legacy THEN 'manual_operator_restore' ELSE 'deletion_ban_lifted' END;
END $$;
REVOKE ALL ON FUNCTION public.restore_account_deletion_ban(uuid,timestamptz,boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.restore_account_deletion_ban(uuid,timestamptz,boolean) TO service_role;

CREATE OR REPLACE FUNCTION public.guard_caregiver_hard_delete() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
 IF auth.uid() IS NOT NULL THEN RAISE EXCEPTION 'Use soft deletion for shifts and the account deletion flow for workspaces'; END IF;
 IF EXISTS (SELECT 1 FROM public.account_deletion_jobs WHERE user_id=OLD.user_id AND status='data_removed' AND personal_google_cleanup_finished) THEN RETURN OLD; END IF;
 IF TG_TABLE_NAME='caregiver_workspaces' THEN
  IF EXISTS (SELECT 1 FROM public.caregiver_google_connections WHERE user_id=OLD.user_id AND calendar_id IS NOT NULL) THEN
   IF EXISTS (SELECT 1 FROM public.caregiver_work_shifts s JOIN public.caregiver_google_connections c ON c.user_id=s.user_id LEFT JOIN public.caregiver_google_deliveries d ON d.shift_id=s.id AND d.calendar_id=c.calendar_id WHERE s.user_id=OLD.user_id AND (s.deleted_at IS NULL OR d.shift_id IS NULL OR d.version<>s.version OR d.status<>'synced' OR d.lease_until>now())) OR EXISTS (SELECT 1 FROM public.caregiver_google_connections WHERE user_id=OLD.user_id AND status<>'disconnected') THEN RAISE EXCEPTION 'Finish personal Google cleanup before deleting this account'; END IF;
  END IF;
 ELSIF TG_TABLE_NAME='caregiver_work_shifts' THEN
  IF EXISTS (SELECT 1 FROM public.caregiver_google_connections c LEFT JOIN public.caregiver_google_deliveries d ON d.shift_id=(to_jsonb(OLD)->>'id')::uuid AND d.calendar_id=c.calendar_id WHERE c.user_id=OLD.user_id AND c.calendar_id IS NOT NULL AND ((to_jsonb(OLD)->>'deleted_at') IS NULL OR d.shift_id IS NULL OR d.version<>(to_jsonb(OLD)->>'version')::uuid OR d.status<>'synced' OR d.lease_until>now())) THEN RAISE EXCEPTION 'Finish Google deletion before removing shift history'; END IF;
 END IF;
 RETURN OLD;
END $$;

CREATE OR REPLACE FUNCTION public.clean_independent_caregiver_account() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
 PERFORM public.lock_caregiver_user(OLD.id);
 DELETE FROM public.caregiver_workspaces WHERE user_id=OLD.id;
 RETURN OLD;
END $$;