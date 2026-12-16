-- Conflict resolution keeps payment records: "Remove"/"Don't count" never drops a shift that
-- carries a payment or payment note, and a household Owner can keep a fully paid moved shift
-- as worked time (caregivers still cannot change fully paid entries).
CREATE OR REPLACE FUNCTION public.resolve_timesheet_conflict_atomic(_family uuid, _sheet uuid, _entry uuid, _actor uuid, _member uuid, _action text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE t public.timesheets; e public.timesheet_entries; is_owner boolean; fully_paid boolean; has_payment boolean;
BEGIN
  PERFORM public.lock_timesheet_household(_family);
  SELECT * INTO t FROM public.timesheets WHERE id=_sheet AND family_id=_family FOR UPDATE;
  IF t.id IS NULL THEN RAISE EXCEPTION 'Timesheet not found'; END IF;
  is_owner := EXISTS (SELECT 1 FROM public.family_users WHERE family_id=_family AND user_id=_actor AND role='owner');
  IF t.status NOT IN ('draft','needs_correction') THEN RAISE EXCEPTION 'This timesheet can''t be edited'; END IF;
  SELECT * INTO e FROM public.timesheet_entries WHERE id=_entry AND timesheet_id=t.id FOR UPDATE;
  IF e.id IS NULL OR e.schedule_conflict_at IS NULL THEN RAISE EXCEPTION 'Nothing to resolve on this shift'; END IF;
  fully_paid := coalesce(e.paid_hours,0)>0 AND e.paid_hours+0.005>=extract(epoch FROM (e.actual_end-e.actual_start))/3600;
  has_payment := coalesce(e.paid_hours,0)>0 OR e.paid_note IS NOT NULL;
  IF e.schedule_conflict_reason='moved' THEN
    IF _member IS NOT NULL THEN
      IF t.family_member_id<>_member OR NOT EXISTS (SELECT 1 FROM public.family_users WHERE family_id=_family AND user_id=_actor AND family_member_id=_member) THEN RAISE EXCEPTION 'Timesheet not found'; END IF;
      IF fully_paid THEN RAISE EXCEPTION 'Fully paid entries can''t be changed by caregivers'; END IF;
    ELSIF NOT is_owner
       OR NOT EXISTS (SELECT 1 FROM public.family_members WHERE id=t.family_member_id AND family_id=_family AND timesheets_enabled)
       -- a sign-in caregiver resolves their own moved shifts, except fully paid ones, which only an Owner may settle
       OR (NOT fully_paid AND EXISTS (SELECT 1 FROM public.family_users WHERE family_id=_family AND family_member_id=t.family_member_id)) THEN
      RAISE EXCEPTION 'Timesheet not found';
    END IF;
    IF _action='keep' THEN
      UPDATE public.timesheet_entries SET is_manual=true, occurrence_key=NULL, schedule_conflict_at=NULL, schedule_conflict_reason=NULL WHERE id=e.id;
    ELSIF _action='discard' THEN
      IF has_payment THEN RAISE EXCEPTION 'Paid shifts can''t be removed. Clear the payment first.'; END IF;
      DELETE FROM public.timesheet_entries WHERE id=e.id;
    ELSE RAISE EXCEPTION 'Unsupported resolution'; END IF;
  ELSE
    IF NOT is_owner THEN RAISE EXCEPTION 'A household owner needs to review this shift'; END IF;
    IF _action='keep' THEN
      UPDATE public.timesheet_entries SET schedule_conflict_at=NULL, schedule_conflict_reason='acknowledged', owner_edited_at=clock_timestamp(), owner_edited_by=_actor WHERE id=e.id;
    ELSIF _action='discard' THEN
      IF has_payment THEN RAISE EXCEPTION 'Paid shifts can''t be removed. Clear the payment first.'; END IF;
      UPDATE public.timesheet_entries SET schedule_conflict_at=NULL, schedule_conflict_reason='excluded', owner_edited_at=clock_timestamp(), owner_edited_by=_actor WHERE id=e.id;
    ELSE RAISE EXCEPTION 'Unsupported resolution'; END IF;
  END IF;
  PERFORM public.restore_auto_flagged_timesheet(t.id);
END $$;
REVOKE ALL ON FUNCTION public.resolve_timesheet_conflict_atomic(uuid,uuid,uuid,uuid,uuid,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.resolve_timesheet_conflict_atomic(uuid,uuid,uuid,uuid,uuid,text) TO service_role;