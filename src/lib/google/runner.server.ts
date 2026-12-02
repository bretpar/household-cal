import { AsyncLocalStorage } from "node:async_hooks";

type RunnerDb = { rpc: (name: string, args: Record<string, unknown>) => PromiseLike<{ data: any; error: any }> };
interface Runner { db: RunnerDb; family: string; token: string; started: string }
const current = new AsyncLocalStorage<Runner>();
export class GoogleSyncLeaseLost extends Error {}

/** Every remote request renews ownership; an expired runner cannot resume. */
export async function assertGoogleSyncRunner(): Promise<void> {
  const runner = current.getStore();
  if (!runner) return;
  const { data, error } = await runner.db.rpc("renew_google_sync_runner", { _family_id: runner.family, _token: runner.token });
  if (error || !data) throw new GoogleSyncLeaseLost("Sync ownership expired; server recovery remains pending.");
}

export async function withGoogleSyncRunner<T>(db: RunnerDb, family: string, work: () => Promise<T>, attempt: string | null = null): Promise<T | { skipped: string }> {
  if (current.getStore()?.family === family) return work();
  const { data, error } = await db.rpc("claim_google_sync_runner", { _family_id: family, _attempt_id: attempt });
  if (error) throw new Error(error.message);
  const claim = data?.[0] as { token: string; initial: boolean } | undefined;
  if (!claim?.token) return { skipped: "sync_in_progress" };
  const runner: Runner = { db, family, token: claim.token, started: new Date().toISOString() };
  return current.run(runner, async () => {
    let failure: string | null = null;
    try {
      const result = await work();
      const outcome = result as { skipped?: string; failed?: number; unsynced?: number; pending?: number };
      if (outcome.skipped || outcome.failed || outcome.unsynced || outcome.pending) {
        failure = outcome.skipped === "not_connected" || outcome.skipped === "google_disconnected"
          ? "Reconnect Google Calendar to resume syncing."
          : "Google Calendar reconciliation could not finish. Changes remain pending; try again.";
      }
      return result;
    } catch (error) {
      failure = "Google Calendar reconciliation could not finish. Changes remain pending; try again.";
      throw error;
    } finally {
      // A stale worker cannot finalize or release its replacement's attempt.
      const { error } = await db.rpc("finish_google_sync_runner", { _family_id: family, _token: runner.token, _attempt_id: attempt, _error: failure });
      if (error) throw new Error(error.message);
    }
  });
}

export async function completeGoogleReconciliation(): Promise<boolean> {
  const runner = current.getStore();
  if (!runner) return false;
  await assertGoogleSyncRunner();
  const { data, error } = await runner.db.rpc("complete_google_reconciliation", { _family_id: runner.family, _token: runner.token, _started_at: runner.started });
  if (error) throw new Error(error.message);
  return data === true;
}
