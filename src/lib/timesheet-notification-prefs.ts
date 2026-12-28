/** Per-person timesheet notification choices and their timing. Client-safe: no server imports. */
import { z } from "zod";

import { addDaysKey, payPeriodFor, type PaySettings } from "@/lib/timesheet-periods";

export const OWNER_TIMESHEET_EVENTS = ["submitted", "resubmitted"] as const;
export const CAREGIVER_TIMESHEET_EVENTS = ["ready", "reminder", "correction", "approved"] as const;
export type TimesheetNotifyEvent = (typeof OWNER_TIMESHEET_EVENTS)[number] | (typeof CAREGIVER_TIMESHEET_EVENTS)[number];
export type TimesheetNotifyRole = "owner" | "caregiver";
export type TimesheetNotifyChannel = "email" | "push";
export interface ChannelPref { email: boolean; push: boolean }
export type TimesheetNotifyPrefs = Partial<Record<TimesheetNotifyEvent, ChannelPref>>;

export const eventsForRole = (role: TimesheetNotifyRole): readonly TimesheetNotifyEvent[] =>
  role === "owner" ? OWNER_TIMESHEET_EVENTS : CAREGIVER_TIMESHEET_EVENTS;
export const isCaregiverEvent = (event: TimesheetNotifyEvent) =>
  (CAREGIVER_TIMESHEET_EVENTS as readonly string[]).includes(event);

export const TIMESHEET_EVENT_LABEL: Record<TimesheetNotifyEvent, { title: string; detail: string }> = {
  submitted: { title: "Timesheet submitted", detail: "A caregiver sends a timesheet for review." },
  resubmitted: { title: "Timesheet resubmitted", detail: "After corrections you requested." },
  ready: { title: "Pay period ending", detail: "6 PM on the final day of the pay period." },
  reminder: { title: "Submission reminder", detail: "24 hours later, if still not submitted." },
  correction: { title: "Corrections requested", detail: "The household asks for a change." },
  approved: { title: "Timesheet approved", detail: "The household approves your timesheet." },
};

const scope = { role: z.enum(["owner", "caregiver"]), family_id: z.string().uuid().optional() };
export const timesheetPrefScopeInput = z.object(scope).strict();
export const timesheetPrefChangeInput = z
  .object({
    ...scope,
    event: z.enum([...OWNER_TIMESHEET_EVENTS, ...CAREGIVER_TIMESHEET_EVENTS]),
    channel: z.enum(["email", "push"]),
    enabled: z.boolean(),
  })
  .strict()
  .refine(v => eventsForRole(v.role).includes(v.event), "That notification does not belong to this role");

/** Household-local hour at which the "pay period ending" notice becomes due on the final day. */
export const PAY_PERIOD_ENDING_HOUR = 18;

export function localDateHour(now: Date, timeZone: string): { key: string; hour: number } {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", hourCycle: "h23",
  }).formatToParts(now);
  const part = (type: string) => parts.find(p => p.type === type)?.value ?? "";
  return { key: `${part("year")}-${part("month")}-${part("day")}`, hour: Number(part("hour")) };
}

/**
 * What the hourly job may send right now, from the pay period alone (never from an earlier email):
 * - readyOffset: which period's "ending" notice is due. 0 from 6 PM on the current period's final
 *   day, -1 until 6 PM the next day (covers a missed run), otherwise null.
 * - reminderDue: the period that ended has been "ending" for 24 hours; open for two more days.
 */
export function scheduledTimesheetMoments(settings: PaySettings, timeZone: string, now: Date): { readyOffset: 0 | -1 | null; reminderDue: boolean } {
  const { key, hour } = localDateHour(now, timeZone);
  const evening = hour >= PAY_PERIOD_ENDING_HOUR;
  const dayAfter = addDaysKey(payPeriodFor(settings, key, -1).end, 1);
  return {
    readyOffset: payPeriodFor(settings, key, 0).end === key && evening ? 0 : key === dayAfter && !evening ? -1 : null,
    reminderDue: key === dayAfter ? evening : key > dayAfter && key <= addDaysKey(dayAfter, 2),
  };
}
