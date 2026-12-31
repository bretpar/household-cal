-- Run atomically with the migration history entry. Empty means disabled.
SET LOCAL lock_timeout = '5s';
--> statement-breakpoint
-- Public-schema defaults include provider grants. Create objects privately,
-- restrict them, then move them with their ACLs intact. No sequences are used.
CREATE SCHEMA schedule_private;
--> statement-breakpoint
REVOKE ALL ON SCHEMA schedule_private FROM PUBLIC,anon,authenticated,service_role;
--> statement-breakpoint
CREATE TABLE schedule_private.schedule_agreement_households (
  family_id uuid PRIMARY KEY REFERENCES public.families(id) ON DELETE CASCADE
);
--> statement-breakpoint
ALTER TABLE schedule_private.schedule_agreement_households ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
REVOKE ALL ON schedule_private.schedule_agreement_households FROM PUBLIC, anon, authenticated, service_role;
--> statement-breakpoint
ALTER TABLE schedule_private.schedule_agreement_households SET SCHEMA public;
--> statement-breakpoint
GRANT SELECT ON public.schedule_agreement_households TO service_role;
--> statement-breakpoint

CREATE TABLE schedule_private.schedule_agreement_log (
  family_id uuid NOT NULL REFERENCES public.families(id) ON DELETE CASCADE,
  month date NOT NULL,
  agreement_id uuid NOT NULL,
  seq integer NOT NULL CHECK (seq > 0),
  actor_id uuid NOT NULL,
  request_id uuid NOT NULL,
  request jsonb NOT NULL,
  state jsonb NOT NULL,
  recorded_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (family_id, month, agreement_id, seq),
  UNIQUE (family_id, month, agreement_id, actor_id, request_id)
);
--> statement-breakpoint
ALTER TABLE schedule_private.schedule_agreement_log ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
REVOKE ALL ON schedule_private.schedule_agreement_log FROM PUBLIC, anon, authenticated, service_role;
--> statement-breakpoint
ALTER TABLE schedule_private.schedule_agreement_log SET SCHEMA public;
--> statement-breakpoint
GRANT SELECT ON public.schedule_agreement_log TO service_role;
--> statement-breakpoint

-- A retry from a reopened desktop preview cannot create a second review.
CREATE UNIQUE INDEX schedule_agreement_origin ON public.schedule_agreement_log
  (family_id,month,(state->>'draftId'),(state->>'draftRevision')) WHERE seq=1;
--> statement-breakpoint

CREATE TABLE schedule_private.schedule_review_drafts(
  family_id uuid NOT NULL REFERENCES public.families(id) ON DELETE CASCADE,
  month date NOT NULL,agreement_id uuid NOT NULL,version integer NOT NULL,
  actor_id uuid NOT NULL,revision integer NOT NULL,content jsonb NOT NULL,
  PRIMARY KEY(family_id,month,agreement_id,version,actor_id)
);
--> statement-breakpoint
ALTER TABLE schedule_private.schedule_review_drafts ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
REVOKE ALL ON schedule_private.schedule_review_drafts FROM PUBLIC,anon,authenticated,service_role;
--> statement-breakpoint
ALTER TABLE schedule_private.schedule_review_drafts SET SCHEMA public;
--> statement-breakpoint
GRANT SELECT ON public.schedule_review_drafts TO service_role;
--> statement-breakpoint

-- The final append is also the durable enqueue. Only the service worker may claim it.
CREATE TABLE schedule_private.schedule_agreement_publications (
  family_id uuid NOT NULL, month date NOT NULL, agreement_id uuid NOT NULL, seq integer NOT NULL,
  status text NOT NULL DEFAULT 'agreed' CHECK(status IN ('agreed','publishing','publication_failed','published')),
  token uuid, available_at timestamptz NOT NULL DEFAULT now(), run_id uuid,
  calendar_snapshot jsonb,
  PRIMARY KEY(family_id,month,agreement_id),
  FOREIGN KEY(family_id,month,agreement_id,seq)
    REFERENCES public.schedule_agreement_log ON DELETE CASCADE
);
--> statement-breakpoint
ALTER TABLE schedule_private.schedule_agreement_publications ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
REVOKE ALL ON schedule_private.schedule_agreement_publications FROM PUBLIC,anon,authenticated,service_role;
--> statement-breakpoint
ALTER TABLE schedule_private.schedule_agreement_publications SET SCHEMA public;
--> statement-breakpoint
GRANT SELECT ON public.schedule_agreement_publications TO service_role;
--> statement-breakpoint

CREATE FUNCTION schedule_private.check_schedule_agreement(fam uuid,mon date,_actor uuid,_state jsonb)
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
    AND role='owner' FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Owner changed'; END IF;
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
REVOKE ALL ON FUNCTION schedule_private.check_schedule_agreement(uuid,date,uuid,jsonb) FROM PUBLIC,anon,authenticated,service_role;
--> statement-breakpoint
ALTER FUNCTION schedule_private.check_schedule_agreement(uuid,date,uuid,jsonb) SET SCHEMA public;
--> statement-breakpoint

-- Trusted server computes the transition. Serialize even the first append,
-- and distinguish concurrent approvals of the same content version via seq.
CREATE FUNCTION schedule_private.append_schedule_agreement(_actor uuid, _expected integer, _request jsonb, _state jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  fam uuid := (_request->>'familyId')::uuid;
  mon date := ((_request->>'month') || '-01')::date;
  aid uuid := (_request->>'agreementId')::uuid;
  rid uuid := (_request->>'requestId')::uuid;
  prior public.schedule_agreement_log;
  head public.schedule_agreement_log;
  approver text;
BEGIN
  PERFORM 1 FROM public.schedule_agreement_households WHERE family_id=fam FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Schedule agreements disabled'; END IF;
  PERFORM public.lock_timesheet_household(fam);
  SELECT * INTO prior FROM public.schedule_agreement_log
    WHERE family_id=fam AND month=mon AND agreement_id=aid AND actor_id=_actor AND request_id=rid;
  IF FOUND THEN
    IF prior.request <> _request THEN RAISE EXCEPTION 'Request ID reused'; END IF;
    RETURN prior.state;
  END IF;
  SELECT * INTO head FROM public.schedule_agreement_log
    WHERE family_id=fam AND month=mon AND agreement_id=aid ORDER BY seq DESC LIMIT 1;
  IF coalesce(head.seq,0) IS DISTINCT FROM _expected OR head.state->>'status'='agreed'
    OR (head.seq IS NULL) IS DISTINCT FROM (_request->>'action'='propose')
    OR head.state->>'version' IS DISTINCT FROM _request->>'version'
    OR (_state->>'familyId',_state->>'month',_state->>'agreementId') IS DISTINCT FROM
       (_request->>'familyId',_request->>'month',_request->>'agreementId')
  THEN RAISE EXCEPTION 'Stale agreement'; END IF;

  -- A second device may have saved a private edit without changing the
  -- negotiated version. A stale response must not silently erase that edit.
  IF coalesce((_request->>'recoveryRevision')::integer,0) IS DISTINCT FROM
    coalesce((SELECT revision FROM public.schedule_review_drafts WHERE family_id=fam
      AND month=mon AND agreement_id=aid AND actor_id=_actor AND version=(_request->>'version')::integer),0)
    THEN RAISE EXCEPTION 'Private draft changed'; END IF;
  IF _request->>'action'='accept' THEN
    -- A response can add exactly the authenticated participant's approval.
    IF (head.state - 'accepted' - 'status') IS DISTINCT FROM (_state - 'accepted' - 'status')
      THEN RAISE EXCEPTION 'Agreement changed'; END IF;
    IF head.state->>'status'='awaiting_owner' THEN
      IF _actor IS DISTINCT FROM (head.state->>'ownerId')::uuid
         OR head.state->'accepted' IS DISTINCT FROM _state->'accepted'
        THEN RAISE EXCEPTION 'Owner response required'; END IF;
    ELSE
      SELECT key INTO STRICT approver FROM jsonb_each_text(head.state->'roster') WHERE value::uuid=_actor;
      IF head.state->'accepted' ? approver OR
        (head.state->'accepted') || jsonb_build_array(approver) IS DISTINCT FROM _state->'accepted'
        THEN RAISE EXCEPTION 'Invalid caregiver response'; END IF;
    END IF;
  END IF;
  PERFORM public.check_schedule_agreement(fam,mon,_actor,_state);
  INSERT INTO public.schedule_agreement_log(family_id,month,agreement_id,seq,actor_id,request_id,request,state)
    VALUES(fam,mon,aid,_expected+1,_actor,rid,_request,_state);
  DELETE FROM public.schedule_review_drafts WHERE family_id=fam AND month=mon AND agreement_id=aid
    AND (actor_id=_actor OR version<>(_state->>'version')::integer OR _state->>'status'='agreed');
  IF _state->>'status'='agreed' THEN
    IF _request->>'action' IS DISTINCT FROM 'accept'
      OR jsonb_array_length(_state->'required')=0
      OR NOT (_state->'accepted' @> (_state->'required'))
    THEN RAISE EXCEPTION 'Incomplete agreement'; END IF;
    INSERT INTO public.schedule_agreement_publications(family_id,month,agreement_id,seq)
      VALUES(fam,mon,aid,_expected+1);
  END IF;
  PERFORM schedule_private.sync_notices(_state,false);
  RETURN _state;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION schedule_private.append_schedule_agreement(uuid,integer,jsonb,jsonb) FROM PUBLIC,anon,authenticated,service_role;
--> statement-breakpoint
ALTER FUNCTION schedule_private.append_schedule_agreement(uuid,integer,jsonb,jsonb) SET SCHEMA public;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.append_schedule_agreement(uuid,integer,jsonb,jsonb) TO service_role;
--> statement-breakpoint

-- Include unreferenced shifts too. A new overlap between planning and applying
-- must invalidate the plan, even if every targeted event still matches.
CREATE FUNCTION schedule_private.agreement_calendar_snapshot(fam uuid,src uuid)
RETURNS jsonb LANGUAGE sql STABLE SET search_path=pg_catalog,public AS $$
  SELECT coalesce(jsonb_object_agg(e.id,jsonb_build_array(e.updated_at,s.assignee_member_id,s.assignment)), '{}')
    FROM public.events e LEFT JOIN public.babysitter_shifts s ON s.event_id=e.id
    WHERE e.family_id=fam AND e.calendar_source_id=src
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION schedule_private.agreement_calendar_snapshot(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
--> statement-breakpoint
ALTER FUNCTION schedule_private.agreement_calendar_snapshot(uuid,uuid) SET SCHEMA public;
--> statement-breakpoint

CREATE FUNCTION schedule_private.claim_schedule_agreement(_family uuid,_month date,_agreement uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE
  job public.schedule_agreement_publications;
  snap jsonb;
BEGIN
  PERFORM 1 FROM public.schedule_agreement_households WHERE family_id=_family FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Schedule agreements disabled'; END IF;
  SELECT * INTO STRICT job FROM public.schedule_agreement_publications
    WHERE family_id=_family AND month=_month AND agreement_id=_agreement FOR UPDATE;
  IF job.status='published' OR (job.status='publishing' AND job.available_at>clock_timestamp()) THEN
    RETURN jsonb_build_object('status',job.status);
  END IF;
  SELECT state INTO STRICT snap FROM public.schedule_agreement_log
    WHERE family_id=_family AND month=_month AND agreement_id=_agreement AND seq=job.seq;
  UPDATE public.schedule_agreement_publications SET status='publishing',token=gen_random_uuid(),
    available_at=clock_timestamp()+interval '2 minutes',
    calendar_snapshot=public.agreement_calendar_snapshot(_family,(snap->>'source')::uuid)
    WHERE family_id=_family AND month=_month AND agreement_id=_agreement RETURNING * INTO job;
  RETURN jsonb_build_object('status',job.status,'token',job.token,'state',snap);
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION schedule_private.claim_schedule_agreement(uuid,date,uuid) FROM PUBLIC,anon,authenticated,service_role;
--> statement-breakpoint
ALTER FUNCTION schedule_private.claim_schedule_agreement(uuid,date,uuid) SET SCHEMA public;
--> statement-breakpoint

-- The lease guards both completion and failure. A late worker cannot undo a
-- newer attempt. A lost response after commit observes published on replay.
CREATE FUNCTION schedule_private.finish_schedule_agreement(_family uuid,_month date,_agreement uuid,_token uuid,_ready boolean)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE
  job public.schedule_agreement_publications;
  snap jsonb;
  owner_id uuid;
  source_id uuid;
  draft_id_arg uuid;
  rev integer;
  preview uuid;
  run uuid;
  op jsonb;
  proposal jsonb;
  result jsonb;
  versions jsonb;
  remaining jsonb;
  section text;
BEGIN
  PERFORM public.lock_timesheet_household(_family);
  PERFORM 1 FROM public.schedule_agreement_households WHERE family_id=_family FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Schedule agreements disabled'; END IF;
  SELECT * INTO STRICT job FROM public.schedule_agreement_publications
    WHERE family_id=_family AND month=_month AND agreement_id=_agreement FOR UPDATE;
  IF job.status<>'publishing' OR job.token IS DISTINCT FROM _token OR job.available_at<=clock_timestamp()
    THEN RETURN job.status; END IF;
  IF _ready IS NOT TRUE THEN
    UPDATE public.schedule_agreement_publications SET status='publication_failed',token=NULL,
      available_at=clock_timestamp()+interval '5 minutes',calendar_snapshot=NULL
      WHERE family_id=_family AND month=_month AND agreement_id=_agreement;
    RETURN 'publication_failed';
  END IF;

  SELECT state INTO STRICT snap FROM public.schedule_agreement_log
    WHERE family_id=_family AND month=_month AND agreement_id=_agreement AND seq=job.seq
      AND state->>'status'='agreed' AND (state->'accepted') @> (state->'required');
  owner_id := (snap->>'ownerId')::uuid;
  source_id := (snap->>'source')::uuid;
  draft_id_arg := (snap->>'draftId')::uuid;
  rev := (snap->>'draftRevision')::integer;
  -- Lock the referenced parent and current rows before comparing the planning snapshot.
  PERFORM 1 FROM public.families WHERE id=_family FOR UPDATE;
  PERFORM 1 FROM public.babysitter_schedule_drafts WHERE id=draft_id_arg AND family_id=_family FOR UPDATE;
  PERFORM 1 FROM public.events WHERE family_id=_family AND calendar_source_id=source_id ORDER BY id FOR UPDATE;
  PERFORM 1 FROM public.babysitter_shifts WHERE family_id=_family ORDER BY event_id FOR SHARE;
  PERFORM public.check_schedule_agreement(_family,_month,owner_id,snap);
  IF job.calendar_snapshot IS DISTINCT FROM public.agreement_calendar_snapshot(_family,source_id)
    THEN RAISE EXCEPTION 'Calendar changed while planning'; END IF;
  IF EXISTS (SELECT FROM public.babysitter_schedule_publish_ops WHERE family_id=_family
    AND draft_id=draft_id_arg AND draft_revision=rev AND status='applied')
    THEN RAISE EXCEPTION 'Draft already partially published'; END IF;

  -- Stage the negotiated content at a fresh revision. Both revisions are
  -- invisible outside this transaction until the complete batch succeeds.
  rev := rev+1;
  UPDATE public.babysitter_schedule_drafts SET content=snap->'draft',revision=rev WHERE id=draft_id_arg;
  versions := snap->'versions';
  INSERT INTO public.babysitter_schedule_publish_previews
    (family_id,draft_id,draft_revision,created_by,plan,event_versions)
    VALUES(_family,draft_id_arg,rev,owner_id,jsonb_build_object('ops',snap->'ops'),versions) RETURNING id INTO preview;
  INSERT INTO public.babysitter_schedule_publish_runs(family_id,draft_id,month,draft_revision,status,started_by)
    VALUES(_family,draft_id_arg,_month,rev,'applying',owner_id) RETURNING id INTO run;
  remaining := snap->'draft';
  IF jsonb_array_length(snap->'ops')>0 THEN
    INSERT INTO public.timesheet_reconcile_jobs(family_id,member_ids)
      VALUES(_family,ARRAY(SELECT value::uuid FROM jsonb_array_elements_text(snap->'required')));
  END IF;
  FOR op IN SELECT value FROM jsonb_array_elements(snap->'ops') LOOP
    SELECT value INTO STRICT proposal FROM jsonb_array_elements(
      (remaining->'shifts') || coalesce(remaining->'removals','[]')) WHERE value->>'id'=op->>'shiftId';
    result := public.apply_schedule_publish_op(owner_id,_family,draft_id_arg,rev,run,proposal,
      op || jsonb_build_object('previewId',preview,'expectedUpdatedAt',versions->>(op->>'eventId')),
      source_id,snap->>'timeZone');
    IF result->>'outcome' IS DISTINCT FROM 'applied' THEN RAISE EXCEPTION 'Unexpected journal collision'; END IF;
    IF result->>'series_version' IS NOT NULL THEN
      versions := jsonb_set(versions,ARRAY[op->>'eventId'],result->'series_version');
    END IF;
  END LOOP;
  FOR section IN SELECT key FROM jsonb_object_keys(remaining) key WHERE key IN ('shifts','removals') LOOP
    remaining := jsonb_set(remaining,ARRAY[section],coalesce((
      SELECT jsonb_agg(s.value ORDER BY s.idx) FROM jsonb_array_elements(remaining->(section)) WITH ORDINALITY s(value,idx)
      WHERE NOT EXISTS (SELECT FROM jsonb_array_elements(snap->'ops') o WHERE o->>'shiftId'=s.value->>'id')
    ),'[]'));
  END LOOP;
  UPDATE public.babysitter_schedule_drafts SET content=remaining,revision=rev+1 WHERE id=draft_id_arg;
  UPDATE public.babysitter_schedule_publish_runs SET status='applied',completed_at=now() WHERE id=run;
  UPDATE public.schedule_agreement_publications SET status='published',run_id=run,token=NULL,calendar_snapshot=NULL
    WHERE family_id=_family AND month=_month AND agreement_id=_agreement;
  PERFORM schedule_private.sync_notices(snap,true);
  RETURN 'published';
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION schedule_private.finish_schedule_agreement(uuid,date,uuid,uuid,boolean) FROM PUBLIC,anon,authenticated,service_role;
--> statement-breakpoint
ALTER FUNCTION schedule_private.finish_schedule_agreement(uuid,date,uuid,uuid,boolean) SET SCHEMA public;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.claim_schedule_agreement(uuid,date,uuid),
  public.finish_schedule_agreement(uuid,date,uuid,uuid,boolean) TO service_role;
--> statement-breakpoint
-- Only current participants can discover a schedule. Return identifiers only.
CREATE FUNCTION schedule_private.caregiver_agreement_scopes(_family uuid,_user uuid)
RETURNS TABLE(month date,agreement_id uuid) LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
  WITH heads AS (
    SELECT DISTINCT ON (l.month,l.agreement_id) l.month,l.agreement_id,l.state,l.recorded_at
    FROM public.schedule_agreement_log l WHERE l.family_id=_family
    ORDER BY l.month,l.agreement_id,l.seq DESC
  )
  SELECT h.month,h.agreement_id FROM heads h
  JOIN public.family_users u ON u.family_id=_family AND u.user_id=_user AND u.role='viewer'
  JOIN public.family_members m ON m.id=u.family_member_id AND m.family_id=_family
    AND m.role='caregiver' AND m.active AND m.removed_at IS NULL
  JOIN public.babysitter_access_profiles p ON p.family_user_id=u.id AND p.family_id=_family
  JOIN public.schedule_agreement_households g ON g.family_id=_family
  WHERE h.state->'roster'->>(m.id::text)=_user::text
  ORDER BY h.recorded_at DESC
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION schedule_private.caregiver_agreement_scopes(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
--> statement-breakpoint
ALTER FUNCTION schedule_private.caregiver_agreement_scopes(uuid,uuid) SET SCHEMA public;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.caregiver_agreement_scopes(uuid,uuid) TO service_role;
--> statement-breakpoint
CREATE FUNCTION schedule_private.save_schedule_review_draft(_actor uuid,_input jsonb)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE
  fam uuid:=(_input->>'familyId')::uuid;
  mon date:=((_input->>'month')||'-01')::date;
  aid uuid:=(_input->>'agreementId')::uuid;
  ver integer:=(_input->>'version')::integer;
  expected integer:=(_input->>'revision')::integer;
  snap jsonb;
  member text;
  saved integer;
BEGIN
  PERFORM 1 FROM public.schedule_agreement_households WHERE family_id=fam FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Schedule agreements disabled'; END IF;
  PERFORM public.lock_timesheet_household(fam);
  SELECT state INTO STRICT snap FROM public.schedule_agreement_log WHERE family_id=fam
    AND month=mon AND agreement_id=aid ORDER BY seq DESC LIMIT 1;
  IF (snap->>'version')::integer IS DISTINCT FROM ver THEN RAISE EXCEPTION 'Stale agreement'; END IF;
  PERFORM public.check_schedule_agreement(fam,mon,_actor,snap);
  IF _actor=(snap->>'ownerId')::uuid THEN
    IF snap->>'status'<>'awaiting_owner' THEN RAISE EXCEPTION 'Not awaiting owner'; END IF;
  ELSE
    SELECT key INTO STRICT member FROM jsonb_each_text(snap->'roster') WHERE value::uuid=_actor;
    IF snap->>'status'<>'awaiting_caregivers' OR (snap->'accepted') ? member
      THEN RAISE EXCEPTION 'Not awaiting caregiver'; END IF;
  END IF;
  IF expected=0 THEN
    INSERT INTO public.schedule_review_drafts VALUES(fam,mon,aid,ver,_actor,1,_input->'draft')
      ON CONFLICT DO NOTHING RETURNING revision INTO saved;
  ELSE
    UPDATE public.schedule_review_drafts SET content=_input->'draft',revision=revision+1
      WHERE family_id=fam AND month=mon AND agreement_id=aid AND version=ver
        AND actor_id=_actor AND revision=expected RETURNING revision INTO saved;
  END IF;
  IF saved IS NULL THEN RAISE EXCEPTION 'Draft changed'; END IF;
  RETURN saved;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION schedule_private.save_schedule_review_draft(uuid,jsonb) FROM PUBLIC,anon,authenticated,service_role;
--> statement-breakpoint
ALTER FUNCTION schedule_private.save_schedule_review_draft(uuid,jsonb) SET SCHEMA public;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.save_schedule_review_draft(uuid,jsonb) TO service_role;
--> statement-breakpoint

-- Keep recipient IDs and delivery claims outside the API schema. No email
-- addresses, names, times, comments or device tokens are stored in this queue.
CREATE TABLE schedule_private.preferences(
  family_id uuid NOT NULL REFERENCES public.families ON DELETE CASCADE,
  recipient uuid NOT NULL, review boolean NOT NULL DEFAULT true, published boolean NOT NULL DEFAULT true,
  PRIMARY KEY(family_id,recipient)
);
--> statement-breakpoint
CREATE TABLE schedule_private.notices(
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), family_id uuid NOT NULL REFERENCES public.families ON DELETE CASCADE,
  month date NOT NULL, agreement_id uuid NOT NULL, version integer NOT NULL,
  recipient uuid NOT NULL, role text NOT NULL, kind text NOT NULL,
  active boolean NOT NULL DEFAULT true, seen boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(), available_at timestamptz NOT NULL DEFAULT now(),
  lease uuid, attempts int NOT NULL DEFAULT 0, outcome text,
  UNIQUE(family_id,month,agreement_id,version,recipient,kind)
);
--> statement-breakpoint
CREATE INDEX schedule_notices_recipient ON schedule_private.notices(recipient,family_id) WHERE active;
--> statement-breakpoint
CREATE INDEX schedule_notices_due ON schedule_private.notices(available_at) WHERE active AND outcome IS NULL;
--> statement-breakpoint
REVOKE ALL ON ALL TABLES IN SCHEMA schedule_private FROM PUBLIC,anon,authenticated,service_role;
--> statement-breakpoint

-- Invoked in the agreement transaction under its existing household lock.
-- An unchanged outstanding participant keeps the same claim across responses.
CREATE FUNCTION schedule_private.sync_notices(s jsonb, _published boolean)
RETURNS void LANGUAGE plpgsql SET search_path=pg_catalog AS $$
DECLARE
  fam uuid:=(s->>'familyId')::uuid;
  mon date:=((s->>'month')||'-01')::date;
  aid uuid:=(s->>'agreementId')::uuid;
BEGIN
  UPDATE schedule_private.notices SET active=false
    WHERE family_id=fam AND month=mon AND agreement_id=aid AND active;
  INSERT INTO schedule_private.notices(family_id,month,agreement_id,version,recipient,role,kind,outcome)
    SELECT fam,mon,aid,(s->>'version')::integer,who.id,who.role,
      CASE WHEN _published THEN 'published' ELSE 'review' END,
      CASE WHEN (CASE WHEN _published THEN p.published ELSE p.review END) IS FALSE THEN 'disabled' END
    FROM (
      SELECT (s->>'ownerId')::uuid id,'owner' role WHERE _published OR s->>'status'='awaiting_owner'
      UNION ALL
      SELECT value::uuid,'caregiver' FROM jsonb_each_text(s->'roster')
        WHERE _published OR (s->>'status'='awaiting_caregivers' AND NOT ((s->'accepted') ? key))
    ) who LEFT JOIN schedule_private.preferences p ON p.family_id=fam AND p.recipient=who.id
    ON CONFLICT(family_id,month,agreement_id,version,recipient,kind) DO UPDATE SET active=true;
END $$;
--> statement-breakpoint

CREATE FUNCTION schedule_private.role_for(fam uuid,person uuid)
RETURNS text LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
 SELECT CASE WHEN u.role='owner' THEN 'owner'
   WHEN u.role='viewer' AND EXISTS (
     SELECT FROM public.family_members m JOIN public.babysitter_access_profiles p
       ON p.family_user_id=u.id AND p.family_id=fam
     WHERE m.family_id=fam AND m.id=u.family_member_id AND m.active AND m.removed_at IS NULL AND m.role='caregiver'
   ) THEN 'caregiver' END FROM public.family_users u WHERE u.family_id=fam AND u.user_id=person
$$;
--> statement-breakpoint

-- Recheck the whole agreement roster. The review handler enforces this same
-- boundary. A revoked/reassigned participant invalidates access immediately.
CREATE VIEW schedule_private.current_notices AS
 SELECT n.*,coalesce(CASE WHEN n.kind='review' THEN p.review ELSE p.published END,true) AS enabled
 FROM schedule_private.notices n
 JOIN public.schedule_agreement_households g ON g.family_id=n.family_id
 JOIN LATERAL (SELECT l.state s FROM public.schedule_agreement_log l
   WHERE l.family_id=n.family_id AND l.agreement_id=n.agreement_id AND l.month=n.month
   ORDER BY seq DESC LIMIT 1) h ON (h.s->>'version')::integer=n.version
 LEFT JOIN schedule_private.preferences p ON p.family_id=n.family_id AND p.recipient=n.recipient
 WHERE n.active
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
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA schedule_private FROM PUBLIC,anon,authenticated,service_role;
--> statement-breakpoint

CREATE FUNCTION schedule_private.schedule_notice_inbox(_user uuid,_role text,_families uuid[],_notice uuid DEFAULT NULL)
RETURNS TABLE(id uuid,family_id uuid,month date,agreement_id uuid,version int,kind text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT n.id,n.family_id,n.month,n.agreement_id,n.version,n.kind FROM schedule_private.current_notices n
 WHERE n.recipient=_user AND n.role=_role AND n.family_id=ANY(_families)
 AND CASE WHEN _notice IS NULL THEN n.kind='review' OR (NOT n.seen AND n.created_at>now()-interval '7 days')
     ELSE n.id=_notice END ORDER BY n.created_at DESC
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION schedule_private.schedule_notice_inbox(uuid,text,uuid[],uuid) FROM PUBLIC,anon,authenticated,service_role;
--> statement-breakpoint
ALTER FUNCTION schedule_private.schedule_notice_inbox(uuid,text,uuid[],uuid) SET SCHEMA public;
--> statement-breakpoint

CREATE FUNCTION schedule_private.schedule_notice_seen(_user uuid,_notice uuid)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog AS $$
 UPDATE schedule_private.notices SET seen=true WHERE family_id IN (SELECT family_id FROM public.schedule_agreement_households) AND id=_notice AND recipient=_user AND kind='published'
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION schedule_private.schedule_notice_seen(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
--> statement-breakpoint
ALTER FUNCTION schedule_private.schedule_notice_seen(uuid,uuid) SET SCHEMA public;
--> statement-breakpoint

CREATE FUNCTION schedule_private.schedule_notice_prefs(_user uuid,_family uuid,_kind text DEFAULT NULL,_enabled boolean DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 PERFORM 1 FROM public.schedule_agreement_households WHERE family_id=_family FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Schedule agreements disabled'; END IF;
 IF schedule_private.role_for(_family,_user) IS NULL THEN RAISE EXCEPTION 'Unavailable'; END IF;
 IF _kind IN ('review','published') AND _enabled IS NOT NULL THEN
   INSERT INTO schedule_private.preferences AS p VALUES(_family,_user,
     CASE WHEN _kind='review' THEN _enabled ELSE true END,CASE WHEN _kind='published' THEN _enabled ELSE true END)
   ON CONFLICT(family_id,recipient) DO UPDATE SET
    review=CASE WHEN _kind='review' THEN _enabled ELSE p.review END,
    published=CASE WHEN _kind='published' THEN _enabled ELSE p.published END;
   IF NOT _enabled THEN UPDATE schedule_private.notices SET outcome='disabled',lease=NULL
     WHERE family_id=_family AND recipient=_user AND kind=_kind AND outcome IS NULL; END IF;
 END IF;
 RETURN coalesce((SELECT jsonb_build_object('review',review,'published',published) FROM schedule_private.preferences
   WHERE family_id=_family AND recipient=_user),'{"review":true,"published":true}'::jsonb);
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION schedule_private.schedule_notice_prefs(uuid,uuid,text,boolean) FROM PUBLIC,anon,authenticated,service_role;
--> statement-breakpoint
ALTER FUNCTION schedule_private.schedule_notice_prefs(uuid,uuid,text,boolean) SET SCHEMA public;
--> statement-breakpoint

CREATE FUNCTION schedule_private.claim_schedule_emails(_family uuid DEFAULT NULL,_agreement uuid DEFAULT NULL)
RETURNS TABLE(id uuid,recipient uuid,kind text,role text,lease uuid)
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog AS $$
 WITH batch AS (
   SELECT n.id FROM schedule_private.notices n JOIN schedule_private.current_notices c ON c.id=n.id
   WHERE n.outcome IS NULL AND n.attempts<5 AND n.available_at<=now() AND c.enabled
     AND n.created_at>now()-interval '24 hours'
     AND (_family IS NULL OR (n.family_id=_family AND n.agreement_id=_agreement))
   ORDER BY n.available_at LIMIT 20 FOR UPDATE OF n SKIP LOCKED
 )
 UPDATE schedule_private.notices n SET lease=gen_random_uuid(),attempts=n.attempts+1,available_at=now()+interval '5 minutes'
 FROM batch WHERE batch.id=n.id RETURNING n.id,n.recipient,n.kind,n.role,n.lease
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION schedule_private.claim_schedule_emails(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
--> statement-breakpoint
ALTER FUNCTION schedule_private.claim_schedule_emails(uuid,uuid) SET SCHEMA public;
--> statement-breakpoint
CREATE FUNCTION schedule_private.schedule_email_live(_id uuid,_lease uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT EXISTS(SELECT FROM schedule_private.current_notices WHERE id=_id AND lease=_lease
   AND available_at>clock_timestamp() AND outcome IS NULL AND enabled)
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION schedule_private.schedule_email_live(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
--> statement-breakpoint
ALTER FUNCTION schedule_private.schedule_email_live(uuid,uuid) SET SCHEMA public;
--> statement-breakpoint
CREATE FUNCTION schedule_private.finish_schedule_email(_id uuid,_lease uuid,_result text)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog AS $$
 UPDATE schedule_private.notices SET outcome=_result,lease=NULL
   WHERE id=_id AND lease=_lease AND _result IN ('sent','suppressed','unavailable')
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION schedule_private.finish_schedule_email(uuid,uuid,text) FROM PUBLIC,anon,authenticated,service_role;
--> statement-breakpoint
ALTER FUNCTION schedule_private.finish_schedule_email(uuid,uuid,text) SET SCHEMA public;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.schedule_notice_inbox(uuid,text,uuid[],uuid), public.schedule_notice_seen(uuid,uuid),
 public.schedule_notice_prefs(uuid,uuid,text,boolean),public.claim_schedule_emails(uuid,uuid),
 public.schedule_email_live(uuid,uuid),public.finish_schedule_email(uuid,uuid,text) TO service_role;
--> statement-breakpoint
DO $acl$
DECLARE
  tables oid[] := ARRAY['public.schedule_agreement_households'::regclass,
    'public.schedule_agreement_log'::regclass,'public.schedule_review_drafts'::regclass,
    'public.schedule_agreement_publications'::regclass];
  funcs oid[] := ARRAY(SELECT oid FROM pg_proc WHERE pronamespace='public'::regnamespace
    AND proname IN ('check_schedule_agreement','append_schedule_agreement','agreement_calendar_snapshot',
    'claim_schedule_agreement','finish_schedule_agreement','caregiver_agreement_scopes',
    'save_schedule_review_draft','schedule_notice_inbox','schedule_notice_seen','schedule_notice_prefs',
    'claim_schedule_emails','schedule_email_live','finish_schedule_email'));
  svc oid := 'service_role'::regrole;
  internal_funcs oid[] := ARRAY['public.check_schedule_agreement(uuid,date,uuid,jsonb)'::regprocedure,
    'public.agreement_calendar_snapshot(uuid,uuid)'::regprocedure];
  denied record;
BEGIN
  IF cardinality(funcs) <> 13 THEN RAISE EXCEPTION 'Unexpected agreement function overload'; END IF;
  -- PUBLIC is ACL grantee zero. Only service SELECT and the eleven
  -- external RPCs are permitted outside the owner. Never grant delegation.
  IF NOT has_schema_privilege(svc,'public','USAGE')
    OR EXISTS (SELECT FROM unnest(tables) t WHERE NOT has_table_privilege(svc,t,'SELECT')
       OR has_table_privilege(svc,t,'INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER'))
    OR EXISTS (SELECT FROM unnest(funcs) f WHERE
       has_function_privilege(svc,f,'EXECUTE') = (f=ANY(internal_funcs)))
    OR EXISTS (
      SELECT FROM pg_class c CROSS JOIN LATERAL aclexplode(coalesce(c.relacl,acldefault('r',c.relowner))) a
      WHERE (c.oid=ANY(tables) OR (c.relnamespace='schedule_private'::regnamespace AND c.relkind IN ('r','v')))
        AND a.grantee<>c.relowner AND (a.grantee<>svc OR a.is_grantable OR a.privilege_type<>'SELECT'
          OR c.relnamespace='schedule_private'::regnamespace))
    OR EXISTS (
      SELECT FROM pg_proc p CROSS JOIN LATERAL aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
      WHERE (p.oid=ANY(funcs) OR p.pronamespace='schedule_private'::regnamespace)
        AND a.grantee<>p.proowner AND (a.grantee<>svc OR a.is_grantable OR p.oid=ANY(internal_funcs)
          OR p.pronamespace='schedule_private'::regnamespace))
    OR EXISTS (
      SELECT FROM pg_namespace n CROSS JOIN LATERAL aclexplode(coalesce(n.nspacl,acldefault('n',n.nspowner))) a
      WHERE n.nspname='schedule_private' AND a.grantee<>n.nspowner)
  THEN RAISE EXCEPTION 'Unexpected agreement object grant'; END IF;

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
      OR EXISTS (SELECT FROM unnest(tables) t WHERE
           has_table_privilege(target,t,'INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
           OR (NOT global_reader AND NOT service_path AND has_table_privilege(target,t,'SELECT')))
      OR (NOT service_path AND EXISTS (
           SELECT FROM unnest(funcs) f WHERE has_function_privilege(target,f,'EXECUTE')))
   LIMIT 1;
 IF FOUND THEN
   RAISE EXCEPTION 'Unexpected effective agreement access: % via %',denied.principal,denied.via;
 END IF;
END $acl$;
