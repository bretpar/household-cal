CREATE TABLE public.account_credential_remediations (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  remediated_at timestamptz NOT NULL DEFAULT now(),
  reason text NOT NULL DEFAULT 'provider_linked_after_password'
);
ALTER TABLE public.account_credential_remediations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.account_credential_remediations FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.account_credential_remediations TO service_role;

-- True when a password predates a verified Google/Apple identity with the same email
-- and the server has not yet retired that password.
CREATE OR REPLACE FUNCTION public.account_needs_remediation(_user_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (
    SELECT 1 FROM auth.users u
    WHERE u.id = _user_id
      AND COALESCE(u.encrypted_password, '') <> ''
      AND NOT EXISTS (SELECT 1 FROM public.account_credential_remediations r WHERE r.user_id = u.id)
      AND EXISTS (
        SELECT 1 FROM auth.identities e, auth.identities p
        WHERE e.user_id = u.id AND e.provider = 'email'
          AND p.user_id = u.id AND p.provider IN ('google', 'apple')
          AND COALESCE((p.identity_data->>'email_verified')::boolean, false)
          AND lower(p.identity_data->>'email') = lower(u.email)
          AND e.created_at < p.created_at
      )
  )
$$;
REVOKE ALL ON FUNCTION public.account_needs_remediation(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.account_needs_remediation(uuid) TO service_role;

-- Caller's session still exists and the account needs no credential remediation.
CREATE OR REPLACE FUNCTION public.session_trusted()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT CASE WHEN auth.uid() IS NULL THEN true ELSE
    EXISTS (
      SELECT 1 FROM auth.sessions s
      WHERE s.user_id = auth.uid()
        AND s.id::text = COALESCE(auth.jwt()->>'session_id', '')
    ) AND NOT public.account_needs_remediation(auth.uid())
  END
$$;
REVOKE ALL ON FUNCTION public.session_trusted() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.session_trusted() TO authenticated, service_role;

-- Server-side check for server functions (service role), same rule.
CREATE OR REPLACE FUNCTION public.session_trusted_for(_user_id uuid, _session_id text)
RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT CASE
    WHEN NOT EXISTS (SELECT 1 FROM auth.sessions s WHERE s.user_id = _user_id AND s.id::text = COALESCE(_session_id, '')) THEN 'revoked'
    WHEN public.account_needs_remediation(_user_id) THEN 'remediate'
    ELSE 'trusted' END
$$;
REVOKE ALL ON FUNCTION public.session_trusted_for(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.session_trusted_for(uuid, text) TO service_role;

-- Restrictive policy on every RLS-protected app table: signed-in access needs a trusted session.
DO $$
DECLARE t record;
BEGIN
  FOR t IN SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
           WHERE n.nspname = 'public' AND c.relkind = 'r' AND c.relrowsecurity LOOP
    EXECUTE format('CREATE POLICY trusted_session_required ON public.%I AS RESTRICTIVE FOR ALL TO authenticated USING ((SELECT public.session_trusted())) WITH CHECK ((SELECT public.session_trusted()))', t.relname);
  END LOOP;
END $$;