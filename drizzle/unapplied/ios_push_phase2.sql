-- UNAPPLIED (staged) migration: iOS push devices and delivery outbox.
-- This file is deliberately outside drizzle/migrations and has no journal entry, so
-- nothing applies it automatically. Apply it byte for byte, only after explicit
-- authorization, before IOS_PUSH_REGISTRATION_ENABLED is ever set to true.
-- Everything here is service-role only: clients have no table access and cannot call
-- any of these functions.

CREATE TABLE public.ios_push_devices (
  binding_id uuid PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  session_id uuid NOT NULL,
  family_id uuid REFERENCES public.families(id) ON DELETE CASCADE,
  environment text CHECK (environment IN ('sandbox', 'production')),
  topic text NOT NULL DEFAULT 'com.ourfamilycalendar.app' CHECK (topic = 'com.ourfamilycalendar.app'),
  token_ciphertext text,
  token_hmac text,
  revision bigint NOT NULL DEFAULT 1,
  registered_at timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  revoked_at timestamptz,
  last_error_code text,
  -- Active rows hold a token; revoked rows are tombstones without one.
  CONSTRAINT ios_push_devices_shape CHECK (
    (revoked_at IS NULL AND environment IS NOT NULL AND token_ciphertext IS NOT NULL AND token_hmac IS NOT NULL)
    OR (revoked_at IS NOT NULL AND token_ciphertext IS NULL AND token_hmac IS NULL)
  )
);
CREATE UNIQUE INDEX ios_push_devices_active_token ON public.ios_push_devices (topic, environment, token_hmac) WHERE revoked_at IS NULL;
CREATE INDEX ios_push_devices_user ON public.ios_push_devices (user_id, registered_at DESC);
CREATE INDEX ios_push_devices_family ON public.ios_push_devices (family_id);
ALTER TABLE public.ios_push_devices ENABLE ROW LEVEL SECURITY;
CREATE POLICY trusted_session_required ON public.ios_push_devices AS RESTRICTIVE FOR ALL TO authenticated USING ((SELECT public.session_trusted())) WITH CHECK ((SELECT public.session_trusted()));
REVOKE ALL ON public.ios_push_devices FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.ios_push_devices TO service_role;

CREATE TABLE public.push_notification_outbox (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  family_id uuid REFERENCES public.families(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('ready', 'reminder', 'submitted', 'correction', 'approved')),
  version_key text NOT NULL,
  recipient_user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  binding_id uuid NOT NULL REFERENCES public.ios_push_devices(binding_id) ON DELETE CASCADE,
  device_revision bigint NOT NULL,
  timesheet_id uuid REFERENCES public.timesheets(id) ON DELETE CASCADE,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'sending', 'sent', 'failed', 'cancelled', 'expired')),
  attempt_count integer NOT NULL DEFAULT 0,
  next_attempt_at timestamptz NOT NULL DEFAULT now(),
  lease_token uuid,
  lease_expires_at timestamptz,
  expires_at timestamptz NOT NULL DEFAULT (now() + interval '300 seconds'),
  apns_id text,
  error_code text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
-- One row per scope/kind/version/recipient/device; a NULL (private caregiver) scope dedupes like any other.
CREATE UNIQUE INDEX push_notification_outbox_dedupe ON public.push_notification_outbox
  (COALESCE(family_id, '00000000-0000-0000-0000-000000000000'::uuid), kind, version_key, recipient_user_id, binding_id);
CREATE INDEX push_notification_outbox_due ON public.push_notification_outbox (status, next_attempt_at);
CREATE INDEX push_notification_outbox_binding ON public.push_notification_outbox (binding_id);
CREATE INDEX push_notification_outbox_recipient ON public.push_notification_outbox (recipient_user_id);
CREATE INDEX push_notification_outbox_timesheet ON public.push_notification_outbox (timesheet_id);
ALTER TABLE public.push_notification_outbox ENABLE ROW LEVEL SECURITY;
CREATE POLICY trusted_session_required ON public.push_notification_outbox AS RESTRICTIVE FOR ALL TO authenticated USING ((SELECT public.session_trusted())) WITH CHECK ((SELECT public.session_trusted()));
REVOKE ALL ON public.push_notification_outbox FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.push_notification_outbox TO service_role;

-- A device may receive pushes only while its sign-in session still exists, the account is
-- not being deleted, its scope is still authorized and its 30-day lease was renewed.
CREATE FUNCTION public.ios_push_device_deliverable(d public.ios_push_devices) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT d.revoked_at IS NULL
    AND d.last_seen_at > now() - interval '30 days'
    AND coalesce(public.session_trusted_for(d.user_id, d.session_id::text) = 'trusted', false)
    AND EXISTS (SELECT 1 FROM auth.sessions s WHERE s.id = d.session_id AND s.user_id = d.user_id
                AND (s.not_after IS NULL OR s.not_after > now()))
    AND d.last_error_code IS DISTINCT FROM 'account_conflict'
    AND NOT COALESCE(public.account_deletion_blocked(d.user_id), true)
    AND CASE WHEN d.family_id IS NULL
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
          ) END
$$;

-- Tombstone a binding: the token is deleted, the revision moves on and queued sends stop.
CREATE FUNCTION public.ios_push_retire(_binding uuid, _code text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  UPDATE public.ios_push_devices SET revoked_at = now(), token_ciphertext = NULL, token_hmac = NULL,
    revision = revision + 1, last_error_code = left(_code, 40)
  WHERE binding_id = _binding AND revoked_at IS NULL;
  UPDATE public.push_notification_outbox SET status = 'cancelled', lease_token = NULL, error_code = 'binding_retired', updated_at = now()
  WHERE binding_id = _binding AND status IN ('pending', 'sending');
END $$;

CREATE FUNCTION public.register_ios_push_device(_user uuid, _session uuid, _binding uuid, _environment text, _family uuid, _ciphertext text, _hmac text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE d public.ios_push_devices; o public.ios_push_devices; k1 bigint; k2 bigint;
BEGIN
  IF _user IS NULL OR _session IS NULL OR _binding IS NULL OR _environment IS NULL OR _environment NOT IN ('sandbox', 'production')
     OR COALESCE(_ciphertext, '') = '' OR COALESCE(_hmac, '') = '' THEN RAISE EXCEPTION 'push_invalid'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('ios_push_user:' || _user::text, 0));
  -- Binding and token are locked together, always in the same order.
  k1 := hashtextextended('ios_push_binding:' || _binding::text, 0);
  k2 := hashtextextended('ios_push_token:' || _environment || ':' || _hmac, 0);
  PERFORM pg_advisory_xact_lock(least(k1, k2));
  IF k1 <> k2 THEN PERFORM pg_advisory_xact_lock(greatest(k1, k2)); END IF;
  IF public.session_trusted_for(_user, _session::text) IS DISTINCT FROM 'trusted'
     OR NOT EXISTS (SELECT 1 FROM auth.sessions s WHERE s.id = _session AND s.user_id = _user AND (s.not_after IS NULL OR s.not_after > now())) THEN RAISE EXCEPTION 'push_unauthenticated'; END IF;

  SELECT * INTO d FROM public.ios_push_devices WHERE binding_id = _binding FOR UPDATE;
  -- Another account, another session, another environment or a tombstone: refuse, change nothing.
  IF d.binding_id IS NOT NULL AND (d.user_id <> _user OR d.session_id <> _session OR d.revoked_at IS NOT NULL OR d.environment <> _environment OR d.last_error_code = 'account_conflict') THEN
    RAISE EXCEPTION 'push_conflict';
  END IF;

  SELECT * INTO o FROM public.ios_push_devices
  WHERE topic = 'com.ourfamilycalendar.app' AND environment = _environment AND token_hmac = _hmac AND revoked_at IS NULL AND binding_id <> _binding
  FOR UPDATE;
  IF o.binding_id IS NOT NULL THEN
    -- A device never moves between accounts; the same account replaces its own older opt-in.
    IF o.user_id <> _user THEN
      -- Commit the quarantine. Raising here would roll back the safety fence.
      UPDATE public.ios_push_devices SET last_error_code = 'account_conflict', revision = revision + 1
      WHERE binding_id = o.binding_id AND last_error_code IS DISTINCT FROM 'account_conflict';
      RETURN jsonb_build_object('conflict', true);
    END IF;
    PERFORM public.ios_push_retire(o.binding_id, 'superseded');
  END IF;

  IF d.binding_id IS NULL OR d.token_hmac <> _hmac THEN
    IF (SELECT count(*) FROM public.ios_push_devices WHERE user_id = _user AND registered_at > now() - interval '1 hour') >= 20
       OR (SELECT count(*) FROM public.ios_push_devices WHERE user_id = _user AND session_id = _session AND registered_at > now() - interval '1 hour') >= 10 THEN
      RAISE EXCEPTION 'push_rate_limited';
    END IF;
  END IF;

  IF d.binding_id IS NULL THEN
    INSERT INTO public.ios_push_devices (binding_id, user_id, session_id, family_id, environment, token_ciphertext, token_hmac)
    VALUES (_binding, _user, _session, _family, _environment, _ciphertext, _hmac) RETURNING * INTO d;
  ELSIF d.token_hmac = _hmac AND d.family_id IS NOT DISTINCT FROM _family THEN
    -- Identical registration: renew the lease only.
    UPDATE public.ios_push_devices SET last_seen_at = now(), family_id = _family WHERE binding_id = _binding RETURNING * INTO d;
  ELSE
    -- Token rotation or scope change: the previous token and anything queued for it are invalidated.
    UPDATE public.push_notification_outbox SET status = 'cancelled', lease_token = NULL, error_code = 'token_rotated', updated_at = now()
    WHERE binding_id = _binding AND status IN ('pending', 'sending');
    UPDATE public.ios_push_devices SET token_ciphertext = _ciphertext, token_hmac = _hmac, revision = revision + 1,
      registered_at = now(), last_seen_at = now(), family_id = _family, last_error_code = NULL
    WHERE binding_id = _binding RETURNING * INTO d;
  END IF;
  IF NOT public.ios_push_device_deliverable(d) THEN RAISE EXCEPTION 'push_forbidden'; END IF;
  RETURN jsonb_build_object('binding_id', d.binding_id, 'revision', d.revision);
END $$;

CREATE FUNCTION public.revoke_ios_push_device(_user uuid, _session uuid, _binding uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE d public.ios_push_devices;
BEGIN
  IF _user IS NULL OR _session IS NULL OR _binding IS NULL THEN RAISE EXCEPTION 'push_invalid'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('ios_push_user:' || _user::text, 0));
  PERFORM pg_advisory_xact_lock(hashtextextended('ios_push_binding:' || _binding::text, 0));
  SELECT * INTO d FROM public.ios_push_devices WHERE binding_id = _binding FOR UPDATE;
  IF d.binding_id IS NULL THEN
    -- Revocation arrived first: leave a tombstone so a delayed registration cannot activate it.
    IF (SELECT count(*) FROM public.ios_push_devices WHERE user_id = _user AND registered_at > now() - interval '1 hour') >= 20 THEN
      RAISE EXCEPTION 'push_rate_limited';
    END IF;
    INSERT INTO public.ios_push_devices (binding_id, user_id, session_id, revoked_at, last_error_code)
    VALUES (_binding, _user, _session, now(), 'revoked');
  ELSIF d.user_id = _user AND d.session_id = _session AND d.revoked_at IS NULL THEN
    PERFORM public.ios_push_retire(_binding, 'revoked');
  END IF;
  -- Someone else's binding, another session's binding or an existing tombstone: nothing changes.
END $$;

-- One outbox row per currently deliverable device of the recipient in exactly this scope.
CREATE FUNCTION public.enqueue_ios_push(_family uuid, _kind text, _version_key text, _recipient uuid, _timesheet uuid) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE n integer;
BEGIN
  INSERT INTO public.push_notification_outbox (family_id, kind, version_key, recipient_user_id, binding_id, device_revision, timesheet_id)
  SELECT _family, _kind, _version_key, _recipient, d.binding_id, d.revision, _timesheet
  FROM public.ios_push_devices d
  WHERE d.user_id = _recipient AND d.family_id IS NOT DISTINCT FROM _family AND public.ios_push_device_deliverable(d)
  ON CONFLICT DO NOTHING;
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END $$;

-- Lease due rows. Rows whose device changed, was revoked or lost access are cancelled here, never sent.
CREATE FUNCTION public.claim_ios_push_deliveries(_limit integer, _lease_seconds integer) RETURNS SETOF jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE r public.push_notification_outbox; d public.ios_push_devices; tok uuid;
BEGIN
  UPDATE public.push_notification_outbox o SET status = 'expired', lease_token = NULL, updated_at = now()
  WHERE o.expires_at <= now() AND (o.status = 'pending' OR (o.status = 'sending' AND o.lease_expires_at <= now()));
  FOR r IN
    SELECT * FROM public.push_notification_outbox o
    WHERE o.expires_at > now()
      AND ((o.status = 'pending' AND o.next_attempt_at <= now()) OR (o.status = 'sending' AND o.lease_expires_at <= now()))
    ORDER BY o.created_at
    LIMIT greatest(1, least(COALESCE(_limit, 25), 100))
    FOR UPDATE SKIP LOCKED
  LOOP
    SELECT * INTO d FROM public.ios_push_devices x WHERE x.binding_id = r.binding_id;
    IF d.binding_id IS NULL OR d.revision <> r.device_revision OR d.user_id <> r.recipient_user_id
       OR d.family_id IS DISTINCT FROM r.family_id OR NOT public.ios_push_device_deliverable(d) THEN
      UPDATE public.push_notification_outbox SET status = 'cancelled', lease_token = NULL, error_code = 'stale_binding', updated_at = now() WHERE id = r.id;
      CONTINUE;
    END IF;
    tok := gen_random_uuid();
    UPDATE public.push_notification_outbox SET status = 'sending', lease_token = tok,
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

-- Recheck immediately before transport, including leases claimed earlier in a batch.
CREATE FUNCTION public.ios_push_lease_live(_id uuid, _lease uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.push_notification_outbox o JOIN public.ios_push_devices d ON d.binding_id = o.binding_id
    WHERE o.id = _id AND o.lease_token = _lease AND o.status = 'sending'
      AND o.expires_at > now() AND o.lease_expires_at > now() AND o.device_revision = d.revision
      AND o.recipient_user_id = d.user_id AND o.family_id IS NOT DISTINCT FROM d.family_id
      AND public.ios_push_device_deliverable(d)
  )
$$;
REVOKE ALL ON FUNCTION public.ios_push_lease_live(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ios_push_lease_live(uuid, uuid) TO service_role;

-- Record one delivery result. Only the current, unexpired lease may change anything, and a
-- failure retires the device only when it still holds the very token revision that was sent.
CREATE FUNCTION public.complete_ios_push_delivery(_id uuid, _lease uuid, _outcome text, _apns_id text, _error_code text, _retry_at timestamptz, _invalidated_at timestamptz) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE o public.push_notification_outbox; d public.ios_push_devices; b uuid;
BEGIN
  SELECT binding_id INTO b FROM public.push_notification_outbox WHERE id = _id;
  IF b IS NULL THEN RETURN 'stale'; END IF;
  SELECT * INTO d FROM public.ios_push_devices WHERE binding_id = b FOR UPDATE; -- device before outbox, as registration does
  SELECT * INTO o FROM public.push_notification_outbox WHERE id = _id FOR UPDATE;
  IF o.status <> 'sending' OR o.lease_token IS DISTINCT FROM _lease OR o.lease_expires_at <= now() THEN RETURN 'stale'; END IF;

  IF _outcome = 'sent' THEN
    UPDATE public.push_notification_outbox SET status = 'sent', lease_token = NULL, apns_id = left(_apns_id, 64), error_code = NULL, updated_at = now() WHERE id = _id;
    RETURN 'sent';
  ELSIF _outcome = 'retry' AND o.attempt_count < 3 AND _retry_at IS NOT NULL AND _retry_at < o.expires_at THEN
    UPDATE public.push_notification_outbox SET status = 'pending', lease_token = NULL, next_attempt_at = _retry_at, error_code = left(_error_code, 40), updated_at = now() WHERE id = _id;
    RETURN 'retry';
  ELSIF _outcome = 'cancelled' THEN
    UPDATE public.push_notification_outbox SET status = 'cancelled', lease_token = NULL, error_code = left(_error_code, 40), updated_at = now() WHERE id = _id;
    RETURN 'cancelled';
  END IF;

  UPDATE public.push_notification_outbox SET status = 'failed', lease_token = NULL, error_code = left(_error_code, 40), updated_at = now() WHERE id = _id;
  IF _outcome IN ('invalid_token', 'unregistered') AND d.revoked_at IS NULL AND d.revision = o.device_revision
     AND (_outcome = 'invalid_token' OR (_invalidated_at IS NOT NULL AND _invalidated_at > d.registered_at)) THEN
    PERFORM public.ios_push_retire(b, _error_code);
    RETURN 'retired';
  END IF;
  RETURN 'failed';
END $$;

-- Scheduled upkeep: tombstone devices whose session, access or 30-day lease is gone.
CREATE FUNCTION public.retire_undeliverable_ios_push_devices() RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE d public.ios_push_devices; n integer := 0;
BEGIN
  FOR d IN SELECT * FROM public.ios_push_devices WHERE revoked_at IS NULL FOR UPDATE SKIP LOCKED LOOP
    IF d.last_error_code = 'account_conflict' AND d.last_seen_at > now() - interval '30 days'
       AND public.session_trusted_for(d.user_id, d.session_id::text) = 'trusted'
       AND NOT public.account_deletion_blocked(d.user_id) THEN CONTINUE; END IF;
    IF NOT public.ios_push_device_deliverable(d) THEN
      PERFORM public.ios_push_retire(d.binding_id, CASE WHEN d.last_seen_at <= now() - interval '30 days' THEN 'lease_expired' ELSE 'access_lost' END);
      n := n + 1;
    END IF;
  END LOOP;
  RETURN n;
END $$;

REVOKE ALL ON FUNCTION public.ios_push_device_deliverable(public.ios_push_devices) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.ios_push_retire(uuid, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.register_ios_push_device(uuid, uuid, uuid, text, uuid, text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.revoke_ios_push_device(uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.enqueue_ios_push(uuid, text, text, uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.claim_ios_push_deliveries(integer, integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.complete_ios_push_delivery(uuid, uuid, text, text, text, timestamptz, timestamptz) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.retire_undeliverable_ios_push_devices() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ios_push_device_deliverable(public.ios_push_devices) TO service_role;
GRANT EXECUTE ON FUNCTION public.ios_push_retire(uuid, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.register_ios_push_device(uuid, uuid, uuid, text, uuid, text, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.revoke_ios_push_device(uuid, uuid, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.enqueue_ios_push(uuid, text, text, uuid, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.claim_ios_push_deliveries(integer, integer) TO service_role;
GRANT EXECUTE ON FUNCTION public.complete_ios_push_delivery(uuid, uuid, text, text, text, timestamptz, timestamptz) TO service_role;
GRANT EXECUTE ON FUNCTION public.retire_undeliverable_ios_push_devices() TO service_role;
