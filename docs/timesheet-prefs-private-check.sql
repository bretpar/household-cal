-- Read-only after an approved 0110 and again after platform grant synchronization.
-- Expect four rows, RLS on, two policies, no public relation, two invoker RPCs.
-- Only service_role should have usage, CRUD and two callable RPCs.
-- All others must have zero schema, table, column, TRUNCATE and RPC access.
WITH paths AS (
  SELECT p.rolname, r.oid FROM pg_roles p JOIN pg_roles r
    ON p.oid = r.oid OR pg_has_role(p.oid,r.oid,'SET')
  WHERE p.rolname IN ('anon','authenticated','sandbox_exec','service_role')
), target AS (
  SELECT oid, relnamespace, relrowsecurity FROM pg_class
  WHERE oid = 'ofc_timesheet_private.timesheet_notification_preferences'::regclass
), funcs AS (
  SELECT oid, prosecdef FROM pg_proc WHERE pronamespace = 'public'::regnamespace
    AND proname IN ('read_timesheet_notification_prefs','save_timesheet_notification_pref')
)
SELECT p.rolname, t.relrowsecurity AS rls,
  (SELECT count(*) FROM pg_policy WHERE polrelid=t.oid) AS policies,
  to_regclass('public.timesheet_notification_preferences') IS NOT NULL AS public_relation,
  bool_or(has_schema_privilege(p.oid,t.relnamespace,'USAGE')) AS usage,
  bool_or(has_schema_privilege(p.oid,t.relnamespace,'CREATE')) AS can_create,
  bool_or(has_table_privilege(p.oid,t.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')) AS any_table,
  bool_or(has_any_column_privilege(p.oid,t.oid,'SELECT,INSERT,UPDATE,REFERENCES')) AS any_column,
  bool_or(has_table_privilege(p.oid,t.oid,'TRUNCATE')) AS can_truncate,
  bool_or(has_table_privilege(p.oid,t.oid,'SELECT') AND has_table_privilege(p.oid,t.oid,'INSERT')
    AND has_table_privilege(p.oid,t.oid,'UPDATE') AND has_table_privilege(p.oid,t.oid,'DELETE')) AS crud,
  count(DISTINCT f.oid) FILTER (WHERE NOT f.prosecdef) AS invoker_rpcs,
  count(DISTINCT f.oid) FILTER (WHERE has_function_privilege(p.oid,f.oid,'EXECUTE')) AS callable
FROM paths p CROSS JOIN target t LEFT JOIN funcs f ON true
GROUP BY p.rolname,t.oid,t.relrowsecurity ORDER BY p.rolname;
-- Separately verify the Data API rejects Accept-Profile ofc_timesheet_private
-- (406 PGRST106) and the old public relation is absent (404).
