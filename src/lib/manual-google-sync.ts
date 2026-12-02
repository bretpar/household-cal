import { getManualSyncAttempt, getSyncSettings, syncNow } from "@/lib/google.functions";

/** A lost response is not a failed reconciliation: consult the durable attempt. */
export async function requestManualGoogleSync(initial = false) {
  const attempt_id = crypto.randomUUID();
  try {
    return await syncNow({ data: { initial, attempt_id } });
  } catch {
    try {
      const attempt = await getManualSyncAttempt({ data: { attempt_id } });
      if (attempt) return { accepted: true, attempt_id: attempt.id };
      // The server may have returned an already-running attempt instead of ours.
      const settings = await getSyncSettings();
      if (settings.connection?.manual_sync_running && settings.connection.manual_sync_attempt_id) return { accepted: true, attempt_id: settings.connection.manual_sync_attempt_id };
    } catch {
      throw new Error("Could not confirm sync status. Check the sync status before trying again.");
    }
    throw new Error("Couldn’t queue sync. Try again.");
  }
}
