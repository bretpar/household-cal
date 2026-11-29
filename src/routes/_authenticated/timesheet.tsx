import { createFileRoute } from "@tanstack/react-router";
import { AppShell } from "@/components/AppShell";
import { CaregiverOnly } from "@/components/CaregiverGate";
import { HouseholdCaregiverTimesheet } from "@/components/HouseholdCaregiverTimesheet";
import { useCalendar } from "@/lib/calendar-store";
import { hasFeature } from "@/lib/features";
import { useTimesheetsStatus } from "@/lib/use-timesheets-status";

export const Route = createFileRoute("/_authenticated/timesheet")({
  validateSearch: (search: Record<string, unknown>): { period?: string } =>
    typeof search["period"] === "string" && /^\d{4}-\d{2}-\d{2}$/.test(search["period"]) ? { period: search["period"] } : {},
  head: () => ({
    meta: [
      { title: "Timesheet — Family Calendar" },
      { name: "description", content: "Review your babysitting hours and submit your timesheet." },
      { property: "og:title", content: "Timesheet — Family Calendar" },
      { property: "og:description", content: "Caregiver timesheets for each pay period." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: TimesheetRoute,
});

function TimesheetGate() {
  const { family } = useCalendar();
  const ts = useTimesheetsStatus();
  const { period } = Route.useSearch();
  if (!hasFeature("timesheets", { familyId: family?.id }) || (ts.loaded && !ts.active && !ts.history)) {
    return <p className="text-sm text-muted-foreground">Timesheets aren't available for this household.</p>;
  }
  return <HouseholdCaregiverTimesheet {...(period ? { period } : {})} />;
}

function TimesheetRoute() {
  return (
    <CaregiverOnly fallback="/today">
      <AppShell>
        <TimesheetGate />
      </AppShell>
    </CaregiverOnly>
  );
}

