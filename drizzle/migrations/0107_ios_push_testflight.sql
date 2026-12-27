-- Candidate after 0106. Run through the tracked workflow in one transaction.
-- sandbox_qa remains the isolated QA queue marker for both environments.
-- A binding cannot change environments. Its ID and revision fence every QA lease.
-- Preserve the public RPC signatures, private ACLs and exclusion from live claims.
CREATE OR REPLACE FUNCTION ofc_push_private.qa_device(p jsonb, d ofc_push_private.ios_push_devices)
RETURNS boolean LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT d.environment = CASE
      WHEN p->>'environment' = 'production' AND p->>'mode' = 'testflight_qa' THEN 'production'
      WHEN p->>'environment' = 'sandbox' AND p->>'mode' = 'sandbox_qa' THEN 'sandbox'
      WHEN NOT (p ? 'environment' OR p ? 'mode') THEN 'sandbox' -- legacy 0106 callers
      ELSE NULL END AND d.topic = 'com.ourfamilycalendar.app'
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
