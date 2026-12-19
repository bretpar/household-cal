CREATE OR REPLACE FUNCTION public.save_timesheet_entry_atomic(_family uuid, _sheet uuid, _entry uuid, _actor uuid, _member uuid, _work_date date, _start timestamptz, _end timestamptz, _note text, _paid_hours numeric, _paid_note text, _sick_hours numeric DEFAULT NULL, _pto_hours numeric DEFAULT NULL) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE t public.timesheets; m public.family_members; prev public.timesheet_entries; sick numeric; pto numeric;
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
  IF m.timesheet_start_date IS NOT NULL AND t.period_end < m.timesheet_start_date THEN RAISE EXCEPTION 'This pay period is before your Timesheet start date'; END IF;
  IF _work_date < t.period_start OR _work_date > t.period_end THEN RAISE EXCEPTION 'Pick a date inside this pay period'; END IF;
  IF _entry IS NOT NULL THEN
    SELECT * INTO prev FROM public.timesheet_entries WHERE id=_entry AND timesheet_id=t.id FOR UPDATE;
    IF prev.id IS NULL THEN RAISE EXCEPTION 'Entry not found'; END IF;
  END IF;
  IF _paid_hours IS NOT NULL OR _paid_note IS NOT NULL THEN
    RAISE EXCEPTION 'Only household owners can change payments';
  END IF;
  -- Omitted/null payment arguments never clear owner-recorded payments.
  _paid_hours := prev.paid_hours; _paid_note := prev.paid_note;
  sick := coalesce(_sick_hours, prev.sick_hours, 0); pto := coalesce(_pto_hours, prev.pto_hours, 0);
  PERFORM public.assert_timesheet_leave(m, _start, _end, sick, pto, coalesce(prev.sick_hours,0), coalesce(prev.pto_hours,0), _paid_hours);
  IF _entry IS NOT NULL THEN
    IF coalesce(prev.paid_hours,0)>0 AND prev.paid_hours+0.005>=public.timesheet_payable_hours(prev.actual_start,prev.actual_end,prev.sick_hours,prev.pto_hours) THEN
      RAISE EXCEPTION 'Fully paid entries can''t be changed by caregivers';
    END IF;
    UPDATE public.timesheet_entries SET actual_start=_start, actual_end=_end, note=_note, paid_hours=_paid_hours, paid_note=_paid_note, sick_hours=sick, pto_hours=pto, actual_time_confirmed=true
    WHERE id=_entry AND timesheet_id=t.id;
  ELSE
    INSERT INTO public.timesheet_entries(timesheet_id,family_id,work_date,actual_start,actual_end,is_manual,note,paid_hours,paid_note,sick_hours,pto_hours)
    VALUES(t.id,_family,_work_date,_start,_end,true,_note,_paid_hours,_paid_note,sick,pto);
  END IF;
END $$;
REVOKE ALL ON FUNCTION public.save_timesheet_entry_atomic(uuid,uuid,uuid,uuid,uuid,date,timestamptz,timestamptz,text,numeric,text,numeric,numeric) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.save_timesheet_entry_atomic(uuid,uuid,uuid,uuid,uuid,date,timestamptz,timestamptz,text,numeric,text,numeric,numeric) TO service_role;