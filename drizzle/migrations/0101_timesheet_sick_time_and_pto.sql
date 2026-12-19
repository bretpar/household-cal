-- Sick Time and PTO hours on timesheet entries, stored apart from worked time.
-- Each caregiver gets the leave types a household Owner turns on; a shift may be full-day
-- leave (zero worked hours). Payment protections compare against payable hours
-- (worked + sick + PTO), which equals worked hours whenever no leave is recorded.
ALTER TABLE public.timesheet_entries
  ADD COLUMN IF NOT EXISTS sick_hours numeric NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS pto_hours numeric NOT NULL DEFAULT 0;
ALTER TABLE public.timesheet_entries
  ADD CONSTRAINT timesheet_entries_leave_range CHECK (sick_hours >= 0 AND sick_hours <= 24 AND pto_hours >= 0 AND pto_hours <= 24);
ALTER TABLE public.timesheet_entries DROP CONSTRAINT timesheet_entries_check;
ALTER TABLE public.timesheet_entries
  ADD CONSTRAINT timesheet_entries_check CHECK (actual_end > actual_start OR (actual_end = actual_start AND sick_hours + pto_hours > 0));
ALTER TABLE public.family_members
  ADD COLUMN IF NOT EXISTS sick_time_enabled boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS pto_enabled boolean NOT NULL DEFAULT false;

CREATE OR REPLACE FUNCTION public.timesheet_payable_hours(_start timestamptz, _end timestamptz, _sick numeric, _pto numeric) RETURNS numeric
LANGUAGE sql IMMUTABLE SET search_path = public AS $$
  SELECT extract(epoch FROM (_end - _start))/3600.0 + coalesce(_sick,0) + coalesce(_pto,0);
$$;

-- Shared validation for every entry save: range, per-caregiver enablement (existing hours may stay
-- or shrink after a type is turned off), zero worked time only with leave, paid cap on payable hours.
CREATE OR REPLACE FUNCTION public.assert_timesheet_leave(_member public.family_members, _start timestamptz, _end timestamptz,
  _sick numeric, _pto numeric, _old_sick numeric, _old_pto numeric, _paid numeric) RETURNS void
LANGUAGE plpgsql IMMUTABLE SET search_path = public AS $$
BEGIN
  IF _sick < 0 OR _sick > 24 OR _pto < 0 OR _pto > 24 THEN RAISE EXCEPTION 'Sick Time and PTO must be between 0 and 24 hours'; END IF;
  IF _sick > _old_sick AND NOT coalesce(_member.sick_time_enabled,false) THEN RAISE EXCEPTION 'Sick Time is not turned on for this caregiver'; END IF;
  IF _pto > _old_pto AND NOT coalesce(_member.pto_enabled,false) THEN RAISE EXCEPTION 'PTO is not turned on for this caregiver'; END IF;
  IF _end < _start OR (_end = _start AND _sick + _pto <= 0) THEN RAISE EXCEPTION 'Enter worked time, Sick Time or PTO for this shift'; END IF;
  IF _paid IS NOT NULL AND (_paid < 0 OR _paid > public.timesheet_payable_hours(_start,_end,_sick,_pto) + 0.005) THEN
    RAISE EXCEPTION '%', CASE WHEN _sick + _pto > 0 THEN 'Paid hours can''t exceed payable hours' ELSE 'Paid hours can''t exceed hours worked' END;
  END IF;
END $$;

REVOKE ALL ON FUNCTION public.timesheet_payable_hours(timestamptz,timestamptz,numeric,numeric) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.timesheet_payable_hours(timestamptz,timestamptz,numeric,numeric) TO service_role;
REVOKE ALL ON FUNCTION public.assert_timesheet_leave(public.family_members,timestamptz,timestamptz,numeric,numeric,numeric,numeric,numeric) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.assert_timesheet_leave(public.family_members,timestamptz,timestamptz,numeric,numeric,numeric,numeric,numeric) TO service_role;

CREATE OR REPLACE FUNCTION public.guard_timesheet_entry_write() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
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
  IF TG_OP='UPDATE' AND coalesce(OLD.paid_hours,0)>0 AND OLD.paid_hours+0.005>=public.timesheet_payable_hours(OLD.actual_start,OLD.actual_end,OLD.sick_hours,OLD.pto_hours)
     AND NOT (NEW.timesheet_id=OLD.timesheet_id AND NEW.actual_start IS NOT DISTINCT FROM OLD.actual_start AND NEW.actual_end IS NOT DISTINCT FROM OLD.actual_end
       AND NEW.note IS NOT DISTINCT FROM OLD.note AND NEW.paid_hours IS NOT DISTINCT FROM OLD.paid_hours AND NEW.paid_note IS NOT DISTINCT FROM OLD.paid_note
       AND NEW.sick_hours IS NOT DISTINCT FROM OLD.sick_hours AND NEW.pto_hours IS NOT DISTINCT FROM OLD.pto_hours
       AND NEW.actual_time_confirmed IS NOT DISTINCT FROM OLD.actual_time_confirmed)
     AND NOT (NEW.owner_edited_at IS DISTINCT FROM OLD.owner_edited_at
       AND NEW.owner_edited_by IS NOT NULL AND EXISTS(SELECT 1 FROM public.family_users WHERE family_id=t.family_id AND user_id=NEW.owner_edited_by AND role='owner')
       AND NEW.timesheet_id=OLD.timesheet_id AND NEW.event_id IS NOT DISTINCT FROM OLD.event_id
       AND NEW.occurrence_key IS NOT DISTINCT FROM OLD.occurrence_key AND NEW.work_date=OLD.work_date
       AND NEW.scheduled_title IS NOT DISTINCT FROM OLD.scheduled_title AND NEW.scheduled_start IS NOT DISTINCT FROM OLD.scheduled_start AND NEW.scheduled_end IS NOT DISTINCT FROM OLD.scheduled_end) THEN
    RAISE EXCEPTION 'Fully paid entries can''t be changed by caregivers';
  END IF;
  IF TG_OP='DELETE' AND coalesce(OLD.paid_hours,0)>0 AND OLD.paid_hours+0.005>=public.timesheet_payable_hours(OLD.actual_start,OLD.actual_end,OLD.sick_hours,OLD.pto_hours) THEN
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

-- NULL leave arguments keep the stored hours, so callers that predate leave never erase it.
DROP FUNCTION IF EXISTS public.save_timesheet_entry_atomic(uuid,uuid,uuid,uuid,uuid,date,timestamptz,timestamptz,text,numeric,text);
CREATE FUNCTION public.save_timesheet_entry_atomic(_family uuid, _sheet uuid, _entry uuid, _actor uuid, _member uuid, _work_date date, _start timestamptz, _end timestamptz, _note text, _paid_hours numeric, _paid_note text, _sick_hours numeric DEFAULT NULL, _pto_hours numeric DEFAULT NULL) RETURNS void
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

DROP FUNCTION IF EXISTS public.owner_save_managed_entry_atomic(uuid,uuid,uuid,uuid,date,timestamptz,timestamptz,text,numeric,text);
CREATE FUNCTION public.owner_save_managed_entry_atomic(_family uuid, _sheet uuid, _entry uuid, _actor uuid, _work_date date, _start timestamptz, _end timestamptz, _note text, _paid_hours numeric, _paid_note text, _sick_hours numeric DEFAULT NULL, _pto_hours numeric DEFAULT NULL) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE t public.timesheets; m public.family_members; prev public.timesheet_entries; sick numeric; pto numeric;
BEGIN
  PERFORM public.lock_timesheet_household(_family);
  IF NOT EXISTS(SELECT 1 FROM public.family_users WHERE family_id=_family AND user_id=_actor AND role='owner') THEN RAISE EXCEPTION 'Only household owners can do that'; END IF;
  SELECT * INTO t FROM public.timesheets WHERE id=_sheet AND family_id=_family FOR UPDATE;
  IF t.id IS NULL THEN RAISE EXCEPTION 'Timesheet not found'; END IF;
  SELECT * INTO m FROM public.family_members WHERE id=t.family_member_id AND family_id=_family;
  IF m.id IS NULL OR m.role<>'caregiver' OR NOT m.timesheets_enabled THEN RAISE EXCEPTION 'Caregiver not found'; END IF;
  IF EXISTS(SELECT 1 FROM public.family_users WHERE family_id=_family AND family_member_id=t.family_member_id) THEN RAISE EXCEPTION 'This caregiver signs in and submits her own timesheet'; END IF;
  IF t.status NOT IN ('draft','needs_correction') THEN RAISE EXCEPTION 'This timesheet can''t be edited'; END IF;
  IF _work_date < t.period_start OR _work_date > t.period_end THEN RAISE EXCEPTION 'Pick a date inside this pay period'; END IF;
  IF _entry IS NOT NULL THEN
    SELECT * INTO prev FROM public.timesheet_entries WHERE id=_entry AND timesheet_id=t.id FOR UPDATE;
    IF prev.id IS NULL THEN RAISE EXCEPTION 'Entry not found'; END IF;
  END IF;
  sick := coalesce(_sick_hours, prev.sick_hours, 0); pto := coalesce(_pto_hours, prev.pto_hours, 0);
  PERFORM public.assert_timesheet_leave(m, _start, _end, sick, pto, coalesce(prev.sick_hours,0), coalesce(prev.pto_hours,0), _paid_hours);
  IF _entry IS NOT NULL THEN
    UPDATE public.timesheet_entries SET actual_start=_start, actual_end=_end, note=_note, paid_hours=_paid_hours, paid_note=_paid_note, sick_hours=sick, pto_hours=pto, actual_time_confirmed=true, owner_edited_at=now(), owner_edited_by=_actor
    WHERE id=_entry AND timesheet_id=t.id;
  ELSE
    INSERT INTO public.timesheet_entries(timesheet_id,family_id,work_date,actual_start,actual_end,is_manual,note,paid_hours,paid_note,sick_hours,pto_hours,owner_edited_at,owner_edited_by)
    VALUES(t.id,_family,_work_date,_start,_end,true,_note,_paid_hours,_paid_note,sick,pto,now(),_actor);
  END IF;
END $$;
REVOKE ALL ON FUNCTION public.owner_save_managed_entry_atomic(uuid,uuid,uuid,uuid,date,timestamptz,timestamptz,text,numeric,text,numeric,numeric) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.owner_save_managed_entry_atomic(uuid,uuid,uuid,uuid,date,timestamptz,timestamptz,text,numeric,text,numeric,numeric) TO service_role;

CREATE OR REPLACE FUNCTION public.correct_timesheet_entry_atomic(_family uuid, _sheet uuid, _entry uuid, _actor uuid, _patch jsonb) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE t public.timesheets; e public.timesheet_entries; m public.family_members; tz text; entries jsonb; sick numeric; pto numeric;
BEGIN
  PERFORM public.lock_timesheet_household(_family);
  SELECT * INTO t FROM public.timesheets WHERE id=_sheet AND family_id=_family FOR UPDATE;
  IF t.id IS NULL OR t.status NOT IN ('submitted','approved') THEN RAISE EXCEPTION 'Only submitted or approved timesheets can be edited'; END IF;
  IF NOT EXISTS(SELECT 1 FROM public.family_users WHERE family_id=_family AND user_id=_actor AND role='owner') THEN RAISE EXCEPTION 'Only household owners can do that'; END IF;
  SELECT * INTO e FROM public.timesheet_entries WHERE id=_entry AND timesheet_id=_sheet FOR UPDATE;
  IF e.id IS NULL THEN RAISE EXCEPTION 'Entry not found'; END IF;
  SELECT * INTO m FROM public.family_members WHERE id=t.family_member_id AND family_id=_family;
  sick := coalesce((_patch->>'sick_hours')::numeric, e.sick_hours); pto := coalesce((_patch->>'pto_hours')::numeric, e.pto_hours);
  PERFORM public.assert_timesheet_leave(m, (_patch->>'actual_start')::timestamptz, (_patch->>'actual_end')::timestamptz, sick, pto, e.sick_hours, e.pto_hours,
    CASE WHEN _patch ? 'paid_hours' THEN (_patch->>'paid_hours')::numeric ELSE e.paid_hours END);
  UPDATE public.timesheet_entries SET actual_start=(_patch->>'actual_start')::timestamptz,actual_end=(_patch->>'actual_end')::timestamptz,
    note=_patch->>'note',paid_hours=CASE WHEN _patch ? 'paid_hours' THEN (_patch->>'paid_hours')::numeric ELSE paid_hours END,
    paid_note=CASE WHEN _patch ? 'paid_note' THEN _patch->>'paid_note' ELSE paid_note END,
    sick_hours=sick, pto_hours=pto,
    caregiver_actual_start=CASE WHEN e.owner_edited_at IS NULL THEN e.actual_start ELSE caregiver_actual_start END,
    caregiver_actual_end=CASE WHEN e.owner_edited_at IS NULL THEN e.actual_end ELSE caregiver_actual_end END,
    caregiver_note=CASE WHEN e.owner_edited_at IS NULL THEN e.note ELSE caregiver_note END,
    owner_edited_at=clock_timestamp(),owner_edited_by=_actor,actual_time_confirmed=true WHERE id=e.id;
  SELECT coalesce(t.snapshot->>'time_zone',nullif(timezone,''),'America/Los_Angeles') INTO tz FROM public.families WHERE id=_family;
  SELECT coalesce(jsonb_agg(to_jsonb(x) || jsonb_build_object(
    'actual_start_local',to_char(x.actual_start AT TIME ZONE tz,'HH24:MI'),'actual_end_local',to_char(x.actual_end AT TIME ZONE tz,'HH24:MI')) ||
    CASE WHEN p.value IS NULL THEN '{}'::jsonb ELSE jsonb_build_object(
      'scheduled_start',p.value->'scheduled_start','scheduled_end',p.value->'scheduled_end',
      'submitted_scheduled_start',p.value->'submitted_scheduled_start','submitted_scheduled_end',p.value->'submitted_scheduled_end',
      'caregiver_adjusted',p.value->'caregiver_adjusted') END ORDER BY x.actual_start,x.id),'[]'::jsonb)
    INTO entries FROM public.timesheet_entries x LEFT JOIN LATERAL
      (SELECT value FROM jsonb_array_elements(coalesce(t.snapshot->'entries','[]'::jsonb)) WHERE value->>'id'=x.id::text LIMIT 1) p ON true
    WHERE x.timesheet_id=t.id;
  UPDATE public.timesheets SET snapshot=coalesce(t.snapshot,'{}'::jsonb) || jsonb_build_object('time_zone',tz,'entries',entries),
    submitted_snapshot=coalesce(t.submitted_snapshot,t.snapshot),owner_edited_at=clock_timestamp(),owner_edited_by=_actor WHERE id=t.id;
END $$;

-- Conflict resolution: "fully paid" compares against payable hours.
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
  fully_paid := coalesce(e.paid_hours,0)>0 AND e.paid_hours+0.005>=public.timesheet_payable_hours(e.actual_start,e.actual_end,e.sick_hours,e.pto_hours);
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