CREATE TABLE public.google_sync_attempts (
 id uuid PRIMARY KEY, family_id uuid NOT NULL REFERENCES public.families(id) ON DELETE CASCADE,
 initial boolean NOT NULL DEFAULT false, status text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','running','succeeded','failed')),
 created_at timestamptz NOT NULL DEFAULT now(), finished_at timestamptz, error text, runs integer NOT NULL DEFAULT 0
);
GRANT ALL ON public.google_sync_attempts TO service_role;
ALTER TABLE public.google_sync_attempts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.google_connections ADD COLUMN sync_runner_token uuid, ADD COLUMN sync_runner_until timestamptz;
CREATE INDEX google_sync_attempts_active ON public.google_sync_attempts(family_id) WHERE status IN ('queued','running');
CREATE OR REPLACE FUNCTION public.accept_google_sync_attempt(_family_id uuid, _attempt_id uuid, _callback_url text, _initial boolean DEFAULT false)
RETURNS uuid LANGUAGE plpgsql SECURITY INVOKER SET search_path = public AS $$
DECLARE c public.google_connections; existing_id uuid;
BEGIN
 SELECT * INTO c FROM public.google_connections WHERE family_id = _family_id FOR UPDATE;
 IF c.id IS NULL OR c.status <> 'connected' THEN RAISE EXCEPTION 'Reconnect Google Calendar to resume syncing.'; END IF;
 IF EXISTS (SELECT 1 FROM public.google_sync_attempts WHERE id = _attempt_id AND family_id = _family_id) THEN RETURN _attempt_id; END IF;
 SELECT id INTO existing_id FROM public.google_sync_attempts WHERE family_id = _family_id AND status IN ('queued','running') ORDER BY created_at DESC LIMIT 1;
 IF existing_id IS NOT NULL THEN RETURN existing_id; END IF;
 INSERT INTO public.google_sync_attempts(id, family_id, initial) VALUES (_attempt_id, _family_id, _initial);
 UPDATE public.google_connections SET manual_sync_attempt_id = _attempt_id, manual_sync_started_at = now(), manual_sync_error = NULL WHERE id = c.id;
 PERFORM public.enqueue_google_manual_sync(_callback_url, _family_id, _attempt_id, _initial);
 RETURN _attempt_id;
END $$;
CREATE OR REPLACE FUNCTION public.claim_google_sync_runner(_family_id uuid, _attempt_id uuid DEFAULT NULL)
RETURNS TABLE(token uuid, initial boolean) LANGUAGE plpgsql SECURITY INVOKER SET search_path = public AS $$
DECLARE c public.google_connections; a public.google_sync_attempts; t uuid := gen_random_uuid();
BEGIN
 SELECT * INTO c FROM public.google_connections WHERE family_id = _family_id FOR UPDATE;
 IF c.id IS NULL OR (c.sync_runner_until IS NOT NULL AND c.sync_runner_until > now()) THEN RETURN; END IF;
 IF _attempt_id IS NOT NULL THEN
  SELECT * INTO a FROM public.google_sync_attempts WHERE id = _attempt_id AND family_id = _family_id FOR UPDATE;
  IF a.id IS NULL OR a.status NOT IN ('queued','running') THEN RETURN; END IF;
  IF a.runs >= 3 THEN
   UPDATE public.google_sync_attempts SET status = 'failed', finished_at = now(), error = 'Google Calendar sync could not finish after recovery. Try again.' WHERE id = a.id;
   UPDATE public.google_connections SET manual_sync_started_at = NULL, manual_sync_error = 'Google Calendar sync could not finish after recovery. Try again.', sync_runner_token = NULL, sync_runner_until = NULL WHERE id = c.id AND manual_sync_attempt_id = a.id;
   RETURN;
  END IF;
  UPDATE public.google_sync_attempts SET status = 'running', runs = runs + 1 WHERE id = a.id;
 ELSE
  IF EXISTS (SELECT 1 FROM public.google_sync_attempts WHERE family_id = _family_id AND status IN ('queued','running')) THEN RETURN; END IF;
 END IF;
 UPDATE public.google_connections SET sync_runner_token = t, sync_runner_until = now() + interval '10 minutes' WHERE id = c.id;
 RETURN QUERY SELECT t, coalesce(a.initial, false);
END $$;
CREATE OR REPLACE FUNCTION public.renew_google_sync_runner(_family_id uuid, _token uuid)
RETURNS boolean LANGUAGE sql SECURITY INVOKER SET search_path = public AS $$
 WITH renewed AS (UPDATE public.google_connections SET sync_runner_until = now() + interval '10 minutes' WHERE family_id = _family_id AND sync_runner_token = _token AND sync_runner_until > now() RETURNING id) SELECT EXISTS(SELECT 1 FROM renewed);
$$;
CREATE OR REPLACE FUNCTION public.finish_google_sync_runner(_family_id uuid, _token uuid, _attempt_id uuid DEFAULT NULL, _error text DEFAULT NULL)
RETURNS boolean LANGUAGE plpgsql SECURITY INVOKER SET search_path = public AS $$
DECLARE c public.google_connections;
BEGIN
 SELECT * INTO c FROM public.google_connections WHERE family_id = _family_id FOR UPDATE;
 IF c.sync_runner_token IS DISTINCT FROM _token OR c.sync_runner_until <= now() THEN RETURN false; END IF;
 IF _attempt_id IS NOT NULL THEN
  UPDATE public.google_sync_attempts SET status = CASE WHEN _error IS NULL THEN 'succeeded' ELSE 'failed' END, error = left(_error, 500), finished_at = now() WHERE id = _attempt_id AND family_id = _family_id AND status = 'running';
  IF NOT FOUND THEN RETURN false; END IF;
  UPDATE public.google_connections SET manual_sync_started_at = NULL, manual_sync_error = left(_error, 500) WHERE id = c.id AND manual_sync_attempt_id = _attempt_id;
 END IF;
 UPDATE public.google_connections SET sync_runner_token = NULL, sync_runner_until = NULL WHERE id = c.id;
 RETURN true;
END $$;
CREATE OR REPLACE FUNCTION public.complete_google_reconciliation(_family_id uuid, _token uuid, _started_at timestamptz)
RETURNS boolean LANGUAGE plpgsql SECURITY INVOKER SET search_path = public AS $$
DECLARE c public.google_connections;
BEGIN
 SELECT * INTO c FROM public.google_connections WHERE family_id = _family_id FOR UPDATE;
 IF c.status <> 'connected' OR c.sync_runner_token IS DISTINCT FROM _token OR c.sync_runner_until <= now() THEN RETURN false; END IF;
 IF NOT EXISTS (SELECT 1 FROM public.calendar_sources WHERE family_id = _family_id AND provider = 'google' AND external_calendar_id IS NOT NULL) THEN RETURN false; END IF;
 IF EXISTS (SELECT 1 FROM public.calendar_sources WHERE family_id = _family_id AND provider = 'google' AND external_calendar_id IS NOT NULL AND (sync_status <> 'active' OR sync_error IS NOT NULL OR last_synced_at IS NULL OR last_synced_at < _started_at)) THEN RETURN false; END IF;
 IF EXISTS (SELECT 1 FROM public.google_sync_outbox WHERE family_id = _family_id AND status IN ('pending','needs_attention')) OR EXISTS (SELECT 1 FROM public.event_sync_links WHERE family_id = _family_id AND sync_error IS NOT NULL) THEN RETURN false; END IF;
 UPDATE public.google_connections SET last_synced_at = now(), last_error = NULL, manual_sync_error = NULL WHERE id = c.id;
 RETURN true;
END $$;
REVOKE ALL ON FUNCTION public.accept_google_sync_attempt(uuid,uuid,text,boolean), public.claim_google_sync_runner(uuid,uuid), public.renew_google_sync_runner(uuid,uuid), public.finish_google_sync_runner(uuid,uuid,uuid,text), public.complete_google_reconciliation(uuid,uuid,timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.accept_google_sync_attempt(uuid,uuid,text,boolean), public.claim_google_sync_runner(uuid,uuid), public.renew_google_sync_runner(uuid,uuid), public.finish_google_sync_runner(uuid,uuid,uuid,text), public.complete_google_reconciliation(uuid,uuid,timestamptz) TO service_role;