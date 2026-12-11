/** Bound remote work; only the committed account-deletion job may release local history. */
type CleanupDependencies = {
  db: Pick<import("./account-deletion.server").DeletionDb, "from" | "rpc">;
  sync: (userId: string, assertActive: () => Promise<void>) => Promise<unknown>;
  revoke: (ciphertext: string) => Promise<unknown>;
  timeoutMs?: number;
};

async function bounded<T>(task: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout>;
  return Promise.race([task, new Promise<T>((_, reject) => { timer = setTimeout(() => reject(new Error("timeout")), ms); })])
    .finally(() => clearTimeout(timer));
}

export async function cleanupCaregiverGoogleForDeletion(userId: string, attemptId: string, dependencies?: CleanupDependencies): Promise<number> {
  const { db, sync, revoke, timeoutMs = 8000 } = dependencies ?? {
    db: (await import("@/integrations/supabase/client.server")).supabaseAdmin,
    sync: async (id: string, assertActive: () => Promise<void>) => (await import("@/lib/caregiver-google.server")).syncCaregiverWork(id, 100, assertActive),
    revoke: async (ciphertext: string) => {
      const { decryptConnectionKey } = await import("@/lib/google/crypto.server");
      const { disconnectAppUser } = await import("@/integrations/lovable/appUserConnector");
      const { GATEWAY_BASE_URL } = await import("@/lib/google/api.server");
      return disconnectAppUser({ gatewayBaseUrl: GATEWAY_BASE_URL, connectorId: "google_calendar", connectionAPIKey: decryptConnectionKey(ciphertext) });
    },
  };
  // Run only for the committed attempt (household transaction already accepted it).
  const assertActive = async () => {
    const job = await db.from("account_deletion_jobs").select("status, attempt_id").eq("user_id", userId).maybeSingle();
    if (job.error || job.data?.status !== "data_removed" || job.data?.attempt_id !== attemptId) {
      throw new Error("Account deletion attempt is not committed");
    }
  };
  await assertActive();
  const { data: connection, error } = await db.from("caregiver_google_connections").select("*").eq("user_id", userId).maybeSingle();
  if (error) throw new Error(error.message);
  if (!connection) {
    const saved = await db.from("account_deletion_jobs").update({ personal_google_cleanup_finished: true, personal_google_cleanup_attempt_id: attemptId })
      .eq("user_id", userId).eq("status", "data_removed").eq("attempt_id", attemptId).select("user_id").maybeSingle();
    if (saved.error || !saved.data) throw new Error("Could not record personal Google cleanup. Please try again.");
    return 0;
  }
  let incomplete = Boolean(connection.calendar_id);
  const authorized = connection.status !== "disconnected" && Boolean(connection.connection_key_ciphertext);
  if (connection.calendar_id && authorized) {
    let stopped = false;
    const assertSyncActive = async () => {
      if (stopped) throw new Error("Personal Google cleanup stopped");
      await assertActive();
      if (stopped) throw new Error("Personal Google cleanup stopped");
    };
    try {
      incomplete = await bounded((async () => {
        await assertSyncActive();
        const { error: prepareError } = await db.rpc("prepare_caregiver_google_deletion", { _user: userId, _attempt_id: attemptId });
        if (prepareError) throw new Error("Could not prepare remote cleanup");
        await assertSyncActive();
        await sync(userId, assertSyncActive);
        const { data: remaining, error: pendingError } = await db.from("caregiver_google_deliveries").select("shift_id")
          .eq("user_id", userId).or("status.neq.synced,lease_until.not.is.null").limit(1);
        if (pendingError) throw new Error("Could not verify remote cleanup");
        return Boolean(remaining?.length);
      })(), timeoutMs);
    } catch { incomplete = true; }
    finally { stopped = true; }
  }
  if (authorized) {
    await assertActive();
    try { await bounded(revoke(connection.connection_key_ciphertext), timeoutMs); }
    catch { incomplete = true; }
  }
  // Persist permission to finish locally, but only for this active deletion job.
  await assertActive();
  const saved = await db.from("account_deletion_jobs").update({ personal_google_cleanup_finished: true, personal_google_cleanup_attempt_id: attemptId, google_revoke_failures: incomplete ? 1 : 0 })
    .eq("user_id", userId).eq("status", "data_removed").eq("attempt_id", attemptId).select("user_id").maybeSingle();
  if (saved.error || !saved.data) throw new Error("Could not record personal Google cleanup. Please try again.");
  return incomplete ? 1 : 0;
}