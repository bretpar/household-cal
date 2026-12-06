import { monthDates } from "@/lib/schedule-builder";
import { protectedTimesheetEntry } from "@/lib/schedule-bulk";

/** Authorized schedule callers receive identities only, never actual hours or payment details. */
export async function protectedScheduleOccurrences(familyId: string, month: string): Promise<string[]> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { data, error } = await supabaseAdmin.from("timesheet_entries")
    .select("event_id,occurrence_key,work_date,actual_time_confirmed,paid_hours,paid_note,owner_edited_at,note,timesheets!inner(status)")
    .eq("family_id", familyId).gte("work_date", `${month}-01`).lte("work_date", monthDates(month).at(-1) ?? `${month}-01`);
  if (error) throw new Error("Timesheet history could not be checked. Refresh before changing published shifts.");
  return (data ?? []).filter(protectedTimesheetEntry)
    .flatMap(row => [row.occurrence_key, row.event_id ? `${row.event_id}:${row.work_date}` : null].filter((key): key is string => !!key));
}