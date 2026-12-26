-- Candidate only. Requires separate approval through the tracked runner after 0105.
-- QA leases and regular leases must never drain each other's queue.
SET LOCAL lock_timeout = '5s';
ALTER TABLE ofc_push_private.push_notification_outbox ADD COLUMN sandbox_qa boolean NOT NULL DEFAULT false;

-- Pin the one authorized (household, owner, caregiver) tuple independently
-- of the server configuration. No IDs, credentials or tokens are embedded.
CREATE FUNCTION ofc_push_private.qa_device(p jsonb, d ofc_push_private.ios_push_devices)
RETURNS boolean LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT d.environment = 'sandbox' AND d.topic = 'com.ourfamilycalendar.app'
    AND d.family_id::text = p->>'family'
    AND d.user_id::text IN (p->>'owner', p->>'caregiver')
    AND encode(sha256(convert_to((p->>'family') || ':' || (p->>'owner') || ':' || (p->>'caregiver'), 'UTF8')), 'hex')
      = '2a594e2f4c3315a49625a2f69a93e00e0403f847033f278feff589676b5df674'
    AND p->'devices'->(d.binding_id::text) = jsonb_build_object('user',d.user_id,'revision',d.revision)
    AND public.ios_push_device_deliverable(ROW(d.*)::public.ios_push_devices)
    AND (SELECT count(*) FROM public.family_users fu WHERE fu.family_id=d.family_id) = 2
    AND NOT EXISTS (SELECT FROM public.family_users fu WHERE fu.family_id<>d.family_id
                    AND fu.user_id::text IN (p->>'owner',p->>'caregiver'))
    AND EXISTS (
      SELECT FROM public.family_users a
      JOIN public.family_users b ON b.family_id=a.family_id
      JOIN public.family_members m ON m.family_id=b.family_id AND m.id=b.family_member_id
      JOIN public.babysitter_access_profiles bp ON bp.family_id=b.family_id AND bp.family_user_id=b.id
      JOIN auth.users au ON au.id=a.user_id JOIN auth.users bu ON bu.id=b.user_id
      WHERE a.family_id=d.family_id AND a.user_id::text=p->>'owner' AND a.role='owner'
        AND b.user_id::text=p->>'caregiver' AND b.role='viewer'
        AND m.role='caregiver' AND m.active AND m.removed_at IS NULL AND m.timesheets_enabled
        AND au.email_confirmed_at IS NOT NULL AND bu.email_confirmed_at IS NOT NULL
        AND au.deleted_at IS NULL AND bu.deleted_at IS NULL AND NOT au.is_anonymous AND NOT bu.is_anonymous
        AND (au.banned_until IS NULL OR au.banned_until<=now()) AND (bu.banned_until IS NULL OR bu.banned_until<=now())
        AND NOT public.account_deletion_blocked(au.id) AND NOT public.account_deletion_blocked(bu.id)
    )
$$;
REVOKE ALL ON FUNCTION ofc_push_private.qa_device(jsonb,ofc_push_private.ios_push_devices) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION ofc_push_private.qa_event(p jsonb, d ofc_push_private.ios_push_devices,
  kind text, version_key text, sheet uuid)
RETURNS boolean LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT ofc_push_private.qa_device(p,d) AND EXISTS (
    SELECT FROM public.timesheets t JOIN public.family_users cg
      ON cg.family_id=t.family_id AND cg.family_member_id=t.family_member_id
    JOIN public.timesheet_settings s ON s.family_id=t.family_id
    WHERE t.id=sheet AND t.family_id=d.family_id AND cg.user_id::text=p->>'caregiver'
      AND left(version_key,37)=t.id::text || ':'
      AND ((kind='submitted' AND t.status='submitted' AND d.user_id::text=p->>'owner'
            AND s.notify_owner_submit AND substring(version_key FROM 38)::timestamptz=t.submitted_at)
        OR (kind='approved' AND t.status='approved' AND d.user_id=cg.user_id
            AND s.notify_approved AND substring(version_key FROM 38)::timestamptz=t.reviewed_at))
  )
$$;
REVOKE ALL ON FUNCTION ofc_push_private.qa_event(jsonb,ofc_push_private.ios_push_devices,text,text,uuid) FROM PUBLIC,anon,authenticated,service_role;

-- In delivery mode only renew an already approved, identical registration.
CREATE FUNCTION public.renew_ios_push_sandbox(_policy jsonb,_user uuid,_session uuid,_binding uuid,
  _environment text,_family uuid,_hmac text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE rev bigint;
BEGIN
  UPDATE ofc_push_private.ios_push_devices d SET last_seen_at=now()
    WHERE d.binding_id=_binding AND d.user_id=_user AND d.session_id=_session AND d.family_id=_family
      AND d.environment=_environment AND d.token_hmac=_hmac AND ofc_push_private.qa_device(_policy,d)
    RETURNING revision INTO rev;
  IF NOT FOUND THEN RAISE EXCEPTION 'push_forbidden'; END IF;
  RETURN jsonb_build_object('revision',rev);
END $$;

CREATE FUNCTION public.enqueue_ios_push_sandbox(_policy jsonb,_family uuid,_kind text,_version_key text,
  _recipient uuid,_timesheet uuid) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE n integer;
BEGIN
  INSERT INTO ofc_push_private.push_notification_outbox
    (family_id,kind,version_key,recipient_user_id,binding_id,device_revision,timesheet_id,sandbox_qa)
  SELECT _family,_kind,_version_key,_recipient,d.binding_id,d.revision,_timesheet,true
    FROM ofc_push_private.ios_push_devices d
    WHERE d.user_id=_recipient AND d.family_id=_family
      AND ofc_push_private.qa_event(_policy,d,_kind,_version_key,_timesheet)
  ON CONFLICT DO NOTHING;
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END $$;

CREATE FUNCTION public.claim_ios_push_sandbox(_policy jsonb) RETURNS SETOF jsonb
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  WITH due AS (
    SELECT o.id, d.token_ciphertext, d.environment
    FROM ofc_push_private.push_notification_outbox o JOIN ofc_push_private.ios_push_devices d
      ON d.binding_id=o.binding_id AND d.revision=o.device_revision
      AND d.user_id=o.recipient_user_id AND d.family_id=o.family_id
    WHERE o.sandbox_qa AND o.expires_at>now() AND o.attempt_count<3
      AND ((o.status='pending' AND o.next_attempt_at<=now()) OR (o.status='sending' AND o.lease_expires_at<=now()))
      AND ofc_push_private.qa_event(_policy,d,o.kind,o.version_key,o.timesheet_id)
    ORDER BY o.created_at LIMIT 25 FOR UPDATE OF o SKIP LOCKED
  )
  UPDATE ofc_push_private.push_notification_outbox o SET status='sending', lease_token=gen_random_uuid(),
    lease_expires_at=now()+interval '60 seconds',attempt_count=o.attempt_count+1,updated_at=now()
    FROM due WHERE o.id=due.id
    RETURNING jsonb_build_object('id',o.id,'lease_token',o.lease_token,'binding_id',o.binding_id,
      'device_revision',o.device_revision,'environment',due.environment,'token_ciphertext',due.token_ciphertext,
      'family_id',o.family_id,'kind',o.kind,'version_key',o.version_key,'recipient_user_id',o.recipient_user_id,
      'timesheet_id',o.timesheet_id,'attempt_count',o.attempt_count,'expires_at',o.expires_at)
$$;

CREATE FUNCTION public.ios_push_sandbox_lease_live(_policy jsonb,_id uuid,_lease uuid,
  _binding uuid,_revision bigint,_recipient uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT public.ios_push_lease_live(_id,_lease) AND EXISTS (
    SELECT FROM ofc_push_private.push_notification_outbox o JOIN ofc_push_private.ios_push_devices d
      ON d.binding_id=o.binding_id AND d.revision=o.device_revision
      AND d.user_id=o.recipient_user_id AND d.family_id=o.family_id
    WHERE o.id=_id AND o.sandbox_qa AND o.binding_id=_binding AND o.device_revision=_revision
      AND o.recipient_user_id=_recipient AND ofc_push_private.qa_event(_policy,d,o.kind,o.version_key,o.timesheet_id)
  )
$$;
REVOKE ALL ON FUNCTION public.renew_ios_push_sandbox(jsonb,uuid,uuid,uuid,text,uuid,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.renew_ios_push_sandbox(jsonb,uuid,uuid,uuid,text,uuid,text) TO service_role;
REVOKE ALL ON FUNCTION public.enqueue_ios_push_sandbox(jsonb,uuid,text,text,uuid,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.enqueue_ios_push_sandbox(jsonb,uuid,text,text,uuid,uuid) TO service_role;
REVOKE ALL ON FUNCTION public.claim_ios_push_sandbox(jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.claim_ios_push_sandbox(jsonb) TO service_role;
REVOKE ALL ON FUNCTION public.ios_push_sandbox_lease_live(jsonb,uuid,uuid,uuid,bigint,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.ios_push_sandbox_lease_live(jsonb,uuid,uuid,uuid,bigint,uuid) TO service_role;

-- Retain the 0105 live claim contract. Exclude sandbox test rows before locking.
CREATE OR REPLACE FUNCTION public.claim_ios_push_deliveries(_limit integer, _lease_seconds integer) RETURNS SETOF jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE r ofc_push_private.push_notification_outbox; d ofc_push_private.ios_push_devices; tok uuid;
BEGIN
  UPDATE ofc_push_private.push_notification_outbox o SET status = 'expired', lease_token = NULL, updated_at = now()
  WHERE o.expires_at <= now() AND (o.status = 'pending' OR (o.status = 'sending' AND o.lease_expires_at <= now()));
  FOR r IN
    SELECT * FROM ofc_push_private.push_notification_outbox o
    WHERE NOT o.sandbox_qa AND o.expires_at > now()
      AND ((o.status = 'pending' AND o.next_attempt_at <= now()) OR (o.status = 'sending' AND o.lease_expires_at <= now()))
    ORDER BY o.created_at
    LIMIT greatest(1, least(COALESCE(_limit, 25), 100))
    FOR UPDATE SKIP LOCKED
  LOOP
    SELECT * INTO d FROM ofc_push_private.ios_push_devices x WHERE x.binding_id = r.binding_id;
    IF d.binding_id IS NULL OR d.revision <> r.device_revision OR d.user_id <> r.recipient_user_id
       OR d.family_id IS DISTINCT FROM r.family_id OR NOT public.ios_push_device_deliverable(ROW(d.*)::public.ios_push_devices) THEN
      UPDATE ofc_push_private.push_notification_outbox SET status = 'cancelled', lease_token = NULL, error_code = 'stale_binding', updated_at = now() WHERE id = r.id;
      CONTINUE;
    END IF;
    tok := gen_random_uuid();
    UPDATE ofc_push_private.push_notification_outbox SET status = 'sending', lease_token = tok,
      lease_expires_at = now() + make_interval(secs => greatest(5, least(COALESCE(_lease_seconds, 60), 300))),
      attempt_count = attempt_count + 1, updated_at = now()
    WHERE id = r.id;
    RETURN NEXT jsonb_build_object(
      'id', r.id, 'lease_token', tok, 'binding_id', r.binding_id, 'device_revision', r.device_revision,
      'environment', d.environment, 'token_ciphertext', d.token_ciphertext, 'family_id', r.family_id, 'kind', r.kind,
      'version_key', r.version_key, 'recipient_user_id', r.recipient_user_id, 'timesheet_id', r.timesheet_id,
      'attempt_count', r.attempt_count + 1, 'expires_at', r.expires_at);
  END LOOP;
END $$;

-- Roll back if platform defaults grant execution beyond the owner and intended service.
DO $$
BEGIN
  IF EXISTS (
    SELECT FROM pg_proc f CROSS JOIN LATERAL aclexplode(coalesce(f.proacl,acldefault('f',f.proowner))) a
    WHERE ((f.pronamespace='public'::regnamespace AND f.proname IN
      ('renew_ios_push_sandbox','enqueue_ios_push_sandbox','claim_ios_push_sandbox','ios_push_sandbox_lease_live')
      AND a.grantee<>'service_role'::regrole)
      OR (f.pronamespace='ofc_push_private'::regnamespace AND f.proname IN ('qa_device','qa_event')))
      AND a.grantee<>f.proowner
  ) THEN RAISE EXCEPTION 'unexpected sandbox function grants'; END IF;
END $$;
