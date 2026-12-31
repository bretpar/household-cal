-- Stage only. No scheduler, provider credentials or delivery activation here.
SET LOCAL lock_timeout='5s';
--> statement-breakpoint
ALTER TABLE ofc_push_private.push_notification_outbox
 DROP CONSTRAINT push_notification_outbox_kind_check,
 ADD CONSTRAINT push_notification_outbox_kind_check CHECK (
   kind IN ('ready','reminder','submitted','correction','approved') OR
   (kind IN ('schedule_review','schedule_published','review_badge')
    AND timesheet_id IS NULL AND NOT sandbox_qa));
--> statement-breakpoint
-- Do not extend ios_push_devices: existing RPCs cast ROW(d.*) to a fixed type.
CREATE TABLE ofc_push_private.routing (
 binding_id uuid PRIMARY KEY REFERENCES ofc_push_private.ios_push_devices ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED,
 revision bigint NOT NULL, alerts boolean NOT NULL, badges boolean NOT NULL,
 since timestamptz NOT NULL DEFAULT now(), badge_count integer, badge_key uuid
);
--> statement-breakpoint
CREATE TABLE schedule_private.push_preferences (
 family_id uuid NOT NULL REFERENCES public.families ON DELETE CASCADE,
 recipient uuid NOT NULL REFERENCES auth.users ON DELETE CASCADE,
 kind text NOT NULL CHECK(kind IN ('review','published')),
 enabled_since timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(family_id,recipient,kind)
);
--> statement-breakpoint
ALTER TABLE schedule_private.push_preferences ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE ofc_push_private.routing ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
REVOKE ALL ON schedule_private.push_preferences,ofc_push_private.routing FROM PUBLIC,anon,authenticated,service_role;
--> statement-breakpoint
CREATE FUNCTION schedule_private.schedule_push_prefs(_user uuid,_family uuid,_kind text,_enabled boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 IF schedule_private.role_for(_family,_user) IS NULL OR NOT EXISTS
    (SELECT FROM public.schedule_agreement_households WHERE family_id=_family)
 THEN RAISE EXCEPTION 'Unavailable'; END IF;
 IF _kind IS NOT NULL THEN
   IF _kind NOT IN ('review','published') OR _enabled IS NULL THEN RAISE EXCEPTION 'Invalid preference'; END IF;
   IF _enabled THEN
     INSERT INTO schedule_private.push_preferences(family_id,recipient,kind)
       VALUES(_family,_user,_kind) ON CONFLICT DO NOTHING;
   ELSE
     DELETE FROM schedule_private.push_preferences WHERE family_id=_family AND recipient=_user AND kind=_kind;
   END IF;
 END IF;
 RETURN (SELECT jsonb_build_object('review',count(*) FILTER(WHERE kind='review')>0,
    'published',count(*) FILTER(WHERE kind='published')>0)
    FROM schedule_private.push_preferences WHERE family_id=_family AND recipient=_user);
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION schedule_private.schedule_push_prefs(uuid,uuid,text,boolean) FROM PUBLIC,anon,authenticated,service_role;
--> statement-breakpoint
ALTER FUNCTION schedule_private.schedule_push_prefs(uuid,uuid,text,boolean) SET SCHEMA public;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.schedule_push_prefs(uuid,uuid,text,boolean) TO service_role;
--> statement-breakpoint
-- A private workspace can receive only its own linked caregiver notices.
CREATE FUNCTION schedule_private.schedule_push_wanted(_user uuid,_family uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT EXISTS (
   SELECT FROM schedule_private.push_preferences p JOIN public.schedule_agreement_households g USING(family_id)
   WHERE p.recipient=_user AND (p.family_id=_family OR (_family IS NULL AND
     schedule_private.role_for(p.family_id,_user)='caregiver' AND
     EXISTS(SELECT FROM public.caregiver_workspaces WHERE user_id=_user)))
   AND schedule_private.role_for(p.family_id,_user) IS NOT NULL)
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION schedule_private.schedule_push_wanted(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
--> statement-breakpoint
ALTER FUNCTION schedule_private.schedule_push_wanted(uuid,uuid) SET SCHEMA public;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.schedule_push_wanted(uuid,uuid) TO service_role;
--> statement-breakpoint
-- Alert-independent device scope. Keep the session, deletion, lease and
-- account checks from 0105; notification authorization is checked separately.
CREATE FUNCTION schedule_private.review_device_scope(_user uuid,_family uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT CASE WHEN _family IS NULL THEN EXISTS(SELECT FROM public.caregiver_workspaces WHERE user_id=_user)
 ELSE EXISTS(SELECT FROM public.schedule_agreement_households WHERE family_id=_family)
   AND schedule_private.role_for(_family,_user) IS NOT NULL END
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION schedule_private.review_device_scope(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.ios_push_device_deliverable(d public.ios_push_devices) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT d.revoked_at IS NULL
    AND d.last_seen_at > now() - interval '30 days'
    AND coalesce(public.session_trusted_for(d.user_id, d.session_id::text) = 'trusted', false)
    AND EXISTS (SELECT 1 FROM auth.sessions s WHERE s.id = d.session_id AND s.user_id = d.user_id
                AND (s.not_after IS NULL OR s.not_after > now()))
    AND NOT COALESCE(public.account_deletion_blocked(d.user_id), true)
    AND ((EXISTS(SELECT FROM ofc_push_private.routing r WHERE r.binding_id=d.binding_id)
          AND schedule_private.review_device_scope(d.user_id,d.family_id)) OR CASE WHEN d.family_id IS NULL
          THEN EXISTS (SELECT 1 FROM public.caregiver_workspaces w WHERE w.user_id = d.user_id)
          ELSE EXISTS (
            SELECT 1 FROM public.family_users fu JOIN public.families f ON f.id = fu.family_id
            WHERE fu.family_id = d.family_id AND fu.user_id = d.user_id AND f.timesheets_enabled
              AND (fu.role = 'owner' OR (fu.role = 'viewer' AND EXISTS (
                SELECT 1 FROM public.babysitter_access_profiles p
                JOIN public.family_members m ON m.id = fu.family_member_id AND m.family_id = f.id
                WHERE p.family_user_id = fu.id AND p.family_id = fu.family_id AND m.role = 'caregiver' AND m.active
                  AND m.removed_at IS NULL AND m.timesheets_enabled
              )))
          ) END)
$$;
--> statement-breakpoint
CREATE FUNCTION schedule_private.register_review_device(_user uuid,_session uuid,_binding uuid,_environment text,
 _family uuid,_ciphertext text,_hmac text,_alerts boolean,_badges boolean,_capable boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE result jsonb;
BEGIN
 -- Stage capability in this transaction only. The existing RPC verifies
 -- the session, token and binding. Any rejection rolls back the marker too.
 IF _capable THEN
   INSERT INTO ofc_push_private.routing(binding_id,revision,alerts,badges)
     VALUES(_binding,0,false,false) ON CONFLICT DO NOTHING;
 ELSE
   DELETE FROM ofc_push_private.routing WHERE binding_id=_binding;
 END IF;
 result:=public.register_ios_push_device(_user,_session,_binding,_environment,_family,_ciphertext,_hmac);
 IF NOT _capable THEN RETURN result; END IF;
 INSERT INTO ofc_push_private.routing AS r(binding_id,revision,alerts,badges)
 VALUES(_binding,(result->>'revision')::bigint,_alerts,_badges)
 ON CONFLICT(binding_id) DO UPDATE SET revision=excluded.revision,alerts=_alerts,badges=_badges,
   since=CASE WHEN r.revision<>excluded.revision OR r.alerts<>_alerts THEN now() ELSE r.since END,
   badge_count=CASE WHEN r.revision=excluded.revision AND r.badges=_badges THEN r.badge_count END,
   badge_key=CASE WHEN r.revision=excluded.revision AND r.badges=_badges THEN r.badge_key END;
 RETURN result;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION schedule_private.register_review_device(uuid,uuid,uuid,text,uuid,text,text,boolean,boolean,boolean) FROM PUBLIC,anon,authenticated,service_role;
--> statement-breakpoint
ALTER FUNCTION schedule_private.register_review_device(uuid,uuid,uuid,text,uuid,text,text,boolean,boolean,boolean) SET SCHEMA public;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.register_review_device(uuid,uuid,uuid,text,uuid,text,text,boolean,boolean,boolean) TO service_role;
--> statement-breakpoint
-- One count per actionable sheet or current review. Published notices and
-- email/alert switches never affect the icon. No client-supplied family list.
CREATE FUNCTION schedule_private.review_badge_count(_user uuid)
RETURNS integer LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT (
  (SELECT count(DISTINCT t.id)
   FROM public.family_users u JOIN public.families f ON f.id=u.family_id
   JOIN public.timesheets t ON t.family_id=f.id
   LEFT JOIN public.family_members m ON m.id=u.family_member_id AND m.family_id=f.id
   WHERE u.user_id=_user AND f.timesheets_enabled AND
    ((u.role='owner' AND t.status='submitted') OR
     (t.family_member_id=m.id AND m.timesheets_enabled AND schedule_private.role_for(f.id,_user)='caregiver'
      AND (m.timesheet_start_date IS NULL OR t.period_end>=m.timesheet_start_date)
      AND (t.status='needs_correction' OR (t.status='draft' AND
       t.period_end<(now() AT TIME ZONE coalesce(nullif(f.timezone,''),'America/Los_Angeles'))::date)))))
  + (SELECT count(DISTINCT (n.family_id,n.month,n.agreement_id))
     FROM schedule_private.current_notices n JOIN schedule_private.months m USING(family_id,month,agreement_id)
     WHERE n.recipient=_user AND n.kind='review' AND schedule_private.role_for(n.family_id,_user)=n.role
       AND (n.role='caregiver' OR n.recipient=schedule_private.manager(n.family_id)))
 )::integer
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION schedule_private.review_badge_count(uuid) FROM PUBLIC,anon,authenticated,service_role;
--> statement-breakpoint
ALTER FUNCTION schedule_private.review_badge_count(uuid) SET SCHEMA public;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.review_badge_count(uuid) TO service_role;
--> statement-breakpoint
-- The notice ID is unique per agreement/version/recipient/kind. Resolve the
-- active head again at send time, independently of the email lease/outcome.
CREATE VIEW ofc_push_private.schedule_targets AS
 SELECT n.id,n.family_id,n.recipient,n.kind,d.binding_id,d.family_id AS device_family,d.revision,n.created_at
 FROM schedule_private.current_notices n
 JOIN schedule_private.months m USING(family_id,month,agreement_id)
 JOIN schedule_private.push_preferences p USING(family_id,recipient,kind)
 JOIN ofc_push_private.ios_push_devices d ON d.user_id=n.recipient
 JOIN ofc_push_private.routing r ON r.binding_id=d.binding_id AND r.revision=d.revision
 WHERE r.alerts AND NOT n.seen AND n.created_at>=greatest(p.enabled_since,r.since)
   AND n.created_at>now()-interval '5 minutes'
   AND (d.family_id=n.family_id OR (d.family_id IS NULL AND n.role='caregiver'))
   AND schedule_private.role_for(n.family_id,n.recipient)=n.role
   AND (n.role='caregiver' OR n.recipient=schedule_private.manager(n.family_id))
   AND (n.kind='review' OR EXISTS (SELECT FROM public.schedule_agreement_publications j
        WHERE j.family_id=n.family_id AND j.month=n.month AND j.agreement_id=n.agreement_id AND j.status='published'))
   AND public.ios_push_device_deliverable(ROW(d.*)::public.ios_push_devices);
--> statement-breakpoint
REVOKE ALL ON ofc_push_private.schedule_targets FROM PUBLIC,anon,authenticated,service_role;
--> statement-breakpoint
CREATE FUNCTION schedule_private.refresh_review_pushes(_family uuid,_schedule boolean,_badges boolean,_qa_users uuid[],_binding uuid DEFAULT NULL)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE r record; total integer:=0; amount integer; k uuid;
BEGIN
 IF _qa_users IS NULL OR cardinality(_qa_users) NOT BETWEEN 1 AND 2 THEN RETURN 0; END IF;
 IF _schedule THEN
   INSERT INTO ofc_push_private.push_notification_outbox
    (family_id,kind,version_key,recipient_user_id,binding_id,device_revision,expires_at)
   SELECT device_family,'schedule_'||kind,id::text,recipient,binding_id,revision,created_at+interval '5 minutes'
   FROM ofc_push_private.schedule_targets WHERE recipient=ANY(_qa_users) AND (_family IS NULL OR family_id=_family)
   ON CONFLICT DO NOTHING;
   GET DIAGNOSTICS total=ROW_COUNT;
 END IF;
 IF NOT _badges THEN RETURN total; END IF;
 FOR r IN SELECT b.*,d.user_id,d.family_id FROM ofc_push_private.routing b
    JOIN ofc_push_private.ios_push_devices d USING(binding_id,revision)
    WHERE d.user_id=ANY(_qa_users) AND b.badges AND (_binding IS NULL OR b.binding_id=_binding) AND public.ios_push_device_deliverable(ROW(d.*)::public.ios_push_devices)
      AND (_family IS NULL OR EXISTS(SELECT FROM public.family_users u WHERE u.family_id=_family AND u.user_id=d.user_id))
    ORDER BY b.binding_id FOR UPDATE OF b
 LOOP
   amount:=public.review_badge_count(r.user_id);
   -- Serialize across workers. A new generation supersedes pending retries;
   -- an in-flight transport finishes before the next count can be claimed.
   PERFORM 1 FROM ofc_push_private.push_notification_outbox o WHERE o.binding_id=r.binding_id
     AND o.kind='review_badge' AND o.status IN ('pending','sending') FOR UPDATE;
   IF EXISTS(SELECT FROM ofc_push_private.push_notification_outbox o WHERE o.binding_id=r.binding_id
     AND o.kind='review_badge' AND o.status='sending' AND o.lease_expires_at>now()) THEN CONTINUE; END IF;
   IF amount=r.badge_count AND EXISTS(SELECT FROM ofc_push_private.push_notification_outbox o
     WHERE o.binding_id=r.binding_id AND o.kind='review_badge' AND o.version_key=r.badge_key::text
      AND (o.status='sent' OR (o.status IN ('pending','sending','failed') AND o.expires_at>now()))) THEN CONTINUE; END IF;
   UPDATE ofc_push_private.push_notification_outbox SET status='cancelled',error_code='superseded',updated_at=now()
    WHERE binding_id=r.binding_id AND kind='review_badge' AND status IN ('pending','sending');
   k:=gen_random_uuid();
   UPDATE ofc_push_private.routing SET badge_count=amount,badge_key=k WHERE binding_id=r.binding_id;
   INSERT INTO ofc_push_private.push_notification_outbox
     (family_id,kind,version_key,recipient_user_id,binding_id,device_revision)
    VALUES(r.family_id,'review_badge',k::text,r.user_id,r.binding_id,r.revision);
   total:=total+1;
 END LOOP;
 RETURN total;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION schedule_private.refresh_review_pushes(uuid,boolean,boolean,uuid[],uuid) FROM PUBLIC,anon,authenticated,service_role;
--> statement-breakpoint
ALTER FUNCTION schedule_private.refresh_review_pushes(uuid,boolean,boolean,uuid[],uuid) SET SCHEMA public;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.refresh_review_pushes(uuid,boolean,boolean,uuid[],uuid) TO service_role;
--> statement-breakpoint
CREATE FUNCTION schedule_private.review_push_live(_id uuid,_lease uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT CASE
  WHEN o.kind='review_badge' AND r.badges AND o.version_key=r.badge_key::text
   AND r.badge_count=public.review_badge_count(o.recipient_user_id)
   THEN jsonb_build_object('badge',r.badge_count)
  WHEN o.kind IN ('schedule_review','schedule_published') AND EXISTS(
   SELECT FROM ofc_push_private.schedule_targets t WHERE t.binding_id=o.binding_id AND t.id::text=o.version_key
    AND 'schedule_'||t.kind=o.kind AND t.recipient=o.recipient_user_id)
   THEN jsonb_build_object('notice',o.version_key)
 END FROM ofc_push_private.push_notification_outbox o JOIN ofc_push_private.routing r USING(binding_id)
 WHERE o.id=_id AND o.device_revision=r.revision AND NOT o.sandbox_qa
   AND o.lease_expires_at>clock_timestamp()+interval '10 seconds'
   AND public.ios_push_lease_live(_id,_lease)
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION schedule_private.review_push_live(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
--> statement-breakpoint
ALTER FUNCTION schedule_private.review_push_live(uuid,uuid) SET SCHEMA public;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.review_push_live(uuid,uuid) TO service_role;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.ios_push_lease_live(_id uuid, _lease uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT EXISTS (
    SELECT 1 FROM ofc_push_private.push_notification_outbox o JOIN ofc_push_private.ios_push_devices d ON d.binding_id = o.binding_id
    WHERE o.id = _id AND o.lease_token = _lease AND o.status = 'sending'
      AND o.expires_at > now() AND o.lease_expires_at > now() AND o.device_revision = d.revision
      AND o.recipient_user_id = d.user_id AND o.family_id IS NOT DISTINCT FROM d.family_id
      AND (o.kind='review_badge' OR NOT EXISTS (
       SELECT FROM ofc_push_private.routing r WHERE r.binding_id=d.binding_id AND r.revision=d.revision AND NOT r.alerts))
      AND public.ios_push_device_deliverable(ROW(d.*)::public.ios_push_devices)
  )
$$;
