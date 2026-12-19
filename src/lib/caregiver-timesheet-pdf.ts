import { formatInTimeZone } from "date-fns-tz";
import { formatHoursValue, timesheetTotals, timesheetRowStatus, TIMESHEET_STATUS_LABELS, type TimesheetRow } from "./caregiver-timesheet";

export interface TimesheetDoc { caregiverName: string; familyName: string; from: Date; to: Date; timezone: string; rows: (Omit<TimesheetRow, "shift"> & { sickHours?: number; ptoHours?: number })[] }
const t = (iso: string, tz: string) => formatInTimeZone(iso, tz, "h:mm a");
export const rangeLabel = (d: TimesheetDoc) => `${formatInTimeZone(d.from, d.timezone, "MMM d")} – ${formatInTimeZone(d.to.getTime() - 1, d.timezone, "MMM d, yyyy")}`;
export const pdfFileName = (d: TimesheetDoc) => `Timesheet ${d.familyName} ${formatInTimeZone(d.from, d.timezone, "yyyy-MM-dd")}.pdf`.replace(/[^\w .-]+/g, "");

export const timesheetShareSubject = (d: TimesheetDoc) => `${formatInTimeZone(d.from, d.timezone, "MMMM")} Timesheet – ${d.caregiverName}`;
export const timesheetShareMessage = (d: TimesheetDoc) => `Hi ${d.familyName},\n\n${d.caregiverName} has shared their timesheet with you. Please review the attached PDF for their hours worked during ${rangeLabel(d)}.\n\nThank you!\n\nShared using Our Family Calendar\nwww.ourfamilycalendar.com`;

/** Worked, Sick Time, PTO and total payable hours; `hasLeave` gates the extra lines so leave-free documents are unchanged. */
export function timesheetDocTotals(d: Pick<TimesheetDoc, "rows">) {
  const worked = timesheetTotals(d.rows).effective;
  const sick = d.rows.reduce((n, r) => n + (r.sickHours ?? 0), 0), pto = d.rows.reduce((n, r) => n + (r.ptoHours ?? 0), 0);
  return { worked, sick, pto, payable: worked + sick + pto, hasLeave: sick + pto > 0 };
}
const rowLeave = (r: TimesheetDoc["rows"][number]) =>
  [r.sickHours ? `Sick Time ${formatHoursValue(r.sickHours)} h` : "", r.ptoHours ? `PTO ${formatHoursValue(r.ptoHours)} h` : ""].filter(Boolean).join(" · ");
const totalLines = (d: TimesheetDoc) => {
  const t = timesheetDocTotals(d);
  return t.hasLeave ? [`Worked hours: ${formatHoursValue(t.worked)}`, ...(t.sick > 0 ? [`Sick Time hours: ${formatHoursValue(t.sick)}`] : []),
    ...(t.pto > 0 ? [`PTO hours: ${formatHoursValue(t.pto)}`] : []), `Total payable hours: ${formatHoursValue(t.payable)}`] : null;
};

/** The same effective schedule/adjustment hours as the screen. */
export function timesheetSummary(d: TimesheetDoc) {
  const totals = timesheetTotals(d.rows);
  const now = Date.now();
  const lines = d.rows.map(r => `${r.workDate}: ${t(r.actualStart, d.timezone)} – ${t(r.actualEnd, d.timezone)} (${formatHoursValue(r.actualHours)} h, ${TIMESHEET_STATUS_LABELS[timesheetRowStatus(r, now)]})${r.removed ? " · Removed from calendar" : ""}${rowLeave(r) ? ` · ${rowLeave(r)}` : ""}${r.note ? ` · ${r.note}` : ""}`);
  return [`Timesheet for ${d.familyName}`, `Caregiver: ${d.caregiverName}`, `Period: ${rangeLabel(d)}`, "", ...lines, "",
    ...(totalLines(d) ?? [`Total hours: ${formatHoursValue(totals.effective)}`]), "Scheduled hours are not verified actual work."].join("\n");
}

export async function buildTimesheetPdf(d: TimesheetDoc) {
  const { jsPDF } = await import("jspdf");
  const pdf = new jsPDF({ unit: "pt", format: "letter" });
  const totals = timesheetTotals(d.rows);
  const now = Date.now();
  let y = 60;
  pdf.setFont("helvetica", "bold").setFontSize(18).text("Timesheet", 50, y); y += 26;
  pdf.setFont("helvetica", "normal").setFontSize(11);
  for (const line of [`Caregiver: ${d.caregiverName}`, `Family: ${d.familyName}`, `Period: ${rangeLabel(d)}`, `Time zone: ${d.timezone}`]) { pdf.text(line, 50, y); y += 16; }
  y += 12;
  const cols = [50, 170, 260, 350, 420];
  pdf.setFont("helvetica", "bold");
  ["Date", "Start", "End", "Hours", "Status"].forEach((h, i) => pdf.text(h, cols[i] ?? 50, y));
  pdf.line(50, y + 5, 560, y + 5); y += 20; pdf.setFont("helvetica", "normal");
  for (const r of d.rows) {
    if (y > 720) { pdf.addPage(); y = 60; }
    const cells = [formatInTimeZone(`${r.workDate}T12:00:00Z`, "UTC", "EEE, MMM d"),
      t(r.actualStart, d.timezone), t(r.actualEnd, d.timezone),
      formatHoursValue(r.actualHours), `${TIMESHEET_STATUS_LABELS[timesheetRowStatus(r, now)]}${r.removed ? " (removed)" : ""}`];
    cells.forEach((c, i) => pdf.text(c, cols[i] ?? 50, y)); y += 18;
    if (rowLeave(r)) { pdf.setFontSize(9).text(rowLeave(r), 60, y - 4); pdf.setFontSize(11); y += 12; }
    if (r.note) { pdf.setFontSize(9).text(pdf.splitTextToSize(`Note: ${r.note}`, 490), 60, y - 4); pdf.setFontSize(11); y += 12; }
  }
  if (!d.rows.length) { pdf.text("No shifts this period.", 50, y); y += 18; }
  pdf.line(50, y, 560, y); y += 20;
  if (y > 660) { pdf.addPage(); y = 60; }
  const leaveLines = totalLines(d);
  if (leaveLines) {
    pdf.setFont("helvetica", "normal");
    for (const line of leaveLines.slice(0, -1)) { pdf.text(line, 50, y); y += 16; }
    pdf.setFont("helvetica", "bold").text(leaveLines[leaveLines.length - 1] ?? "", 50, y); y += 16;
  } else { pdf.setFont("helvetica", "bold").text(`Total: ${formatHoursValue(totals.effective)} hours`, 50, y); y += 16; }
  pdf.setFont("helvetica", "normal");
  pdf.text("Scheduled hours are not verified actual work.", 50, y);
  pdf.setFontSize(9).text(`Generated ${formatInTimeZone(new Date(), d.timezone, "MMM d, yyyy h:mm a")} · Our Family Calendar`, 50, 760);
  return pdf;
}
