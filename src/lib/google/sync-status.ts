import type { SyncSettings } from "../google.functions";

export function googleSyncIssue(connection: NonNullable<SyncSettings["connection"]>, calendars: SyncSettings["calendars"]) {
  if (connection.status !== "connected") return "Reconnect Google Calendar in Settings.";
  if (connection.outbound_needs_attention) return "Some saved changes need attention. Sync now to retry, or check calendar access in Settings.";
  if (connection.manual_sync_error || connection.last_error) return connection.manual_sync_error || connection.last_error;
  return calendars.find(c => c.sync_error)?.sync_error ||
    (calendars.some(c => c.sync_status === "needs_attention") ? "Check Google calendar access in Settings." : null);
}
