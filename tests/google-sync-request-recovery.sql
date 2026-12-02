-- Focused request-mapping regression. All synthetic rows are rolled back.
-- No callbacks, production attempts, calendars, events, or outbox rows are touched.
BEGIN;
DO $$
DECLARE family uuid := gen_random_uuid(); other_family uuid := gen_random_uuid();
 attempt uuid := gen_random_uuid(); request uuid := gen_random_uuid(); newer uuid := gen_random_uuid();
 recovered uuid; recovered_status text;
BEGIN
 INSERT INTO public.families(id, name) VALUES (family, 'Sync mapping regression'), (other_family, 'Sync mapping isolation regression');
 INSERT INTO public.google_connections(family_id, account_email, status) VALUES (family, 'test@example.invalid', 'connected'), (other_family, 'other@example.invalid', 'connected');
 INSERT INTO public.google_sync_attempts(id, family_id, status) VALUES (attempt, family, 'running');
 SELECT public.accept_google_sync_attempt(family, request, 'https://example.invalid/never-enqueued') INTO recovered;
 IF recovered IS DISTINCT FROM attempt THEN RAISE EXCEPTION 'Coalesced request did not retain accepted attempt'; END IF;
 UPDATE public.google_sync_attempts SET status='succeeded', finished_at=now() WHERE id=attempt;
 SELECT id, status INTO recovered, recovered_status FROM public.get_google_sync_request_attempt(family, request);
 IF recovered IS DISTINCT FROM attempt OR recovered_status IS DISTINCT FROM 'succeeded' THEN RAISE EXCEPTION 'Lost response cannot recover completed coalesced attempt'; END IF;
 INSERT INTO public.google_sync_attempts(id, family_id, status) VALUES (newer, family, 'queued');
 SELECT public.accept_google_sync_attempt(family, request, 'https://example.invalid/never-enqueued') INTO recovered;
 IF recovered IS DISTINCT FROM attempt THEN RAISE EXCEPTION 'Retried request replaced its completed attempt with newer work'; END IF;
 IF EXISTS (SELECT 1 FROM public.get_google_sync_request_attempt(other_family, request)) THEN RAISE EXCEPTION 'Request lookup crossed households'; END IF;
 BEGIN
  PERFORM public.accept_google_sync_attempt(other_family, request, 'https://example.invalid/never-enqueued');
  RAISE EXCEPTION 'Cross-household request reuse was accepted';
 EXCEPTION WHEN raise_exception THEN
  IF SQLERRM <> 'Sync request belongs to another household' THEN RAISE; END IF;
 END;
 IF has_function_privilege('authenticated','public.get_google_sync_request_attempt(uuid,uuid)','EXECUTE')
 OR has_function_privilege('anon','public.get_google_sync_request_attempt(uuid,uuid)','EXECUTE') THEN RAISE EXCEPTION 'Request lookup is not server-only'; END IF;
 IF NOT (SELECT relrowsecurity FROM pg_class WHERE oid='public.google_sync_requests'::regclass)
 OR EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='google_sync_requests') THEN RAISE EXCEPTION 'Request mapping is not locked by RLS'; END IF;
END $$;
ROLLBACK;