DO $migration$
DECLARE definition text; old_check text := 'IF public.caregiver_calendar_snapshot(_family) IS DISTINCT FROM _snapshot THEN'; new_check text := 'IF public.caregiver_calendar_snapshot(_family) IS DISTINCT FROM (_snapshot::jsonb->>''state'') THEN'; old_permission text := 'IF fu.id IS NULL OR profile.family_user_id IS NULL OR NOT profile.calendar_editable THEN'; new_permission text := 'IF fu.id IS NULL OR profile.family_user_id IS NULL OR NOT profile.calendar_editable OR profile.date_scope::text IS DISTINCT FROM (_snapshot::jsonb->>''date_scope'') THEN';
BEGIN
 SELECT pg_get_functiondef('public.mutate_caregiver_calendar_event(uuid,uuid,uuid,date,text,jsonb,boolean,text)'::regprocedure) INTO definition;
 IF position(old_check in definition)=0 OR position(old_permission in definition)=0 THEN RAISE EXCEPTION 'Unexpected caregiver mutation definition'; END IF;
 definition := replace(replace(definition,old_check,new_check),old_permission,new_permission);
 EXECUTE definition;
END $migration$;
REVOKE ALL ON FUNCTION public.mutate_caregiver_calendar_event(uuid,uuid,uuid,date,text,jsonb,boolean,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.mutate_caregiver_calendar_event(uuid,uuid,uuid,date,text,jsonb,boolean,text) TO service_role;
COMMENT ON FUNCTION public.mutate_caregiver_calendar_event(uuid,uuid,uuid,date,text,jsonb,boolean,text) IS 'Server-only: snapshot is captured before authorization reads and carries the validated date_scope. Both state and date_scope are checked under the existing locks. Legacy unbound snapshots fail closed.';