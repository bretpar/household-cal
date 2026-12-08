CREATE OR REPLACE FUNCTION public.save_timesheet_entry_atomic(_family uuid, _sheet uuid, _entry uuid, _actor uuid, _member uuid, _work_date date, _start timestamptz, _end timestamptz, _note text, _paid_hours numeric, _paid_note text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE t public.timesheets; m public.family_members; worked numeric;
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
  worked := extract(epoch from (_end - _start))/3600.0;
  IF _paid_hours IS NOT NULL AND (_paid_hours < 0 OR _paid_hours > worked + 0.005) THEN RAISE EXCEPTION 'Paid hours can''t exceed hours worked'; END IF;
  IF _entry IS NOT NULL THEN
    IF EXISTS (SELECT 1 FROM public.timesheet_entries WHERE id=_entry AND timesheet_id=t.id AND coalesce(paid_hours,0)>0 AND paid_hours+0.005>=extract(epoch FROM (actual_end-actual_start))/3600) THEN
      RAISE EXCEPTION 'Fully paid entries can''t be changed by caregivers';
    END IF;
    UPDATE public.timesheet_entries SET actual_start=_start, actual_end=_end, note=_note, paid_hours=_paid_hours, paid_note=_paid_note, actual_time_confirmed=true
    WHERE id=_entry AND timesheet_id=t.id;
    IF NOT FOUND THEN RAISE EXCEPTION 'Entry not found'; END IF;
  ELSE
    INSERT INTO public.timesheet_entries(timesheet_id,family_id,work_date,actual_start,actual_end,is_manual,note,paid_hours,paid_note)
    VALUES(t.id,_family,_work_date,_start,_end,true,_note,_paid_hours,_paid_note);
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.guard_timesheet_entry_write() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE t public.timesheets; sid uuid; fam uuid;
BEGIN
  sid:=CASE WHEN TG_OP='DELETE' THEN OLD.timesheet_id ELSE NEW.timesheet_id END;
  fam:=CASE WHEN TG_OP='DELETE' THEN OLD.family_id ELSE NEW.family_id END;
  PERFORM public.lock_timesheet_household(fam);
  SELECT * INTO t FROM public.timesheets WHERE id=sid FOR UPDATE;
  IF t.id IS NULL THEN
    IF TG_OP='DELETE' THEN RETURN OLD; END IF;
    RAISE EXCEPTION 'Timesheet not found';
  END IF;
  IF TG_OP<>'DELETE' AND NEW.family_id<>t.family_id THEN RAISE EXCEPTION 'Entry must belong to the timesheet household'; END IF;
  IF TG_OP='UPDATE' AND coalesce(OLD.paid_hours,0)>0 AND OLD.paid_hours+0.005>=extract(epoch FROM (OLD.actual_end-OLD.actual_start))/3600
     AND NOT (NEW.owner_edited_at IS DISTINCT FROM OLD.owner_edited_at
       AND NEW.owner_edited_by IS NOT NULL AND EXISTS(SELECT 1 FROM public.family_users WHERE family_id=t.family_id AND user_id=NEW.owner_edited_by AND role='owner')
       AND NEW.timesheet_id=OLD.timesheet_id AND NEW.event_id IS NOT DISTINCT FROM OLD.event_id
       AND NEW.occurrence_key IS NOT DISTINCT FROM OLD.occurrence_key AND NEW.work_date=OLD.work_date
       AND NEW.scheduled_title IS NOT DISTINCT FROM OLD.scheduled_title AND NEW.scheduled_start IS NOT DISTINCT FROM OLD.scheduled_start AND NEW.scheduled_end IS NOT DISTINCT FROM OLD.scheduled_end) THEN
    RAISE EXCEPTION 'Fully paid entries can''t be changed by caregivers';
  END IF;
  IF TG_OP='DELETE' AND coalesce(OLD.paid_hours,0)>0 AND OLD.paid_hours+0.005>=extract(epoch FROM (OLD.actual_end-OLD.actual_start))/3600 THEN
    RAISE EXCEPTION 'Fully paid entries can''t be changed by caregivers';
  END IF;
  IF t.status NOT IN ('draft','needs_correction') THEN
    IF TG_OP='UPDATE' AND t.status IN ('submitted','approved') AND NEW.owner_edited_at IS DISTINCT FROM OLD.owner_edited_at
       AND NEW.owner_edited_by IS NOT NULL AND EXISTS(SELECT 1 FROM public.family_users WHERE family_id=t.family_id AND user_id=NEW.owner_edited_by AND role='owner')
       AND NEW.timesheet_id=OLD.timesheet_id AND NEW.event_id IS NOT DISTINCT FROM OLD.event_id
       AND NEW.occurrence_key IS NOT DISTINCT FROM OLD.occurrence_key AND NEW.work_date=OLD.work_date
       AND NEW.scheduled_title IS NOT DISTINCT FROM OLD.scheduled_title AND NEW.scheduled_start IS NOT DISTINCT FROM OLD.scheduled_start AND NEW.scheduled_end IS NOT DISTINCT FROM OLD.scheduled_end THEN RETURN NEW; END IF;
    RAISE EXCEPTION 'Finalized timesheet entries cannot be refreshed or deleted';
  END IF;
  IF TG_OP='DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END $$;