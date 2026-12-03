CREATE OR REPLACE FUNCTION public.remove_independent_timesheet_shift_atomic(_user uuid, _shift uuid, _version uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE s public.caregiver_work_shifts;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'Service only'; END IF;
  PERFORM public.lock_caregiver_user(_user);
  SELECT * INTO s FROM public.caregiver_work_shifts WHERE id=_shift AND user_id=_user AND deleted_at IS NULL FOR UPDATE;
  IF NOT FOUND OR s.version IS DISTINCT FROM _version THEN RAISE EXCEPTION 'Reload the shift before deleting'; END IF;
  PERFORM public.mutate_caregiver_series(_user, s.id, s.version, 'only', true, s.client_id, s.start_at, s.end_at, '{}'::text[], NULL, NULL);
  INSERT INTO public.caregiver_shift_actuals(shift_id,user_id,actual_start,actual_end,confirmed,note,excluded)
  VALUES(s.id,_user,s.start_at,s.end_at,false,NULL,true)
  ON CONFLICT (shift_id) DO UPDATE SET actual_start=EXCLUDED.actual_start,actual_end=EXCLUDED.actual_end,confirmed=false,note=NULL,excluded=true;
END $$;
REVOKE ALL ON FUNCTION public.remove_independent_timesheet_shift_atomic(uuid,uuid,uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.remove_independent_timesheet_shift_atomic(uuid,uuid,uuid) TO service_role;

CREATE OR REPLACE FUNCTION public.remove_owner_timesheet_shift_atomic(_family uuid, _sheet uuid, _entry uuid, _actor uuid, _event uuid, _day date) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE e public.timesheet_entries; ev public.events;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'Service only'; END IF;
  PERFORM public.remove_timesheet_entry_atomic(_family,_sheet,_entry,_actor,NULL);
  SELECT * INTO e FROM public.timesheet_entries WHERE id=_entry AND timesheet_id=_sheet AND family_id=_family;
  IF e.id IS NULL OR e.is_manual OR e.event_id IS DISTINCT FROM _event OR e.work_date IS DISTINCT FROM _day THEN
    RAISE EXCEPTION 'The timesheet shift does not match this calendar occurrence';
  END IF;
  SELECT * INTO ev FROM public.events WHERE id=_event AND family_id=_family FOR UPDATE;
  IF ev.id IS NULL THEN RAISE EXCEPTION 'Calendar event not found'; END IF;
  IF EXISTS(SELECT 1 FROM public.calendar_sources WHERE id=ev.calendar_source_id AND provider='ics') THEN
    RAISE EXCEPTION 'This subscribed event is read only';
  END IF;
  IF ev.recurrence_rule IS NULL THEN
    DELETE FROM public.events WHERE id=ev.id AND family_id=_family;
  ELSE
    PERFORM public.merge_event_exclusions_atomic(_family,ev.id,ARRAY[_day],'app');
  END IF;
END $$;
REVOKE ALL ON FUNCTION public.remove_owner_timesheet_shift_atomic(uuid,uuid,uuid,uuid,uuid,date) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.remove_owner_timesheet_shift_atomic(uuid,uuid,uuid,uuid,uuid,date) TO service_role;