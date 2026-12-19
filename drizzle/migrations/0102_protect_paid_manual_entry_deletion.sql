-- Any recorded payment protects a manual entry from deletion, not only fully paid worked time.
CREATE OR REPLACE FUNCTION public.delete_timesheet_entry_atomic(_family uuid, _sheet uuid, _entry uuid, _actor uuid, _member uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE t public.timesheets; m public.family_members; e public.timesheet_entries;
BEGIN
  PERFORM public.lock_timesheet_household(_family);
  SELECT * INTO t FROM public.timesheets WHERE id=_sheet AND family_id=_family FOR UPDATE;
  IF t.id IS NULL OR t.family_member_id IS DISTINCT FROM _member THEN RAISE EXCEPTION 'Timesheet not found'; END IF;
  IF NOT EXISTS(SELECT 1 FROM public.family_users WHERE family_id=_family AND user_id=_actor AND family_member_id=_member) THEN RAISE EXCEPTION 'Timesheet not found'; END IF;
  SELECT * INTO m FROM public.family_members WHERE id=_member AND family_id=_family;
  IF m.id IS NULL OR NOT m.timesheets_enabled THEN RAISE EXCEPTION 'Timesheets are turned off for you in this household'; END IF;
  IF t.status NOT IN ('draft','needs_correction') THEN
    RAISE EXCEPTION '%', CASE WHEN t.status='closed' THEN 'This timesheet was closed' ELSE 'This timesheet has been submitted and can''t be edited' END;
  END IF;
  SELECT * INTO e FROM public.timesheet_entries WHERE id=_entry AND timesheet_id=t.id AND is_manual FOR UPDATE;
  IF e.id IS NULL THEN RAISE EXCEPTION 'Entry not found'; END IF;
  IF coalesce(e.paid_hours,0) > 0 OR e.paid_note IS NOT NULL THEN RAISE EXCEPTION 'Paid shifts can''t be removed. Clear the payment first.'; END IF;
  DELETE FROM public.timesheet_entries WHERE id=e.id;
END $$;
REVOKE ALL ON FUNCTION public.delete_timesheet_entry_atomic(uuid,uuid,uuid,uuid,uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.delete_timesheet_entry_atomic(uuid,uuid,uuid,uuid,uuid) TO service_role;

CREATE OR REPLACE FUNCTION public.owner_delete_managed_entry_atomic(_family uuid, _sheet uuid, _entry uuid, _actor uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE t public.timesheets; m public.family_members; e public.timesheet_entries;
BEGIN
  PERFORM public.lock_timesheet_household(_family);
  IF NOT EXISTS(SELECT 1 FROM public.family_users WHERE family_id=_family AND user_id=_actor AND role='owner') THEN RAISE EXCEPTION 'Only household owners can do that'; END IF;
  SELECT * INTO t FROM public.timesheets WHERE id=_sheet AND family_id=_family FOR UPDATE;
  IF t.id IS NULL THEN RAISE EXCEPTION 'Timesheet not found'; END IF;
  SELECT * INTO m FROM public.family_members WHERE id=t.family_member_id AND family_id=_family;
  IF m.id IS NULL OR m.role<>'caregiver' OR NOT m.timesheets_enabled THEN RAISE EXCEPTION 'Caregiver not found'; END IF;
  IF EXISTS(SELECT 1 FROM public.family_users WHERE family_id=_family AND family_member_id=t.family_member_id) THEN RAISE EXCEPTION 'This caregiver signs in and submits her own timesheet'; END IF;
  IF t.status NOT IN ('draft','needs_correction') THEN RAISE EXCEPTION 'This timesheet can''t be edited'; END IF;
  SELECT * INTO e FROM public.timesheet_entries WHERE id=_entry AND timesheet_id=t.id AND is_manual FOR UPDATE;
  IF e.id IS NULL THEN RAISE EXCEPTION 'Entry not found'; END IF;
  IF coalesce(e.paid_hours,0) > 0 OR e.paid_note IS NOT NULL THEN RAISE EXCEPTION 'Paid shifts can''t be removed. Clear the payment first.'; END IF;
  DELETE FROM public.timesheet_entries WHERE id=e.id;
END $$;
REVOKE ALL ON FUNCTION public.owner_delete_managed_entry_atomic(uuid,uuid,uuid,uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.owner_delete_managed_entry_atomic(uuid,uuid,uuid,uuid) TO service_role;
