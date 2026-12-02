import { createFileRoute } from "@tanstack/react-router";

import { runScheduledJob } from "@/lib/scheduler-auth.server";

/**
 * Periodic reconciliation safety net.
 *
 * Runs for every household with a connected Google account: re-reads the sync
 * window, repairs missed creates/updates/deletes through the existing link
 * table (so it cannot duplicate anything) and refreshes push channels.
 */
export const Route = createFileRoute("/api/public/google-calendar/reconcile")({
  server: {
    handlers: {
      POST: async ({ request }) =>
        runScheduledJob("google-calendar-reconcile", request, async () => {
          const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
          const { reconcileHousehold, runAcceptedManualSync } = await import("@/lib/google/sync.server");

          const { data: attempts, error: attemptError } = await supabaseAdmin.from("google_sync_attempts")
            .select("id, family_id").in("status", ["queued", "running"]).order("created_at").limit(100);
          if (attemptError) throw new Error(attemptError.message);
          const recovering = new Set((attempts ?? []).map((attempt) => attempt.family_id));
          const results: Record<string, unknown> = {};
          for (const attempt of attempts ?? []) {
            try { results[attempt.family_id] = await runAcceptedManualSync(supabaseAdmin, attempt.family_id, attempt.id); }
            catch { results[attempt.family_id] = { failed: true }; }
          }
          const { data: connections } = await supabaseAdmin
            .from("google_connections")
            .select("family_id")
            .eq("status", "connected");

          for (const row of (connections ?? []) as { family_id: string }[]) {
            if (recovering.has(row.family_id)) continue;
            try { results[row.family_id] = await reconcileHousehold(supabaseAdmin, row.family_id); }
            catch { results[row.family_id] = { failed: true }; }
          }
          const { syncAllCaregiverWork } = await import("@/lib/caregiver-google.server");
          const caregiverResults = await syncAllCaregiverWork();
          return { households: (connections ?? []).length, results, caregiverResults };
        }),
    },
  },
});
