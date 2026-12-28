-- Proposal only. Run together with the tracked history entry in ONE transaction.
-- Deploy the paired server RPC client in the same maintenance window.
SET LOCAL lock_timeout = '5s';
LOCK TABLE public.timesheet_notification_preferences IN ACCESS EXCLUSIVE MODE;

CREATE SCHEMA ofc_timesheet_private;
REVOKE ALL ON SCHEMA ofc_timesheet_private FROM PUBLIC, anon, authenticated;
GRANT USAGE ON SCHEMA ofc_timesheet_private TO service_role;

-- SET SCHEMA preserves relation identity, contents, membership FK, indexes and policies.
-- It ALSO preserves grants, so remove the old table ACL explicitly, including TRUNCATE.
ALTER TABLE public.timesheet_notification_preferences SET SCHEMA ofc_timesheet_private;
ALTER TABLE ofc_timesheet_private.timesheet_notification_preferences ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE ofc_timesheet_private.timesheet_notification_preferences
  FROM PUBLIC, anon, authenticated;
DO $revoke$
BEGIN
  IF to_regrole('sandbox_exec') IS NOT NULL THEN
    REVOKE ALL ON TABLE ofc_timesheet_private.timesheet_notification_preferences FROM sandbox_exec;
  END IF;
END
$revoke$;
GRANT ALL ON TABLE ofc_timesheet_private.timesheet_notification_preferences TO service_role;

-- Service-only Data API. Never expose a client-supplied subject to these functions.
-- The verified server derives the subject from the session or notification recipient.
-- INVOKER requires the caller's own private schema/table rights even if EXECUTE drifts.
CREATE FUNCTION public.read_timesheet_notification_prefs(_family uuid, _user uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object('event', p.event, 'email', p.email, 'push', p.push)), '[]'::jsonb)
  FROM ofc_timesheet_private.timesheet_notification_preferences p
  WHERE p.family_id = _family AND p.user_id = _user
$$;

-- Seed only missing events from the effective legacy choices, then change one channel.
CREATE FUNCTION public.save_timesheet_notification_pref(
  _family uuid, _user uuid, _event text, _channel text, _enabled boolean, _seed jsonb
) RETURNS boolean LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  allowed text[];
BEGIN
  SELECT CASE
    WHEN fu.role = 'owner' THEN ARRAY['submitted','resubmitted']
    WHEN fu.role = 'viewer' AND EXISTS (
      SELECT FROM public.family_members m
      JOIN public.babysitter_access_profiles bp ON bp.family_user_id = fu.id AND bp.family_id = fu.family_id
      WHERE m.family_id = fu.family_id AND m.id = fu.family_member_id
        AND m.role = 'caregiver' AND m.active AND m.removed_at IS NULL AND m.timesheets_enabled
    ) THEN ARRAY['ready','reminder','correction','approved']
  END INTO allowed
  FROM public.family_users fu WHERE fu.family_id = _family AND fu.user_id = _user
  FOR SHARE OF fu;

  IF allowed IS NULL OR _event IS NULL OR NOT (_event = ANY(allowed))
     OR _channel IS NULL OR _channel NOT IN ('email','push') OR _enabled IS NULL THEN
    RAISE EXCEPTION 'Invalid preference scope' USING ERRCODE = '42501';
  END IF;

  INSERT INTO ofc_timesheet_private.timesheet_notification_preferences(family_id,user_id,event,email,push)
    SELECT _family, _user, e, (_seed->e->>'email')::boolean, (_seed->e->>'push')::boolean
    FROM unnest(allowed) AS events(e) ORDER BY e
    ON CONFLICT (family_id,user_id,event) DO NOTHING;
  UPDATE ofc_timesheet_private.timesheet_notification_preferences
    SET email = CASE WHEN _channel = 'email' THEN _enabled ELSE email END,
        push = CASE WHEN _channel = 'push' THEN _enabled ELSE push END,
        updated_at = clock_timestamp()
    WHERE family_id = _family AND user_id = _user AND event = _event;
  RETURN FOUND;
END
$$;

REVOKE ALL ON FUNCTION public.read_timesheet_notification_prefs(uuid,uuid),
  public.save_timesheet_notification_pref(uuid,uuid,text,text,boolean,jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.read_timesheet_notification_prefs(uuid,uuid),
  public.save_timesheet_notification_pref(uuid,uuid,text,text,boolean,jsonb) TO service_role;

-- Abort on provider defaults, leftover column ACLs, overloads, inherited or SET ROLE paths.
DO $check$
DECLARE
  ns oid := 'ofc_timesheet_private'::regnamespace;
  tbl oid := 'ofc_timesheet_private.timesheet_notification_preferences'::regclass;
  svc oid := 'service_role'::regrole;
  funcs oid[] := ARRAY(SELECT oid FROM pg_proc WHERE pronamespace = 'public'::regnamespace
    AND proname IN ('read_timesheet_notification_prefs','save_timesheet_notification_pref'));
BEGIN
  IF cardinality(funcs) <> 2 OR to_regclass('public.timesheet_notification_preferences') IS NOT NULL
    OR NOT has_schema_privilege(svc,ns,'USAGE')
    OR NOT (SELECT rolbypassrls FROM pg_roles WHERE oid = svc)
    OR EXISTS (SELECT FROM unnest(funcs) f WHERE NOT has_function_privilege(svc,f,'EXECUTE'))
    OR EXISTS (SELECT FROM unnest(ARRAY['SELECT','INSERT','UPDATE','DELETE']) priv
               WHERE NOT has_table_privilege(svc,tbl,priv))
  THEN RAISE EXCEPTION 'Unexpected timesheet preference service access'; END IF;

  IF EXISTS (
    WITH objects(owner_id,acl) AS (
      SELECT nspowner,coalesce(nspacl,acldefault('n',nspowner)) FROM pg_namespace WHERE oid = ns
      UNION ALL SELECT relowner,coalesce(relacl,acldefault('r',relowner)) FROM pg_class WHERE oid = tbl
      UNION ALL SELECT relowner,attacl FROM pg_class JOIN pg_attribute ON attrelid = pg_class.oid
        WHERE attrelid = tbl AND attacl IS NOT NULL
      UNION ALL SELECT proowner,coalesce(proacl,acldefault('f',proowner)) FROM pg_proc WHERE oid = ANY(funcs)
    )
    SELECT FROM objects CROSS JOIN LATERAL aclexplode(acl) a WHERE a.grantee NOT IN (owner_id,svc)
  ) THEN RAISE EXCEPTION 'Unexpected timesheet preference ACL'; END IF;

  IF EXISTS (
    SELECT FROM pg_roles p JOIN pg_roles r ON p.oid = r.oid OR pg_has_role(p.oid,r.oid,'SET')
    WHERE p.rolname IN ('anon','authenticated','sandbox_exec') AND (
      has_schema_privilege(r.oid,ns,'USAGE,CREATE')
      OR has_table_privilege(r.oid,tbl,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
      OR has_any_column_privilege(r.oid,tbl,'SELECT,INSERT,UPDATE,REFERENCES')
      OR EXISTS (SELECT FROM unnest(funcs) f WHERE has_function_privilege(r.oid,f,'EXECUTE'))
    )
  ) THEN RAISE EXCEPTION 'Unexpected effective timesheet preference access'; END IF;
END
$check$;
