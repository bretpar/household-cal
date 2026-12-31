import { useReviewAccount, useReviewHouseholds } from "@/lib/use-review-households";
import type { ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Link } from "@tanstack/react-router";
import { CalendarCheck, ChevronRight, X } from "lucide-react";
import { format, parseISO } from "date-fns";
import { scheduleAgreementsEnabled } from "@/lib/schedule-agreement-gate";
import { noticeQueryKey, type Notice, type NoticeRole } from "@/lib/schedule-notices";
import {
  dismissPublication,
  getScheduleNotices,
  scheduleEmailPreferences,
  schedulePushPreferences,
} from "@/lib/schedule-notices.functions";
import { getVerifiedMembership } from "@/lib/auth-guard";
import { matchPushDevice, changePushConsent } from "@/lib/native-push-sync";
import { pushAvailable, pushCommand } from "@/lib/native-push";
import { toast } from "sonner";
import { Switch } from "./ui/switch";
import type { AgreementScope } from "@/lib/schedule-agreement";

export { useReviewHouseholds };
export function useScheduleNotices(role: NoticeRole, ids: string[]) {
  const user = useReviewAccount();
  const fetch = useServerFn(getScheduleNotices);
  const allowed = useReviewHouseholds();
  const families = [...new Set(ids)].filter((id) => allowed.includes(id)).sort();
  const enabled = !!user && scheduleAgreementsEnabled && families.length > 0;
  const notices = useQuery({
    queryKey: [...noticeQueryKey, user, role, families],
    enabled,
    gcTime: 0,
    retry: false,
    refetchInterval: 30000,
    refetchOnWindowFocus: "always",
    staleTime: 5000,
    queryFn: ({ signal }) => fetch({ data: { role, families }, signal }),
  });
  return enabled && notices.isSuccess ? notices.data : [];
}

// Resolve an opaque link against the current account and permitted households.
// An expired or malformed target never falls back to the first review.
export function NoticeTarget({
  role,
  families,
  id,
  children,
}: {
  role: NoticeRole;
  families: string[];
  id: string;
  children: (scope: AgreementScope, version: number) => ReactNode;
}) {
  const user = useReviewAccount();
  const fetch = useServerFn(getScheduleNotices);
  const target = useQuery({
    queryKey: ["schedule-target", role, user, families, id],
    gcTime: 0,
    retry: false,
    enabled: scheduleAgreementsEnabled && !!user && families.length > 0,
    refetchOnWindowFocus: false,
    queryFn: ({ signal }) => fetch({ data: { role, families, notice: id }, signal }),
  });
  if (target.isFetching) return <p>Checking schedule access…</p>;
  const row = target.data?.[0];
  if (!user || target.isError || !row || row.id !== id || !families.includes(row.familyId))
    return (
      <p role="status">
        This review is no longer pending or is unavailable for this account and household.
      </p>
    );
  const { familyId, month, agreementId, version } = row;
  return children({ familyId, month, agreementId }, version);
}

export function ScheduleCards({
  rows,
  role,
  families,
}: {
  rows: Notice[];
  role: NoticeRole;
  families: { family_id: string; name: string }[];
}) {
  const dismiss = useServerFn(dismissPublication);
  const client = useQueryClient();
  const hide = useMutation({
    mutationFn: (id: string) => dismiss({ data: id }),
    onSuccess: () => client.invalidateQueries({ queryKey: noticeQueryKey }),
  });
  if (!rows.length) return null;
  return (
    <section aria-label="Schedule updates" className="space-y-2">
      {rows.map((n) => {
        const household = families.find((f) => f.family_id === n.familyId);
        if (!household) return null;
        const review = n.kind === "review";
        const content = (
          <>
            <CalendarCheck aria-hidden className="size-5 shrink-0 text-primary" />
            <span className="min-w-0 flex-1">
              <strong className="block text-sm">
                {review
                  ? role === "owner"
                    ? "Review caregiver changes"
                    : "Review your schedule"
                  : "Schedule published"}
              </strong>
              <span className="block truncate text-xs text-muted-foreground">
                {household.name} · {format(parseISO(n.month + "-01"), "MMMM yyyy")}
              </span>
            </span>
            <ChevronRight className="size-4 shrink-0" />
          </>
        );
        const style = "flex min-w-0 flex-1 items-center gap-3 p-3";
        return (
          <div
            key={n.id}
            className="flex items-center rounded-2xl border border-border-soft bg-accent"
          >
            {role === "owner" ? (
              <Link className={style} to="/activities" search={{ tab: "reviews", notice: n.id }}>
                {content}
              </Link>
            ) : (
              <Link className={style} to="/caregiver/timesheets" search={{ notice: n.id }}>
                {content}
              </Link>
            )}
            {!review && (
              <button
                aria-label="Dismiss published schedule"
                className="p-3"
                disabled={hide.isPending}
                onClick={() => hide.mutate(n.id)}
              >
                <X className="size-4" />
              </button>
            )}
          </div>
        );
      })}
    </section>
  );
}
export function SchedulePreferences({ familyId, name }: { familyId: string; name: string }) {
  const user = useReviewAccount();
  const run = useServerFn(scheduleEmailPreferences);
  const client = useQueryClient();
  const key = ["schedule-email-preferences", user, familyId];
  const push = useServerFn(schedulePushPreferences);
  const pushKey = ["schedule-push-preferences", user, familyId];
  const pushPrefs = useQuery({
    queryKey: pushKey, gcTime: 0, retry: false, enabled: scheduleAgreementsEnabled && !!user,
    queryFn: ({ signal }) => push({ data: { familyId }, signal }),
  });
  const savePush = useMutation({
    mutationFn: async (change: { kind: "review" | "published"; enabled: boolean }) => {
      const account = getVerifiedMembership();
      if (!account || account.userId !== user) throw Error("Account changed");
      if (change.enabled && pushAvailable()) {
        if ((await pushCommand("status", account))?.scheduleRouting) {
          const status = await changePushConsent(account, true);
          if (status?.permission === "denied") toast.message("Allow notifications in iPhone Settings to receive alerts.");
        } else {
          toast.message("Schedule alerts require an updated iPhone app.");
        }
        if (account !== getVerifiedMembership()) throw Error("Account changed");
      }
      const saved = await push({ data: { familyId, change } });
      if (account === getVerifiedMembership()) void matchPushDevice(account);
      return saved;
    },
    onSuccess: data => client.setQueryData(pushKey, data),
  });
  const prefs = useQuery({
    queryKey: key,
    gcTime: 0,
    enabled: scheduleAgreementsEnabled && !!user,
    queryFn: ({ signal }) => run({ data: { familyId }, signal }),
  });
  const update = useMutation({
    mutationFn: (change: { kind: "review" | "published"; enabled: boolean }) =>
      run({ data: { familyId, change } }),
    onSuccess: (data) => client.setQueryData(key, data),
  });
  return (
    <fieldset className="space-y-3 rounded-2xl border bg-card p-4">
      <legend className="text-sm font-bold">Schedule notifications · {name}</legend>
      {(["review", "published"] as const).map((kind) => (
        <div className="flex flex-wrap items-center justify-between gap-3 text-sm" key={kind}>
          <span>{kind === "review" ? "Schedule needs my response" : "Schedule published"}</span>
          <div className="flex gap-3">
            <label className="flex items-center gap-2">Email
              <Switch aria-label={kind === "review" ? "Schedule review email" : "Schedule published email"}
                disabled={!prefs.data || update.isPending} checked={prefs.data?.[kind] ?? false}
                onCheckedChange={(enabled) => update.mutate({ kind, enabled })} />
            </label>
            {pushPrefs.data && <label className="flex items-center gap-2">Push
              <Switch aria-label={kind === "review" ? "Schedule review push" : "Schedule published push"}
                disabled={savePush.isPending} checked={pushPrefs.data[kind]}
                onCheckedChange={(enabled) => savePush.mutate({ kind, enabled })} />
            </label>}
          </div>
        </div>
      ))}
      {(prefs.isError || update.isError || pushPrefs.isError || savePush.isError) && (
        <p role="alert">Couldn’t confirm these preferences. Please reload.</p>
      )}
    </fieldset>
  );
}
