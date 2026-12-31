import { googleSyncIssue } from "@/lib/google/sync-status";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { formatDistanceToNow } from "date-fns";
import { AlertTriangle, RefreshCw } from "lucide-react";
import { useEffect, useRef } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { getSyncSettings } from "@/lib/google.functions";
import { invalidateTimesheetQueries } from "@/lib/calendar-store";
import type { SyncSettings } from "@/lib/google.functions";
import { requestManualGoogleSync } from "@/lib/manual-google-sync";
import { useAppResume } from "@/lib/use-app-resume";
import { hasEligibleGoogleCalendars } from "@/lib/google/mapping";

const SYNC_KEY = ["calendar-sync"] as const;

/**
 * Compact sync status card at the top of Settings: connection state, last
 * successful sync and an always-visible Sync now button. Uses the existing
 * sync server functions — no behavior changes.
 */
export function GoogleSyncSummary() {
  const queryClient = useQueryClient();
  const load = useServerFn(getSyncSettings);
  useAppResume(() => { void queryClient.invalidateQueries({ queryKey: SYNC_KEY }); }, 0);
  const wasSyncing = useRef(false);

  const { data, isPending } = useQuery({
    queryKey: SYNC_KEY,
    queryFn: () => load(),
    refetchOnMount: "always",
    refetchInterval: (query) =>
      query.state.data?.connection?.manual_sync_running ? 1_500 : 60_000,
  });

  const syncMutation = useMutation({
    mutationFn: () => requestManualGoogleSync(),
    onSuccess: (result) => {
      queryClient.setQueryData<SyncSettings>(SYNC_KEY, (previous) => previous?.connection ? { ...previous, connection: { ...previous.connection, manual_sync_attempt_id: result.attempt_id, manual_sync_running: true, manual_sync_status: "queued", manual_sync_error: null } } : previous);
      void queryClient.invalidateQueries({ queryKey: SYNC_KEY });
    },
    onError: (error: Error) => toast.error(error.message),
  });

  const syncing = syncMutation.isPending || Boolean(data?.connection?.manual_sync_running);
  useEffect(() => {
    if (wasSyncing.current && !syncing) {
      void queryClient.invalidateQueries({ queryKey: ["family-bundle"] });
      // A pull may have moved caregiver shifts; refresh mounted Timesheet views.
      invalidateTimesheetQueries(queryClient);
    }
    wasSyncing.current = syncing;
  }, [data?.connection?.manual_sync_error, queryClient, syncing]);

  if (isPending || !data?.is_owner) return null;

  const connection = data.connection;
  const connected = Boolean(connection) && connection?.status === "connected";
  const eligible = hasEligibleGoogleCalendars(data.calendars);
  const issue = connection && googleSyncIssue(connection, data.calendars);
  const needsAttention = Boolean(issue);

  const statusLabel = !connection
    ? "Not connected"
    : !connected
      ? "Reconnect needed"
      : syncing
        ? "Syncing…"
      : needsAttention
        ? "Needs attention"
        : connection?.pending_outbound
          ? "Changes pending"
          : !eligible
            ? "No active calendars"
          : "Connected";

  const lastSync = connection?.last_synced_at
    ? `Last synced ${formatDistanceToNow(new Date(connection.last_synced_at), { addSuffix: true })}`
    : "Not synced yet";

  return (
    <section className="space-y-3">
      <h2 className="flex items-center gap-2 text-sm font-bold tracking-wide text-muted-foreground uppercase">
        <RefreshCw className="h-4 w-4" aria-hidden />
        Google Calendar sync
      </h2>

      <div className="flex flex-wrap items-center justify-between gap-3 rounded-3xl border border-border-soft bg-card p-4 shadow-soft">
        <div className="min-w-0">
          <p className="flex items-center gap-2 text-sm font-bold">
            {connected && eligible && !needsAttention && !syncing && !connection?.pending_outbound ? (
              <span className="bg-success h-2 w-2 shrink-0 rounded-full" aria-hidden />
            ) : connected && !needsAttention && (syncing || connection?.pending_outbound) ? (
              <span className="bg-warning h-2 w-2 shrink-0 rounded-full" aria-hidden />
            ) : (
              <AlertTriangle className="h-4 w-4 shrink-0 text-destructive" aria-hidden />
            )}
            {statusLabel}
            {connection?.account_email ? (
              <span className="truncate text-xs font-semibold text-muted-foreground">
                · {connection.account_email}
              </span>
            ) : null}
          </p>
          <p className="mt-0.5 text-xs text-muted-foreground">
            {connection ? lastSync : "Connect Google in Calendar sync details to start syncing"}
          </p>
          {!syncing && issue ? (
            <p className="mt-1 text-xs font-semibold text-destructive">
              {issue}
            </p>
          ) : null}
        </div>
        <Button
          size="sm"
          className="rounded-xl"
          onClick={() => syncMutation.mutate()}
          disabled={syncing || !connection}
        >
          <RefreshCw className={`mr-2 h-3.5 w-3.5 ${syncing ? "animate-spin" : ""}`} aria-hidden />
          {syncing ? "Syncing…" : "Sync now"}
        </Button>
      </div>
    </section>
  );
}
