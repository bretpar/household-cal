export type TutorialAudience = "owner" | "editor" | "viewer" | "independent" | "connected" | "both";
export type TutorialDevice = "mobile" | "desktop";
export type TutorialIcon = "home" | "calendar" | "activities" | "settings" | "repeat" | "builder" | "caregivers" | "timesheets" | "edit" | "review" | "sync" | "templates" | "shield" | "send" | "family";
export type TutorialAction = "replay-tour" | "copy-website";
export type HelpGuideId = "getting-started" | "today-home" | "calendar" | "calendar-connections" | "recurring-activities" | "schedule-builder" | "caregiver-setup" | "timesheets" | "independent-timesheets" | "family-sharing";
export type HelpGuideGroup = "Getting Started" | "Activities & Childcare";
export type TutorialSlide = {
  heading: string;
  description: string;
  icon: TutorialIcon;
  /** Resolved per device/role from help-screenshots.ts; absent until supplied. */
  screenshot?: { src: string; alt: string; crop?: string };
  action?: TutorialAction;
};
export type HelpGuide = { id: HelpGuideId; title: string; summary: string; group: HelpGuideGroup; icon: TutorialIcon; slides: TutorialSlide[] };
export type HelpGuideOptions = { device?: TutorialDevice; timesheets?: boolean; calendarEditable?: boolean };
import { resolveHelpScreenshot } from "@/lib/help-screenshots";

const slide = (heading: string, description: string, icon: TutorialIcon, action?: TutorialAction): TutorialSlide => ({
  heading, description, icon, ...(action ? { action } : {}),
});

export function gettingStartedSlides(audience: TutorialAudience, timesheets = false): TutorialSlide[] {
  if (audience === "independent" || audience === "connected" || audience === "both") return [
    slide("Today", "See today’s shifts, your next three days and permitted family events at a glance.", "home"),
    slide("Calendar", audience === "connected" ? "Browse shared family schedules by Month, 3-Day or Day. Editing appears only where the family allows it." : "Manage your private shifts and view connected family schedules in one calendar.", "calendar"),
    slide("Timesheets", audience === "independent" ? "Review hours for each client family, then share completed Timesheets by email or PDF." : audience === "connected" && !timesheets ? "Timesheets appears when a connected family makes it available to you." : "Log actual hours, review each pay period and submit or share where available.", "timesheets"),
    slide("Settings", "Manage your account, families, calendar connections and Help & Guides.", "settings", "replay-tour"),
  ];
  const canEdit = audience === "owner" || audience === "editor";
  return [
    slide("Today", "See today’s family schedule and the next three days at a glance.", "home"),
    slide("Calendar", canEdit ? "Browse, add and edit family events by Month, 3-Day or Day." : "Browse permitted family schedules by date. Your household access is read-only.", "calendar"),
    slide(audience === "owner" && timesheets ? "Activities & Timesheets" : "Activities", audience === "owner" && timesheets ? "Find recurring activities, caregivers, the Schedule Builder and Timesheets." : canEdit ? "Find recurring activities and the scheduling tools available to your role." : "Find recurring family activities and Help & Guides.", "activities"),
    slide("Settings", audience === "owner" ? "Manage your account, family members, sharing, calendar connections and preferences." : "Manage your account and available household preferences. Tutorials are in Help & Guides.", "settings", "replay-tour"),
  ];
}

const isCaregiver = (a: TutorialAudience) => a === "independent" || a === "connected" || a === "both";

function gettingStartedGuide(audience: TutorialAudience, options: HelpGuideOptions): HelpGuide {
  return { id: "getting-started", title: "App Introduction", group: "Getting Started", icon: "home", summary: "A quick tour of Today, Calendar, Activities and Settings.", slides: gettingStartedSlides(audience, options.timesheets ?? (audience === "connected" || audience === "both")) };
}

function todayGuide(audience: TutorialAudience, options: HelpGuideOptions): HelpGuide {
  const caregiver = isCaregiver(audience);
  const logHours = (audience === "connected" || audience === "both") && options.timesheets !== false;
  return {
    id: "today-home", title: "Today & Quick Look", group: "Getting Started", icon: "home", summary: "Read your day, look ahead and open details.",
    slides: [
      slide("Your daily schedule", audience === "independent" ? "Today starts with the private shifts you manage for client families." : caregiver ? "Today starts with your assigned shifts and the family plans you can see." : "Today starts with your family’s schedule for the current day.", "home"),
      slide("Next three days", "Scroll down to preview the next three days without changing your calendar date.", "calendar"),
      slide("Badges, colors and filters", caregiver ? "Family colors and badges show whose shift or event it is. Use the family filter to focus on one family." : "Family-member badges and calendar colors show who each plan involves. Use the filters to focus on certain people.", "caregivers"),
      logHours
        ? slide("Finished Shifts and Log Hours", "After a shift ends it appears under Finished Shifts. Choose Log Hours to save that day’s actual hours; you can save each day without submitting the whole Timesheet.", "timesheets")
        : slide("Quick Look and dates", caregiver ? "Use Quick Look to jump to another date and see only the shifts and calendars you’re permitted to view." : "Use Quick Look to jump to another date and preview that day’s plans.", "calendar"),
      slide("Open event details", audience === "independent" ? "Tap a shift to review or edit it, or use Add shift to schedule a new one." : audience === "viewer" ? "Tap an event to see its details. Your access is read-only." : caregiver ? "Tap a shift or permitted event for details. Editing appears only where the family grants it." : "Tap an event for details, or use Add Event to create one.", "edit"),
    ],
  };
}

function calendarGuide(audience: TutorialAudience, options: HelpGuideOptions): HelpGuide {
  const viewer = audience === "viewer";
  const connected = audience === "connected";
  const caregiver = isCaregiver(audience);
  const editable = !viewer && (!(connected || audience === "both") || options.calendarEditable === true);
  const views = options.device === "mobile"
    ? "In portrait choose Month, 3-Day or Day. Turn your phone sideways for a rolling five-day timeline; turning it upright returns to your previous view. Use the arrows and Today to move between dates."
    : "Choose Month, Week or Day at the top, then use the arrows and Today to move between dates.";
  if (audience === "independent") return {
    id: "calendar", title: "Calendar", group: "Getting Started", icon: "calendar", summary: "Navigate your private childcare calendar and manage shifts.",
    slides: [
      slide("Navigate your calendar", views, "calendar"),
      slide("Shifts and client families", "Every shift appears in its family color. Use the family filter to show All Families or one client family at a time.", "caregivers"),
      slide("Add shift", "Choose Add shift, select the family, set the start and end times, add notes if useful, then choose Save shift.", "edit"),
      slide("Review, edit or delete", "Open a shift to change its family, hours, notes or weekly repeat, or choose Delete shift. For a repeating shift, choose this occurrence only or this and future shifts.", "review"),
      slide("Shifts and Timesheets", "Scheduled shift hours populate the family's timesheet for its pay period, where you can record actual hours.", "timesheets"),
    ],
  };
  const lastSlide = audience === "owner" || audience === "editor"
    ? slide("Babysitter Needed", "Check Babysitter Needed (above Notes) when an event still needs childcare. It shows an orange outline on the calendar. Uncheck it and save to clear it. It does not create a caregiver shift.", "caregivers")
    : caregiver
      ? slide("Your shifts", "Shifts assigned to you appear on the days they occur. Families decide which of their calendars you can see.", "timesheets")
      : slide("What you can see", "You see the family calendars shared with you. Owners and Editors manage events and childcare planning.", "shield");
  return {
    id: "calendar", title: "Calendar", group: "Getting Started", icon: "calendar", summary: "Navigate, filter and work with calendar events.",
    slides: [
      slide("Views and dates", views, "calendar"),
      slide("Colors, people and filters", caregiver ? "Use the family filter and calendar colors to focus on permitted events. Badges identify who a plan involves." : "Use calendar colors, family-member badges and filters to focus on the plans you need.", "caregivers"),
      slide(audience === "both" ? "Create shifts and events" : "Create events", audience === "both" ? "Use Add shift for your client families. Add event for a connected family appears only when its Owner grants editing permission." : editable ? (connected ? "Use Add event for a family that grants you editing permission." : "Use Add Event to choose a calendar, time, family members and category.") : "Creating events requires editing permission from the family Owner.", "edit"),
      slide("Edit and repeat", editable || audience === "both" ? "Open an event you can edit to change or delete it. For repeating events, choose this occurrence only or the series as offered." : "Open an event for details. Editing, deleting and repeat changes are unavailable with read-only access.", "repeat"),
      lastSlide,
    ],
  };
}

function connectionsGuide(audience: TutorialAudience): HelpGuide {
  const caregiver = isCaregiver(audience);
  const owner = audience === "owner";
  return {
    id: "calendar-connections", title: "Calendar Connections", group: "Getting Started", icon: "sync", summary: "Connect Google Calendar and keep it in sync.",
    slides: [
      slide("Find connection settings", caregiver ? "Open Settings and find Google Calendar." : "Open Settings and find Calendar Connections.", "settings"),
      slide("Connect Google Calendar", caregiver ? "Choose Connect Google Calendar and sign in with your Google account to send your shifts to your own Google Calendar." : owner ? "Choose Connect Google Calendar and sign in with your Google account. Google Calendar is the supported external calendar." : "Your household Owner connects Google Calendar. You can view the calendars it brings in.", "sync"),
      slide("Select calendars", caregiver ? "Choose the Google calendar that receives your shifts." : owner ? "Pick which Google calendars to bring into the family calendar." : "Calendars the Owner adds appear in your calendar list with their own colors.", "calendar"),
      slide("Visibility and editing", caregiver ? "Your Google copy is for your own reference; family calendars still follow the family’s permissions." : "Show or hide calendars in My Calendars. Editing follows each calendar’s available permissions and your household role.", "shield"),
      slide("Sync status and Sync now", "The sync indicator shows when calendars last updated. Choose Sync now to refresh immediately if something looks out of date.", "review"),
    ],
  };
}

function recurringGuide(audience: TutorialAudience): HelpGuide {
  const viewer = audience === "viewer";
  return {
    id: "recurring-activities", title: "Recurring Activities", group: "Getting Started", icon: "repeat", summary: viewer ? "Find and review repeating family activities." : "Create and manage activities that repeat.",
    slides: [
      slide("Repeating activities", viewer ? "Repeating activities like lessons or practices are created by Owners and Editors." : "In Add Event, set Repeat to create a weekly, monthly or custom repeating activity.", "repeat"),
      slide("Find your activities", "Open Activities → Recurring to see every repeating series with its days, times and people.", "activities"),
      slide("Occurrence or series", viewer ? "Open a series for details. Your access is read-only." : "When editing, choose This event to change one date, or the series to change every future occurrence.", "edit"),
    ],
  };
}

const desktopScheduleGuide: HelpGuide = {
  id: "schedule-builder", title: "Childcare Schedule Builder", group: "Activities & Childcare", icon: "builder", summary: "Build, review and publish monthly childcare schedules.",
  slides: [
    slide("Open a monthly draft", "Open Activities → Schedule Builder and pick a month. Drafts stay private until you publish.", "builder"),
    slide("Build from templates", "Start from a weekly or monthly template, including named seasonal schedules. Only Owners can save, update or delete templates.", "templates"),
    slide("Assign caregivers and hours", "Set caregivers and hours for each weekday. The default caregiver fills new shifts automatically.", "caregivers"),
    slide("Edit, bulk change and review", "Edit single shifts or preview bulk changes. Use Undo/Redo and resolve any conflicts before publishing.", "review"),
    slide("Review and publish", "Review additions, updates and removals, then publish. Actual hours already recorded on Timesheets stay protected.", "shield"),
  ],
};

const mobileScheduleGuide: HelpGuide = {
  id: "schedule-builder", title: "Childcare Schedule Builder", group: "Activities & Childcare", icon: "builder", summary: "Plan childcare schedules on a computer.",
  slides: [
    slide("Find the Schedule Builder", "Open Activities and choose the Schedule Builder card.", "builder"),
    slide("Built for larger screens", "On a computer you can use templates, multiple caregivers, bulk changes and review before publishing.", "templates"),
    slide("Open it on a computer", "Sign in at www.ourfamilycalendar.com on your computer. Use Copy Website Address to keep it handy.", "sync", "copy-website"),
  ],
};

const caregiverSetupGuide: HelpGuide = {
  id: "caregiver-setup", title: "Caregivers", group: "Activities & Childcare", icon: "caregivers", summary: "Register helpers and set their Timesheet and access options.",
  slides: [
    slide("Register caregivers", "Add babysitters, nannies, grandparents and other helpers from Activities → Caregivers. No login is required.", "caregivers"),
    slide("Paid, Unpaid or Unclassified", "Choose a caregiver type. Paid caregivers start with Timesheets on and unpaid ones off; you can override either.", "timesheets"),
    slide("Optional invitations", "Invite a caregiver to sign in only if you want them to see shared calendars. You choose their calendar permissions.", "shield"),
    slide("Default caregiver", "Choose a default caregiver to fill new childcare shifts, or clear it at any time.", "settings"),
    slide("Assign childcare shifts", "Pick a registered caregiver on Babysitter calendar events or in the Schedule Builder.", "edit"),
  ],
};

const ownerTimesheetsGuide: HelpGuide = {
  id: "timesheets", title: "Timesheets", group: "Activities & Childcare", icon: "timesheets", summary: "Track, review and confirm caregiver hours.",
  slides: [
    slide("Enable Timesheets", "Turn on Timesheets for each caregiver you pay, including caregivers who don’t have an account.", "caregivers"),
    slide("Pay periods and preferences", "Set the pay period and notification preferences in Settings.", "settings"),
    slide("Schedule childcare", "Assign childcare shifts to Timesheet caregivers; their scheduled hours fill each period automatically.", "calendar"),
    slide("Review actual hours", "Open a Timesheet in Activities to compare scheduled and actual hours and request corrections. For caregivers without an account, you enter and confirm hours yourself.", "review"),
    slide("Confirm, pay and history", "Approve completed Timesheets and record payments. Approved and fully paid entries are protected; past periods stay available as history.", "shield"),
  ],
};

const connectedTimesheetsGuide: HelpGuide = {
  id: "timesheets", title: "Timesheets", group: "Activities & Childcare", icon: "timesheets", summary: "Log your hours and submit them to the family.",
  slides: [
    slide("Your assigned shifts", "Your Timesheet lists the shifts the family assigned to you for each pay period.", "calendar"),
    slide("Log actual hours", "After a shift, choose Log Hours to save its actual times. Each day saves on its own without submitting.", "edit"),
    slide("Scheduled vs actual", "Compare scheduled and actual hours for the whole pay period before you submit.", "review"),
    slide("Review and submit", "When the period is complete, review your hours and notes, then Submit for family review.", "send"),
    slide("Approval and payment", "Follow approval, correction and payment status. Submitted, approved or fully paid entries can’t be changed.", "shield"),
  ],
};

const independentTimesheetSlides = [
  slide("Register client families", "Add the families you work for in Settings, including families that don’t use the app.", "caregivers"),
  slide("Family pay schedules", "Set each family’s pay period so Timesheets group your shifts correctly.", "settings"),
  slide("Create private shifts", "Use Add shift on your calendar to schedule work for a client family.", "calendar"),
  slide("Log and review hours", "Open Review Timesheet to record actual hours without changing the scheduled shift.", "edit"),
  slide("Share completed Timesheets", "Share a finished Timesheet using the available email action or PDF-sharing options.", "send"),
];

function independentTimesheetsGuide(id: "timesheets" | "independent-timesheets" = "timesheets"): HelpGuide {
  return { id, title: id === "timesheets" ? "Timesheets" : "Private Client Timesheets", group: "Activities & Childcare", icon: "timesheets", summary: "Prepare and share hours for families you manage yourself.", slides: independentTimesheetSlides };
}

function familySharingGuide(audience: TutorialAudience): HelpGuide {
  const owner = audience === "owner";
  return {
    id: "family-sharing", title: "Family & Sharing", group: "Getting Started", icon: "family", summary: "Family members, invitations and permissions.",
    slides: [
      slide("Family members", "Family members are the people on your calendar, such as kids and parents. They don’t need a login.", "family"),
      slide("Invite household users", owner ? "Invite someone by email to sign in and share the calendar. Invited users are separate from calendar family members." : "Owners invite people to sign in. Invited users are separate from calendar family members.", "send"),
      slide("Owner, Editor and Viewer", "Owners manage everything. Editors add and edit events. Viewers can only look.", "shield"),
      slide("Names, colors and badges", owner ? "Set each member’s name, color and initial badge in Settings." : "Each member’s name, color and badge are set by the Owner and shown on events.", "caregivers"),
    ],
  };
}

function withScreenshots(guide: HelpGuide, audience: TutorialAudience, device: TutorialDevice): HelpGuide {
  return { ...guide, slides: guide.slides.map((item, index) => {
    const shot = resolveHelpScreenshot(guide.id, index + 1, device, audience);
    return shot ? { ...item, screenshot: shot } : item;
  }) };
}

export function helpGuidesFor(audience: TutorialAudience, options: HelpGuideOptions = {}): HelpGuide[] {
  const device = options.device ?? "desktop";
  const opts = { ...options, device };
  const guides = [gettingStartedGuide(audience, opts), todayGuide(audience, opts), calendarGuide(audience, opts)];
  if (audience === "owner" || audience === "editor" || audience === "viewer") {
    if (audience !== "viewer") guides.push(connectionsGuide(audience));
    guides.push(recurringGuide(audience));
    if (audience !== "viewer") guides.push(familySharingGuide(audience));
    if (audience !== "viewer") guides.push(device === "mobile" ? mobileScheduleGuide : desktopScheduleGuide);
    if (audience === "owner") guides.push(caregiverSetupGuide, ownerTimesheetsGuide);
  } else {
    guides.push(connectionsGuide(audience));
    if (audience === "independent") guides.push(independentTimesheetsGuide());
    else {
      guides.push(connectedTimesheetsGuide);
      if (audience === "both") guides.push(independentTimesheetsGuide("independent-timesheets"));
    }
  }
  return guides.map(guide => withScreenshots(guide, audience, device));
}
