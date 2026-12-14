import { createFileRoute, Link } from "@tanstack/react-router";

import { MarketingFeaturePage, featureHead, linkClass, SITE_URL } from "@/components/MarketingFeaturePage";

const TITLE = "Childcare Scheduling App for Families & Nannies | Our Family Calendar";
const DESCRIPTION =
  "Plan recurring and one-time nanny shifts, build monthly childcare schedules, track scheduled versus actual hours and review caregiver timesheets with PDF reports.";

const SECTIONS = [
  { title: "Build a recurring nanny schedule", body: "Add your nanny's regular days and start and end times with repeat rules. Assign each shift to a caregiver and keep occasional babysitter shifts in the same calendar." },
  { title: "Plan the month with reusable templates", body: "The desktop-first Monthly Babysitter Schedule Builder starts from weekly templates, lets you adjust individual shifts and compares available parent work hours with childcare coverage. Review potential gaps and incomplete-data warnings before publishing; coverage checks are a planning aid, not a guarantee." },
  { title: "Keep caregivers informed", body: "Caregivers get view-only access to the schedules you allow. They can see their shifts but can't edit family events." },
  { title: "Share upcoming schedules", body: "Caregivers can receive email summaries of their scheduled days, so there's less back-and-forth by text." },
  { title: "Track scheduled and actual hours", body: "Caregiver timesheets start from the scheduled shifts. Actual hours can be reviewed and corrected when a shift runs long or ends early." },
  { title: "Review and confirm timesheets", body: "Caregivers submit their time cards and parents review and confirm them in one place." },
  { title: "Keep history and PDF reports", body: "Owner and caregiver Timesheets dashboards organize current periods and history. Generate a PDF from a saved time card, download it or use supported sharing options. Email drafts require you to attach the downloaded file where the browser cannot share files." },
  { title: "See childcare beside family plans", body: "Nanny shifts live alongside work, school pickups, appointments and sports. Compare the schedule in Day, Week or Month view to spot times when you may need additional childcare." },
];

const FAQ = [
  { question: "Is this a babysitter scheduling app?", answer: "Yes. You can schedule babysitter shifts on your family calendar and assign them to a caregiver, who can view their shifts with view-only access." },
  { question: "How can I use this as a nanny schedule app?", answer: "Create nanny shifts with dates and start and end times, assign them to your caregiver, and use repeat rules for a regular weekly schedule. Shifts appear alongside your family's activities on a phone, tablet or computer." },
  { question: "How do babysitter timesheets work?", answer: "Timesheets are prefilled from scheduled shifts. Caregivers can adjust actual hours and submit, and parents review and confirm them. Timesheets track hours only — they don't handle payroll, payments or taxes." },
  { question: "What can a caregiver see on the calendar?", answer: "Only the calendars you choose. You can also limit their view to the days they're scheduled to work. Caregivers can't edit family events." },
  { question: "What if my babysitter manages their own schedule?", answer: "Independent babysitters and nannies can use a separate private caregiver workspace to organize shifts across family contacts and track their own weekly hours. It does not link to your household calendar or replace the invited-caregiver timesheet workflow." },
];

const TIMESHEET_STEPS = [
  { title: "Schedule a caregiver", body: "Assign babysitter or nanny shifts on your family calendar." },
  { title: "Start with scheduled hours", body: "Time cards are automatically prefilled from those scheduled shifts." },
  { title: "Record actual hours", body: "Caregivers adjust their actual hours when needed and submit their timesheets." },
  { title: "Review and confirm", body: "Parents review the time card and confirm the hours in one place." },
];

export const Route = createFileRoute("/features/childcare-scheduling")({
  head: () =>
    featureHead({
      path: "/features/childcare-scheduling",
      title: TITLE,
      description: DESCRIPTION,
       crumb: "Nanny scheduling",
      imageUrl: `${SITE_URL}/images/marketing/babysitter-shifts-shared-family-schedule.webp`,
      faq: FAQ,
    }),
  component: ChildcarePage,
});

function ChildcarePage() {
  return (
    <MarketingFeaturePage
      eyebrow="Our Family Calendar · Childcare scheduling"
      heading="Childcare Scheduling for Families"
      intro="Plan your nanny's weekly shifts alongside school pickups, work and family activities. Share a view-only schedule with your nanny or babysitter, then track scheduled and actual hours with caregiver timesheets."
      image={{ src: "/images/marketing/babysitter-shifts-shared-family-schedule.webp", alt: "Our Family Calendar on a phone showing babysitter shifts alongside the shared family schedule", width: 390, height: 844 }}
      sectionsTitle="Plan and share your nanny's weekly schedule"
      sections={SECTIONS}
      extra={
        <section className="border-y border-border-soft bg-surface">
          <div className="mx-auto max-w-4xl px-4 py-14 sm:px-6 sm:py-20 lg:px-8">
            <p className="text-sm font-bold uppercase tracking-wide text-primary">Scheduled shifts → actual hours → parent confirmation</p>
            <h2 className="mt-3 font-display text-3xl font-bold sm:text-4xl">Nanny timesheets connected to the schedule</h2>
            <p className="mt-4 max-w-3xl text-muted-foreground">
               When a nanny stays late or finishes early, scheduled hours and actual hours can
               differ. Time cards start with your scheduled shifts, caregivers record their actual
               hours, and parents review and confirm them. The same workflow works for babysitters,
               without maintaining a separate hour-tracking system.
            </p>
            <ol className="mt-8 grid gap-6 sm:grid-cols-2">
              {TIMESHEET_STEPS.map((step, index) => (
                <li key={step.title} className="flex gap-4">
                  <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-accent font-bold text-accent-foreground" aria-hidden>{index + 1}</span>
                  <div>
                    <h3 className="font-display text-xl font-bold">{step.title}</h3>
                    <p className="mt-2 text-muted-foreground">{step.body}</p>
                  </div>
                </li>
              ))}
            </ol>
            <p className="mt-8 text-sm text-muted-foreground">Timesheets track hours only — they don't handle payroll, payments or taxes.</p>
            <p className="mt-4 text-sm text-muted-foreground">
              Learn more about{" "}
              <Link to="/features/nanny-timesheets" className={linkClass}>nanny timesheets and babysitter hour tracking</Link>.
            </p>
          </div>
        </section>
      }
      faq={FAQ}
      related={
        <>
          Learn more about the{" "}
          <Link to="/features/family-calendar" className={linkClass}>shared family calendar</Link>, plan changing work hours with a{" "}
          <Link to="/babysitter-schedule-template" className={linkClass}>monthly babysitter schedule template</Link>, or see how we{" "}
          <Link to="/best-shared-calendar-app" className={linkClass}>compare to other shared calendar apps</Link>.
          {" "}Working independently? <Link to="/caregiver" className={linkClass}>Manage your own babysitting schedule and hours</Link>.
          {" "}Hosting an au pair? <Link to="/au-pair-scheduling" className={linkClass}>Plan your au pair’s schedule and track hours</Link>.
        </>
      }
      ctaTitle="Bring your nanny's schedule into the family plan."
    />
  );
}
