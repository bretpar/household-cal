import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { formatDistanceToNow } from "date-fns";
import { RefreshCw } from "lucide-react";
import { useEffect, useRef } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { getSyncSettings } from "@/lib/google.functions";
import { invalidateTimesheetQueries } from "@/lib/calendar-store";
import type { SyncSettings } from "@/lib/google.functions";
import { requestManualGoogleSync } from "@/lib/manual-google-sync";
import { useAppResume } from "@/lib/use-app-resume";
import { hasEligibleGoogleCalendars } from "@/lib/google/mapping";

const SYNC_KEY = ["calendar-sync"] as const;

/**
 * Compact Google sync health chip for the app header. Owner-only: the server
 * function returns no connection details for editors/viewers, so they see
 * nothing here.
 */
export function SyncStatusIndicator() {
  const queryClient = useQueryClient();
  const load = useServerFn(getSyncSettings);
  useAppResume(() => { void queryClient.invalidateQueries({ queryKey: SYNC_KEY }); }, 0);
  const wasSyncing = useRef(false);
  const { data } = useQuery({
    queryKey: SYNC_KEY,
    queryFn: () => load(),
    refetchOnMount: "always",
    // Shared across tabs: a remounted header reuses the cached status instead of refetching.
    staleTime: 30_000,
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

  if (!data?.is_owner) return null;
  // No Google connection: nothing to sync, so omit the indicator instead of warning.
  if (!data.connection) return null;

  const connection = data.connection;
  const connected = Boolean(connection) && connection?.status === "connected";
  const calendarError = data.calendars.find((calendar) => calendar.sync_error)?.sync_error;
  const error = connection?.manual_sync_error ?? connection?.last_error ?? calendarError ?? null;
  const pending = connection.pending_outbound;
  const needsSync =
    !connection ||
    !connected ||
    !connection.last_synced_at ||
    !hasEligibleGoogleCalendars(data.calendars) ||
    data.calendars.some((calendar) => calendar.sync_status === "needs_attention");
  const status = syncing
    ? { label: "Syncing…", dot: "bg-warning", tone: "text-warning-foreground" }
    : error
      ? { label: "Sync issue", dot: "bg-destructive", tone: "text-destructive" }
      : pending
        ? { label: "Changes pending", dot: "bg-warning", tone: "text-warning-foreground" }
      : needsSync
        ? { label: "Needs sync", dot: "bg-warning", tone: "text-warning-foreground" }
        : { label: "Synced", dot: "bg-success", tone: "text-foreground" };
  const lastSync = connection?.last_synced_at
    ? `Last successful sync ${formatDistanceToNow(new Date(connection.last_synced_at), { addSuffix: true })}`
    : "No successful sync yet";
  const detail = pending && !error
    ? "Saved changes are waiting for verified Google delivery"
    : error
    ? error
    : connection
      ? connected
        ? "Google Calendar is connected"
        : "Google Calendar needs to be reconnected"
      : "Google Calendar is not connected";

  return <SyncStatusControl status={status} detail={detail} accountEmail={connection?.account_email} lastSync={lastSync} connected={Boolean(connection && connected)} syncing={syncing} onSync={() => syncMutation.mutate()} />;
}

/** Shared presentation; each account type supplies its own authorized action. */
export function SyncStatusControl({ status, detail, accountEmail, lastSync, connected, syncing, onSync }: {
  status: { label: string; dot: string; tone: string }; detail: string;
  accountEmail?: string | null | undefined; lastSync?: string | undefined;
  connected: boolean; syncing: boolean; onSync: () => void;
}) {
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          title={detail}
          aria-label={`Google Calendar sync: ${status.label}. ${detail}`}
          className={`h-11 rounded-full px-2.5 text-xs font-semibold sm:px-3 ${status.tone}`}
        >
          <span className={`h-2 w-2 shrink-0 rounded-full ${status.dot}`} aria-hidden />
          <span>{status.label}</span>
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" sideOffset={6} className="w-[min(18rem,calc(100vw-2rem))] space-y-4 rounded-lg">
        <div className="space-y-1">
          <p className="flex items-center gap-2 text-sm font-bold">
            <span className={`h-2 w-2 shrink-0 rounded-full ${status.dot}`} aria-hidden />
            {status.label}
          </p>
          <p className="text-xs leading-relaxed text-muted-foreground">{detail}</p>
          {accountEmail ? (
            <p className="truncate text-xs font-semibold" title={accountEmail}>
              {accountEmail}
            </p>
          ) : null}
          <p className="text-xs text-muted-foreground">{lastSync}</p>
        </div>
        {connected ? (
          <Button
            type="button"
            size="sm"
            className="w-full rounded-md"
            onClick={onSync}
            disabled={syncing}
          >
            <RefreshCw className={syncing ? "animate-spin" : ""} aria-hidden />
            {syncing ? "Syncing…" : "Sync now"}
          </Button>
        ) : null}
      </PopoverContent>
    </Popover>
  );
}
