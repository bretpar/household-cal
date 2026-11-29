import { useState } from "react";
import { useSearch } from "@tanstack/react-router";
import { timesheetLinkFamily } from "@/lib/caregiver-timesheet-links";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "./ui/select";
import { CaregiverTimesheets } from "./CaregiverTimesheets";
import { HouseholdCaregiverTimesheet } from "./HouseholdCaregiverTimesheet";
import type { CaregiverClient } from "@/lib/independent-caregiver";
import type { PaySettings } from "@/lib/timesheet-periods";

export function UnifiedCaregiverTimesheets({ userId, clients, households, timezone, settings }: {
  userId: string; clients: CaregiverClient[]; households: { family_id: string; name: string }[]; timezone: string; settings: PaySettings;
}) {
  const families = [...households.map(h => ({ id: `household:${h.family_id}`, name: h.name })), ...clients.map(c => ({ id: c.id, name: c.name }))];
  const search = useSearch({ from: "/_authenticated/_caregiverApp/caregiver/timesheets" });
  const [picked, setSelection] = useState<string | null>(null);
  const selection = picked ?? timesheetLinkFamily(search, households, clients);
  const household = households.find(h => `household:${h.family_id}` === selection);
  const client = clients.find(c => c.id === selection);
  return <div className="mx-auto min-w-0 max-w-2xl space-y-3">
    {families.length > 0 && <Select value={selection} onValueChange={setSelection}><SelectTrigger aria-label="Timesheet family"><SelectValue placeholder="Choose family" /></SelectTrigger><SelectContent>{families.map(f => <SelectItem key={f.id} value={f.id}>{f.name}</SelectItem>)}</SelectContent></Select>}
    {search.family_id !== undefined && !households.some(h => h.family_id === search.family_id) && <p role="alert" className="text-sm text-destructive">The linked household is not available to this account.</p>}
    {household ? <HouseholdCaregiverTimesheet key={`${userId}:${household.family_id}:${search.period ?? ""}`} userId={userId} familyId={household.family_id} name={household.name} {...(search.period ? { period: search.period } : {})} />
      : client ? <CaregiverTimesheets key={`${userId}:${client.id}`} userId={userId} clients={[client]} timezone={timezone} settings={settings} familyPicker={false} />
      : <p className="text-sm text-muted-foreground">{search.period && households.length > 1 ? "Choose the household for this timesheet link." : families.length ? "Choose a family." : "No family timesheets available."}</p>}
  </div>;
}