import {ScheduleCards,useScheduleNotices} from "@/components/ScheduleNotices";
import { useEffect, useState } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { format } from "date-fns";

import { AppShell } from "@/components/AppShell";
import { AddEventDialog } from "@/components/AddEventDialog";
import { AgendaView } from "@/components/AgendaView";
import { TodayHeader } from "@/components/TodayHeader";
import { QuickLookCalendar } from "@/components/QuickLookCalendar";

import { PeopleFilterButton } from "@/components/MemberFilter";
import { useCalendar } from "@/lib/calendar-store";
import { quickLookRange } from "@/lib/quick-look";

export const Route = createFileRoute("/_authenticated/today")({
  head: () => ({
    meta: [
      { title: "Today — Family Calendar" },
      {
        name: "description",
        content:
          "See what everyone in your household is doing today, including caregiver coverage.",
      },
      { property: "og:title", content: "Today — Family Calendar" },
      {
        property: "og:description",
        content: "A warm, shared household calendar for school, activities and childcare.",
      },
    ],
  }),
  component: TodayPage,
});

function TodayPage() {
  const { family,isOwner,visibleEvents, selectedMembers, canEdit, copiedEvent, startPaste, loading, loadError, setVisibleRange, cachedAt, refreshing, refreshFailed, loadingRange } =
    useCalendar();
  const schedules=useScheduleNotices("owner",isOwner&&family?[family.id]:[]);
  // Re-check the date every minute so the window rolls forward past midnight.
  const [dayStamp, setDayStamp] = useState(() => new Date().toDateString());
  useEffect(() => {
    const id = window.setInterval(() => setDayStamp(new Date().toDateString()), 60_000);
    return () => window.clearInterval(id);
  }, []);
  const today = new Date();

  // Warm Quick Look once on Today, using the store's existing scoped window cache.
  useEffect(() => {
    const range = quickLookRange(new Date());
    setVisibleRange(range.from, range.to);
  }, [setVisibleRange, dayStamp]);

  return (
    <AppShell>
      <div className="space-y-3">
        <TodayHeader date={today} filter={<PeopleFilterButton iconOnly />}
          quickLook={<QuickLookCalendar today={today} filter={<PeopleFilterButton iconOnly />} />}
          action={canEdit ? <AddEventDialog defaultDate={today} className="w-full min-w-0 px-3" /> : null} />
        {/* Fixed-height slot: the status never inserts/removes a row. */}
        <p role="status" className="h-4 truncate text-xs leading-4 text-muted-foreground">
          {!(cachedAt || refreshFailed || refreshing) ? null : refreshFailed
              ? "Couldn't refresh — showing the last loaded events."
              : cachedAt
                ? `Updating… last updated ${format(cachedAt, "h:mm a")}`
                : "Updating…"}
        </p>
        {isOwner&&family&&schedules.length>0&&<ScheduleCards role="owner" rows={schedules} families={[{family_id:family.id,name:family.name}]}/>}
        <div data-tour-target="today-agenda">
        <AgendaView
          anchor={today}
          events={visibleEvents}
          selectedMembers={selectedMembers}
          days={3}
          // A placeholder window still loading must not read as "Nothing scheduled".
          loading={loading || (loadingRange && visibleEvents.length === 0)}
          loadError={loadError}
          onPaste={canEdit && copiedEvent ? startPaste : undefined}
        />
        </div>
      </div>
    </AppShell>
  );
}
