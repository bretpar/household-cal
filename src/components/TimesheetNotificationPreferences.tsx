import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";

import { Button } from "./ui/button";
import { Switch } from "./ui/switch";
import { getVerifiedMembership, subscribeVerifiedMembership } from "@/lib/auth-guard";
import { pushAvailable, pushCommand, type Scope } from "@/lib/native-push";
import { changePushConsent, matchPushDevice } from "@/lib/native-push-sync";
import {
  eventsForRole, TIMESHEET_EVENT_LABEL,
  type TimesheetNotifyChannel, type TimesheetNotifyEvent, type TimesheetNotifyRole,
} from "@/lib/timesheet-notification-prefs";
import { getMyTimesheetNotificationPrefs, setMyTimesheetNotificationPref } from "@/lib/timesheet-notification-prefs.functions";
import { useAppResume } from "@/lib/use-app-resume";

const CHANNELS: [TimesheetNotifyChannel, string][] = [["email", "Email"], ["push", "Push"]];
const ALLOW_IN_SETTINGS = "Allow notifications for this app in iPhone Settings › Notifications to get alerts on this iPhone.";

/** What iOS currently allows on this iPhone; null in a browser. Never holds a device token. */
function usePushDevice(scope: Scope | null) {
  const [permission, setPermission] = useState<"granted" | "prompt" | "denied" | null>(null);
  const refresh = useCallback(async () => {
    if (!scope || !pushAvailable()) return setPermission(null);
    const status = await pushCommand("status", scope);
    if (scope === getVerifiedMembership() && status?.permission) setPermission(status.permission);
  }, [scope]);
  useEffect(() => {
    void refresh();
    window.addEventListener("ofc-push-ready", refresh);
    return () => window.removeEventListener("ofc-push-ready", refresh);
  }, [refresh]);
  useAppResume(() => void refresh(), 0);
  return permission;
}

/** The signed-in person's own Email/Push choice per timesheet event; nobody else can change it. */
export function TimesheetNotificationPreferences({ role, familyId, familyName }: { role: TimesheetNotifyRole; familyId?: string | undefined; familyName?: string | undefined }) {
  const qc = useQueryClient();
  const account = useSyncExternalStore(subscribeVerifiedMembership, getVerifiedMembership, () => null);
  const permission = usePushDevice(account);
  const fetch = useServerFn(getMyTimesheetNotificationPrefs);
  const save = useServerFn(setMyTimesheetNotificationPref);
  const scope = { role, ...(familyId ? { family_id: familyId } : {}) };
  const key = ["timesheet-notification-prefs", account, role, familyId ?? null];
  const query = useQuery({ queryKey: key, queryFn: () => fetch({ data: scope }), enabled: !!account });
  // Asks iOS only from the person's own tap; registration of this iPhone follows automatically.
  const allow = async () => {
    if (!account || account !== getVerifiedMembership()) return;
    const status = await changePushConsent(account, true);
    window.dispatchEvent(new Event("ofc-push-ready"));
    if (status && !status.enabled) toast.message(ALLOW_IN_SETTINGS);
  };
  const mutation = useMutation({
    mutationFn: async (change: { event: TimesheetNotifyEvent; channel: TimesheetNotifyChannel; enabled: boolean }) => {
      if (change.channel === "push" && change.enabled && pushAvailable()) await allow();
      return save({ data: { ...scope, ...change } });
    },
    onSuccess: (data) => qc.setQueryData(key, data),
    onError: () => toast.error("Could not save your notification choice."),
    // Keep this iPhone's registration in step with the saved choices (off everywhere retires it).
    onSettled: (_data, _error, change) => { if (change.channel === "push" && account) void matchPushDevice(account); },
  });
  const prefs = query.data?.prefs;
  const pushOn = !!prefs && eventsForRole(role).some(event => prefs[event]?.push);
  return (
    <div className="rounded-xl border border-border-soft bg-card p-3">
      <div className="grid grid-cols-[minmax(0,1fr)_3rem_3rem] items-center gap-x-2 gap-y-1">
        <h2 className="min-w-0 text-sm font-bold leading-tight">
          Timesheet Notifications
          {familyName ? <span className="block break-words text-xs font-medium text-muted-foreground">{familyName}</span> : null}
        </h2>
        {CHANNELS.map(([, label]) => <span key={label} className="text-center text-xs font-semibold text-muted-foreground">{label}</span>)}
        {query.isError ? (
          <p role="alert" className="col-span-3 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
            Your timesheet notification choices are unavailable.
            <Button size="sm" variant="outline" className="min-h-11" onClick={() => void query.refetch()}>Try again</Button>
          </p>
        ) : eventsForRole(role).map(event => {
          const label = TIMESHEET_EVENT_LABEL[event];
          return (
            <div key={event} className="col-span-3 grid min-h-11 grid-cols-subgrid items-center border-t border-border-soft pt-1">
              <span className="min-w-0 text-sm">
                <span className="block font-semibold">{label.title}</span>
                <span className="block text-xs text-muted-foreground">{label.detail}</span>
              </span>
              {CHANNELS.map(([channel, name]) => (
                <span key={channel} className="flex justify-center">
                  <Switch
                    aria-label={`${label.title}: ${name}`}
                    checked={prefs?.[event]?.[channel] ?? false}
                    disabled={!prefs || mutation.isPending}
                    onCheckedChange={(enabled) => mutation.mutate({ event, channel, enabled })}
                  />
                </span>
              ))}
            </div>
          );
        })}
      </div>
      {pushOn && permission === "prompt" ? (
        <p className="mt-2 text-xs text-muted-foreground">
          This iPhone hasn't been allowed to show alerts yet.{" "}
          <button type="button" className="font-semibold text-primary underline underline-offset-2" onClick={() => void allow()}>Allow notifications on this iPhone</button>
        </p>
      ) : pushOn && permission === "denied" ? (
        <p className="mt-2 text-xs text-muted-foreground">{ALLOW_IN_SETTINGS}</p>
      ) : (
        <p className="mt-2 text-xs text-muted-foreground">These are your own choices. Push reaches every iPhone where you're signed in and allow notifications.</p>
      )}
    </div>
  );
}
