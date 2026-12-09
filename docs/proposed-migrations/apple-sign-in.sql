-- PROPOSED (not applied): storage for native Sign in with Apple token revocation.
-- Service-role only; no client policies.
CREATE TABLE IF NOT EXISTS public.apple_auth_tokens (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  apple_sub text NOT NULL,
  encrypted_refresh_token text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
-- Survives the account's removal so a failed revoke can be retried.
CREATE TABLE IF NOT EXISTS public.apple_token_revocations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  encrypted_refresh_token text NOT NULL,
  attempts integer NOT NULL DEFAULT 0,
  last_error text,
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.apple_auth_tokens ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.apple_token_revocations ENABLE ROW LEVEL SECURITY;
CREATE POLICY trusted_session_required ON public.apple_auth_tokens AS RESTRICTIVE FOR ALL TO authenticated USING ((SELECT public.session_trusted()));
CREATE POLICY trusted_session_required ON public.apple_token_revocations AS RESTRICTIVE FOR ALL TO authenticated USING ((SELECT public.session_trusted()));
REVOKE ALL ON public.apple_auth_tokens, public.apple_token_revocations FROM anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.apple_auth_tokens, public.apple_token_revocations TO service_role;
