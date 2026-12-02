import type { TimesheetsTutorialAudience } from "@/lib/timesheets-tutorial";

export type HelpGuideId = "timesheets" | "schedule-builder" | "recurring-activities";
export type HelpGuide = { id: HelpGuideId; title: string; summary: string; steps: string[] };

const timesheetGuide = (audience: TimesheetsTutorialAudience): HelpGuide => {
  if (audience === "owner") return {
    id: "timesheets",
    title: "Timesheets",
    summary: "Review caregiver hours from scheduled shifts through approval.",
    steps: [
      "Turn on Timesheets for the household and for each caregiver who should use them.",
      "Assigned shifts populate scheduled hours. Caregivers review their actual hours and submit the timesheet.",
      "Open a submitted timesheet in Activities to approve it or request a correction. Approved and closed cards remain in History.",
    ],
  };
  if (audience === "independent") return {
    id: "timesheets",
    title: "Timesheets",
    summary: "Turn your scheduled work into a timesheet you can share with a family.",
    steps: [
      "Add a family contact and schedule shifts to populate the family's timesheet.",
      "Open Review Timesheet, then select an individual shift to adjust the hours you actually worked.",
      "The email action prepares an email with the timesheet for the family; it does not change hours. You can also share its PDF from More options.",
    ],
  };
  if (audience === "connected") return {
    id: "timesheets",
    title: "Timesheets",
    summary: "Review your scheduled and actual hours before submitting them.",
    steps: [
      "Your family's assigned shifts appear as scheduled hours when Timesheets are enabled.",
      "Open Review Timesheet, then select an individual shift to adjust the hours you actually worked.",
      "Submit the timesheet for family approval. If the family requests a correction, update and resubmit it.",
    ],
  };
  return {
    id: "timesheets",
    title: "Timesheets",
    summary: "Review hours for connected families and families you added yourself.",
    steps: [
      "Assigned shifts from connected families and shifts you schedule for your own family contacts populate timesheets.",
      "Open Review Timesheet for a family, then select an individual shift to adjust the hours you actually worked.",
      "Submit timesheets to connected families for approval. For families you added yourself, the email action prepares an email with the timesheet; it does not change hours.",
    ],
  };
};

export function helpGuidesFor(audience: TimesheetsTutorialAudience): HelpGuide[] {
  if (audience !== "owner") return [timesheetGuide(audience)];
  return [
    timesheetGuide(audience),
    {
      id: "schedule-builder",
      title: "Schedule Builder",
      summary: "Prepare and publish caregiver schedules from a desktop.",
      steps: [
        "Open Activities on a desktop and choose Babysitter Schedule.",
        "Add or adjust draft shifts, then open Review to check the proposed changes.",
        "Confirm and publish the reviewed changes to update the family's calendar.",
      ],
    },
    {
      id: "recurring-activities",
      title: "Recurring Activities",
      summary: "Find and manage repeating events on the family calendar.",
      steps: [
        "Open Activities and choose Recurring Activities.",
        "Use Active, Ended or All, and search by event name, to find a repeating event.",
        "Choose Edit to change the event or its repeat pattern in the existing event editor.",
      ],
    },
  ];
}
