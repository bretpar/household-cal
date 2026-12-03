ALTER TABLE public.caregiver_shift_actuals ADD COLUMN IF NOT EXISTS excluded boolean NOT NULL DEFAULT false;

CREATE OR REPLACE FUNCTION public.remove_timesheet_entry_atomic(_family uuid, _sheet uuid, _entry uuid, _actor uuid, _member uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE t public.timesheets; m public.family_members; e public.timesheet_entries;
BEGIN
  PERFORM public.lock_timesheet_household(_family);
  SELECT * INTO t FROM public.timesheets WHERE id=_sheet AND family_id=_family FOR UPDATE;
  IF t.id IS NULL THEN RAISE EXCEPTION 'Timesheet not found'; END IF;
  IF _member IS NOT NULL THEN
    IF t.family_member_id IS DISTINCT FROM _member OR NOT EXISTS(SELECT 1 FROM public.family_users WHERE family_id=_family AND user_id=_actor AND family_member_id=_member) THEN RAISE EXCEPTION 'Timesheet not found'; END IF;
    SELECT * INTO m FROM public.family_members WHERE id=_member AND family_id=_family;
    IF m.id IS NULL OR NOT m.timesheets_enabled THEN RAISE EXCEPTION 'Timesheets are turned off for you in this household'; END IF;
    IF t.status NOT IN ('draft','needs_correction') THEN RAISE EXCEPTION 'This timesheet can''t be edited'; END IF;
  ELSE
    IF NOT EXISTS(SELECT 1 FROM public.family_users WHERE family_id=_family AND user_id=_actor AND role='owner') THEN RAISE EXCEPTION 'Only household owners can do that'; END IF;
    IF t.status <> 'submitted' THEN RAISE EXCEPTION 'Only submitted timesheets can have shifts removed'; END IF;
  END IF;
  SELECT * INTO e FROM public.timesheet_entries WHERE id=_entry AND timesheet_id=t.id FOR UPDATE;
  IF e.id IS NULL THEN RAISE EXCEPTION 'Entry not found'; END IF;
  IF coalesce(e.paid_hours,0) > 0 OR e.paid_note IS NOT NULL THEN RAISE EXCEPTION 'Paid shifts can''t be removed. Clear the payment first.'; END IF;
  IF e.is_manual THEN
    DELETE FROM public.timesheet_entries WHERE id=e.id;
  ELSE
    UPDATE public.timesheet_entries SET schedule_conflict_reason='excluded', schedule_conflict_at=NULL, note=NULL, actual_time_confirmed=false,
      actual_start=scheduled_start, actual_end=scheduled_end WHERE id=e.id;
  END IF;
END $$;
REVOKE ALL ON FUNCTION public.remove_timesheet_entry_atomic(uuid,uuid,uuid,uuid,uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.remove_timesheet_entry_atomic(uuid,uuid,uuid,uuid,uuid) TO service_role;