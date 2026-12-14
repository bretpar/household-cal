import { createFileRoute, Link } from "@tanstack/react-router";

import { MarketingFeaturePage, featureHead, linkClass, SITE_URL } from "@/components/MarketingFeaturePage";

const TITLE = "Shared Family Calendar App for Busy Families | Our Family Calendar";
const DESCRIPTION =
  "Share parent and nanny schedules in a color-coded family calendar. Plan recurring childcare, compare scheduled and actual hours, and review timesheets with PDF reports.";

const SECTIONS = [
  { title: "One household schedule", body: "Everyone in the household opens the same calendar on a phone, tablet or computer, so school, work and activities are all in one place." },
  { title: "Color-coded family members", body: "Each person gets a color and initials, so you can tell whose soccer practice or dentist appointment it is at a glance." },
  { title: "Day, week and month views", body: "Zoom in on today's pickups or step back to see the whole month. Filter by family member when you only need one person's plans." },
  { title: "Google Calendar sync", body: "Connect Google Calendar so the events you already keep there appear in your family calendar without re-entering them." },
  { title: "Recurring activities", body: "Set up weekly lessons, practices and routines once with repeat rules, and keep them organized alongside one-off events." },
  { title: "Schedule summaries by email", body: "Optional daily, weekly or monthly email summaries help everyone see what's ahead without checking the app constantly." },
  { title: "Household and caregiver access", body: "Partners can get full access while babysitters and grandparents get view-only access to only the calendars you choose." },
  { title: "A nanny schedule in the same view", body: "Plan recurring nanny shifts and occasional babysitter coverage next to school, work and activities. Caregiver timesheets start from scheduled shifts, caregivers record actual hours, and parents review and confirm them." },
  { title: "Childcare hours and reports", body: "Owner and caregiver Timesheets dashboards keep scheduled and actual hours, submitted periods and confirmed history together. Download a saved period as a PDF or share through supported device options; email drafts are sent by you, not automatically." },
];

const FAQ = [
  { question: "What is a shared family calendar?", answer: "It's one calendar the whole household can see and update, so everyone works from the same schedule instead of texts and separate calendars." },
  { question: "Does it work with Google Calendar?", answer: "Yes. You can connect Google Calendar so existing events show up in your family calendar." },
  { question: "Can I use it with Apple Calendar?", answer: "You can subscribe to calendar feeds so events can be viewed in calendar apps that support subscriptions. Full two-way Apple Calendar integration is not available." },
  { question: "Can my babysitter see the calendar?", answer: "Yes, with view-only caregiver access. You choose which calendars they can see, and they can't edit family events." },
  { question: "Does the family calendar include caregiver timesheets?", answer: "Yes. When timesheets are enabled for a caregiver, scheduled shifts prefill time cards. Caregivers record actual hours and submit them, and parents review and confirm each period. Timesheets do not process payroll, payments or taxes." },
];

export const Route = createFileRoute("/features/family-calendar")({
  head: () =>
    featureHead({
      path: "/features/family-calendar",
      title: TITLE,
      description: DESCRIPTION,
      crumb: "Shared family calendar",
      imageUrl: `${SITE_URL}/images/marketing/family-calendar-day-view.webp`,
      faq: FAQ,
    }),
  component: FamilyCalendarPage,
});

function FamilyCalendarPage() {
  return (
    <MarketingFeaturePage
      eyebrow="Shared family calendar"
      heading="One Shared Calendar for Your Whole Family"
      intro="School pickups, sports, appointments, work schedules and babysitting — Our Family Calendar puts your household's plans in one color-coded calendar everyone can see."
      image={{ src: "/images/marketing/family-calendar-day-view.webp", alt: "Our Family Calendar Day view showing color-coded family activities and times on a shared family calendar", width: 1440, height: 900, mobile: { src: "/images/marketing/family-calendar-three-day-view.webp", width: 390, height: 844 } }}
      sectionsTitle="Everything your family schedule needs"
      sections={SECTIONS}
      extra={
        <section className="border-t border-border-soft bg-surface">
          <div className="mx-auto max-w-3xl px-4 py-14 sm:px-6 sm:py-20 lg:px-8">
            <h2 className="font-display text-3xl font-bold sm:text-4xl">What a week looks like</h2>
            <ul className="mt-6 list-disc space-y-3 pl-5 text-muted-foreground">
              <li>Monday's school pickup shows who's driving, in that parent's color.</li>
              <li>Tuesday's soccer practice repeats every week without re-entering it.</li>
              <li>Wednesday's work meeting from Google Calendar appears automatically.</li>
              <li>Thursday's babysitter shift covers the evening when both parents are out.</li>
              <li>After the shift, your caregiver records actual hours for your timesheet review.</li>
            </ul>
          </div>
        </section>
      }
      faq={FAQ}
      related={
        <>
           Planning childcare? Explore our{" "}
           <Link to="/features/childcare-scheduling" className={linkClass}>nanny schedule app and caregiver timesheets</Link>, or see how we{" "}
          <Link to="/best-shared-calendar-app" className={linkClass}>compare to other shared calendar apps</Link>.
          {" "}Babysitters and nannies managing their own work can explore the separate <Link to="/caregiver" className={linkClass}>independent caregiver calendar and hours tracker</Link>.
          {" "}See <Link to="/features/nanny-timesheets" className={linkClass}>timesheet PDFs and parent confirmation</Link>, the <Link to="/babysitter-schedule-template" className={linkClass}>monthly childcare schedule planner</Link>, or <Link to="/au-pair-scheduling" className={linkClass}>au pair scheduling</Link>.
        </>
      }
      ctaTitle="Bring your family's schedule together."
    />
  );
}
