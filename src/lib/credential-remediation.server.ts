import { randomBytes } from "node:crypto";

type Db = {
  auth: {
    getUser: (jwt: string) => Promise<{ data: { user: { id: string } | null }; error: unknown }>;
    admin: {
      updateUserById: (id: string, attrs: { password: string }) => Promise<{ error: unknown }>;
      signOut: (jwt: string, scope: "global") => Promise<{ error: unknown }>;
    };
  };
  rpc: (fn: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: unknown }>;
  from: (t: string) => { insert: (row: Record<string, unknown>) => PromiseLike<{ error: unknown }> };
};

/**
 * Retires a password that predates a verified Google/Apple link (possible pre-claim of
 * someone else's email under auto-confirm) and revokes every session, once per account.
 * The remediation record is written only after both steps succeed, so a surviving
 * session can never be treated as trusted.
 */
export async function remediateUntrustedPassword(db: Db, userId: string, token: string, sessionId = ""): Promise<void> {
  // Only a genuine, still-valid token of this user may trigger the change.
  const verified = await db.auth.getUser(token);
  if (verified.error || verified.data.user?.id !== userId) return;
  const recheck = await db.rpc("account_needs_remediation", { _user_id: userId });
  if (recheck.error || recheck.data !== true) return;
  const rotated = await db.auth.admin.updateUserById(userId, { password: randomBytes(32).toString("base64url") });
  if (rotated.error) throw new Response("Service unavailable", { status: 503 });
  const revoked = await db.auth.admin.signOut(token, "global");
  if (revoked.error) {
    // Auth already ends sessions when a password changes, so sign-out can report
    // "session not found". Continue only when the database confirms this session is gone.
    const check = await db.rpc("session_trusted_for", { _user_id: userId, _session_id: sessionId });
    if (check.error || check.data !== "revoked") throw new Response("Service unavailable", { status: 503 });
  }
  const saved = await db.from("account_credential_remediations").insert({ user_id: userId });
  if (saved.error) throw new Response("Service unavailable", { status: 503 });
}
