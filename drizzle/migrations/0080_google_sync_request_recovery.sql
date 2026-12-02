CREATE TABLE public.google_sync_requests (
 request_id uuid PRIMARY KEY,
 attempt_id uuid NOT NULL REFERENCES public.google_sync_attempts(id) ON DELETE CASCADE
);
GRANT ALL ON public.google_sync_requests TO service_role;
ALTER TABLE public.google_sync_requests ENABLE ROW LEVEL SECURITY;
INSERT INTO public.google_sync_requests(request_id, attempt_id) SELECT id, id FROM public.google_sync_attempts;
CREATE OR REPLACE FUNCTION public.accept_google_sync_attempt(_family_id uuid, _attempt_id uuid, _callback_url text, _initial boolean DEFAULT false)
RETURNS uuid LANGUAGE plpgsql SECURITY INVOKER SET search_path = public AS $$
DECLARE c public.google_connections; existing_id uuid;
BEGIN
 SELECT * INTO c FROM public.google_connections WHERE family_id = _family_id FOR UPDATE;
 IF c.id IS NULL OR c.status <> 'connected' THEN RAISE EXCEPTION 'Reconnect Google Calendar to resume syncing.'; END IF;
 SELECT a.id INTO existing_id FROM public.google_sync_requests r JOIN public.google_sync_attempts a ON a.id = r.attempt_id WHERE r.request_id = _attempt_id AND a.family_id = _family_id;
 IF existing_id IS NOT NULL THEN RETURN existing_id; END IF;
 IF EXISTS (SELECT 1 FROM public.google_sync_requests WHERE request_id = _attempt_id) THEN RAISE EXCEPTION 'Sync request belongs to another household'; END IF;
 SELECT id INTO existing_id FROM public.google_sync_attempts WHERE id = _attempt_id AND family_id = _family_id;
 IF existing_id IS NULL THEN
  SELECT id INTO existing_id FROM public.google_sync_attempts WHERE family_id = _family_id AND status IN ('queued','running') ORDER BY created_at DESC LIMIT 1;
 END IF;
 IF existing_id IS NOT NULL THEN
  INSERT INTO public.google_sync_requests(request_id, attempt_id) VALUES (_attempt_id, existing_id);
  RETURN existing_id;
 END IF;
 INSERT INTO public.google_sync_attempts(id, family_id, initial) VALUES (_attempt_id, _family_id, _initial);
 INSERT INTO public.google_sync_requests(request_id, attempt_id) VALUES (_attempt_id, _attempt_id);
 UPDATE public.google_connections SET manual_sync_attempt_id = _attempt_id, manual_sync_started_at = now(), manual_sync_error = NULL WHERE id = c.id;
 PERFORM public.enqueue_google_manual_sync(_callback_url, _family_id, _attempt_id, _initial);
 RETURN _attempt_id;
END $$;
CREATE FUNCTION public.get_google_sync_request_attempt(_family_id uuid, _request_id uuid)
RETURNS TABLE(id uuid, status text, error text) LANGUAGE sql SECURITY INVOKER SET search_path = public AS $$
 SELECT a.id, a.status, a.error FROM public.google_sync_attempts a
 WHERE a.family_id = _family_id AND a.id = coalesce((SELECT r.attempt_id FROM public.google_sync_requests r WHERE r.request_id = _request_id), _request_id);
$$;
REVOKE ALL ON FUNCTION public.accept_google_sync_attempt(uuid,uuid,text,boolean), public.get_google_sync_request_attempt(uuid,uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.accept_google_sync_attempt(uuid,uuid,text,boolean), public.get_google_sync_request_attempt(uuid,uuid) TO service_role;