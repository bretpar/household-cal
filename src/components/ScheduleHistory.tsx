import { useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Link } from "@tanstack/react-router";
import { format, parseISO, subMonths } from "date-fns";
import { getCalendarHistory } from "@/lib/schedule-agreement.functions";
import type { ScheduleMonthEntry } from "@/lib/schedule-agreement";
import { ScheduleDaySheet, ScheduleMonth } from "./ScheduleMonthEditor";
import { emptyDraft, scheduleRows } from "@/lib/schedule-review-mobile";
import { Button } from "./ui/button";

function PastMonth({
  familyId,
  user,
  caregiver,
  month,
}: {
  familyId: string;
  user: string;
  caregiver: boolean;
  month: string;
}) {
  const run = useServerFn(getCalendarHistory);
  const [day, setDay] = useState("");
  const data = useQuery({
    queryKey: ["calendar-history", user, familyId, caregiver, month],
    retry: false,
    gcTime: 0,
    queryFn: ({ signal }) => run({ data: { familyId, month, caregiver }, signal }),
  });
  if (data.isError) return <p role="alert">Calendar history unavailable.</p>;
  if (!data.data) return <p>Loading published shifts…</p>;
  const rows = scheduleRows(
    { status: "published", confirmed: data.data, changes: [] },
    emptyDraft(),
  );
  return (
    <section className="schedule-review space-y-1">
      <h2 className="text-lg font-bold">{format(parseISO(month + "-01"), "MMMM yyyy")}</h2>
      <p className="text-xs text-muted-foreground">
        {rows.length
          ? "Published shifts only · No approval record shown"
          : "No published shifts available."}
      </p>
      <ScheduleMonth month={month} rows={rows} notes={[]} onDay={setDay} />
      {day && (
        <ScheduleDaySheet
          date={day}
          rows={rows}
          notes={[]}
          draft={emptyDraft()}
          change={() => {}}
          close={() => setDay("")}
          canEdit={false}
        />
      )}
    </section>
  );
}

export function ScheduleHistory({
  items,
  user,
  familyId,
  caregiver,
  initial,
  render,
  entry,
}: {
  items: ScheduleMonthEntry[];
  user: string;
  familyId: string;
  caregiver: boolean;
  initial?: string | undefined;
  render: (item: ScheduleMonthEntry) => ReactNode;
  entry?: (select: (month: string) => void) => ReactNode;
}) {
  const [picked, pick] = useState(initial ?? "");
  const current =
    items.find((s) => s.needsResponse) ?? items.find((s) => s.status !== "published") ?? items[0];
  const selected = items.find((s) => s.month === picked);
  const shown = selected ?? current;
  const [legacy, setLegacy] = useState(false);
  const [past, setPast] = useState("");
  const latest = format(subMonths(new Date(), 1), "yyyy-MM");
  function choose(month: string) {
    pick(month);
    setLegacy(false);
    setPast("");
  }
  const history = !!past || (!!selected && selected !== current);
  return (
    <>
      {history && (
        <Button variant="ghost" size="sm" onClick={() => choose("")}>
          Back to Current Schedule
        </Button>
      )}
      {past ? (
        <PastMonth key={past} month={past} caregiver={caregiver} familyId={familyId} user={user} />
      ) : shown ? (
        render(shown)
      ) : (
        <p>No schedules sent for review yet.</p>
      )}
      {!past && shown?.status === "published" && (
        <Button variant="outline" asChild>
          <Link to={caregiver ? "/caregiver/calendar" : "/calendar"}>Open Calendar</Link>
        </Button>
      )}
      <select
        className="h-9 w-full rounded-xl border border-border-soft bg-card px-2 text-sm"
        aria-label="Schedule History"
        value={legacy ? "older" : ""}
        onChange={(e) => (e.target.value === "older" ? setLegacy(true) : choose(e.target.value))}
      >
        <option value="" disabled>
          Schedule History
        </option>
        {items.map((s) => (
          <option key={s.agreementId} value={s.month}>
            {format(parseISO(s.month + "-01"), "MMMM yyyy")} ·{" "}
            {s.needsResponse
              ? "Review Schedule"
              : s.status === "published"
                ? "Published"
                : "Pending"}
          </option>
        ))}
        <option value="older">Earlier calendar months…</option>
      </select>
      {legacy && (
        <input
          type="month"
          aria-label="Earlier calendar month"
          max={latest}
          className="h-10 rounded-lg border bg-card px-2"
          value={past}
          onChange={(e) => {
            const m = e.target.value;
            if (items.some((s) => s.month === m)) choose(m);
            else if (m && m <= latest) setPast(m);
          }}
        />
      )}
      {entry?.(choose)}
    </>
  );
}
