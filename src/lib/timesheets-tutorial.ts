/** Separate app_tour_states versions so the app tour history never suppresses this tutorial. */
export const TIMESHEETS_TUTORIAL_VERSION = { caregiver: 201, owner: 202 } as const;
export type TimesheetsTutorialAudience = "independent" | "connected" | "both" | "owner";

export function timesheetsTutorialSteps(audience: TimesheetsTutorialAudience): { title: string; description: string }[] {
  if (audience === "owner") return [
    { title: "Schedule once", description: "Shifts you assign to a caregiver appear on their timesheet automatically, once Timesheets are turned on for that caregiver." },
    { title: "Actual hours", description: "Caregivers can adjust each shift to match the time they actually worked." },
    { title: "Review and confirm", description: "Tap Review Timesheet to see each shift, then approve it or ask for a correction." },
  ];
  return [
    { title: "Scheduled hours", description: "Your scheduled shifts appear on your timesheet automatically." },
    { title: "Adjust your hours", description: "Tap Review Timesheet, then tap a shift to update the hours if you worked longer or finished early." },
    audience === "independent"
      ? { title: "Review and send", description: "Review your hours, then send the timesheet to the family from your email app or share the PDF." }
      : audience === "connected"
        ? { title: "Review and submit", description: "Review your hours, then submit the timesheet for the family's approval." }
        : { title: "Review and send", description: "Review your hours. For families you added yourself, send the timesheet from your email app; for connected families, submit it for their approval." },
  ];
}
