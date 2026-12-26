-- Read-only after 0105 and after platform sync. Never include in migration SQL.
-- Expect four rows. Only service_role should have USAGE, two readable and
-- writable tables and nine functions after 0105 or 13 after 0106. Every other capability must be zero.
WITH principals AS (
  SELECT oid, rolname FROM pg_roles
  WHERE rolname IN ('anon', 'authenticated', 'sandbox_exec', 'service_role')
), paths AS (
  -- has_* already includes inherited grants. Check each possible SET ROLE too.
  SELECT p.rolname, r.oid FROM principals p JOIN pg_roles r
    ON p.oid = r.oid OR pg_has_role(p.oid, r.oid, 'SET')
), targets AS (
  SELECT unnest(ARRAY['ofc_push_private.ios_push_devices'::regclass,
                      'ofc_push_private.push_notification_outbox'::regclass]) AS id
)
SELECT p.rolname,
  bool_or(has_schema_privilege(p.oid,'ofc_push_private','USAGE')) AS usage,
  bool_or(has_schema_privilege(p.oid,'ofc_push_private','CREATE')) AS can_create,
  count(DISTINCT t.id) FILTER (WHERE has_any_column_privilege(p.oid,t.id,'SELECT'))::int AS readable,
  count(DISTINCT t.id) FILTER (WHERE has_any_column_privilege(p.oid,t.id,'INSERT'))::int AS writable,
  count(DISTINCT t.id) FILTER (WHERE has_table_privilege(p.oid,t.id,'SELECT')
    AND has_table_privilege(p.oid,t.id,'INSERT') AND has_table_privilege(p.oid,t.id,'UPDATE')
    AND has_table_privilege(p.oid,t.id,'DELETE'))::int AS crud,
  count(DISTINCT f.oid) FILTER (WHERE has_function_privilege(p.oid,f.oid,'EXECUTE'))::int AS rpc
FROM paths p CROSS JOIN targets t CROSS JOIN pg_proc f
WHERE f.pronamespace = 'public'::regnamespace AND f.proname IN (
  'ios_push_device_deliverable', 'ios_push_retire', 'register_ios_push_device',
  'revoke_ios_push_device', 'enqueue_ios_push', 'claim_ios_push_deliveries',
  'ios_push_lease_live', 'complete_ios_push_delivery', 'retire_undeliverable_ios_push_devices',
  'renew_ios_push_sandbox', 'enqueue_ios_push_sandbox', 'claim_ios_push_sandbox', 'ios_push_sandbox_lease_live')
GROUP BY p.rolname ORDER BY p.rolname;
