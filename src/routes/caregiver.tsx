import { AppStoreBadge } from "@/components/AppStoreBadge";
import { appPlatforms, smartAppBanner } from "@/lib/app-store";
import { createFileRoute, Link } from "@tanstack/react-router";
import { ArrowDown, ArrowRight, CalendarDays, ChevronDown, Clock3, Heart, Users } from "lucide-react";
import logoAsset from "@/assets/logo.png.asset.json";
import mobileMonthAsset from "@/assets/caregiver-mobile-month.png.asset.json";
import desktopMonthAsset from "@/assets/caregiver-desktop-month.png.asset.json";
import planningAsset from "@/assets/caregiver-planning.jpg.asset.json";
import { Button } from "@/components/ui/button";
import { LegalFooter } from "@/components/LegalFooter";
import { SITE_URL } from "@/components/MarketingFeaturePage";

const title = "Independent Babysitter Calendar & Timesheet App | Our Family Calendar";
const description = "Manage a color-coded babysitter calendar for multiple families, track scheduled and actual hours, and generate family-specific PDF timesheets without an invitation.";
const url = `${SITE_URL}/caregiver`;
const imageUrl = `${SITE_URL}${planningAsset.url}`;
const signupSearch = { mode: "signup" as const, redirect: "/caregiver/onboarding" };
const features = [
  { icon: CalendarDays, tone: "bg-member-sky-soft text-member-sky-ink", title: "Every shift, one schedule", body: "Add one-time or recurring babysitting shifts and see what’s next in Today, Day, Week and Month views. Keep the families you work with together in your own calendar." },
  { icon: Clock3, tone: "bg-member-rose-soft text-member-rose-ink", title: "Know the hours you worked", body: "Start with your scheduled hours, then edit the actual start and end times after the shift. Review scheduled and total hours in a timesheet for each family." },
  { icon: Users, tone: "bg-member-sage-soft text-member-sage-ink", title: "Different families. Less juggling.", body: "Keep family contacts and color-coded shifts organized in your private workspace. Switch between families in Timesheets without mixing their hours." },
];
const steps = [
  { title: "Make it yours", body: "Create an account, then choose “I’m a Caregiver” on the Welcome screen." },
  { title: "Add your families and shifts", body: "Save your family contacts and put upcoming shifts on your calendar." },
  { title: "Keep your hours up to date", body: "Edit your actual start and end times after each shift, then check each family’s timesheet." },
];
const faq = [
  { question: "Can I use this if I babysit for more than one family?", answer: "Yes. Your independent caregiver workspace lets you add multiple family contacts and organize their shifts in one calendar. Timesheets are kept separate for each family." },
  { question: "Do the families I work for need an account?", answer: "No. You can add family contacts and manage your own shifts and hours without asking a parent to sign up. This is your private workspace, not a connection to a family’s household calendar." },
  { question: "Can I record my actual babysitting hours?", answer: "Yes. Each shift starts with its scheduled times. You can keep those times or adjust the actual start and end, add a note, and review your hours by family and period." },
  { question: "How do scheduled and actual hours work?", answer: "Every shift begins with the hours you scheduled. After the shift, open Timesheets, choose Edit on that shift, and enter your actual start and end times — with a note if you like. The shift then shows as an adjusted actual, and the totals show your scheduled hours alongside your total hours for that family and period." },
  { question: "How do I review and send a timesheet?", answer: "Choose a family and a weekly, biweekly or monthly period in Timesheets. Compare scheduled and actual hours, confirm your actual times, then generate a family-specific PDF. Download it or share through supported device options. In browsers without PDF file sharing, Email PDF downloads the file and opens an email draft; attach it yourself and send. The app does not automatically email PDFs." },
  { question: "Can I download a timesheet?", answer: "Yes. Download a PDF for the selected family and period. Where device file sharing is supported, you can share the PDF directly. Otherwise, Email PDF downloads the report and opens an email draft; attach the downloaded PDF yourself before sending." },
  { question: "Can I connect Google Calendar?", answer: "You can optionally connect your own Google Calendar and send your caregiver shifts to a selected calendar. You can also use your workspace without connecting Google. Apple Calendar sync is not included." },
  { question: "Does it handle payroll?", answer: "No. Independent caregiver timesheets help you keep a record of your hours. They do not process payments, payroll or taxes." },
  { question: "Can I connect an independent family contact to a household calendar?", answer: "Your private family contacts, shifts and timesheets are not automatically linked to a parent’s Our Family Calendar household. Household caregiver access uses the separate parent-invitation workflow, with permitted calendar visibility and submitted timesheets for parent confirmation. Linking or merging an independent contact’s records with household records is not available." },
  { question: "Can I create a recurring babysitting schedule?", answer: "Yes. Add recurring shifts for regular arrangements and one-time shifts for occasional coverage. Each shift belongs to a family contact, so the calendar stays color-coded and timesheets stay family-specific." },
];

export const Route = createFileRoute("/caregiver")({
  head: () => ({
    meta: [
      smartAppBanner,
      { title }, { name: "description", content: description },
      { property: "og:title", content: title }, { property: "og:description", content: description },
      { property: "og:type", content: "website" }, { property: "og:url", content: url },
      { property: "og:image", content: imageUrl },
      { property: "og:image:width", content: "1200" }, { property: "og:image:height", content: "630" },
      { property: "og:image:alt", content: "A caregiver planning her work week at a kitchen table" },
      { name: "twitter:card", content: "summary_large_image" },
      { name: "twitter:title", content: title }, { name: "twitter:description", content: description },
      { name: "twitter:image", content: imageUrl }, { name: "robots", content: "index, follow" },
    ],
    links: [{ rel: "canonical", href: url }],
    scripts: [{ type: "application/ld+json", children: JSON.stringify([
      {
        "@context": "https://schema.org", "@type": "SoftwareApplication",
        name: "Our Family Calendar", applicationCategory: "ProductivityApplication",
        ...appPlatforms, url, description,
        featureList: ["Independent caregiver shift scheduling", "Multiple family contacts", "Scheduled and adjusted actual hours", "Family-specific PDF timesheets"],
      },
      {
        "@context": "https://schema.org", "@type": "FAQPage",
        mainEntity: faq.map(item => ({
          "@type": "Question", name: item.question,
          acceptedAnswer: { "@type": "Answer", text: item.answer },
        })),
      },
    ]) }],
  }),
  component: CaregiverLandingPage,
});

function CaregiverLandingPage() {
  return (
    <div className="min-h-screen bg-background text-foreground">
      <header className="mx-auto flex max-w-6xl items-center justify-between gap-3 px-4 py-4 sm:px-6 lg:px-8">
        <Link to="/" className="flex min-w-0 items-center gap-2.5">
          <img src={logoAsset.url} alt="" width={40} height={40} className="h-10 w-10 shrink-0 object-contain" />
          <span className="font-display text-sm font-bold sm:text-lg">Our Family Calendar</span>
        </Link>
        <nav aria-label="Account" className="shrink-0">
          <Button asChild variant="ghost" className="h-11 rounded-full font-bold text-primary"><Link to="/auth" search={{ mode: "signin", redirect: "/caregiver/today" }}>Sign in</Link></Button>
        </nav>
      </header>
      <main>
        <section className="relative isolate overflow-hidden border-y border-border-soft">
          <img src={planningAsset.url} alt="A caregiver planning her work week at a kitchen table" width={1200} height={630} fetchPriority="high" className="absolute inset-x-0 top-0 -z-10 h-60 w-full object-cover object-right md:h-full" />
          <div className="mx-auto max-w-6xl px-5 pb-10 pt-64 sm:px-6 md:py-20 lg:px-8 lg:py-24">
            <div className="max-w-md md:max-w-[44%]">
              <p className="flex items-center gap-2 text-sm font-bold text-primary"><Heart className="size-4" aria-hidden="true" /> For babysitters, nannies & caregivers</p>
              <h1 className="mt-4 font-display text-4xl font-bold leading-tight sm:text-5xl">Your babysitting schedule, all in one place.</h1>
              <p className="mt-5 text-lg leading-relaxed">An independent babysitter scheduling app for multiple families: organize color-coded shifts, track your hours and generate family-specific timesheet PDFs. No household invitation required.</p>
              <div className="mt-7 flex flex-wrap gap-3">
                <Button asChild size="lg" className="h-12 rounded-full px-6 font-bold"><Link to="/auth" search={signupSearch}>Get Started <ArrowRight className="size-4" aria-hidden="true" /></Link></Button>
                <Button asChild size="lg" variant="outline" className="h-12 rounded-full bg-background px-5 font-bold"><a href="#how-it-works">See How It Works <ArrowDown className="size-4" aria-hidden="true" /></a></Button>
              </div>
              <div className="mt-4">
                <AppStoreBadge />
              </div>
              <p className="mt-4 text-sm">Your workspace. Your families. Your week.</p>
            </div>
          </div>
        </section>
        <section aria-labelledby="features-heading" className="mx-auto max-w-6xl px-5 py-12 sm:px-6 sm:py-16 lg:px-8">
          <p className="text-sm font-bold text-primary">A little more organized. A lot less juggling.</p>
          <h2 id="features-heading" className="mt-3 max-w-2xl font-display text-3xl font-bold sm:text-4xl">A babysitting schedule and hours tracker that works for you.</h2>
          <div className="mt-9 grid gap-8 md:grid-cols-3 md:gap-10">
            {features.map(({ icon: Icon, tone, title: heading, body }) => <article key={heading}>
              <div className={`grid size-12 place-items-center rounded-full ${tone}`}><Icon className="size-6" aria-hidden="true" /></div>
              <h3 className="mt-4 font-display text-xl font-bold">{heading}</h3>
              <p className="mt-3 leading-relaxed text-muted-foreground">{body}</p>
            </article>)}
          </div>
        </section>
        <section aria-labelledby="showcase-heading" className="border-y border-border-soft bg-member-sky-soft">
          <div className="mx-auto grid max-w-6xl items-center gap-10 px-5 py-12 sm:px-6 sm:py-16 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] lg:px-8">
            <div className="min-w-0">
              <p className="text-sm font-bold text-primary">See it in the app</p>
              <h2 id="showcase-heading" className="mt-3 font-display text-3xl font-bold sm:text-4xl">Every family you babysit for, on one calendar.</h2>
              <ul className="mt-6 space-y-4 text-muted-foreground">
                <li><strong className="text-foreground">Manage shifts for multiple families in one calendar.</strong> Each family gets its own color, so your week reads at a glance.</li>
                <li><strong className="text-foreground">Track scheduled and actual babysitting hours.</strong> Adjust a shift when it runs long or ends early.</li>
                <li><strong className="text-foreground">Review timesheets without a family household account.</strong> Your workspace is yours — families don't need to sign up. Compare scheduled and actual hours in the caregiver dashboard, keep period history and generate a PDF for each family.</li>
              </ul>
            </div>
            <div className="flex min-w-0 items-end justify-center gap-4 sm:gap-6">
              <img src={mobileMonthAsset.url} alt="Our Family Calendar on a phone: November Month view with shifts for three families and the day's agenda" width={390} height={844} loading="lazy" decoding="async" className="w-[46%] max-w-[260px] shrink-0 rounded-3xl border border-border-soft bg-background shadow-xl sm:w-[38%]" />
              <img src={desktopMonthAsset.url} alt="Our Family Calendar on desktop: Month view of babysitting shifts across multiple families" width={1440} height={900} loading="lazy" decoding="async" className="hidden min-w-0 flex-1 rounded-xl border border-border-soft bg-background shadow-lg sm:block" />
            </div>
          </div>
        </section>
        <section id="how-it-works" aria-labelledby="steps-heading" className="scroll-mt-6 border-y border-border-soft bg-member-sage-soft">
          <div className="mx-auto max-w-6xl px-5 py-12 sm:px-6 sm:py-16 lg:px-8">
            <h2 id="steps-heading" className="font-display text-3xl font-bold sm:text-4xl">From your first shift to your weekly timesheet.</h2>
            <ol className="mt-9 grid gap-8 md:grid-cols-3 md:gap-10">
              {steps.map((step, index) => <li key={step.title}>
                <span className="font-display text-4xl font-bold text-member-sage-ink">0{index + 1}</span>
                <h3 className="mt-3 text-lg font-bold">{step.title}</h3>
                <p className="mt-2 leading-relaxed text-member-sage-ink">{step.body}</p>
              </li>)}
            </ol>
            <Button asChild className="mt-8 h-12 rounded-full px-6 font-bold"><Link to="/auth" search={signupSearch}>Get Started <ArrowRight className="size-4" aria-hidden="true" /></Link></Button>
          </div>
        </section>
        <section aria-labelledby="faq-heading" className="mx-auto max-w-3xl px-5 py-12 sm:px-6 sm:py-16">
          <h2 id="faq-heading" className="font-display text-3xl font-bold sm:text-4xl">A few things you might be wondering.</h2>
          <div className="mt-7 divide-y divide-border">
            {faq.map(item => <details key={item.question} className="group py-5">
              <summary className="flex cursor-pointer list-none items-start justify-between gap-4 font-bold [&::-webkit-details-marker]:hidden">{item.question}<ChevronDown className="mt-1 size-4 shrink-0 transition-transform group-open:rotate-180 motion-reduce:transition-none" aria-hidden="true" /></summary>
              <p className="mt-3 leading-relaxed text-muted-foreground">{item.answer}</p>
            </details>)}
          </div>
          <p className="mt-7 text-sm text-muted-foreground">Looking for childcare planning as a parent? <Link to="/features/childcare-scheduling" className="font-semibold text-primary underline underline-offset-4">Explore family childcare scheduling.</Link></p>
          <p className="mt-4 text-sm text-muted-foreground">For household-linked caregiver submission and parent confirmation, see <Link to="/features/nanny-timesheets" className="font-semibold text-primary underline underline-offset-4">nanny and babysitter timesheets</Link>. Families can also explore the <Link to="/features/family-calendar" className="font-semibold text-primary underline underline-offset-4">shared parent and nanny calendar</Link> or <Link to="/au-pair-scheduling" className="font-semibold text-primary underline underline-offset-4">au pair scheduling</Link>.</p>
        </section>
        <section className="bg-member-rose-soft px-5 py-12 text-center sm:px-6 sm:py-16">
          <Heart className="mx-auto size-7 text-member-rose-ink" aria-hidden="true" />
          <h2 className="mx-auto mt-4 max-w-2xl font-display text-3xl font-bold sm:text-4xl">Make room for a more organized week.</h2>
          <p className="mx-auto mt-4 max-w-xl text-lg">Your next shift, your worked hours, and every family you care for — together in Our Family Calendar.</p>
          <Button asChild size="lg" className="mt-7 h-12 rounded-full px-7 font-bold"><Link to="/auth" search={signupSearch}>Get Started <ArrowRight className="size-4" aria-hidden="true" /></Link></Button>
        </section>
      </main>
      <LegalFooter marketing />
    </div>
  );
}
