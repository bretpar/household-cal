export type TutorialAudience = "owner" | "editor" | "viewer" | "independent" | "connected" | "both";
export type TutorialDevice = "mobile" | "desktop";
export type TutorialIcon = "home" | "calendar" | "activities" | "settings" | "repeat" | "builder" | "caregivers" | "timesheets" | "edit" | "review" | "sync" | "templates" | "shield" | "send";
export type TutorialAction = "replay-tour" | "copy-website";
export type HelpGuideId = "getting-started" | "today-home" | "calendar" | "recurring-activities" | "schedule-builder" | "caregiver-setup" | "timesheets" | "independent-timesheets";
export type TutorialSlide = {
  heading: string;
  description: string;
  icon: TutorialIcon;
  screenshot?: { src: string; alt: string };
  action?: TutorialAction;
};
export type HelpGuide = { id: HelpGuideId; title: string; summary: string; slides: TutorialSlide[] };
export type HelpGuideOptions = { device?: TutorialDevice; timesheets?: boolean; calendarEditable?: boolean };

const slide = (heading: string, description: string, icon: TutorialIcon, action?: TutorialAction): TutorialSlide => ({
  heading, description, icon, ...(action ? { action } : {}),
});

export function gettingStartedSlides(audience: TutorialAudience, timesheets = false): TutorialSlide[] {
  if (audience === "independent" || audience === "connected" || audience === "both") return [
    slide("Today", "See your daily overview, upcoming shifts and permitted family events.", "home"),
    slide("Calendar", audience === "connected" ? "View your shared family schedules. Editing appears only where the family allows it." : "Manage private shifts and view connected family schedules in one calendar.", "calendar"),
    slide("Timesheets", audience === "independent" ? "Review hours for each family and use the available email-sharing workflow." : audience === "connected" && !timesheets ? "Timesheets appears when a connected family makes it available to you." : "Open the applicable family timesheet to review hours, submit or share as available.", "timesheets"),
    slide("Settings", "Manage your account, families, contact details, calendar connections and available preferences.", "settings", "replay-tour"),
  ];
  const canEdit = audience === "owner" || audience === "editor";
  return [
    slide("Today", "See your daily overview and upcoming family events for the next three days.", "home"),
    slide("Calendar", canEdit ? "View and manage permitted family schedules by date." : "View permitted family schedules by date. Your household access is read-only.", "calendar"),
    slide(audience === "owner" && timesheets ? "Activities & Timesheets" : "Activities", audience === "owner" && timesheets ? "Find recurring activities, caregiver tools and timesheets." : canEdit ? "Find recurring activities and the scheduling tools available to your role." : "Find recurring activities and read-only Help & Guides.", "activities"),
    slide("Settings", audience === "owner" ? "Manage your account, household, calendar connections and available preferences." : "Manage your account and available household preferences. Tutorials are in Help & Guides.", "settings", "replay-tour"),
  ];
}

function gettingStartedGuide(audience: TutorialAudience, options: HelpGuideOptions): HelpGuide {
  return { id: "getting-started", title: "Getting Started", summary: "A four-step introduction to your main navigation.", slides: gettingStartedSlides(audience, options.timesheets ?? (audience === "connected" || audience === "both")) };
}

function todayGuide(audience: TutorialAudience): HelpGuide {
  const caregiver = audience === "independent" || audience === "connected" || audience === "both";
  return {
    id: "today-home", title: "Today & Home", summary: "Read your daily schedule and open event details.",
    slides: [
      slide("Your daily schedule", audience === "independent" ? "Today starts with your privately managed shifts for your client families." : caregiver ? "Today starts with your shifts and shared plans for the current day." : "Today starts with your family’s schedule for the current day.", "home"),
      slide("Upcoming days and events", "Scroll through the next three days to see what is coming up without changing your calendar date.", "calendar"),
      slide("People and colors", caregiver ? "Family colors, badges and caregiver assignments identify who each permitted event or shift belongs to." : "Family-member badges, event colors and caregiver assignments show who each plan involves.", "caregivers"),
      slide(audience === "independent" || audience === "both" ? "Open and add shifts" : audience === "viewer" ? "Open event details" : "Open and add events", audience === "independent" ? "Tap a privately managed shift to review it, or use Add shift to select the client family, date and hours, then save." : audience === "both" ? "Tap a private shift or permitted family event for details. Use Add shift for your client families; Add event is available for connected families only where the Owner grants editing permission." : audience === "viewer" ? "Tap a permitted event for details. Your family calendar access is read-only; creating, editing and deleting events are unavailable." : audience === "connected" ? "Tap a permitted family event for details. Add event, editing and deletion are available only where the family Owner grants permission." : "Tap an event for details, or use Add Event to create one where authorized.", "edit"),
    ],
  };
}

function calendarGuide(audience: TutorialAudience, options: HelpGuideOptions): HelpGuide {
  const viewer = audience === "viewer";
  const connected = audience === "connected";
  const caregiver = connected || audience === "independent" || audience === "both";
  const editable = !viewer && (!(connected || audience === "both") || options.calendarEditable === true);
  if (audience === "independent") return {
    id: "calendar", title: "Calendar", summary: "Navigate your private childcare calendar, add shifts and review hours.",
    slides: [
      slide("Navigate your calendar", "Open Calendar and choose Month, Week or Day, then use the previous and next arrows and Today to move through your own schedule.", "calendar"),
      slide("Shifts and client families", "Every shift you manage appears with its family color. Use the family filter to show All Families or one client family at a time.", "caregivers"),
      slide("Add shift", "Choose Add shift, select the family, set the start and end times, add notes if useful, then choose Save shift.", "edit"),
      slide("Review, edit or delete", "Open a shift you manage to change its family, hours, notes or weekly repeat, or choose Delete shift. For a repeating shift, pick whether the change applies to this occurrence only or this and future shifts.", "review"),
      slide("Shifts and Timesheets", "Scheduled shift hours populate the family's timesheet for its configured period. Review the period, adjust recorded actual hours when needed, then review and share.", "timesheets"),
    ],
  };
  return {
    id: "calendar", title: "Calendar", summary: "Navigate, filter and work with permitted calendar events.",
    slides: [
      slide("Views and dates", options.device === "mobile" ? "Choose the available Month, Week or 3 Day/Day controls, then use the arrows and Today to navigate." : "Choose Month, Week, 3-Day or Day where available, then use the arrows and Today to navigate.", "calendar"),
      slide("Colors, people and filters", caregiver ? "Use the family filter and calendar colors to focus on permitted events. Family-member badges identify shared plans." : "Use calendar colors, family-member badges and member filters to focus on the plans you need.", "caregivers"),
      slide("Create and categorize", caregiver ? audience === "both" ? "Use Add shift to create privately managed shifts for your client families. For connected family events, Add event and the available member and category fields require the Owner’s editing permission; creating household categories is unavailable." : editable ? "Use Add event for a family that grants editing permission, choosing from its available member and category fields. Creating household categories is unavailable." : "View permitted family events. Creating events and changing their members or categories require the family Owner’s editing permission." : editable ? "Use Add Event to assign family members and select a category. Authorized family editors can also create a category from the selector." : "Authorized family editors create events, assign people and choose categories. Your current access does not include those controls.", "edit"),
      slide("Event details and recurrence", audience === "both" ? "Open a privately managed shift to edit or delete it using the available repeat options. Connected family events are read-only unless the Owner grants editing permission; use only the occurrence or recurrence scope offered for an authorized event." : editable ? "Open a permitted event to edit or delete it. When it repeats, choose only the occurrence or series scope the editor offers." : "Open a permitted event for details. Editing, deletion and recurrence changes are unavailable with read-only access.", "repeat"),
      slide("External calendars", audience === "both" ? "Manage your supported Google Calendar connection in Settings; connected families control their own connections." : connected || viewer ? "Your family manages supported external calendar connections and decides which calendars you can view." : audience === "editor" ? "Manage supported external calendars available to your role. Household Owners control Google Calendar connections." : "Connect and manage supported Google calendars from Settings using the existing calendar controls.", "sync"),
    ],
  };
}

function recurringGuide(audience: TutorialAudience): HelpGuide {
  const viewer = audience === "viewer";
  return {
    id: "recurring-activities", title: "Recurring Activities", summary: viewer ? "Find and review repeating family activities." : "Create and manage regularly repeating family activities.",
    slides: [
      slide("Repeating activities", viewer ? "Find regularly repeating family activities under Activities." : "Create regularly repeating activities from the event editor, then find their series under Activities.", "repeat"),
      slide("Dates, times and people", viewer ? "Open an activity to review its dates, times, recurrence and assigned family members." : "Customize dates, times, recurrence and assigned family members using the available event fields.", "edit"),
      slide("Manage occurrences", viewer ? "Open a series for details. Editing and recurrence controls appear only when your household role allows them." : "Open a series from Recurring Activities to manage an individual occurrence or repeating schedule with the supported editor options.", "calendar"),
    ],
  };
}

const desktopScheduleGuide: HelpGuide = {
  id: "schedule-builder", title: "Babysitter Schedule Builder", summary: "Build, review and publish monthly childcare drafts on desktop.",
  slides: [
    slide("Plan a monthly draft", "Use existing shifts and a private monthly draft to plan childcare before changing the family calendar.", "builder"),
    slide("Reusable templates", "Build weekly or monthly templates with mixed caregivers, per-weekday hours and named seasonal schedules. Only Owners can save, update or delete templates.", "templates"),
    slide("Edit shifts", "Assign paid or unpaid caregivers, edit individual shifts, or preview bulk caregiver replacements, hour changes, renames and removals.", "caregivers"),
    slide("Review the draft", "Use Undo/Redo, duplicate prevention and conflict resolution. Draft changes never affect published schedules until you publish them.", "review"),
    slide("Publish reviewed changes", "Review additions, updates and removals before publishing. Calendar updates and applicable scheduled Timesheet hours follow existing protections for actual hours.", "shield"),
  ],
};

const mobileScheduleGuide: HelpGuide = {
  id: "schedule-builder", title: "Schedule Builder — Desktop", summary: "Discover the desktop childcare scheduling tools from your phone.",
  slides: [
    slide("Find the builder", "Open Activities & Timesheets and choose the Babysitter Schedule card to learn about the Schedule Builder.", "builder"),
    slide("Plan on a larger screen", "The desktop builder supports reusable templates, multiple caregivers and previewed bulk scheduling.", "templates"),
    slide("Available on desktop", "Sign in on your computer at www.ourfamilycalendar.com. Use Copy Website Address to keep the address handy.", "sync", "copy-website"),
  ],
};

const caregiverSetupGuide: HelpGuide = {
  id: "caregiver-setup", title: "Caregiver Setup", summary: "Register helpers and control their schedule and Timesheet settings.",
  slides: [
    slide("Register caregivers", "Add babysitters, nannies, grandparents, relatives, friends and other helpers from Activities → Caregivers.", "caregivers"),
    slide("Paid or unpaid", "Choose Paid Caregiver or Unpaid Caregiver. New paid caregivers default Timesheets on and unpaid caregivers default off; Owners can override either setting.", "timesheets"),
    slide("Invitations and access", "Invitations are optional. Caregivers can be assigned without an OFC login, and Owners control any connected calendar editing permission.", "shield"),
    slide("Assign their work", "Select registered caregivers in childcare events or Schedule Builder shifts without changing their household role.", "edit"),
  ],
};

const ownerTimesheetsGuide: HelpGuide = {
  id: "timesheets", title: "Owner Timesheets", summary: "Configure, review and confirm caregiver hours.",
  slides: [
    slide("Why use Timesheets", "Timesheets compare scheduled childcare with confirmed actual hours so you can review each caregiver’s pay period.", "timesheets"),
    slide("Enable and configure", "Enable Timesheets for applicable caregivers and configure the household’s available pay periods and notification preferences in Settings.", "settings"),
    slide("Schedule childcare", "Assign childcare shifts to Timesheet-enabled caregivers so their scheduled hours populate the appropriate period.", "calendar"),
    slide("Review actual hours", "Open a timesheet in Activities to compare scheduled and actual hours, review adjustments and request corrections when needed.", "review"),
    slide("Confirm and manage records", "Approve completed timesheets and use the available open and historical records. For caregivers without accounts, Owners manage their time cards directly without submission emails.", "shield"),
  ],
};

const connectedTimesheetsGuide: HelpGuide = {
  id: "timesheets", title: "Connected Babysitter Timesheets", summary: "Review and submit hours to a connected family.",
  slides: [
    slide("Your assigned schedule", "View your assigned shifts and the family calendars shared with you.", "calendar"),
    slide("Open a timesheet", "Open Timesheets and select the applicable family and pay period.", "timesheets"),
    slide("Confirm actual hours", "Confirm or adjust the actual hours for each shift. These changes do not automatically change scheduled calendar shifts.", "edit"),
    slide("Review before submitting", "Review completed hours, notes and any payment details before submitting the timesheet.", "review"),
    slide("Submit and follow status", "Submit for family review, then follow the available approval or correction status and update a returned timesheet when requested.", "send"),
  ],
};

const independentTimesheetSlides = [
  slide("Organize your families", "Add childcare clients or families in Settings, including families that do not use OFC.", "caregivers"),
  slide("Create private shifts", "Create privately managed shifts for the selected family on your work calendar.", "calendar"),
  slide("Review the period", "Open Review Timesheet for the selected family and configured period.", "timesheets"),
  slide("Adjust recorded hours", "Select a shift to adjust recorded actual hours when needed without changing the scheduled shift.", "edit"),
  slide("Review and share", "Review the completed timesheet and use the available email action or PDF-sharing options.", "send"),
];

function independentTimesheetsGuide(id: "timesheets" | "independent-timesheets" = "timesheets"): HelpGuide {
  return { id, title: "Independent Babysitter Timesheets", summary: "Prepare and share hours for families you manage yourself.", slides: independentTimesheetSlides };
}

export function helpGuidesFor(audience: TutorialAudience, options: HelpGuideOptions = {}): HelpGuide[] {
  const device = options.device ?? "desktop";
  const guides = [gettingStartedGuide(audience, options), todayGuide(audience), calendarGuide(audience, { ...options, device })];
  if (audience === "owner" || audience === "editor" || audience === "viewer") {
    guides.push(recurringGuide(audience));
    if (audience !== "viewer") guides.push(device === "mobile" ? mobileScheduleGuide : desktopScheduleGuide);
    if (audience === "owner") guides.push(caregiverSetupGuide, ownerTimesheetsGuide);
    return guides;
  }
  if (audience === "independent") guides.push(independentTimesheetsGuide());
  else {
    guides.push(connectedTimesheetsGuide);
    if (audience === "both") guides.push(independentTimesheetsGuide("independent-timesheets"));
  }
  return guides;
}
