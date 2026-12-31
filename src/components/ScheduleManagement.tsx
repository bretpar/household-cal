import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Link } from "@tanstack/react-router";
import { manageSchedule } from "@/lib/schedule-agreement.functions";
import type { ManagementInput, OwnerReview, ScheduleMonthEntry } from "@/lib/schedule-agreement";
import { getVerifiedMembership } from "@/lib/auth-guard";
import { Button } from "./ui/button";
import { ScheduleBuilderDesktopNotice } from "./ScheduleBuilderDesktopNotice";
import { format } from "date-fns";

export function useScheduleManager(familyId: string, enabled = true) {
  const user = getVerifiedMembership()?.userId;
  const run = useServerFn(manageSchedule);
  return useQuery({
    queryKey: ["schedule-management", user, familyId],
    enabled: enabled && !!user,
    queryFn: ({ signal }) => run({ data: { familyId }, signal }),
    retry: false,
    gcTime: 0,
    refetchInterval: 30000,
  });
}
function useChange(familyId: string) {
  const run = useServerFn(manageSchedule);
  const client = useQueryClient();
  return useMutation({
    mutationFn: (change: NonNullable<ManagementInput["change"]>) =>
      run({ data: { familyId, change } }),
    onSuccess: async () => {
      await Promise.all(
        [
          "schedule-management",
          "owner-review",
          "owner-reviews",
          "agreement-list",
          "schedule-notices",
          "agreement-review",
        ].map((key) => client.invalidateQueries({ queryKey: [key] })),
      );
    },
  });
}
export function ScheduleManagerSetting({ familyId }: { familyId: string }) {
  const settings = useScheduleManager(familyId);
  const change = useChange(familyId);
  const [picked, pick] = useState("");
  const data = settings.data;
  if (!data) return settings.isError ? <p role="alert">Schedule Manager unavailable.</p> : null;
  return (
    <div className="space-y-2 rounded-xl border bg-card p-3">
      <label className="block text-sm font-bold">
        Schedule Manager
        <select
          className="mt-1 h-10 w-full rounded-lg border bg-card px-2"
          disabled={!data.canAssign || change.isPending}
          value={picked || data.manager || ""}
          onChange={(e) => pick(e.target.value)}
        >
          <option value="" disabled>
            Choose a parent
          </option>
          {data.choices.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
      </label>
      <p className="text-xs text-muted-foreground">
        This parent sends schedules and responds to caregiver changes, including outstanding
        requests.
      </p>
      {data.handoffRequired && (
        <p className="text-xs">Save a manager to transfer outstanding requests.</p>
      )}
      {data.canAssign &&
        ((picked && picked !== data.manager) || (data.handoffRequired && data.manager)) && (
          <Button
            disabled={change.isPending}
            onClick={() =>
              change.mutate(
                { action: "assign", manager: picked || data.manager!, expected: data.manager },
                { onSuccess: () => pick("") },
              )
            }
          >
            Save Schedule Manager
          </Button>
        )}
      {change.isError && <p role="alert">Couldn’t save. Refresh to check the current manager.</p>}
    </div>
  );
}
export function CancelSchedule({
  view,
  onCancelled,
}: {
  view: OwnerReview;
  onCancelled: () => void;
}) {
  const change = useChange(view.familyId);
  if (
    view.readOnly ||
    !view.seq ||
    !["awaiting_owner", "awaiting_caregivers"].includes(view.status)
  )
    return null;
  return (
    <div>
      <Button
        variant="ghost"
        size="sm"
        disabled={change.isPending}
        onClick={() => {
          if (
            window.confirm(
              "Cancel this request? The confirmed calendar stays unchanged. You can send a replacement for this month.",
            )
          )
            change.mutate(
              {
                action: "cancel",
                month: view.month,
                agreementId: view.agreementId,
                version: view.version,
                seq: view.seq!,
              },
              { onSuccess: onCancelled },
            );
        }}
      >
        Cancel review request
      </Button>
      {change.isError && <p role="alert">Request changed. Refresh before cancelling.</p>}
    </div>
  );
}
export function ScheduleEntry({
  items,
  review,
}: {
  items: ScheduleMonthEntry[];
  review: (month: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [month, setMonth] = useState(() => format(new Date(), "yyyy-MM"));
  const existing = items.find((s) => s.month === month);
  return (
    <div className="lg:hidden text-sm">
      <Button
        variant="outline"
        className="w-full"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        Create Schedule
      </Button>
      {open && (
        <div className="flex flex-wrap items-center gap-2">
          <input
            className="h-10 min-w-0 rounded-xl border bg-card px-2"
            type="month"
            aria-label="Schedule month"
            value={month}
            onChange={(e) => setMonth(e.target.value)}
          />
          {existing?.status === "published" ? (
            <Button asChild>
              <Link to="/calendar">Open Calendar</Link>
            </Button>
          ) : existing ? (
            <Button
              onClick={() => {
                review(month);
                setOpen(false);
              }}
            >
              Review Schedule
            </Button>
          ) : (
            month && <ScheduleBuilderDesktopNotice compact />
          )}
        </div>
      )}
    </div>
  );
}
