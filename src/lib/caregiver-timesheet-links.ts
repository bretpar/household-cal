import { payPeriodFor, type PaySettings } from "./timesheet-periods";

export type CaregiverTimesheetSearch = { family_id?: string; period?: string };

/** Preserve link state across the legacy guard redirect; authorization is server-side. */
export function caregiverTimesheetSearch(search: Record<string, unknown>): CaregiverTimesheetSearch {
  return {
    ...(typeof search["family_id"] === "string" ? { family_id: search["family_id"] } : {}),
    ...(typeof search["period"] === "string" ? { period: search["period"] } : {}),
  };
}

export function timesheetEmailUrl(familyId: string, periodStart: string): string {
  return `https://ourfamilycalendar.com/caregiver/timesheets?${new URLSearchParams({ family_id: familyId, period: periodStart })}`;
}

/** Never infer a household from last-active selection for an ambiguous emailed period. */
export function timesheetLinkFamily(search: CaregiverTimesheetSearch, households: { family_id: string }[], contacts: { id: string }[]): string {
  if (search.family_id !== undefined) {
    return households.some(h => h.family_id === search.family_id) ? `household:${search.family_id}` : "";
  }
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