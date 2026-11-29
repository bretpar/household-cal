import { Switch } from "./ui/switch";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { getMyTimesheetEmailPref, setMyTimesheetEmailPref } from "@/lib/timesheets.functions";
export function TimesheetEmailPref({ userId, familyId, familyName }: { userId?: string; familyId?: string; familyName?: string }) {
  const qc = useQueryClient();
  const fetch = useServerFn(getMyTimesheetEmailPref);
  const save = useServerFn(setMyTimesheetEmailPref);
  const { data } = useQuery({ queryKey: ["my-timesheet-email-pref", userId, familyId], queryFn: () => fetch({ data: familyId ? { family_id: familyId } : {} }) });
  const mutation = useMutation({
    mutationFn: (enabled: boolean) => save({ data: { enabled, ...(familyId ? { family_id: familyId } : {}) } }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ["my-timesheet-email-pref"] }),
    onError: (e) => toast.error(e instanceof Error ? e.message : "Could not save"),
  });
  return (
    <section className="space-y-2">
      <h2 className="text-sm font-bold tracking-wide text-muted-foreground uppercase">Email</h2>
      <label className="flex items-center justify-between gap-3 rounded-2xl border border-border-soft bg-card px-4 py-3 text-sm">
        <span>
          <span className="block font-semibold">Timesheet emails{familyName ? ` · ${familyName}` : ""}</span>
          <span className="block text-xs text-muted-foreground">Pay-period, reminder, correction and approval emails.</span>
        </span>
        <Switch
          checked={data?.enabled ?? true}
          disabled={!data || mutation.isPending}
          onCheckedChange={(v) => mutation.mutate(v)}
        />
      </label>
    </section>
  );
}
