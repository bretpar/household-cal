ALTER TABLE public.babysitter_access_profiles ADD COLUMN calendar_editable boolean NOT NULL DEFAULT false;
COMMENT ON COLUMN public.babysitter_access_profiles.calendar_editable IS 'Owner-configured calendar event editing only; does not change Viewer role or timesheet access.';

CREATE OR REPLACE FUNCTION public.caregiver_calendar_snapshot(_family uuid) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public AS $$
 SELECT md5(jsonb_build_array(
 (SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY x.id),'[]'::jsonb) FROM public.family_users x WHERE x.family_id=_family),
 (SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY x.family_user_id),'[]'::jsonb) FROM public.babysitter_access_profiles x WHERE x.family_id=_family),
 (SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY x.family_user_id,x.calendar_source_id),'[]'::jsonb) FROM public.babysitter_access_calendars x JOIN public.babysitter_access_profiles p ON p.family_user_id=x.family_user_id WHERE p.family_id=_family),
 (SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY x.id),'[]'::jsonb) FROM public.calendar_sources x WHERE x.family_id=_family),
 (SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY x.id),'[]'::jsonb) FROM public.events x WHERE x.family_id=_family),
 (SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY x.id),'[]'::jsonb) FROM public.babysitter_shifts x WHERE x.family_id=_family),
 (SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY x.event_id,x.family_member_id),'[]'::jsonb) FROM public.event_members x JOIN public.events e ON e.id=x.event_id WHERE e.family_id=_family),
 (SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY x.id),'[]'::jsonb) FROM public.family_members x WHERE x.family_id=_family),
 (SELECT to_jsonb(x) FROM public.families x WHERE x.id=_family)
 )::text);
$$;
REVOKE ALL ON FUNCTION public.caregiver_calendar_snapshot(uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.caregiver_calendar_snapshot(uuid) TO service_role;

-- The existing split implementation remains the single recurrence/assignment engine.
-- Only the authenticated Owner/Editor path or the server-only verified wrapper may invoke it.
DO $migration$
DECLARE definition text;
BEGIN
 SELECT pg_get_functiondef('public.split_calendar_event_atomic(uuid,date,text,jsonb)'::regprocedure) INTO definition;
 definition := replace(definition,'IF family IS NULL OR auth.uid() IS NULL THEN', 'IF family IS NULL OR (auth.uid() IS NULL AND auth.role() IS DISTINCT FROM ''service_role'') THEN');
 definition := replace(definition,'IF NOT EXISTS (SELECT 1 FROM public.family_users WHERE family_id=family AND user_id=auth.uid() AND role IN (''owner'',''editor'')) THEN', 'IF auth.role() IS DISTINCT FROM ''service_role'' AND NOT EXISTS (SELECT 1 FROM public.family_users WHERE family_id=family AND user_id=auth.uid() AND role IN (''owner'',''editor'')) THEN');
 EXECUTE definition;
END $migration$;

CREATE OR REPLACE FUNCTION public.mutate_caregiver_calendar_event(
 _user uuid, _family uuid, _event uuid, _day date, _scope text, _input jsonb, _delete boolean, _snapshot text
) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE fu public.family_users; profile public.babysitter_access_profiles; original public.events; result uuid; source uuid; childcare uuid; member uuid; days text[]; assignment jsonb; inherited public.babysitter_shifts;
BEGIN
 IF auth.role() IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'Server-only caregiver event operation'; END IF;
 IF _user IS NULL OR _family IS NULL OR _snapshot IS NULL OR _delete IS NULL OR _scope IS NULL OR _scope NOT IN ('this','future','series') THEN RAISE EXCEPTION 'Invalid caregiver operation'; END IF;
 PERFORM public.lock_timesheet_household(_family);
 -- Lock existing authorization inputs before comparing the server-validated snapshot.
 -- Revocation, calendar changes, and assignment changes cannot race the mutation.
 PERFORM 1 FROM public.families WHERE id=_family FOR SHARE;
 PERFORM 1 FROM public.family_users WHERE family_id=_family ORDER BY id FOR SHARE;
 PERFORM 1 FROM public.babysitter_access_profiles WHERE family_id=_family ORDER BY family_user_id FOR SHARE;
 PERFORM 1 FROM public.babysitter_access_calendars c WHERE c.family_user_id IN (SELECT family_user_id FROM public.babysitter_access_profiles WHERE family_id=_family) ORDER BY family_user_id,calendar_source_id FOR SHARE;
 PERFORM 1 FROM public.calendar_sources WHERE family_id=_family ORDER BY id FOR SHARE;
 PERFORM 1 FROM public.events WHERE family_id=_family ORDER BY id FOR UPDATE;
 PERFORM 1 FROM public.babysitter_shifts WHERE family_id=_family ORDER BY id FOR SHARE;
 PERFORM 1 FROM public.family_members WHERE family_id=_family ORDER BY id FOR SHARE;
 PERFORM 1 FROM public.event_members m WHERE m.event_id IN (SELECT id FROM public.events WHERE family_id=_family) ORDER BY event_id,family_member_id FOR SHARE;
 IF public.caregiver_calendar_snapshot(_family) IS DISTINCT FROM _snapshot THEN RAISE EXCEPTION 'Calendar or access changed. Refresh and try again.'; END IF;
 SELECT * INTO fu FROM public.family_users WHERE family_id=_family AND user_id=_user AND role='viewer';
 SELECT * INTO profile FROM public.babysitter_access_profiles WHERE family_user_id=fu.id AND family_id=_family;
 IF fu.id IS NULL OR profile.family_user_id IS NULL OR NOT profile.calendar_editable THEN RAISE EXCEPTION 'This family calendar is Read Only'; END IF;
 IF _event IS NOT NULL THEN
   SELECT * INTO original FROM public.events WHERE id=_event AND family_id=_family;
   IF original.id IS NULL THEN RAISE EXCEPTION 'Event not found'; END IF;
   IF NOT EXISTS (SELECT 1 FROM public.babysitter_access_calendars WHERE family_user_id=fu.id AND calendar_source_id=original.calendar_source_id) THEN RAISE EXCEPTION 'Calendar access denied'; END IF;
   IF EXISTS (SELECT 1 FROM public.babysitter_shifts s WHERE s.event_id=_event AND (s.assignment<>'caregiver' OR s.assignee_member_id IS DISTINCT FROM fu.family_member_id)) THEN RAISE EXCEPTION 'Another caregiver shift cannot be changed'; END IF;
   IF NOT EXISTS (SELECT 1 FROM public.calendar_sources WHERE id=original.calendar_source_id AND active AND display_mode='events' AND (provider='google' OR (provider='local' AND calendar_kind IN ('household_default','custom')))) THEN RAISE EXCEPTION 'This event is Read Only'; END IF;
 END IF;
 IF profile.date_scope='shift_days_only' AND ((original.recurrence_rule IS NOT NULL AND _scope<>'this') OR (NOT _delete AND _input->>'recurrence_rule' IS NOT NULL)) THEN RAISE EXCEPTION 'Shift-day access permits individual occurrences only'; END IF;
 IF _delete THEN
   IF original.id IS NULL THEN RAISE EXCEPTION 'Event not found'; END IF;
   IF original.recurrence_rule IS NULL OR _scope='series' THEN DELETE FROM public.events WHERE id=_event;
   ELSIF _scope='this' THEN
     IF _day IS NULL OR _day=ANY(original.excluded_dates) THEN RAISE EXCEPTION 'Occurrence already changed'; END IF;
     UPDATE public.events SET excluded_dates=array_append(coalesce(excluded_dates,'{}'::date[]),_day) WHERE id=_event;
   ELSE UPDATE public.events SET recurrence_until=_day-1 WHERE id=_event;
   END IF;
   RETURN _event;
 END IF;
 source := coalesce((_input->>'calendar_source_id')::uuid,original.calendar_source_id);
 IF NOT EXISTS (SELECT 1 FROM public.calendar_sources c JOIN public.babysitter_access_calendars a ON a.calendar_source_id=c.id WHERE a.family_user_id=fu.id AND c.id=source AND c.family_id=_family AND c.active AND c.display_mode='events' AND (c.provider='google' OR (c.provider='local' AND c.calendar_kind IN ('household_default','custom')))) THEN RAISE EXCEPTION 'Calendar destination is not writable'; END IF;
 IF nullif(btrim(_input->>'title'),'') IS NULL OR jsonb_typeof(_input->'member_ids') IS DISTINCT FROM 'array' OR (_input->>'end_at')::timestamptz<=(_input->>'start_at')::timestamptz THEN RAISE EXCEPTION 'Invalid event'; END IF;
 IF _input->>'category_id' IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.event_categories WHERE id=(_input->>'category_id')::uuid AND family_id=_family) THEN RAISE EXCEPTION 'Invalid category'; END IF;
 SELECT babysitter_calendar_source_id INTO childcare FROM public.families WHERE id=_family;
 assignment := _input->'babysitter_assignment';
 IF assignment IS NOT NULL AND source=childcare AND (assignment->>'kind' IS DISTINCT FROM 'caregiver' OR (assignment->>'family_member_id')::uuid IS DISTINCT FROM fu.family_member_id) THEN RAISE EXCEPTION 'Only your own shift may be assigned'; END IF;
 IF original.recurrence_rule IS NOT NULL AND _scope IN ('this','future') THEN
   result := public.split_calendar_event_atomic(_event,_day,_scope,_input);
   UPDATE public.events SET created_by=_user WHERE id=result;
   RETURN result;
 END IF;
 IF _event IS NULL THEN
   INSERT INTO public.events(family_id,calendar_source_id,title,start_at,end_at,all_day,location,notes,event_type,category_id,recurrence_rule,recurrence_until,created_by)
   VALUES(_family,source,btrim(_input->>'title'),(_input->>'start_at')::timestamptz,(_input->>'end_at')::timestamptz,(_input->>'all_day')::boolean,_input->>'location',_input->>'notes',(_input->>'event_type')::public.event_type,(_input->>'category_id')::uuid,_input->>'recurrence_rule',CASE WHEN _input->>'recurrence_rule' IS NULL THEN NULL ELSE (_input->>'recurrence_until')::date END,_user) RETURNING id INTO result;
 ELSE
   result:=_event;
   UPDATE public.events SET calendar_source_id=source,title=btrim(_input->>'title'),start_at=(_input->>'start_at')::timestamptz,end_at=(_input->>'end_at')::timestamptz,all_day=(_input->>'all_day')::boolean,location=_input->>'location',notes=_input->>'notes',event_type=(_input->>'event_type')::public.event_type,category_id=(_input->>'category_id')::uuid,recurrence_rule=_input->>'recurrence_rule',recurrence_until=CASE WHEN _input->>'recurrence_rule' IS NULL THEN NULL ELSE (_input->>'recurrence_until')::date END WHERE id=result;
   DELETE FROM public.event_members WHERE event_id=result;
 END IF;
 FOR member IN SELECT value::uuid FROM jsonb_array_elements_text(_input->'member_ids') LOOP
   IF NOT EXISTS (SELECT 1 FROM public.family_members WHERE id=member AND family_id=_family AND active) THEN RAISE EXCEPTION 'Invalid family member'; END IF;
   days:=NULL;
   IF _input->>'recurrence_rule' IS NOT NULL AND jsonb_typeof(_input->'member_weekdays'->member::text)='array' THEN SELECT array_agg(value) INTO days FROM jsonb_array_elements_text(_input->'member_weekdays'->member::text); END IF;
   INSERT INTO public.event_members(event_id,family_member_id,weekdays) VALUES(result,member,days);
 END LOOP;
 -- Omitted assignments preserve the original relationship, including historical calendars.
 IF source=childcare AND assignment IS NOT NULL THEN
   IF NOT EXISTS (SELECT 1 FROM public.family_members WHERE id=fu.family_member_id AND family_id=_family AND role='caregiver' AND active AND removed_at IS NULL) THEN RAISE EXCEPTION 'Caregiver no longer active'; END IF;
   DELETE FROM public.babysitter_shifts WHERE event_id=result;
   INSERT INTO public.babysitter_shifts(family_id,event_id,assignment,assignee_member_id,family_user_id) VALUES(_family,result,'caregiver',fu.family_member_id,fu.id);
 END IF;
 RETURN result;
END $$;
REVOKE ALL ON FUNCTION public.mutate_caregiver_calendar_event(uuid,uuid,uuid,date,text,jsonb,boolean,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.mutate_caregiver_calendar_event(uuid,uuid,uuid,date,text,jsonb,boolean,text) TO service_role;
COMMENT ON FUNCTION public.mutate_caregiver_calendar_event(uuid,uuid,uuid,date,text,jsonb,boolean,text) IS 'Only authenticated application server validation may supply snapshot and occurrence authorization. Direct caregiver event/event-member/shift writes remain denied by existing RLS; household roles are unchanged.';