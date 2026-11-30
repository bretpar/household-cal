import { z } from "zod";
import type { CalendarEvent, MemberColor } from "@/lib/family-data";
import type { PaySettings } from "@/lib/timesheet-periods";

/** Period-calculator range; matches the 0078 database rule (rejects infinity and far dates). */
export const scheduleAnchor = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(v => v >= "2000-01-01" && v <= "2099-12-31" && !Number.isNaN(Date.parse(`${v}T00:00:00Z`)) && new Date(`${v}T00:00:00Z`).toISOString().startsWith(v), "Choose a valid date between 2000 and 2099");
export const clientInput = z.object({
  id: z.string().uuid().optional(), name: z.string().trim().min(1).max(160),
  email: z.union([z.literal(""), z.string().email()]).optional(),
  color: z.enum(["sky", "rose", "amber", "sage", "teal", "lilac", "coral", "sand"]),
  /** Omitted = leave the saved schedule unchanged; null = unconfigured. */
  schedule: z.object({ frequency: z.enum(["weekly", "biweekly", "monthly"]), anchor_date: scheduleAnchor.nullable() })
    .refine(v => v.frequency === "monthly" || Boolean(v.anchor_date), "Choose the first day of a known timesheet period").nullable().optional(),
  expectedSchedule: z.object({ frequency: z.string().nullable(), anchor_date: z.string().nullable() }).optional(),
});
export const shiftInput = z.object({
  id: z.string().uuid().optional(), version: z.string().uuid().optional(), client_id: z.string().uuid(),
  start_at: z.string().datetime({ offset: true }), end_at: z.string().datetime({ offset: true }),
  notes: z.string().max(10000).nullable().optional(),
  weekdays: z.array(z.enum(["MO","TU","WE","TH","FR","SA","SU"])).max(7).optional(),
  until_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
  scope: z.enum(["only", "future"]).optional(),
}).refine(s => Date.parse(s.end_at) > Date.parse(s.start_at), "End time must be after start time");
export interface CaregiverClient { id: string; name: string; email: string | null; color: MemberColor; archived: boolean; timesheet_frequency?: string | null; timesheet_anchor?: string | null }
export const CLIENT_COLUMNS = "id,name,email,color,archived,timesheet_frequency,timesheet_anchor";
/** A contact's own pay-period settings, or null when it has no valid schedule yet. */
export function clientPaySettings(c: Pick<CaregiverClient, "timesheet_frequency" | "timesheet_anchor">): PaySettings | null {
  const f = c.timesheet_frequency;
  if (f === "monthly") return { frequency: "monthly", anchor_date: c.timesheet_anchor ?? "2026-01-01", semimonthly_first_end: 15 };
  if ((f === "weekly" || f === "biweekly") && c.timesheet_anchor) return { frequency: f, anchor_date: c.timesheet_anchor, semimonthly_first_end: 15 };
  return null;
}
export interface WorkShift { id: string; user_id: string; client_id: string; start_at: string; end_at: string; notes: string | null; version: string; deleted_at: string | null; series_id?: string | null; occurrence_date?: string | null; is_exception?: boolean }
export function workEvents(shifts: WorkShift[], clients: CaregiverClient[], timezone?: string): CalendarEvent[] {
  return shifts.filter(s => !s.deleted_at).map(s => {
    const client = clients.find(c => c.id === s.client_id);
    return { id: s.id, family_id: s.user_id, ...(timezone ? { work_timezone: timezone } : {}), calendar_source_id: null, display_mode: "events", read_only: false,
      source_color: client?.color ?? "sky", source_name: client?.name ?? "Family", title: client?.name ?? "Family",
      start_at: s.start_at, end_at: s.end_at, all_day: false, location: null, notes: s.notes, event_type: "work",
      recurrence_rule: null, recurrence_until: null, excluded_dates: [], category_id: s.client_id,
      external_event_id: null, external_recurring_event_id: null, participants: [], member_ids: [], needs_family_assignment: false };
  });
}
export function scheduledHours(shifts: WorkShift[], from: Date, to: Date): number {
  return shifts.filter(s => !s.deleted_at).reduce((sum, s) => sum + Math.max(0,
    Math.min(Date.parse(s.end_at), to.getTime()) - Math.max(Date.parse(s.start_at), from.getTime())) / 3600000, 0);
}