import { scheduleAgreementsEnabled } from "./schedule-agreement-gate";
import { payPeriodFor, type PaySettings } from "./timesheet-periods";
import { sanitizeReturnPath } from "./return-path";

export type CaregiverTimesheetSearch = { notice?: string; family_id?: string; period?: string; client_id?: string; log_shift?: string; log_date?: string };

/** Preserve link state across the legacy guard redirect; authorization is server-side. */
export function caregiverTimesheetSearch(search: Record<string, unknown>): CaregiverTimesheetSearch {
  if (scheduleAgreementsEnabled && search["notice"] !== undefined) return {notice:typeof search["notice"]==="string"?search["notice"]:"invalid"};
  return {
    ...(typeof search["family_id"] === "string" ? { family_id: search["family_id"] } : {}),
    ...(typeof search["period"] === "string" ? { period: search["period"] } : {}),
    ...(typeof search["client_id"] === "string" ? { client_id: search["client_id"] } : {}),
    ...(typeof search["log_shift"] === "string" ? { log_shift: search["log_shift"] } : {}),
    ...(typeof search["log_date"] === "string" && /^\d{4}-\d{2}-\d{2}$/.test(search["log_date"]) ? { log_date: search["log_date"] } : {}),
  };
}

/** Preserve signed-out email destinations without changing ordinary sign-in. */
export function caregiverGuardRedirectSearch(
  target: string,
  location: { pathname: string; href: string; search: Record<string, unknown> },
): CaregiverTimesheetSearch & { redirect?: string } {
  if (target === "/caregiver/timesheets") return caregiverTimesheetSearch(location.search);
  if(scheduleAgreementsEnabled && target==="/auth" && location.pathname==="/activities" && location.search["tab"]==="reviews" && typeof location.search["notice"]==="string"){
    const safe=sanitizeReturnPath(location.href);
    if(safe!=="/today")return {redirect:safe};
  }
  if (target === "/auth" && location.pathname === "/activities" && location.search["tab"] === "timesheets") {
    const timesheet = location.search["timesheet"];
    if (typeof timesheet === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(timesheet)) {
      const safe = sanitizeReturnPath(location.href);
      if (safe !== "/today") return { redirect: safe };
    }
  }
  if (target === "/auth" && (location.pathname === "/timesheet" || location.pathname === "/caregiver/timesheets")) {
    const safe = sanitizeReturnPath(location.href);
    if (safe !== "/today") return { redirect: safe };
  }
  return {};
}

export function timesheetEmailUrl(familyId: string, periodStart: string): string {
  return `https://ourfamilycalendar.com/caregiver/timesheets?${new URLSearchParams({ family_id: familyId, period: periodStart })}`;
}

/** Never infer a household from last-active selection for an ambiguous emailed period. */
export function timesheetLinkFamily(search: CaregiverTimesheetSearch, households: { family_id: string }[], contacts: { id: string }[]): string {
  if (search.client_id !== undefined) return contacts.some(c => c.id === search.client_id) ? search.client_id : "";
  if (search.family_id !== undefined) {
    return households.some(h => h.family_id === search.family_id) ? `household:${search.family_id}` : "";
  }
  // A malformed targeted link must never open an unrelated family's shift.
  if (search.log_shift !== undefined || search.log_date !== undefined) return "";
  if (search.period !== undefined) return households.length === 1 && households[0] ? `household:${households[0].family_id}` : "";
  return households[0] ? `household:${households[0].family_id}` : contacts[0]?.id ?? "";
}

/** Exact resolution, including older periods; invalid starts never become today. */
export function timesheetPeriodOffset(settings: PaySettings, today: string, start: string): number | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(start) || !Number.isFinite(Date.parse(start))) return null;
  const current = payPeriodFor(settings, today).start;
  let offset: number;
  if (settings.frequency === "weekly" || settings.frequency === "biweekly") {
    offset = (Date.parse(start) - Date.parse(current)) / (86400000 * (settings.frequency === "weekly" ? 7 : 14));
  } else {
    const monthIndex = (key: string) => Number(key.slice(0, 4)) * 12 + Number(key.slice(5, 7)) - 1;
    offset = monthIndex(start) - monthIndex(current);
    if (settings.frequency === "semimonthly") offset = offset * 2 + Number(start.slice(8, 10) !== "01") - Number(current.slice(8, 10) !== "01");
  }
  return Number.isInteger(offset) && payPeriodFor(settings, today, offset).start === start ? offset : null;
}