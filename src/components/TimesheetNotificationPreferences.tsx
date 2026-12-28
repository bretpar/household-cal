import { useSyncExternalStore } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";

import { Button } from "./ui/button";
import { Switch } from "./ui/switch";
import { getVerifiedMembership, subscribeVerifiedMembership } from "@/lib/auth-guard";
import {
  eventsForRole, TIMESHEET_EVENT_LABEL,
  type TimesheetNotifyChannel, type TimesheetNotifyEvent, type TimesheetNotifyRole,
} from "@/lib/timesheet-notification-prefs";
import { getMyTimesheetNotificationPrefs, setMyTimesheetNotificationPref } from "@/lib/timesheet-notification-prefs.functions";

const CHANNELS: [TimesheetNotifyChannel, string][] = [["email", "Email"], ["push", "Push"]];

/** The signed-in person's own Email/Push choice per timesheet event; nobody else can change it. */
export function TimesheetNotificationPreferences({ role, familyId, familyName }: { role: TimesheetNotifyRole; familyId?: string | undefined; familyName?: string | undefined }) {
  const qc = useQueryClient();
  const account = useSyncExternalStore(subscribeVerifiedMembership, getVerifiedMembership, () => null);
  const fetch = useServerFn(getMyTimesheetNotificationPrefs);
  const save = useServerFn(setMyTimesheetNotificationPref);
  const scope = { role, ...(familyId ? { family_id: familyId } : {}) };
  const key = ["timesheet-notification-prefs", account, role, familyId ?? null];
  const query = useQuery({ queryKey: key, queryFn: () => fetch({ data: scope }), enabled: !!account });
  const mutation = useMutation({
    mutationFn: (change: { event: TimesheetNotifyEvent; channel: TimesheetNotifyChannel; enabled: boolean }) => save({ data: { ...scope, ...change } }),
    onSuccess: (data) => qc.setQueryData(key, data),
    onError: () => toast.error("Could not save your notification choice."),
  });
  const prefs = query.data?.prefs;
  return (
    <div className="rounded-xl border border-border-soft bg-card p-3">
      <div className="grid grid-cols-[minmax(0,1fr)_3rem_3rem] items-center gap-x-2 gap-y-1">
        <h2 className="min-w-0 truncate text-sm font-bold">Timesheet notification preferences{familyName ? ` · ${familyName}` : ""}</h2>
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
      <p className="mt-2 text-xs text-muted-foreground">These are your own choices. Push alerts reach iPhones where you allow Timesheet notifications.</p>
    </div>
  );
}
