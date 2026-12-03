CREATE OR REPLACE FUNCTION public.remove_timesheet_entry_atomic(_family uuid, _sheet uuid, _entry uuid, _actor uuid, _member uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE t public.timesheets; m public.family_members; e public.timesheet_entries; tz text; entries jsonb;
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
  IF t.status='submitted' THEN
    SELECT coalesce(nullif(timezone,''),'America/Los_Angeles') INTO tz FROM public.families WHERE id=_family;
    SELECT coalesce(jsonb_agg(to_jsonb(x) || jsonb_build_object(
      'actual_start_local',to_char(x.actual_start AT TIME ZONE tz,'HH24:MI'), 'actual_end_local',to_char(x.actual_end AT TIME ZONE tz,'HH24:MI'),
      'submitted_scheduled_start',x.scheduled_start, 'submitted_scheduled_end',x.scheduled_end,
      'caregiver_adjusted',NOT x.is_manual AND x.actual_time_confirmed AND x.scheduled_start IS NOT NULL AND x.scheduled_end IS NOT NULL AND
        (date_trunc('minute',x.actual_start)<>date_trunc('minute',x.scheduled_start) OR date_trunc('minute',x.actual_end)<>date_trunc('minute',x.scheduled_end))
    ) ORDER BY x.actual_start,x.id),'[]'::jsonb) INTO entries FROM public.timesheet_entries x WHERE timesheet_id=t.id;
    UPDATE public.timesheets SET snapshot=jsonb_set(coalesce(snapshot,'{}'::jsonb),'{entries}',entries,true) WHERE id=t.id;
  END IF;
END $$;
REVOKE ALL ON FUNCTION public.remove_timesheet_entry_atomic(uuid,uuid,uuid,uuid,uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.remove_timesheet_entry_atomic(uuid,uuid,uuid,uuid,uuid) TO service_role;

CREATE OR REPLACE FUNCTION public.refresh_timesheet_atomic(_family uuid, _member uuid, _settings jsonb, _timezone text, _today date, _start date, _end date, _shifts jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE cfg jsonb; tz text; m public.family_members; t public.timesheets; sh jsonb; e public.timesheet_entries;
BEGIN
  PERFORM public.lock_timesheet_household(_family);
  SELECT jsonb_build_object('frequency', frequency, 'anchor_date', anchor_date::text, 'semimonthly_first_end', semimonthly_first_end) INTO cfg FROM public.timesheet_settings WHERE family_id = _family;
  cfg := coalesce(cfg, '{"frequency":"biweekly","anchor_date":"2026-01-04","semimonthly_first_end":15}'::jsonb);
  SELECT coalesce(nullif(timezone,''), 'America/Los_Angeles') INTO tz FROM public.families WHERE id = _family;
  IF cfg IS DISTINCT FROM _settings OR tz IS DISTINCT FROM _timezone OR (clock_timestamp() AT TIME ZONE tz)::date <> _today THEN RAISE EXCEPTION 'Timesheet schedule changed. Refresh and try again.'; END IF;
  SELECT * INTO m FROM public.family_members WHERE id = _member AND family_id = _family;
  IF m.id IS NULL THEN RAISE EXCEPTION 'Caregiver not found'; END IF;
  SELECT * INTO t FROM public.timesheets WHERE family_id = _family AND family_member_id = _member AND period_start = _start FOR UPDATE;
  IF t.id IS NULL THEN
    IF EXISTS (SELECT 1 FROM public.timesheets WHERE family_id = _family AND family_member_id = _member AND period_start <= _end AND period_end >= _start) THEN RAISE EXCEPTION 'This period overlaps existing timesheet history. No time card was created.'; END IF;
    INSERT INTO public.timesheets(family_id,family_member_id,caregiver_name,period_start,period_end) VALUES (_family,_member,m.name,_start,_end) RETURNING * INTO t;
  END IF;
  IF t.status NOT IN ('draft','needs_correction') THEN RETURN to_jsonb(t); END IF;
  FOR sh IN SELECT * FROM jsonb_array_elements(_shifts) LOOP
    IF (sh->>'work_date')::date < t.period_start OR (sh->>'work_date')::date > t.period_end OR (m.timesheet_start_date IS NOT NULL AND (sh->>'work_date')::date < m.timesheet_start_date) THEN CONTINUE; END IF;
    SELECT * INTO e FROM public.timesheet_entries WHERE timesheet_id=t.id AND occurrence_key=sh->>'occurrence_key' FOR UPDATE;
    IF e.id IS NULL THEN
      INSERT INTO public.timesheet_entries(timesheet_id,family_id,event_id,occurrence_key,work_date,scheduled_title,scheduled_start,scheduled_end,actual_start,actual_end)
      VALUES(t.id,_family,(sh->>'event_id')::uuid,sh->>'occurrence_key',(sh->>'work_date')::date,sh->>'title',(sh->>'start')::timestamptz,(sh->>'end')::timestamptz,(sh->>'start')::timestamptz,(sh->>'end')::timestamptz);
    ELSE
      UPDATE public.timesheet_entries SET scheduled_title=sh->>'title', scheduled_start=(sh->>'start')::timestamptz, scheduled_end=(sh->>'end')::timestamptz,
        actual_start=CASE WHEN NOT actual_time_confirmed AND coalesce(paid_hours,0)=0 AND paid_note IS NULL THEN (sh->>'start')::timestamptz ELSE actual_start END,
        actual_end=CASE WHEN NOT actual_time_confirmed AND coalesce(paid_hours,0)=0 AND paid_note IS NULL THEN (sh->>'end')::timestamptz ELSE actual_end END WHERE id=e.id;
    END IF;
  END LOOP;
  DELETE FROM public.timesheet_entries entry_row WHERE entry_row.timesheet_id=t.id AND NOT entry_row.is_manual AND entry_row.occurrence_key IS NOT NULL
    AND NOT entry_row.actual_time_confirmed AND entry_row.note IS NULL AND coalesce(entry_row.paid_hours,0)=0 AND entry_row.paid_note IS NULL AND entry_row.owner_edited_at IS NULL
    AND entry_row.schedule_conflict_reason IS DISTINCT FROM 'excluded'
    AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(_shifts) shift_item WHERE shift_item->>'occurrence_key'=entry_row.occurrence_key);
  UPDATE public.timesheet_entries x SET schedule_conflict_at=coalesce(x.schedule_conflict_at, clock_timestamp()), schedule_conflict_reason='moved'
    WHERE x.timesheet_id=t.id AND NOT x.is_manual AND x.occurrence_key IS NOT NULL
      AND x.schedule_conflict_reason IS DISTINCT FROM 'excluded'
      AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(_shifts) moved_item WHERE moved_item->>'occurrence_key'=x.occurrence_key);
  UPDATE public.timesheet_entries x SET
    schedule_conflict_reason=CASE WHEN x.schedule_conflict_reason IN ('acknowledged','excluded') THEN x.schedule_conflict_reason WHEN d.classification='proven' THEN 'duplicate_of_finalized' WHEN d.classification='suspected' THEN 'suspected_duplicate' ELSE NULL END,
    schedule_conflict_at=CASE WHEN x.schedule_conflict_reason IN ('acknowledged','excluded') THEN NULL WHEN d.classification IS NOT NULL THEN coalesce(x.schedule_conflict_at,clock_timestamp()) ELSE NULL END
  FROM (SELECT y.id,public.timesheet_entry_duplicate_classification(y.id,tz) AS classification FROM public.timesheet_entries y WHERE y.timesheet_id=t.id AND NOT y.is_manual AND y.event_id IS NOT NULL
    AND EXISTS (SELECT 1 FROM jsonb_array_elements(_shifts) cur_item WHERE cur_item->>'occurrence_key'=y.occurrence_key)) d WHERE x.id=d.id;
  IF t.status='draft' AND EXISTS (SELECT 1 FROM public.timesheet_entries WHERE timesheet_id=t.id AND schedule_conflict_at IS NOT NULL) THEN UPDATE public.timesheets SET status='needs_correction' WHERE id=t.id RETURNING * INTO t; END IF;
  RETURN to_jsonb(t);
END $$;
REVOKE ALL ON FUNCTION public.refresh_timesheet_atomic(uuid,uuid,jsonb,text,date,date,date,jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.refresh_timesheet_atomic(uuid,uuid,jsonb,text,date,date,date,jsonb) TO service_role;