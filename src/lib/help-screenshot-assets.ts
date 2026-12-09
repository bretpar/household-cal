// Supplied original WebPs: one CDN pointer per unique image.
import type { HelpScreenshot } from "./help-screenshots";
import image0 from "@/assets/help/calendar-1-desktop-day.webp.asset.json";
import image1 from "@/assets/help/calendar-1-desktop.connected.webp.asset.json";
import image2 from "@/assets/help/calendar-1-desktop.independent.webp.asset.json";
import image3 from "@/assets/help/calendar-1-desktop.webp.asset.json";
import image4 from "@/assets/help/calendar-1-mobile-day.webp.asset.json";
import image5 from "@/assets/help/calendar-1-mobile-landscape.webp.asset.json";
import image6 from "@/assets/help/calendar-1-mobile-three-day.webp.asset.json";
import image7 from "@/assets/help/calendar-1-mobile.connected.webp.asset.json";
import image8 from "@/assets/help/calendar-1-mobile.independent.webp.asset.json";
import image9 from "@/assets/help/calendar-1-mobile.viewer.webp.asset.json";
import image10 from "@/assets/help/calendar-1-mobile.webp.asset.json";
import image11 from "@/assets/help/calendar-3-desktop.independent.webp.asset.json";
import image12 from "@/assets/help/calendar-3-desktop.webp.asset.json";
import image13 from "@/assets/help/calendar-3-mobile.independent.webp.asset.json";
import image14 from "@/assets/help/calendar-3-mobile.webp.asset.json";
import image15 from "@/assets/help/calendar-4-desktop.connected.webp.asset.json";
import image16 from "@/assets/help/calendar-4-desktop.independent.webp.asset.json";
import image17 from "@/assets/help/calendar-4-desktop.webp.asset.json";
import image18 from "@/assets/help/calendar-4-mobile.connected.webp.asset.json";
import image19 from "@/assets/help/calendar-4-mobile.independent.webp.asset.json";
import image20 from "@/assets/help/calendar-4-mobile.viewer.webp.asset.json";
import image21 from "@/assets/help/calendar-4-mobile.webp.asset.json";
import image22 from "@/assets/help/calendar-5-desktop.webp.asset.json";
import image23 from "@/assets/help/calendar-5-mobile-checkbox.webp.asset.json";
import image24 from "@/assets/help/calendar-5-mobile.webp.asset.json";
import image25 from "@/assets/help/calendar-connections-2-desktop.connected.webp.asset.json";
import image26 from "@/assets/help/calendar-connections-2-desktop.independent.webp.asset.json";
import image27 from "@/assets/help/calendar-connections-2-desktop.owner.webp.asset.json";
import image28 from "@/assets/help/calendar-connections-2-mobile.connected.webp.asset.json";
import image29 from "@/assets/help/calendar-connections-2-mobile.independent.webp.asset.json";
import image30 from "@/assets/help/calendar-connections-2-mobile.owner.webp.asset.json";
import image31 from "@/assets/help/calendar-connections-3-desktop.owner.webp.asset.json";
import image32 from "@/assets/help/calendar-connections-3-mobile.owner.webp.asset.json";
import image33 from "@/assets/help/calendar-connections-4-desktop.owner.webp.asset.json";
import image34 from "@/assets/help/calendar-connections-4-mobile.owner.webp.asset.json";
import image35 from "@/assets/help/caregiver-setup-1-desktop.webp.asset.json";
import image36 from "@/assets/help/caregiver-setup-1-mobile.webp.asset.json";
import image37 from "@/assets/help/caregiver-setup-2-desktop.webp.asset.json";
import image38 from "@/assets/help/caregiver-setup-2-mobile-classification.webp.asset.json";
import image39 from "@/assets/help/caregiver-setup-2-mobile.webp.asset.json";
import image40 from "@/assets/help/caregiver-setup-4-mobile.webp.asset.json";
import image41 from "@/assets/help/caregiver-setup-5-desktop.webp.asset.json";
import image42 from "@/assets/help/caregiver-setup-5-mobile.webp.asset.json";
import image43 from "@/assets/help/family-sharing-1-desktop.owner.webp.asset.json";
import image44 from "@/assets/help/family-sharing-1-mobile.owner.webp.asset.json";
import image45 from "@/assets/help/family-sharing-3-desktop.owner.webp.asset.json";
import image46 from "@/assets/help/family-sharing-3-mobile.editor.webp.asset.json";
import image47 from "@/assets/help/family-sharing-3-mobile.owner.webp.asset.json";
import image48 from "@/assets/help/getting-started-1-mobile-owner-guide.webp.asset.json";
import image49 from "@/assets/help/getting-started-3-desktop.editor.webp.asset.json";
import image50 from "@/assets/help/getting-started-3-desktop.owner.webp.asset.json";
import image51 from "@/assets/help/getting-started-3-mobile.editor.webp.asset.json";
import image52 from "@/assets/help/getting-started-3-mobile.owner.webp.asset.json";
import image53 from "@/assets/help/getting-started-3-mobile.viewer.webp.asset.json";
import image54 from "@/assets/help/getting-started-4-desktop.owner.webp.asset.json";
import image55 from "@/assets/help/getting-started-4-mobile.connected.webp.asset.json";
import image56 from "@/assets/help/getting-started-4-mobile.editor.webp.asset.json";
import image57 from "@/assets/help/getting-started-4-mobile.owner.webp.asset.json";
import image58 from "@/assets/help/recurring-activities-1-desktop.webp.asset.json";
import image59 from "@/assets/help/recurring-activities-1-mobile.webp.asset.json";
import image60 from "@/assets/help/recurring-activities-2-desktop.webp.asset.json";
import image61 from "@/assets/help/recurring-activities-2-mobile.viewer.webp.asset.json";
import image62 from "@/assets/help/recurring-activities-2-mobile.webp.asset.json";
import image63 from "@/assets/help/recurring-activities-3-desktop.webp.asset.json";
import image64 from "@/assets/help/recurring-activities-3-mobile.webp.asset.json";
import image65 from "@/assets/help/schedule-builder-1-desktop.webp.asset.json";
import image66 from "@/assets/help/schedule-builder-2-desktop-owner-monthly.webp.asset.json";
import image67 from "@/assets/help/schedule-builder-2-desktop.editor.webp.asset.json";
import image68 from "@/assets/help/schedule-builder-2-desktop.owner.webp.asset.json";
import image69 from "@/assets/help/schedule-builder-3-mobile.webp.asset.json";
import image70 from "@/assets/help/schedule-builder-4-desktop.webp.asset.json";
import image71 from "@/assets/help/schedule-builder-5-desktop.owner.webp.asset.json";
import image72 from "@/assets/help/timesheets-1-mobile.independent.webp.asset.json";
import image73 from "@/assets/help/timesheets-2-desktop.connected.webp.asset.json";
import image74 from "@/assets/help/timesheets-2-desktop.independent.webp.asset.json";
import image75 from "@/assets/help/timesheets-2-desktop.owner.webp.asset.json";
import image76 from "@/assets/help/timesheets-2-mobile.connected.webp.asset.json";
import image77 from "@/assets/help/timesheets-2-mobile.independent.webp.asset.json";
import image78 from "@/assets/help/timesheets-2-mobile.owner.webp.asset.json";
import image79 from "@/assets/help/timesheets-3-desktop.connected.webp.asset.json";
import image80 from "@/assets/help/timesheets-3-desktop.owner.webp.asset.json";
import image81 from "@/assets/help/timesheets-3-mobile.connected.webp.asset.json";
import image82 from "@/assets/help/timesheets-4-desktop-owner-adjustments.webp.asset.json";
import image83 from "@/assets/help/timesheets-4-desktop.connected.webp.asset.json";
import image84 from "@/assets/help/timesheets-4-desktop.independent.webp.asset.json";
import image85 from "@/assets/help/timesheets-4-desktop.owner.webp.asset.json";
import image86 from "@/assets/help/timesheets-4-mobile.connected.webp.asset.json";
import image87 from "@/assets/help/timesheets-4-mobile.independent-log-hours.webp.asset.json";
import image88 from "@/assets/help/timesheets-4-mobile.independent.webp.asset.json";
import image89 from "@/assets/help/timesheets-4-mobile.owner.webp.asset.json";
import image90 from "@/assets/help/timesheets-5-desktop.connected.webp.asset.json";
import image91 from "@/assets/help/timesheets-5-desktop.independent.webp.asset.json";
import image92 from "@/assets/help/timesheets-5-desktop.owner.webp.asset.json";
import image93 from "@/assets/help/timesheets-5-mobile.connected.webp.asset.json";
import image94 from "@/assets/help/timesheets-5-mobile.independent.webp.asset.json";
import image95 from "@/assets/help/timesheets-5-mobile.owner.webp.asset.json";
import image96 from "@/assets/help/today-home-1-desktop.connected.webp.asset.json";
import image97 from "@/assets/help/today-home-1-desktop.independent.webp.asset.json";
import image98 from "@/assets/help/today-home-1-desktop.owner.webp.asset.json";
import image99 from "@/assets/help/today-home-1-mobile.connected.webp.asset.json";
import image100 from "@/assets/help/today-home-1-mobile.independent.webp.asset.json";
import image101 from "@/assets/help/today-home-1-mobile.owner.webp.asset.json";
import image102 from "@/assets/help/today-home-1-mobile.viewer.webp.asset.json";
import image103 from "@/assets/help/today-home-2-desktop.connected.webp.asset.json";
import image104 from "@/assets/help/today-home-2-desktop.owner.webp.asset.json";
import image105 from "@/assets/help/today-home-2-mobile.connected.webp.asset.json";
import image106 from "@/assets/help/today-home-2-mobile.owner.webp.asset.json";
import image107 from "@/assets/help/today-home-4-desktop.connected-quick-look.webp.asset.json";
import image108 from "@/assets/help/today-home-4-desktop.connected.webp.asset.json";
import image109 from "@/assets/help/today-home-4-desktop.independent.webp.asset.json";
import image110 from "@/assets/help/today-home-4-desktop.owner.webp.asset.json";
import image111 from "@/assets/help/today-home-4-mobile.connected-quick-look.webp.asset.json";
import image112 from "@/assets/help/today-home-4-mobile.connected.webp.asset.json";
import image113 from "@/assets/help/today-home-4-mobile.independent.webp.asset.json";
import image114 from "@/assets/help/today-home-4-mobile.owner.webp.asset.json";
import image115 from "@/assets/help/today-home-4-mobile.viewer.webp.asset.json";
import image116 from "@/assets/help/today-home-5-desktop.owner.webp.asset.json";
import image117 from "@/assets/help/today-home-5-mobile.owner.webp.asset.json";
export const helpScreenshotAssets: Record<string, HelpScreenshot> = {
  "assets/calendar-1-desktop-day.webp": { src: image0.url, alt: "December 8 Day timeline with overlapping school, work and childcare events.", width: 1440, height: 900 },
  "assets/calendar-1-desktop.connected.webp": { src: image1.url, alt: "Sophie’s desktop work calendar shows the permitted Mitchell Family events and assigned shifts.", width: 1440, height: 900 },
  "assets/calendar-1-desktop.independent.webp": { src: image2.url, alt: "Nina’s desktop work calendar shows private Alvarez, Chen and Brooks shifts.", width: 1440, height: 900 },
  "assets/calendar-1-desktop.webp": { src: image3.url, alt: "Mitchell Family December Month calendar with color-coded events and Month, Week and Day controls.", width: 1440, height: 900 },
  "assets/calendar-1-mobile-day.webp": { src: image4.url, alt: "December 8 Day view on a phone showing the Mitchell Family’s hourly agenda.", width: 390, height: 844 },
  "assets/calendar-1-mobile-landscape.webp": { src: image5.url, alt: "Landscape phone calendar showing five consecutive days of the Mitchell Family’s schedule.", width: 844, height: 390 },
  "assets/calendar-1-mobile-three-day.webp": { src: image6.url, alt: "Portrait 3 Day timeline showing Tuesday through Thursday on the Mitchell Family calendar.", width: 390, height: 844 },
  "assets/calendar-1-mobile.connected.webp": { src: image7.url, alt: "Sophie’s work calendar shows the Mitchell Family schedule available to her.", width: 390, height: 844 },
  "assets/calendar-1-mobile.independent.webp": { src: image8.url, alt: "Nina’s private client calendar in December, showing client shifts in their family colors.", width: 390, height: 844 },
  "assets/calendar-1-mobile.viewer.webp": { src: image9.url, alt: "The read-only December calendar shows color-coded events, Filters, and Month, 3 Day and Day.", width: 390, height: 844 },
  "assets/calendar-1-mobile.webp": { src: image10.url, alt: "December 2026 Month view on a phone, with Month, 3 Day and Day choices.", width: 390, height: 844 },
  "assets/calendar-3-desktop.independent.webp": { src: image11.url, alt: "Desktop New work shift form with the client family, start, end and recurrence controls.", width: 1440, height: 900 },
  "assets/calendar-3-desktop.webp": { src: image12.url, alt: "Add Event form with calendar, title, time, category, participants and recurrence fields.", width: 560, height: 884 },
  "assets/calendar-3-mobile.independent.webp": { src: image13.url, alt: "Add shift form for selecting a client family, setting dates and times, and adding shift notes.", width: 390, height: 844 },
  "assets/calendar-3-mobile.webp": { src: image14.url, alt: "Phone Add Event editor with title, calendar, time, and Save controls.", width: 390, height: 844 },
  "assets/calendar-4-desktop.connected.webp": { src: image15.url, alt: "Sophie taps a read-only family event. The notice identifies the Mitchell Family as its manager.", width: 1440, height: 900 },
  "assets/calendar-4-desktop.independent.webp": { src: image16.url, alt: "Desktop Edit work shift for the Alvarez Family with scheduled times, repeat settings and notes.", width: 1440, height: 900 },
  "assets/calendar-4-desktop.webp": { src: image17.url, alt: "Edit event for Henry’s recurring soccer practice with event fields and Save changes.", width: 1440, height: 900 },
  "assets/calendar-4-mobile.connected.webp": { src: image18.url, alt: "Sophie taps a read-only family event. The notice identifies the Mitchell Family as its manager.", width: 390, height: 844 },
  "assets/calendar-4-mobile.independent.webp": { src: image19.url, alt: "Nina’s Edit work shift form shows client, hours, repeat options, notes, and Delete shift.", width: 390, height: 844 },
  "assets/calendar-4-mobile.viewer.webp": { src: image20.url, alt: "Viewer event details for Henry’s soccer practice show time, location and member without edit controls.", width: 390, height: 844 },
  "assets/calendar-4-mobile.webp": { src: image21.url, alt: "Phone Edit event form for Henry’s soccer practice, with date and time fields and Save changes.", width: 390, height: 844 },
  "assets/calendar-5-desktop.webp": { src: image22.url, alt: "Winter concert committee event details with the Babysitter Needed warning.", width: 1440, height: 900 },
  "assets/calendar-5-mobile-checkbox.webp": { src: image23.url, alt: "Edit event showing the Winter concert committee’s checked Babysitter Needed box above Notes.", width: 390, height: 844 },
  "assets/calendar-5-mobile.webp": { src: image24.url, alt: "Winter concert committee details with the Babysitter Needed warning and no caregiver shift assignment.", width: 390, height: 844 },
  "assets/calendar-connections-2-desktop.connected.webp": { src: image25.url, alt: "Sophie’s desktop caregiver Google Calendar settings show Not connected and Connect Google.", width: 1440, height: 900 },
  "assets/calendar-connections-2-desktop.independent.webp": { src: image26.url, alt: "Nina’s desktop caregiver Google Calendar settings show Not connected and Connect Google.", width: 1440, height: 900 },
  "assets/calendar-connections-2-desktop.owner.webp": { src: image27.url, alt: "Disconnected Owner Google account settings with Connect Google account.", width: 1440, height: 900 },
  "assets/calendar-connections-2-mobile.connected.webp": { src: image28.url, alt: "Caregiver Google Calendar settings shows Not connected and the Connect Google button.", width: 390, height: 844 },
  "assets/calendar-connections-2-mobile.independent.webp": { src: image29.url, alt: "Nina’s Google Calendar settings shows the disconnected state and Connect Google for personal work-shift delivery.", width: 390, height: 844 },
  "assets/calendar-connections-2-mobile.owner.webp": { src: image30.url, alt: "Disconnected Owner Google account settings with Connect Google account.", width: 390, height: 844 },
  "assets/calendar-connections-3-desktop.owner.webp": { src: image31.url, alt: "The Owner Add calendar menu offers OFC calendar creation, existing or new Google calendars, file import, and Apple subscription.", width: 1440, height: 900 },
  "assets/calendar-connections-3-mobile.owner.webp": { src: image32.url, alt: "Owner Add calendar menu showing OFC, existing or new Google calendar, calendar file import and Apple subscription.", width: 390, height: 844 },
  "assets/calendar-connections-4-desktop.owner.webp": { src: image33.url, alt: "My Calendars lists local Mitchell calendars and visibility options.", width: 1440, height: 900 },
  "assets/calendar-connections-4-mobile.owner.webp": { src: image34.url, alt: "My Calendars lists local Mitchell calendars and visibility options.", width: 390, height: 844 },
  "assets/caregiver-setup-1-desktop.webp": { src: image35.url, alt: "Caregivers lists Paid and Unpaid caregivers. Under Childcare scheduling, Sophie Bennett is selected as Default babysitter.", width: 1440, height: 900 },
  "assets/caregiver-setup-1-mobile.webp": { src: image36.url, alt: "Caregiver management grouped into Paid and Unpaid, with Sophie, Rachel, Grandma Susan and Add caregiver.", width: 390, height: 844 },
  "assets/caregiver-setup-2-desktop.webp": { src: image37.url, alt: "Manage Sophie Bennett displays Paid Caregiver, Default babysitter, Viewer calendar access and Timesheets controls.", width: 1440, height: 900 },
  "assets/caregiver-setup-2-mobile-classification.webp": { src: image38.url, alt: "The caregiver type picker offers Paid Caregiver and Unpaid Caregiver.", width: 390, height: 844 },
  "assets/caregiver-setup-2-mobile.webp": { src: image39.url, alt: "Manage Sophie Bennett, showing caregiver classification, Timesheets, and calendar access controls.", width: 390, height: 844 },
  "assets/caregiver-setup-4-mobile.webp": { src: image40.url, alt: "Childcare scheduling settings show the Babysitter calendar and Sophie Bennett as Default babysitter.", width: 390, height: 844 },
  "assets/caregiver-setup-5-desktop.webp": { src: image41.url, alt: "The Add an event form has the Babysitter calendar selected and shows the Assigned babysitter selector.", width: 1440, height: 900 },
  "assets/caregiver-setup-5-mobile.webp": { src: image42.url, alt: "The phone Add an event form has Babysitter selected and shows the Assigned babysitter selector.", width: 390, height: 844 },
  "assets/family-sharing-1-desktop.owner.webp": { src: image43.url, alt: "Desktop Household settings lists the Mitchell Family’s members with initials and profile edit controls.", width: 1440, height: 900 },
  "assets/family-sharing-1-mobile.owner.webp": { src: image44.url, alt: "Owner Household pane shows the Mitchell family members, initial badges and profile controls.", width: 390, height: 844 },
  "assets/family-sharing-3-desktop.owner.webp": { src: image45.url, alt: "Owner desktop Household access lists James as Owner and Emily as Editor, with role controls and Invite user.", width: 1440, height: 900 },
  "assets/family-sharing-3-mobile.editor.webp": { src: image46.url, alt: "Editor Household panel showing member information and household access without Owner invitation controls.", width: 390, height: 844 },
  "assets/family-sharing-3-mobile.owner.webp": { src: image47.url, alt: "Owner Household access shows the Owner and Editor roles and the Invite user button.", width: 390, height: 844 },
  "assets/getting-started-1-mobile-owner-guide.webp": { src: image48.url, alt: "Replayed App Introduction spotlighting Today and showing the introductory navigation step.", width: 390, height: 844 },
  "assets/getting-started-3-desktop.editor.webp": { src: image49.url, alt: "Emily’s Editor Activities shows Recurring Activities, Babysitter Schedule and Help & Guides.", width: 1440, height: 900 },
  "assets/getting-started-3-desktop.owner.webp": { src: image50.url, alt: "Owner Activities shows Timesheets and tiles for Recurring Activities, Babysitter Schedule, Caregivers and Help & Guides.", width: 1440, height: 900 },
  "assets/getting-started-3-mobile.editor.webp": { src: image51.url, alt: "Editor Activities on mobile shows Recurring Activities, Babysitter Schedule and Help & Guides.", width: 390, height: 844 },
  "assets/getting-started-3-mobile.owner.webp": { src: image52.url, alt: "Owner Activities on mobile, with Timesheets and the Recurring Activities, Babysitter Schedule, Caregivers and Help & Guides tiles.", width: 390, height: 844 },
  "assets/getting-started-3-mobile.viewer.webp": { src: image53.url, alt: "Viewer Activities shows Recurring Activities and Help & Guides.", width: 390, height: 844 },
  "assets/getting-started-4-desktop.owner.webp": { src: image54.url, alt: "Owner Family settings with Calendar, Household, Timesheets, and Help & Guides sections.", width: 1440, height: 900 },
  "assets/getting-started-4-mobile.connected.webp": { src: image55.url, alt: "Sophie’s Settings with her connected Mitchell Family, Help & Guides, and calendar settings.", width: 390, height: 844 },
  "assets/getting-started-4-mobile.editor.webp": { src: image56.url, alt: "Emily’s Family settings with available Editor sections and Help & Guides.", width: 390, height: 844 },
  "assets/getting-started-4-mobile.owner.webp": { src: image57.url, alt: "Owner Family tab with settings for Calendar, Notifications, Household, Timesheets, Help & Guides and Account.", width: 390, height: 844 },
  "assets/recurring-activities-1-desktop.webp": { src: image58.url, alt: "Add Event with Repeats enabled, weekly repeat days and Repeat settings.", width: 1440, height: 900 },
  "assets/recurring-activities-1-mobile.webp": { src: image59.url, alt: "Mobile Add Event with Repeats enabled, weekly days and Repeat settings.", width: 390, height: 844 },
  "assets/recurring-activities-2-desktop.webp": { src: image60.url, alt: "Desktop Recurring Activities lists the family’s repeating school, sports and childcare events with management controls.", width: 1440, height: 900 },
  "assets/recurring-activities-2-mobile.viewer.webp": { src: image61.url, alt: "Viewer Recurring Activities list shows the household’s repeating events with details only.", width: 390, height: 844 },
  "assets/recurring-activities-2-mobile.webp": { src: image62.url, alt: "Recurring Activities lists repeating Mitchell Family events by title, schedule, and family members.", width: 390, height: 844 },
  "assets/recurring-activities-3-desktop.webp": { src: image63.url, alt: "Scope choices to apply changes to this event only, this and future events, or the entire series.", width: 1440, height: 900 },
  "assets/recurring-activities-3-mobile.webp": { src: image64.url, alt: "The recurrence scope prompt offers this event, this and future events, or the entire series.", width: 390, height: 844 },
  "assets/schedule-builder-1-desktop.webp": { src: image65.url, alt: "December private childcare draft with existing shifts, proposals, date navigation, and draft tools.", width: 1440, height: 900 },
  "assets/schedule-builder-2-desktop-owner-monthly.webp": { src: image66.url, alt: "Owner Winter Break Coverage template with Save as new template, Update template, Delete template and date preview controls.", width: 1440, height: 900 },
  "assets/schedule-builder-2-desktop.editor.webp": { src: image67.url, alt: "Editor Winter Break Coverage template shows date preview with no save, update or delete template controls.", width: 1440, height: 900 },
  "assets/schedule-builder-2-desktop.owner.webp": { src: image68.url, alt: "School Week Coverage saved template, with its default caregiver, weekday hours, and Owner template controls.", width: 1440, height: 900 },
  "assets/schedule-builder-3-mobile.webp": { src: image69.url, alt: "Mobile Childcare Schedule Builder notice with Copy Website Address for continuing on a computer.", width: 390, height: 844 },
  "assets/schedule-builder-4-desktop.webp": { src: image70.url, alt: "Edit Shift in the December private draft for Early dismissal care.", width: 560, height: 470 },
  "assets/schedule-builder-5-desktop.owner.webp": { src: image71.url, alt: "December Review Schedule shows one modification, five additions, and a disabled Publish Schedule button.", width: 1440, height: 900 },
  "assets/timesheets-1-mobile.independent.webp": { src: image72.url, alt: "Nina’s My Families settings lists the Alvarez, Chen and Brooks client families.", width: 390, height: 844 },
  "assets/timesheets-2-desktop.connected.webp": { src: image73.url, alt: "Desktop Log Hours shows scheduled and actual times and the Save changes control after an unsaved edit.", width: 1440, height: 900 },
  "assets/timesheets-2-desktop.independent.webp": { src: image74.url, alt: "Alvarez Family contact settings show the weekly schedule and start date.", width: 1440, height: 900 },
  "assets/timesheets-2-desktop.owner.webp": { src: image75.url, alt: "Owner Timesheet schedule and disabled email notification settings for the Mitchell Family.", width: 1440, height: 900 },
  "assets/timesheets-2-mobile.connected.webp": { src: image76.url, alt: "Sophie’s Edit hours form for the completed December 8 shift, showing scheduled hours, actual time fields, an edited note and Save changes.", width: 390, height: 844 },
  "assets/timesheets-2-mobile.independent.webp": { src: image77.url, alt: "Edit family contact for the Alvarez Family with weekly Timesheet schedule and current and next pay periods.", width: 390, height: 844 },
  "assets/timesheets-2-mobile.owner.webp": { src: image78.url, alt: "Owner Timesheet schedule and disabled email notification settings for the Mitchell Family.", width: 390, height: 844 },
  "assets/timesheets-3-desktop.connected.webp": { src: image79.url, alt: "Sophie’s desktop Timesheets shows the Mitchell Family pay period and scheduled and timesheet hours.", width: 1440, height: 900 },
  "assets/timesheets-3-desktop.owner.webp": { src: image80.url, alt: "Owner’s Timesheets dashboard with a submitted Sophie Bennett pay period and owner-managed time cards.", width: 1440, height: 900 },
  "assets/timesheets-3-mobile.connected.webp": { src: image81.url, alt: "Sophie’s Mitchell Family timesheet summary compares scheduled and timesheet hours for the current pay period.", width: 390, height: 844 },
  "assets/timesheets-4-desktop-owner-adjustments.webp": { src: image82.url, alt: "Owner editing mode for Sophie’s submitted timesheet with per-shift adjustment controls.", width: 1440, height: 900 },
  "assets/timesheets-4-desktop.connected.webp": { src: image83.url, alt: "Desktop review of Sophie’s current pay period with the Review & submit timesheet control.", width: 1440, height: 900 },
  "assets/timesheets-4-desktop.independent.webp": { src: image84.url, alt: "Nina’s Alvarez Family review shows both adjusted shifts, totals and the sharing action.", width: 1440, height: 900 },
  "assets/timesheets-4-desktop.owner.webp": { src: image85.url, alt: "Sophie’s submitted November 30–December 6 time card with actual hours, Edit timesheet, Approve and Request correction.", width: 1440, height: 900 },
  "assets/timesheets-4-mobile.connected.webp": { src: image86.url, alt: "Sophie’s timesheet review shows her Mitchell Family shifts and the Review & submit timesheet action.", width: 390, height: 844 },
  "assets/timesheets-4-mobile.independent-log-hours.webp": { src: image87.url, alt: "Edit hours for Nina’s completed Alvarez shift, with actual start and end fields.", width: 390, height: 844 },
  "assets/timesheets-4-mobile.independent.webp": { src: image88.url, alt: "Nina’s completed Alvarez Family pay period with scheduled and timesheet hours, shift details, and sharing controls.", width: 390, height: 844 },
  "assets/timesheets-4-mobile.owner.webp": { src: image89.url, alt: "Mobile Owner timesheet review for Sophie, showing Approve and Request correction.", width: 390, height: 844 },
  "assets/timesheets-5-desktop.connected.webp": { src: image90.url, alt: "Sophie’s approved November 16–22 period with payment history and a read-only view.", width: 1440, height: 900 },
  "assets/timesheets-5-desktop.independent.webp": { src: image91.url, alt: "More options on the independent caregiver timesheet with Download PDF.", width: 1440, height: 900 },
  "assets/timesheets-5-desktop.owner.webp": { src: image92.url, alt: "Sophie Bennett’s approved period shows recorded actual hours and a payment summary.", width: 1440, height: 900 },
  "assets/timesheets-5-mobile.connected.webp": { src: image93.url, alt: "Sophie’s approved Mitchell Family period with already-paid hours and read-only status.", width: 390, height: 844 },
  "assets/timesheets-5-mobile.independent.webp": { src: image94.url, alt: "Private client timesheet sharing menu showing Download PDF alongside Review & send timesheet.", width: 390, height: 844 },
  "assets/timesheets-5-mobile.owner.webp": { src: image95.url, alt: "Sophie Bennett’s approved period shows recorded actual hours and a payment summary on mobile.", width: 390, height: 844 },
  "assets/today-home-1-desktop.connected.webp": { src: image96.url, alt: "Desktop Today shows Sophie’s assigned care and permitted Mitchell Family events.", width: 1440, height: 900 },
  "assets/today-home-1-desktop.independent.webp": { src: image97.url, alt: "Nina’s desktop Today lists her private client shifts and the completed Alvarez shift.", width: 1440, height: 900 },
  "assets/today-home-1-desktop.owner.webp": { src: image98.url, alt: "Mitchell Family Today on December 8 with morning care, school, work, and the family navigation tabs.", width: 1440, height: 900 },
  "assets/today-home-1-mobile.connected.webp": { src: image99.url, alt: "Sophie’s Today shows her Mitchell Family shifts and permitted school and family events.", width: 390, height: 844 },
  "assets/today-home-1-mobile.independent.webp": { src: image100.url, alt: "Nina’s Today lists her private work through Thursday and shows Log Hours for the completed Alvarez shift.", width: 390, height: 844 },
  "assets/today-home-1-mobile.owner.webp": { src: image101.url, alt: "Mitchell Family Today on December 8 with morning care, school, work, and the family navigation tabs.", width: 390, height: 844 },
  "assets/today-home-1-mobile.viewer.webp": { src: image102.url, alt: "Read-only Viewer Today for the Mitchell Family, with Quick Look and no Add Event control.", width: 390, height: 844 },
  "assets/today-home-2-desktop.connected.webp": { src: image103.url, alt: "Desktop caregiver Today scrolled to Sophie’s upcoming shifts and permitted Mitchell Family events.", width: 1440, height: 900 },
  "assets/today-home-2-desktop.owner.webp": { src: image104.url, alt: "Owner Today scrolled to December 9 and 10, showing the family’s upcoming care, school, work and events.", width: 1440, height: 900 },
  "assets/today-home-2-mobile.connected.webp": { src: image105.url, alt: "Sophie’s Today feed shows upcoming after-school care on Wednesday and permitted family events.", width: 390, height: 844 },
  "assets/today-home-2-mobile.owner.webp": { src: image106.url, alt: "The Today feed scrolled to the Mitchell Family’s upcoming Wednesday and Thursday plans.", width: 390, height: 844 },
  "assets/today-home-4-desktop.connected-quick-look.webp": { src: image107.url, alt: "Sophie’s desktop Quick Look shows assigned Mitchell Family shifts across dates.", width: 1440, height: 900 },
  "assets/today-home-4-desktop.connected.webp": { src: image108.url, alt: "Desktop Finished shifts section shows Log Hours for Sophie’s morning Mitchell shift.", width: 1440, height: 900 },
  "assets/today-home-4-desktop.independent.webp": { src: image109.url, alt: "Nina’s desktop Quick Look shows her private client shifts across dates.", width: 1440, height: 900 },
  "assets/today-home-4-desktop.owner.webp": { src: image110.url, alt: "Quick Look showing the Mitchell Family’s plans for December 8 with date navigation.", width: 1440, height: 900 },
  "assets/today-home-4-mobile.connected-quick-look.webp": { src: image111.url, alt: "Sophie’s Quick Look shows assigned Mitchell Family shifts in the three-day preview.", width: 390, height: 844 },
  "assets/today-home-4-mobile.connected.webp": { src: image112.url, alt: "Sophie’s Finished shifts section with Log Hours for the 9:00 a.m. to noon Mitchell shift.", width: 390, height: 844 },
  "assets/today-home-4-mobile.independent.webp": { src: image113.url, alt: "Nina’s Quick Look shows her private client shifts with date navigation.", width: 390, height: 844 },
  "assets/today-home-4-mobile.owner.webp": { src: image114.url, alt: "Quick Look showing the Mitchell Family’s plans for December 8 with date navigation.", width: 390, height: 844 },
  "assets/today-home-4-mobile.viewer.webp": { src: image115.url, alt: "Household Viewer Quick Look showing permitted Mitchell Family events.", width: 390, height: 844 },
  "assets/today-home-5-desktop.owner.webp": { src: image116.url, alt: "Henry’s soccer event details with date, location, participant, and Edit control.", width: 560, height: 285 },
  "assets/today-home-5-mobile.owner.webp": { src: image117.url, alt: "Details for Henry’s soccer practice with category, time, location and an edit action.", width: 390, height: 844 },
};
