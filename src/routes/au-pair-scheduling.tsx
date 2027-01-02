import { smartAppBanner } from "@/lib/app-store";
import { createFileRoute, Link } from "@tanstack/react-router";
import { BriefcaseBusiness, CalendarDays, Plane, Stethoscope } from "lucide-react";

import calendarAsset from "@/assets/landing-hero-month-desktop.png.asset.json";
import scheduleAsset from "@/assets/babysitter-schedule-builder-monthly-desktop.webp.asset.json";
import mobileAsset from "@/assets/landing-mobile-day.png.asset.json";
import planningAsset from "@/assets/caregiver-planning.jpg.asset.json";
import { MarketingFeaturePage, linkClass, SITE_URL } from "@/components/MarketingFeaturePage";

const TITLE = "Au Pair Scheduling & Hours Tracker | Our Family Calendar";
const DESCRIPTION = "Coordinate busy work schedules, plan au pair hours, share childcare calendars and track actual hours with Our Family Calendar.";
const URL = `${SITE_URL}/au-pair-scheduling`;

const CAREERS = [
  { title: "Physicians and healthcare professionals", body: "Rotating shifts, call schedules and early mornings.", icon: <Stethoscope className="h-5 w-5" /> },
  { title: "Attorneys and busy professionals", body: "Unpredictable workdays and late meetings.", icon: <BriefcaseBusiness className="h-5 w-5" /> },
  { title: "Parents who travel", body: "Business trips, changing availability and overnight travel.", icon: <Plane className="h-5 w-5" /> },
  { title: "Active families", body: "School pickups, sports, appointments and extracurricular activities.", icon: <CalendarDays className="h-5 w-5" /> },
];

const FAQ = [
  { question: "What is the best way to organize an au pair’s schedule?", answer: "Keep childcare shifts, parents’ work schedules and children’s activities in one shared calendar. Use a recurring weekly au pair schedule as a starting point, then adjust individual days when work or travel plans change." },
  { question: "Can I track my au pair’s working hours?", answer: "Yes. With Timesheets enabled for your caregiver, scheduled shifts prefill time cards. Your au pair can record actual start and end times, submit their hours, and receive host family confirmation. Confirmed periods provide a history of childcare hours." },
  { question: "Can my au pair see our family calendar?", answer: "Yes. Invite your au pair as a caregiver with view-only access to the calendars you choose. You can limit visibility to their assigned shift days. They can see permitted children’s activities and upcoming shifts, but cannot edit family events." },
  { question: "How can two working parents coordinate au pair coverage?", answer: "Bring both parents’ work calendars into the family view, then plan childcare alongside them. The desktop-first monthly Schedule Builder can compare available work hours with childcare shifts and flag potential coverage gaps. Review incomplete calendar information and confirm arrangements yourself." },
  { question: "Can I create recurring au pair schedules?", answer: "Yes. Create recurring childcare shifts for regular days and times. Reusable weekly templates also provide a starting point for monthly drafts, which you can adjust and review before publishing." },
  { question: "How many hours can an au pair work each week?", answer: "Under the standard U.S. BridgeUSA au pair program, childcare is limited to 10 hours per day and 45 hours per week. Different program rules may apply; check the U.S. Department of State guidance and your program sponsor. Our Family Calendar records schedules and hours; it does not enforce program compliance." },
  { question: "Can I use Our Family Calendar with Google Calendar?", answer: "Yes. Connect Google Calendar so existing work and family events appear in Our Family Calendar alongside childcare shifts, without re-entering your schedule." },
  { question: "Can I use Our Family Calendar with Apple Calendar?", answer: "You can subscribe to calendar feeds in Apple Calendar to view events. Full two-way Apple Calendar integration is not available." },
];

const STEPS = [
  { title: "Create your family calendar.", body: "Add the family members whose schedules matter." },
  { title: "Connect your work calendars.", body: "Bring existing Google Calendar events into your family plan." },
  { title: "Invite your au pair as a caregiver.", body: "Choose their calendar visibility and enable Timesheets to track hours." },
  { title: "Schedule childcare and track hours.", body: "Plan shifts, record actual hours and review submitted time cards." },
];

export const Route = createFileRoute("/au-pair-scheduling")({
  head: () => ({
    meta: [
      smartAppBanner,
      { title: TITLE },
      { name: "description", content: DESCRIPTION },
      { property: "og:title", content: TITLE },
      { property: "og:description", content: DESCRIPTION },
      { property: "og:type", content: "website" },
      { property: "og:url", content: URL },
      { name: "twitter:card", content: "summary_large_image" },
      { name: "robots", content: "index, follow" },
    ],
    links: [{ rel: "canonical", href: URL }],
    scripts: [{ type: "application/ld+json", children: JSON.stringify({
      "@context": "https://schema.org", "@type": "BreadcrumbList",
      itemListElement: [
        { "@type": "ListItem", position: 1, name: "Home", item: `${SITE_URL}/` },
        { "@type": "ListItem", position: 2, name: "Au pair scheduling", item: URL },
      ],
    }) }],
  }),
  component: AuPairSchedulingPage,
});

function AuPairSchedulingPage() {
  return (
    <MarketingFeaturePage
      eyebrow="Built for busy host families"
      heading="Simplify Your Family’s Au Pair Schedule"
      intro="Between demanding careers, school pickups, travel and children’s activities, coordinating your au pair’s schedule shouldn’t be another full-time job. Bring your family’s calendar, childcare coverage and au pair hours together in one simple app."
      image={{ src: calendarAsset.url, alt: "Our Family Calendar demo month showing color-coded parent work schedules, children’s activities and childcare coverage" }}
      sectionsTitle="Two Busy Careers. One Organized Family."
      sectionsIntro="Our Family Calendar helps host families coordinate childcare around changing professional schedules. Use one au pair scheduling app to keep work, family plans and coverage together."
      sections={CAREERS}
      extra={
        <>
          <section className="border-y border-border-soft bg-surface">
            <div className="mx-auto max-w-4xl px-4 py-14 sm:px-6 sm:py-20 lg:px-8">
              <h2 className="font-display text-3xl font-bold sm:text-4xl">Build Your Au Pair’s Schedule Around Your Family</h2>
              <p className="mt-4 text-muted-foreground">Host family scheduling starts with your real work and travel plans, not an ideal week.</p>
              <ul className="mt-6 list-disc space-y-2 pl-5 text-muted-foreground">
                <li>Plan childcare coverage alongside parents’ work schedules.</li>
                <li>Create recurring childcare shifts for familiar weekly routines.</li>
                <li>Build monthly schedules using reusable weekly templates.</li>
                <li>Check for potential gaps in childcare coverage.</li>
                <li>Adjust shifts when work or travel plans change, then review and publish.</li>
                <li>Share published schedules with your au pair.</li>
              </ul>
              <p className="mt-4 text-sm text-muted-foreground">The monthly Schedule Builder is desktop-first. Coverage checks depend on usable calendar information and do not guarantee coverage; review warnings and confirm the plan with your au pair.</p>
              <img src={scheduleAsset.url} alt="Sanitized monthly Schedule Builder demo showing childcare shifts assigned to fictional caregivers" width={1440} height={1510} loading="lazy" decoding="async" className="mt-8 h-auto w-full rounded-3xl border border-border-soft shadow-lifted" />
              <p className="mt-5 text-sm text-muted-foreground">Explore the <Link to="/babysitter-schedule-template" className={linkClass}>monthly childcare schedule planner</Link>.</p>
            </div>
          </section>

          <section className="mx-auto max-w-4xl px-4 py-14 sm:px-6 sm:py-20 lg:px-8">
            <h2 className="font-display text-3xl font-bold sm:text-4xl">Everyone Knows What’s Coming Next</h2>
            <p className="mt-4 text-muted-foreground">Give your au pair their own view of the shared au pair calendar. Invite them as a caregiver with view-only access to selected calendars, including upcoming shifts and the children’s activities you choose to share. You can restrict visibility to their assigned shift days, and they cannot edit family events.</p>
            <p className="mt-4 text-muted-foreground">Caregivers can receive weekly schedule emails with their upcoming shifts, helping everyone prepare for pickups, activities and changing routines.</p>
            <figure className="mt-8">
              <img src={mobileAsset.url} alt="Sanitized mobile Day view demo showing childcare coverage alongside permitted family activities" loading="lazy" decoding="async" className="mx-auto h-auto max-h-[75vh] w-auto max-w-full rounded-3xl border border-border-soft shadow-lifted" />
            </figure>
          </section>

          <section className="border-y border-border-soft bg-surface">
            <div className="mx-auto max-w-4xl px-4 py-14 sm:px-6 sm:py-20 lg:px-8">
              <h2 className="font-display text-3xl font-bold sm:text-4xl">Know How Many Hours Your Au Pair Works</h2>
              <p className="mt-4 text-muted-foreground">Use Our Family Calendar as an au pair hours tracker with Timesheets enabled for your caregiver. Time cards start from scheduled childcare shifts, so planned and actual hours stay connected.</p>
              <ul className="mt-6 list-disc space-y-2 pl-5 text-muted-foreground">
                <li>View scheduled childcare hours in prefilled time cards.</li>
                <li>Record actual start and end times when a shift differs from the plan.</li>
                <li>Review changes to scheduled hours and request corrections when needed.</li>
                <li>Have your au pair submit timesheets for host family confirmation.</li>
                <li>Maintain a history of confirmed childcare hours by period.</li>
              </ul>
              <p className="mt-5 text-sm text-muted-foreground">Learn about <Link to="/features/nanny-timesheets" className={linkClass}>caregiver timesheets and actual-hour tracking</Link>. Timesheets do not handle payroll, payments or taxes.</p>
              <aside className="mt-8 border-l-4 border-primary pl-5 text-sm leading-relaxed text-muted-foreground" aria-label="Au pair program hours guidance">
                <p>Under the standard U.S. BridgeUSA au pair program, childcare is limited to 10 hours per day and 45 hours per week. Tracking scheduled and actual hours can help host families manage these responsibilities. Different program rules may apply.</p>
                <p className="mt-3">See the <a href="https://j1visa.state.gov/programs/au-pair" className={linkClass}>U.S. Department of State au pair program guidance</a> and confirm requirements with your program sponsor. Our Family Calendar is a scheduling and recordkeeping tool, not an au pair program compliance or enforcement system.</p>
              </aside>
            </div>
          </section>

          <section className="mx-auto max-w-6xl px-4 py-14 sm:px-6 sm:py-20 lg:px-8">
            <h2 className="font-display text-3xl font-bold sm:text-4xl">How It Works</h2>
            <ol className="mt-8 grid gap-4 sm:mt-10 sm:grid-cols-2 sm:gap-6 lg:grid-cols-4">
              {STEPS.map((step, index) => (
                <li key={step.title} className="rounded-3xl border border-border-soft bg-card p-6 shadow-soft">
                  <span className="grid h-9 w-9 place-items-center rounded-full bg-primary font-display text-base font-bold text-primary-foreground">{index + 1}</span>
                  <h3 className="mt-4 text-base font-bold">{step.title}</h3>
                  <p className="mt-1.5 text-sm leading-relaxed text-muted-foreground">{step.body}</p>
                </li>
              ))}
            </ol>
            <img src={planningAsset.url} alt="A caregiver planning her work week at a kitchen table" width={1200} height={630} loading="lazy" decoding="async" className="mx-auto mt-10 h-auto w-full max-w-4xl rounded-3xl" />
          </section>
        </>
      }
      faq={FAQ}
      related={<>Explore the <Link to="/features/family-calendar" className={linkClass}>shared family calendar</Link> and <Link to="/features/childcare-scheduling" className={linkClass}>childcare scheduling and caregiver access</Link>.</>}
      ctaTitle="Less Time Coordinating. More Time Together."
      ctaIntro="Give your family and your au pair one clear schedule, even when life gets busy."
      ctaLabel="Start Your Family Calendar"
    />
  );
}