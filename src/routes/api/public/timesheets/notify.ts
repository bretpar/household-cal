import { createFileRoute } from "@tanstack/react-router";

import { runScheduledJob } from "@/lib/scheduler-auth.server";

/** Hourly scheduler: pay-period-ready emails and one-time reminders. Idempotent. */
export const Route = createFileRoute("/api/public/timesheets/notify")({
  server: {
    handlers: {
      POST: async ({ request }) =>
        runScheduledJob("timesheet-notifications", request, async () => {
          const { runTimesheetNotifications } = await import("@/lib/timesheet-notify.server");
          try {
            const agreements = await import("@/lib/schedule-agreement.server");
            await agreements.drainAgreementPublications();
          } catch {
            console.error("Agreement recovery unavailable");
          }
          // Retry any pending shift-change reconciliations first (durable, idempotent).
          try {
            const ts = await import("@/lib/timesheets.server");
            await ts.drainReconcileJobs(await ts.adminDb());
          } catch (e) {
            console.error("reconcile retry failed", e);
          }
          const result = await runTimesheetNotifications(new Date());
          try {
            const { drainScheduleEmails } = await import("@/lib/schedule-notices.server");
            await drainScheduleEmails();
          } catch {
            console.error("Schedule email recovery unavailable");
          }
          return result;
        }),
    },
  },
});
