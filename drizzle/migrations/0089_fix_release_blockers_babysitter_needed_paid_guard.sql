CREATE TABLE public.event_babysitter_needs (
  event_id uuid PRIMARY KEY REFERENCES public.events(id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED,
  family_id uuid NOT NULL REFERENCES public.families(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX event_babysitter_needs_family_idx ON public.event_babysitter_needs(family_id);
GRANT SELECT, INSERT, DELETE ON public.event_babysitter_needs TO authenticated;
GRANT ALL ON public.event_babysitter_needs TO service_role;
ALTER TABLE public.event_babysitter_needs ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Household managers read babysitter needs" ON public.event_babysitter_needs FOR SELECT TO authenticated
  USING (public.family_role_of(family_id) IN ('owner','editor'));
CREATE POLICY "Household managers add babysitter needs" ON public.event_babysitter_needs FOR INSERT TO authenticated
  WITH CHECK (public.family_role_of(family_id) IN ('owner','editor') AND EXISTS (SELECT 1 FROM public.events e WHERE e.id=event_id AND e.family_id=event_babysitter_needs.family_id));
CREATE POLICY "Household managers clear babysitter needs" ON public.event_babysitter_needs FOR DELETE TO authenticated
  USING (public.family_role_of(family_id) IN ('owner','editor'));

INSERT INTO public.event_babysitter_needs(event_id,family_id) SELECT id,family_id FROM public.events WHERE babysitter_needed ON CONFLICT DO NOTHING;

-- Compatibility: writes of the old column move into the manager-only table; the column itself stays false so event readers never see it.
CREATE OR REPLACE FUNCTION public.move_babysitter_needed_flag() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
BEGIN
  IF NEW.babysitter_needed THEN
    IF auth.role()='service_role' OR public.family_role_of(NEW.family_id) IN ('owner','editor') THEN
      INSERT INTO public.event_babysitter_needs(event_id,family_id) VALUES(NEW.id,NEW.family_id) ON CONFLICT DO NOTHING;
    END IF;
    NEW.babysitter_needed := false;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER events_move_babysitter_needed BEFORE INSERT OR UPDATE OF babysitter_needed ON public.events
  FOR EACH ROW EXECUTE FUNCTION public.move_babysitter_needed_flag();
UPDATE public.events SET babysitter_needed=false WHERE babysitter_needed;
COMMENT ON COLUMN public.events.babysitter_needed IS 'DEPRECATED: always false; replaced by public.event_babysitter_needs (manager-only).';

-- Paid-entry guard: allow trusted refreshes that leave actual hours, notes and payment fields untouched.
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
     AND NOT (NEW.timesheet_id=OLD.timesheet_id AND NEW.actual_start IS NOT DISTINCT FROM OLD.actual_start AND NEW.actual_end IS NOT DISTINCT FROM OLD.actual_end
       AND NEW.note IS NOT DISTINCT FROM OLD.note AND NEW.paid_hours IS NOT DISTINCT FROM OLD.paid_hours AND NEW.paid_note IS NOT DISTINCT FROM OLD.paid_note
       AND NEW.actual_time_confirmed IS NOT DISTINCT FROM OLD.actual_time_confirmed)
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

CREATE OR REPLACE FUNCTION public.split_calendar_event_atomic(_event uuid, _day date, _scope text, _input jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE original public.events; replacement uuid; family uuid; source uuid; childcare uuid; member_id uuid; days text[]; assignment jsonb; inherited public.babysitter_shifts; caregiver uuid; login_id uuid; flag boolean;
BEGIN
  SELECT family_id INTO family FROM public.events WHERE id=_event;
  IF family IS NULL OR (auth.uid() IS NULL AND auth.role() IS DISTINCT FROM 'service_role') THEN RAISE EXCEPTION 'Event not found'; END IF;
  PERFORM public.lock_timesheet_household(family);
  IF auth.role() IS DISTINCT FROM 'service_role' AND NOT EXISTS (SELECT 1 FROM public.family_users WHERE family_id=family AND user_id=auth.uid() AND role IN ('owner','editor')) THEN RAISE EXCEPTION 'You do not have permission to change this calendar'; END IF;
  SELECT * INTO original FROM public.events WHERE id=_event AND family_id=family FOR UPDATE;
  IF original.id IS NULL OR original.recurrence_rule IS NULL OR _scope NOT IN ('this','future') OR _scope IS NULL OR _day IS NULL THEN RAISE EXCEPTION 'This recurring event changed. Refresh and try again.'; END IF;
  IF _day = ANY(original.excluded_dates) OR (original.recurrence_until IS NOT NULL AND _day > original.recurrence_until) THEN RAISE EXCEPTION 'This occurrence was already changed. Refresh and try again.'; END IF;
  IF EXISTS (SELECT 1 FROM public.calendar_sources WHERE id=original.calendar_source_id AND provider='ics') THEN RAISE EXCEPTION 'This subscribed event is read only'; END IF;
  source := coalesce((_input->>'calendar_source_id')::uuid, original.calendar_source_id);
  IF source IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.calendar_sources WHERE id=source AND family_id=family) THEN RAISE EXCEPTION 'Calendar not found'; END IF;
  IF source IS DISTINCT FROM original.calendar_source_id AND NOT EXISTS (SELECT 1 FROM public.calendar_sources WHERE id=source AND family_id=family AND active AND (provider='google' OR (provider='local' AND calendar_kind IN ('household_default','custom')))) THEN RAISE EXCEPTION 'That calendar cannot receive new events'; END IF;
  IF nullif(btrim(_input->>'title'),'') IS NULL OR jsonb_typeof(_input->'member_ids') IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'Invalid event'; END IF;
  IF (_input->>'category_id') IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.event_categories WHERE id=(_input->>'category_id')::uuid AND family_id=family) THEN RAISE EXCEPTION 'Category not found'; END IF;
  SELECT babysitter_calendar_source_id INTO childcare FROM public.families WHERE id=family;
  assignment := _input->'babysitter_assignment';
  IF assignment IS NULL THEN
    SELECT * INTO inherited FROM public.babysitter_shifts WHERE event_id=original.id AND family_id=family;
    IF inherited.id IS NOT NULL THEN
      assignment := CASE inherited.assignment WHEN 'caregiver' THEN jsonb_build_object('kind','caregiver','family_member_id',inherited.assignee_member_id) WHEN 'other' THEN jsonb_build_object('kind','other','name',inherited.assignee_name) ELSE '{"kind":"none"}'::jsonb END;
    END IF;
  END IF;
  INSERT INTO public.events(family_id,calendar_source_id,title,start_at,end_at,all_day,location,notes,event_type,category_id,recurrence_rule,recurrence_until,split_from_event_id,split_from_date,created_by,babysitter_needed)
  VALUES(family,source,btrim(_input->>'title'),(_input->>'start_at')::timestamptz,(_input->>'end_at')::timestamptz,(_input->>'all_day')::boolean,_input->>'location',_input->>'notes',(_input->>'event_type')::public.event_type,(_input->>'category_id')::uuid,CASE WHEN _scope='this' THEN NULL ELSE _input->>'recurrence_rule' END,CASE WHEN _scope='this' OR _input->>'recurrence_rule' IS NULL THEN NULL ELSE (_input->>'recurrence_until')::date END,original.id,_day,auth.uid(),false) RETURNING id INTO replacement;
  flag := CASE WHEN _input ? 'babysitter_needed' AND jsonb_typeof(_input->'babysitter_needed')='boolean' THEN (_input->>'babysitter_needed')::boolean
    ELSE EXISTS(SELECT 1 FROM public.event_babysitter_needs WHERE event_id=original.id) END;
  IF flag THEN INSERT INTO public.event_babysitter_needs(event_id,family_id) VALUES(replacement,family) ON CONFLICT DO NOTHING; END IF;
  FOR member_id IN SELECT value::uuid FROM jsonb_array_elements_text(_input->'member_ids') LOOP
    IF NOT EXISTS (SELECT 1 FROM public.family_members WHERE id=member_id AND family_id=family) THEN RAISE EXCEPTION 'Family member not found'; END IF;
    days := NULL;
    IF _scope='future' AND jsonb_typeof(_input->'member_weekdays'->(member_id::text))='array' THEN
      SELECT array_agg(value) INTO days FROM jsonb_array_elements_text(_input->'member_weekdays'->(member_id::text));
    END IF;
    INSERT INTO public.event_members(event_id,family_member_id,weekdays) VALUES(replacement,member_id,days);
  END LOOP;
  IF source=childcare AND assignment IS NOT NULL THEN
    IF assignment->>'kind'='caregiver' THEN
      caregiver := (assignment->>'family_member_id')::uuid;
      IF caregiver IS NULL AND assignment->>'family_user_id' IS NOT NULL THEN SELECT family_member_id INTO caregiver FROM public.family_users WHERE id=(assignment->>'family_user_id')::uuid AND family_id=family; END IF;
      IF NOT EXISTS (SELECT 1 FROM public.family_members WHERE id=caregiver AND family_id=family AND role='caregiver' AND active AND removed_at IS NULL) THEN RAISE EXCEPTION 'Choose an active caregiver'; END IF;
      SELECT p.family_user_id INTO login_id FROM public.babysitter_access_profiles p JOIN public.family_users u ON u.id=p.family_user_id WHERE p.family_id=family AND u.family_id=family AND u.family_member_id=caregiver LIMIT 1;
      INSERT INTO public.babysitter_shifts(family_id,event_id,assignment,assignee_member_id,family_user_id) VALUES(family,replacement,'caregiver',caregiver,login_id);
    ELSIF assignment->>'kind'='other' THEN
      IF nullif(btrim(assignment->>'name'),'') IS NULL THEN RAISE EXCEPTION 'Enter the babysitter name'; END IF;
      INSERT INTO public.babysitter_shifts(family_id,event_id,assignment,assignee_name) VALUES(family,replacement,'other',left(btrim(assignment->>'name'),120));
    ELSIF assignment->>'kind'='none' THEN
      -- Legacy unassigned originals without a shift row stay without one.
      IF inherited.id IS NOT NULL OR EXISTS(SELECT 1 FROM public.babysitter_shifts WHERE event_id=original.id AND family_id=family) THEN INSERT INTO public.babysitter_shifts(family_id,event_id,assignment) VALUES(family,replacement,'none'); END IF;
    ELSE RAISE EXCEPTION 'Invalid caregiver assignment'; END IF;
  END IF;
  IF _scope='this' THEN
    UPDATE public.events SET excluded_dates=array_append(coalesce(excluded_dates,'{}'::date[]),_day) WHERE id=original.id;
  ELSE
    UPDATE public.events SET recurrence_until=_day-1 WHERE id=original.id;
  END IF;
  RETURN replacement;
END $function$;

CREATE OR REPLACE FUNCTION public.google_apply_exception_atomic(_family uuid, _source uuid, _parent uuid, _day date, _event jsonb, _member_ids jsonb)
 RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE parent public.events; shift public.babysitter_shifts; replacement uuid; member_id uuid;
BEGIN
  PERFORM public.lock_timesheet_household(_family);
  SELECT * INTO parent FROM public.events WHERE id=_parent AND family_id=_family FOR UPDATE;
  IF parent.id IS NULL THEN RAISE EXCEPTION 'Event not found'; END IF;
  PERFORM public.assert_google_inbound_idle(_family,_parent);
  IF NOT EXISTS (SELECT 1 FROM public.calendar_sources WHERE id=_source AND family_id=_family) THEN RAISE EXCEPTION 'Calendar not found'; END IF;
  SELECT e.id INTO replacement FROM public.events e WHERE e.family_id=_family AND e.split_from_event_id=parent.id AND e.split_from_date=_day ORDER BY e.created_at LIMIT 1;
  IF replacement IS NOT NULL AND _day=ANY(coalesce(parent.excluded_dates,'{}'::date[])) THEN RETURN replacement; END IF;
  IF replacement IS NULL THEN
  INSERT INTO public.events(family_id,calendar_source_id,title,start_at,end_at,all_day,location,notes,event_type,recurrence_rule,recurrence_until,excluded_dates,external_event_id,external_recurring_event_id,needs_family_assignment,split_from_event_id,split_from_date,last_change_source)
  VALUES(_family,_source,_event->>'title',(_event->>'start_at')::timestamptz,(_event->>'end_at')::timestamptz,coalesce((_event->>'all_day')::boolean,false),_event->>'location',_event->>'notes',(_event->>'event_type')::public.event_type,NULL,NULL,'{}'::date[],_event->>'external_event_id',_event->>'external_recurring_event_id',coalesce((_event->>'needs_family_assignment')::boolean,false),parent.id,_day,'google') RETURNING id INTO replacement;
  IF jsonb_typeof(_member_ids)='array' THEN
    FOR member_id IN SELECT value::uuid FROM jsonb_array_elements_text(_member_ids) LOOP
      IF EXISTS (SELECT 1 FROM public.family_members WHERE id=member_id AND family_id=_family) THEN INSERT INTO public.event_members(event_id,family_member_id,weekdays) VALUES(replacement,member_id,NULL); END IF;
    END LOOP;
  END IF;
  -- New replacements inherit the parent's OFC-only flag; existing exceptions keep their own value.
  IF EXISTS (SELECT 1 FROM public.event_babysitter_needs WHERE event_id=parent.id) THEN
    INSERT INTO public.event_babysitter_needs(event_id,family_id) VALUES(replacement,_family) ON CONFLICT DO NOTHING;
  END IF;
  SELECT * INTO shift FROM public.babysitter_shifts WHERE event_id=parent.id AND family_id=_family;
  IF shift.id IS NOT NULL THEN INSERT INTO public.babysitter_shifts(family_id,event_id,assignment,family_user_id,assignee_name,assignee_member_id) VALUES(_family,replacement,shift.assignment,shift.family_user_id,shift.assignee_name,shift.assignee_member_id); END IF;
  END IF;
  IF NOT (_day=ANY(coalesce(parent.excluded_dates,'{}'::date[]))) THEN
    PERFORM set_config('ofc.google_inbound_write','true',true);
    UPDATE public.events SET excluded_dates=array_append(coalesce(excluded_dates,'{}'::date[]),_day) WHERE id=parent.id;
    PERFORM set_config('ofc.google_inbound_write','false',true);
  END IF;
  RETURN replacement;
END $function$;