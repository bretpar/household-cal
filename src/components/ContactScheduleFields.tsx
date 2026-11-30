import { format } from "date-fns";
import { Input } from "./ui/input";
import { Label } from "./ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "./ui/select";
import { FREQUENCY_LABEL, payPeriodFor } from "@/lib/timesheet-periods";
import { clientPaySettings } from "@/lib/independent-caregiver";
import { workDate } from "@/lib/caregiver-timezone";

export interface ContactScheduleDraft { frequency: "" | "weekly" | "biweekly" | "monthly"; anchor_date: string }

const label = (key: string) => format(new Date(`${key}T12:00:00`), "MMM d, yyyy");

/** Short schedule summary for a contact row. */
export function contactScheduleSummary(c: { timesheet_frequency?: string | null; timesheet_anchor?: string | null }) {
  const s = clientPaySettings(c);
  return s ? `${FREQUENCY_LABEL[s.frequency]} timesheets` : "Timesheet schedule not set up";
}

export function ContactScheduleFields({ value, onChange, timezone, disabled, editingExisting }: {
  value: ContactScheduleDraft; onChange: (v: ContactScheduleDraft) => void; timezone: string; disabled?: boolean; editingExisting: boolean;
}) {
  const settings = value.frequency ? clientPaySettings({ timesheet_frequency: value.frequency, timesheet_anchor: value.anchor_date || null }) : null;
  const today = format(workDate(Date.now(), timezone), "yyyy-MM-dd");
  const current = settings ? payPeriodFor(settings, today) : null;
  const next = settings ? payPeriodFor(settings, today, 1) : null;
  return <fieldset className="space-y-2">
    <legend className="text-sm font-medium">Timesheet schedule</legend>
    <Select value={value.frequency || "none"} onValueChange={f => onChange({ ...value, frequency: f === "none" ? "" : f as ContactScheduleDraft["frequency"] })}>
      <SelectTrigger aria-label="Timesheet frequency" className="h-12 text-base" disabled={disabled}><SelectValue /></SelectTrigger>
      <SelectContent>
        <SelectItem value="none">Not set up yet</SelectItem>
        {(["weekly", "biweekly", "monthly"] as const).map(f => <SelectItem key={f} value={f}>{FREQUENCY_LABEL[f]}</SelectItem>)}
      </SelectContent>
    </Select>
    {(value.frequency === "weekly" || value.frequency === "biweekly") && <div className="space-y-1">
      <Label htmlFor="client-anchor">First day of a known timesheet period</Label>
      <Input id="client-anchor" type="date" required className="h-12 scroll-my-32 text-base md:text-base" value={value.anchor_date} disabled={disabled} onChange={e => onChange({ ...value, anchor_date: e.target.value })} />
    </div>}
    {value.frequency === "monthly" && <p className="text-xs text-muted-foreground">Periods run from the first through the last day of each month.</p>}
    {current && next && <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm"><dt className="text-muted-foreground">Current period</dt><dd>{label(current.start)} – {label(current.end)}</dd><dt className="text-muted-foreground">Next period</dt><dd>{label(next.start)} – {label(next.end)}</dd></dl>}
    {editingExisting && <p className="text-xs text-muted-foreground">Changing the schedule may regroup hours you've already recorded into different pay periods. Your recorded hours and notes don't change.</p>}
  </fieldset>;
}
