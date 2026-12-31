import { ChildcareCalendarSelect } from "./ChildcareSetup";
import type { CalendarSource } from "@/lib/family-data";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { scheduleDestination } from "@/lib/schedule-agreement.functions";
import { FAMILY_BUNDLE_KEY } from "@/lib/calendar-store";
import { getVerifiedMembership } from "@/lib/auth-guard";
import { Button } from "./ui/button";
import { useState } from "react";

export function useScheduleDestination(
  familyId: string,
  mapped: string | null,
  sources: CalendarSource[],
  enabled: boolean,
  reload: () => Promise<unknown>,
) {
  const run = useServerFn(scheduleDestination);
  const client = useQueryClient();
  const [selection, setSelection] = useState("");
  const user = getVerifiedMembership()?.userId;
  const query = useQuery({
    queryKey: ["schedule-destination", user, familyId, mapped],
    enabled: enabled && !!user,
    gcTime: 0,
    retry: false,
    queryFn: ({ signal }) => run({ data: { familyId, mapped }, signal }),
  });
  const save = useMutation({
    mutationFn: () => run({ data: { familyId, mapped, selection } }),
    onSuccess: async () => {
      await Promise.all([
        reload(),
        client.invalidateQueries({ queryKey: ["shift-settings"] }),
        client.invalidateQueries({ queryKey: FAMILY_BUNDLE_KEY }),
      ]);
      setSelection("");
    },
  });
  const ready = !!query.data?.selected && query.isSuccess && !save.isPending;
  const picker = !enabled ? null : query.isError || save.isError ? (
    <div role="alert">
      Couldn’t verify the Babysitter calendar.{" "}
      <Button
        variant="outline"
        onClick={() => {
          save.reset();
          void Promise.allSettled([reload(), query.refetch()]);
        }}
      >
        Retry
      </Button>
    </div>
  ) : !query.data ? (
    <p>Checking Babysitter calendar…</p>
  ) : query.data.selected ? (
    <p className="text-sm text-muted-foreground">
      Babysitter calendar · {query.data.selected.name}
    </p>
  ) : (
    <div className="flex flex-wrap items-center gap-2 text-sm">
      <div className="min-w-60">
        Babysitter calendar
        <ChildcareCalendarSelect
          value={selection || null}
          sources={sources.filter((source) => query.data.choices.some((c) => c.id === source.id))}
          disabled={save.isPending}
          onValueChange={(id) => setSelection(id ?? "")}
        />
      </div>
      <Button
        variant="outline"
        disabled={save.isPending || !selection}
        onClick={() => save.mutate()}
      >
        Save for future schedules
      </Button>
      {!query.data.choices.length && <p>Add a writable calendar in Settings first.</p>}
    </div>
  );
  return { picker, ready };
}
