import { createFileRoute, Outlet, useMatches } from "@tanstack/react-router";
import { IndependentCaregiverWorkspace, type CaregiverTab } from "@/components/IndependentCaregiverWorkspace";
import { CaregiverTourProvider } from "@/components/AppTour";
import { caregiverTimesheetSearch } from "@/lib/caregiver-timesheet-links";

const TABS: Record<string, CaregiverTab> = {
  "/_authenticated/_caregiverApp/caregiver/today": "today",
  "/_authenticated/_caregiverApp/caregiver/calendar": "calendar",
  "/_authenticated/_caregiverApp/caregiver/timesheets": "timesheets",
  "/_authenticated/_caregiverApp/caregiver/settings": "settings",
};

// One persistent workspace + shell for all four caregiver tabs; children only own head().
// Tab and search come from the same committed leaf match, so a pending navigation keeps
// the previous tab and never reads search from a route that is not matched yet.
function CaregiverAppLayout() {
  const tab = useMatches({ select: ms => TABS[ms[ms.length - 1]?.routeId ?? ""] ?? "today" });
  const familyId = useMatches({ select: ms => { const m = ms[ms.length - 1]; return m && TABS[m.routeId] === "timesheets" ? caregiverTimesheetSearch(m.search as Record<string, unknown>).family_id : undefined; } });
  const period = useMatches({ select: ms => { const m = ms[ms.length - 1]; return m && TABS[m.routeId] === "timesheets" ? caregiverTimesheetSearch(m.search as Record<string, unknown>).period : undefined; } });
  return <CaregiverTourProvider><IndependentCaregiverWorkspace tab={tab} timesheetSearch={{ ...(familyId ? { family_id: familyId } : {}), ...(period ? { period } : {}) }} /><Outlet /></CaregiverTourProvider>;
}
export const Route = createFileRoute("/_authenticated/_caregiverApp")({ component: CaregiverAppLayout });
