-- Keep the append-only negotiation log intact. A cancelled request releases
-- its month, but neither cancellation nor transfer creates an approval.
SET LOCAL lock_timeout='5s';
--> statement-breakpoint
CREATE TABLE schedule_private.managers (
 family_id uuid PRIMARY KEY REFERENCES public.families ON DELETE CASCADE,
 user_id uuid NOT NULL
);
--> statement-breakpoint
CREATE TABLE schedule_private.months (
 family_id uuid REFERENCES public.families ON DELETE CASCADE,
 month date NOT NULL, agreement_id uuid NOT NULL,
 PRIMARY KEY(family_id,month)
);
--> statement-breakpoint
REVOKE ALL ON schedule_private.managers,schedule_private.months FROM PUBLIC,anon,authenticated,service_role;
--> statement-breakpoint
-- Keep the backfill and installation of the guard atomic with respect to
-- concurrent appends and publication completions.
LOCK TABLE public.schedule_agreement_log, public.schedule_agreement_publications
 IN SHARE ROW EXCLUSIVE MODE;
--> statement-breakpoint
-- An older proposal may have been the last one published. Rank applied runs
-- by completion, then fall back to the final log entry for legacy records.
-- The index alone selects the authoritative month. Keep both audit trails.
INSERT INTO schedule_private.months
 WITH heads AS (
   SELECT DISTINCT ON (family_id,month,agreement_id) family_id,month,agreement_id,recorded_at
   FROM public.schedule_agreement_log ORDER BY family_id,month,agreement_id,seq DESC
 )
 SELECT DISTINCT ON (l.family_id,l.month) l.family_id,l.month,l.agreement_id
 FROM heads l LEFT JOIN public.schedule_agreement_publications j USING(family_id,month,agreement_id)
 LEFT JOIN public.babysitter_schedule_publish_runs r
   ON r.family_id=l.family_id AND r.month=l.month AND r.id=j.run_id AND r.status='applied'
 ORDER BY l.family_id,l.month,(j.status='published') DESC NULLS LAST,
   coalesce(r.completed_at,l.recorded_at) DESC,l.recorded_at DESC,l.agreement_id;
--> statement-breakpoint
DO $$ BEGIN
 IF EXISTS(SELECT FROM public.schedule_agreement_publications j JOIN schedule_private.months m USING(family_id,month)
   WHERE j.agreement_id<>m.agreement_id AND j.status<>'published')
 THEN RAISE EXCEPTION 'Resolve overlapping publication jobs first'; END IF;
END $$;
--> statement-breakpoint
UPDATE schedule_private.notices n SET active=false FROM schedule_private.months m
 WHERE n.family_id=m.family_id AND n.month=m.month AND n.agreement_id<>m.agreement_id;
--> statement-breakpoint
-- A single incumbent from an open pilot negotiation keeps responsibility.
INSERT INTO schedule_private.managers
 SELECT m.family_id,(array_agg(DISTINCT u.user_id))[1]
 FROM schedule_private.months m JOIN public.schedule_agreement_log l USING(family_id,month,agreement_id)
 JOIN public.family_users u ON u.family_id=m.family_id AND u.user_id=(l.state->>'ownerId')::uuid
 LEFT JOIN public.schedule_agreement_publications j ON j.family_id=m.family_id AND j.month=m.month AND j.agreement_id=m.agreement_id
 WHERE l.seq=1 AND j.status IS DISTINCT FROM 'published' AND u.role IN ('owner','editor')
 GROUP BY m.family_id HAVING count(DISTINCT u.user_id)=1;
--> statement-breakpoint
CREATE FUNCTION schedule_private.manager(fam uuid) RETURNS uuid LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
 WITH eligible AS (SELECT user_id FROM public.family_users WHERE family_id=fam AND role IN ('owner','editor'))
 SELECT coalesce(
   (SELECT e.user_id FROM eligible e JOIN schedule_private.managers s USING(user_id) WHERE s.family_id=fam),
   (SELECT (array_agg(user_id))[1] FROM eligible HAVING count(*)=1))
$$;
--> statement-breakpoint
CREATE OR REPLACE VIEW schedule_private.current_notices AS
 SELECT n.*,coalesce(CASE WHEN n.kind='review' THEN p.review ELSE p.published END,true) AS enabled
 FROM schedule_private.notices n
 JOIN public.schedule_agreement_households g ON g.family_id=n.family_id
 JOIN LATERAL (SELECT l.state s FROM public.schedule_agreement_log l
   WHERE l.family_id=n.family_id AND l.agreement_id=n.agreement_id AND l.month=n.month
   ORDER BY seq DESC LIMIT 1) h ON (h.s->>'version')::integer=n.version
 LEFT JOIN schedule_private.preferences p ON p.family_id=n.family_id AND p.recipient=n.recipient
 WHERE n.active
   AND (n.kind='published' OR schedule_private.manager(n.family_id)=(h.s->>'ownerId')::uuid)
   AND schedule_private.role_for(n.family_id,(h.s->>'ownerId')::uuid)='owner'
   AND NOT EXISTS (
     SELECT FROM jsonb_each_text(h.s->'roster') r WHERE
       schedule_private.role_for(n.family_id,r.value::uuid) IS DISTINCT FROM 'caregiver'
       OR NOT EXISTS(SELECT FROM public.family_users u WHERE u.family_id=n.family_id
         AND u.user_id=r.value::uuid AND u.family_member_id=r.key::uuid))
   AND (n.kind='published' OR EXISTS (
     SELECT FROM public.babysitter_schedule_drafts d WHERE d.id=(h.s->>'draftId')::uuid
      AND d.family_id=n.family_id AND d.month=n.month AND d.revision=(h.s->>'draftRevision')::int));
--> statement-breakpoint
CREATE FUNCTION schedule_private.guard_month() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
 IF NEW.seq=1 THEN
   IF NEW.actor_id IS DISTINCT FROM (NEW.state->>'ownerId')::uuid THEN RAISE EXCEPTION 'Manager required'; END IF;
   INSERT INTO schedule_private.months VALUES(NEW.family_id,NEW.month,NEW.agreement_id);
   INSERT INTO schedule_private.managers VALUES(NEW.family_id,NEW.actor_id)
     ON CONFLICT(family_id) DO UPDATE SET user_id=excluded.user_id;
 END IF;
 IF NOT EXISTS(SELECT FROM schedule_private.months WHERE family_id=NEW.family_id AND month=NEW.month AND agreement_id=NEW.agreement_id)
   THEN RAISE EXCEPTION 'Inactive agreement'; END IF;
 RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER schedule_month_guard BEFORE INSERT ON public.schedule_agreement_log
 FOR EACH ROW EXECUTE FUNCTION schedule_private.guard_month();
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.check_schedule_agreement(fam uuid,mon date,_actor uuid,_state jsonb)
RETURNS void LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE
  item record;
  local_today date;
BEGIN
  SELECT (clock_timestamp() AT TIME ZONE timezone)::date INTO local_today
    FROM public.families WHERE id=fam AND timezone=_state->>'timeZone'
      AND babysitter_calendar_source_id=(_state->>'source')::uuid FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Household changed'; END IF;
  PERFORM 1 FROM public.family_users WHERE family_id=fam AND user_id=(_state->>'ownerId')::uuid
    AND role IN ('owner','editor') AND user_id=schedule_private.manager(fam) FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Owner changed'; END IF;
  IF EXISTS(SELECT FROM public.schedule_agreement_log l WHERE l.family_id=fam AND l.month=mon
    AND l.agreement_id=(_state->>'agreementId')::uuid) AND NOT EXISTS(
    SELECT FROM schedule_private.months m WHERE m.family_id=fam AND m.month=mon AND m.agreement_id=(_state->>'agreementId')::uuid)
  THEN RAISE EXCEPTION 'Inactive agreement'; END IF;
  IF _actor IS DISTINCT FROM (_state->>'ownerId')::uuid AND
    NOT EXISTS (SELECT FROM jsonb_each_text(_state->'roster') WHERE value::uuid=_actor)
  THEN RAISE EXCEPTION 'Invalid actor'; END IF;
  FOR item IN SELECT * FROM jsonb_each_text(_state->'roster') LOOP
    PERFORM 1 FROM public.family_users u
      JOIN public.babysitter_access_profiles p ON p.family_user_id=u.id AND p.family_id=fam
      JOIN public.family_members m ON m.id=u.family_member_id AND m.family_id=fam
      WHERE u.family_id=fam AND u.user_id=item.value::uuid AND u.role='viewer'
        AND m.id=item.key::uuid AND m.active AND m.removed_at IS NULL AND m.role='caregiver' FOR SHARE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Caregiver changed'; END IF;
  END LOOP;
  PERFORM 1 FROM public.babysitter_schedule_drafts WHERE family_id=fam AND month=mon
    AND id=(_state->>'draftId')::uuid AND revision=(_state->>'draftRevision')::integer FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Stale draft'; END IF;
  FOR item IN SELECT * FROM jsonb_each_text(_state->'versions') ORDER BY key LOOP
    PERFORM 1 FROM public.events WHERE family_id=fam AND id=item.key::uuid
      AND updated_at=item.value::timestamptz AND calendar_source_id=(_state->>'source')::uuid FOR SHARE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Stale event'; END IF;
  END LOOP;
  IF EXISTS (
    SELECT FROM jsonb_array_elements(_state->'ops') op
    JOIN jsonb_array_elements((_state#>'{draft,shifts}') || coalesce(_state#>'{draft,removals}','[]')) s
      ON s->>'id'=op->>'shiftId'
    WHERE (op#>>'{original,date}')::date < local_today
      OR (op->>'kind'<>'exclude' AND (s->>'date')::date < local_today)
      OR (op->>'kind' IN ('update','exclude') AND EXISTS (
        SELECT FROM public.timesheet_entries e JOIN public.timesheets t ON t.id=e.timesheet_id
        WHERE e.family_id=fam AND (e.actual_time_confirmed OR e.paid_hours IS NOT NULL
          OR e.paid_note IS NOT NULL OR e.owner_edited_at IS NOT NULL OR e.note IS NOT NULL
          OR t.status NOT IN ('draft','needs_correction'))
          AND ARRAY[e.occurrence_key, e.event_id::text || ':' || e.work_date::text] &&
            ARRAY[(op#>>'{original,eventId}') || ':' || (op#>>'{original,date}'),
                  (s#>>'{existing,splitFromEventId}') || ':' || (s#>>'{existing,splitFromDate}')]
      ))
  ) THEN RAISE EXCEPTION 'Schedule protected'; END IF;
END $$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION schedule_private.role_for(fam uuid,person uuid)
RETURNS text LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
 SELECT CASE WHEN u.role IN ('owner','editor') THEN 'owner'
   WHEN u.role='viewer' AND EXISTS (
     SELECT FROM public.family_members m JOIN public.babysitter_access_profiles p
       ON p.family_user_id=u.id AND p.family_id=fam
     WHERE m.family_id=fam AND m.id=u.family_member_id AND m.active AND m.removed_at IS NULL AND m.role='caregiver'
   ) THEN 'caregiver' END FROM public.family_users u WHERE u.family_id=fam AND u.user_id=person
$$;
--> statement-breakpoint
-- Read and update through a service-only RPC with the authenticated actor.
-- Create both RPCs privately so provider defaults on the public schema
-- never attach. Moving them preserves the restricted ACL.
CREATE FUNCTION schedule_private.schedule_management(_family uuid,_actor uuid,_change jsonb DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
 actor_role text;
 manager_id uuid;
 target uuid;
 item record;
 snap jsonb;
 choices jsonb;
BEGIN
 PERFORM public.lock_timesheet_household(_family);
 PERFORM 1 FROM public.schedule_agreement_households WHERE family_id=_family FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Schedule agreements disabled'; END IF;
 SELECT role INTO STRICT actor_role FROM public.family_users WHERE family_id=_family AND user_id=_actor AND role IN ('owner','editor') FOR SHARE;
 manager_id:=schedule_private.manager(_family);
 IF _change->>'action'='cancel' THEN
   IF manager_id IS DISTINCT FROM _actor THEN RAISE EXCEPTION 'Manager required'; END IF;
   SELECT l.* INTO STRICT item FROM schedule_private.months m JOIN public.schedule_agreement_log l USING(family_id,month,agreement_id)
    WHERE m.family_id=_family AND m.month=((_change->>'month')||'-01')::date AND m.agreement_id=(_change->>'agreementId')::uuid
    ORDER BY seq DESC LIMIT 1;
   IF item.state->>'status' NOT IN ('awaiting_owner','awaiting_caregivers')
     OR (item.state->>'version')::int IS DISTINCT FROM (_change->>'version')::int
     OR item.seq IS DISTINCT FROM (_change->>'seq')::int
     OR EXISTS(SELECT FROM public.schedule_agreement_publications WHERE family_id=_family AND month=item.month AND agreement_id=item.agreement_id)
     THEN RAISE EXCEPTION 'Cannot cancel this version'; END IF;
   snap:=item.state || jsonb_build_object('status','cancelled');
   INSERT INTO public.schedule_agreement_log(family_id,month,agreement_id,seq,actor_id,request_id,request,state)
    VALUES(_family,item.month,item.agreement_id,item.seq+1,_actor,gen_random_uuid(),_change,snap);
   -- Preserve the original (draft,revision) retry fence. Reopening the
   -- unchanged private draft now generates a fresh preview for its replacement.
   UPDATE public.babysitter_schedule_drafts SET revision=revision+1
     WHERE family_id=_family AND month=item.month AND id=(item.state->>'draftId')::uuid
       AND revision=(item.state->>'draftRevision')::integer;
   DELETE FROM schedule_private.months WHERE family_id=_family AND month=item.month;
   DELETE FROM public.schedule_review_drafts WHERE family_id=_family AND month=item.month AND agreement_id=item.agreement_id;
   PERFORM schedule_private.sync_notices(snap,false);
 ELSIF _change->>'action'='assign' THEN
   target:=(_change->>'manager')::uuid;
   IF actor_role<>'owner' OR (_change->>'expected')::uuid IS DISTINCT FROM manager_id THEN RAISE EXCEPTION 'Owner or fresh selection required'; END IF;
   PERFORM 1 FROM public.family_users WHERE family_id=_family AND user_id=target AND role IN ('owner','editor') FOR SHARE;
   IF NOT FOUND THEN RAISE EXCEPTION 'Invalid schedule manager'; END IF;
   INSERT INTO schedule_private.managers VALUES(_family,target) ON CONFLICT(family_id) DO UPDATE SET user_id=excluded.user_id;
   manager_id:=target;
   FOR item IN SELECT DISTINCT ON(l.month) l.* FROM schedule_private.months m
     JOIN public.schedule_agreement_log l USING(family_id,month,agreement_id)
     LEFT JOIN public.schedule_agreement_publications j USING(family_id,month,agreement_id)
     WHERE m.family_id=_family AND j.status IS DISTINCT FROM 'published' ORDER BY l.month,l.seq DESC
   LOOP
     IF (item.state->>'ownerId')::uuid=target THEN CONTINUE; END IF;
     snap:=item.state || jsonb_build_object('ownerId',target);
     INSERT INTO public.schedule_agreement_log(family_id,month,agreement_id,seq,actor_id,request_id,request,state)
       VALUES(_family,item.month,item.agreement_id,item.seq+1,_actor,gen_random_uuid(),_change,snap);
     -- Fence an in-flight worker. A new claim must validate the new manager.
     UPDATE public.schedule_agreement_publications SET seq=item.seq+1,status='agreed',token=NULL,calendar_snapshot=NULL,available_at=now()
       WHERE family_id=_family AND month=item.month AND agreement_id=item.agreement_id AND status<>'published';
     PERFORM schedule_private.sync_notices(snap,false);
   END LOOP;
 ELSIF _change IS NOT NULL THEN RAISE EXCEPTION 'Unknown schedule action';
 END IF;
 SELECT jsonb_agg(jsonb_build_object('id',u.user_id,'name',coalesce(nullif(to_jsonb(m)->>'name',''),nullif(p.display_name,''),initcap(u.role::text)||' '||left(u.user_id::text,6))) ORDER BY u.user_id)
 INTO choices FROM public.family_users u LEFT JOIN public.profiles p ON p.id=u.user_id LEFT JOIN public.family_members m ON m.family_id=_family AND m.id=u.family_member_id
 WHERE u.family_id=_family AND u.role IN ('owner','editor') AND (actor_role='owner' OR u.user_id=manager_id);
 RETURN jsonb_build_object('manager',manager_id,'handoffRequired',EXISTS(
   SELECT FROM schedule_private.months m JOIN LATERAL (
     SELECT l.state FROM public.schedule_agreement_log l WHERE l.family_id=m.family_id AND l.month=m.month AND l.agreement_id=m.agreement_id ORDER BY seq DESC LIMIT 1
   ) h ON true LEFT JOIN public.schedule_agreement_publications j USING(family_id,month,agreement_id)
   WHERE m.family_id=_family AND j.status IS DISTINCT FROM 'published' AND (h.state->>'ownerId')::uuid IS DISTINCT FROM manager_id
 ),'canManage',manager_id IS NOT DISTINCT FROM _actor,'canAssign',actor_role='owner','choices',coalesce(choices,'[]'));
END $$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.caregiver_agreement_scopes(_family uuid,_user uuid)
RETURNS TABLE(month date,agreement_id uuid) LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT m.month,m.agreement_id FROM schedule_private.months m
 JOIN public.schedule_agreement_households g USING(family_id)
 JOIN public.family_users u ON u.family_id=m.family_id AND u.user_id=_user
 JOIN LATERAL (SELECT l.state FROM public.schedule_agreement_log l WHERE l.family_id=m.family_id AND l.month=m.month AND l.agreement_id=m.agreement_id ORDER BY l.seq DESC LIMIT 1) h ON true
 WHERE m.family_id=_family AND schedule_private.role_for(_family,_user)='caregiver'
   AND h.state->'roster'->>(u.family_member_id::text)=_user::text ORDER BY m.month DESC
$$;
--> statement-breakpoint
CREATE FUNCTION schedule_private.schedule_month_index(_family uuid,_actor uuid,_caregiver boolean)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 WITH available AS (
   SELECT m.month,m.agreement_id,h.state,h.seq,coalesce(j.status,h.state->>'status') status,
     CASE WHEN _caregiver THEN h.state->>'status'='awaiting_caregivers' AND NOT (h.state->'accepted' ? u.family_member_id::text)
          ELSE h.state->>'status'='awaiting_owner' AND schedule_private.manager(_family)=_actor AND h.state->>'ownerId'=_actor::text END needs
   FROM schedule_private.months m JOIN public.schedule_agreement_households g USING(family_id)
   JOIN public.family_users u ON u.family_id=m.family_id AND u.user_id=_actor
   JOIN LATERAL (SELECT l.state,l.seq FROM public.schedule_agreement_log l WHERE l.family_id=m.family_id AND l.month=m.month
     AND l.agreement_id=m.agreement_id ORDER BY seq DESC LIMIT 1) h ON true
   LEFT JOIN public.schedule_agreement_publications j ON j.family_id=m.family_id AND j.month=m.month AND j.agreement_id=m.agreement_id
   WHERE m.family_id=_family AND CASE WHEN _caregiver THEN schedule_private.role_for(_family,_actor)='caregiver'
     AND h.state->'roster'->>(u.family_member_id::text)=_actor::text ELSE u.role IN ('owner','editor') END
 )
 SELECT coalesce(jsonb_agg(jsonb_build_object('familyId',_family,'month',to_char(month,'YYYY-MM'),'agreementId',agreement_id,
   'status',status,'version',(state->>'version')::int,'seq',seq,'needsResponse',coalesce(needs,false))
   ORDER BY needs DESC NULLS LAST,(status='published'),month DESC),'[]') FROM available
$$;
--> statement-breakpoint
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA schedule_private FROM PUBLIC,anon,authenticated;
--> statement-breakpoint
ALTER FUNCTION schedule_private.schedule_management(uuid,uuid,jsonb) SET SCHEMA public;
--> statement-breakpoint
ALTER FUNCTION schedule_private.schedule_month_index(uuid,uuid,boolean) SET SCHEMA public;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.schedule_management(uuid,uuid,jsonb), public.schedule_month_index(uuid,uuid,boolean) FROM PUBLIC,anon,authenticated;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.schedule_management(uuid,uuid,jsonb), public.schedule_month_index(uuid,uuid,boolean) TO service_role;
--> statement-breakpoint
DO $acl$
DECLARE
 funcs oid[]:=ARRAY['public.schedule_management(uuid,uuid,jsonb)'::regprocedure,'public.schedule_month_index(uuid,uuid,boolean)'::regprocedure];
 svc oid := 'service_role'::regrole;
 denied record;
 private_tables oid[] := ARRAY['schedule_private.managers'::regclass,'schedule_private.months'::regclass];
BEGIN
 -- ACL entries include PUBLIC (grantee 0). Only the owner and the service
 -- role may execute either RPC. The latter must have both without delegation.
 IF NOT has_schema_privilege(svc,'public','USAGE')
 OR EXISTS (SELECT FROM unnest(funcs) f WHERE NOT has_function_privilege(svc,f,'EXECUTE'))
 OR EXISTS (
   SELECT FROM pg_proc p CROSS JOIN LATERAL aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
   WHERE p.oid=ANY(funcs) AND a.grantee<>p.proowner AND (a.grantee<>svc OR a.is_grantable))
 OR EXISTS (
   SELECT FROM pg_namespace n CROSS JOIN LATERAL aclexplode(coalesce(n.nspacl,acldefault('n',n.nspowner))) a
   WHERE n.nspname='schedule_private' AND a.grantee<>n.nspowner)
 OR EXISTS (
   SELECT FROM pg_class c CROSS JOIN LATERAL aclexplode(coalesce(c.relacl,acldefault('r',c.relowner))) a
   WHERE c.oid=ANY(private_tables) AND a.grantee<>c.relowner)
 THEN RAISE EXCEPTION 'Unexpected schedule management access: object grants'; END IF;

 -- Check inherited rights as each principal and as every reachable SET ROLE
 -- target. Always retain the original principal when deciding exceptions.
 WITH paths AS (
     SELECT p.rolname principal,r.oid target,
       p.rolname IN ('supabase_etl_admin','supabase_read_only_user')
         AND (r.oid='pg_read_all_data'::regrole OR
              (r.oid=p.oid AND pg_has_role(p.oid,'pg_read_all_data','USAGE'))) AS global_reader,
       r.oid=svc AND (p.oid=svc OR p.rolname IN
         ('authenticator','supabase_storage_admin','supabase_realtime_admin')) AS service_path
     FROM pg_roles p JOIN pg_roles r ON r.oid=p.oid OR pg_has_role(p.oid,r.oid,'SET')
     WHERE p.rolname IN ('anon','authenticated','service_role')
        OR (p.oid>=16384 AND NOT p.rolsuper AND p.oid<>current_user::regrole)
   )
   SELECT principal,target::regrole AS via INTO denied FROM paths
   WHERE has_schema_privilege(target,'schedule_private','CREATE')
      OR (NOT global_reader AND has_schema_privilege(target,'schedule_private','USAGE'))
      OR EXISTS (SELECT FROM unnest(private_tables) t WHERE
           has_table_privilege(target,t,'INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
           OR (NOT global_reader AND has_table_privilege(target,t,'SELECT')))
      OR (NOT service_path AND EXISTS (
           SELECT FROM unnest(funcs) f WHERE has_function_privilege(target,f,'EXECUTE')))
   LIMIT 1;
 IF FOUND THEN
   RAISE EXCEPTION 'Unexpected schedule management access: % via %',denied.principal,denied.via;
 END IF;
END $acl$;
