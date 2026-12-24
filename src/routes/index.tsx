import { StartupSplash } from "@/components/StartupSplash";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import {
  ArrowRight,
  Baby,
  CalendarDays,
  CalendarSync,
  Check,
  Clock3,
  LayoutGrid,
  Mail,
  Palette,
  ShieldCheck,
  UserPlus,
  Users,
} from "lucide-react";
import { useEffect, useState } from "react";

import logoAsset from "@/assets/logo.png.asset.json";
import appStoreBadge from "@/assets/app-store-badge.svg.asset.json";
import scheduleBuilderAsset from "@/assets/babysitter-schedule-builder-monthly-desktop.webp.asset.json";
import ogImageAsset from "@/assets/landing-og-image.png.asset.json";
import { Button } from "@/components/ui/button";
import { LegalFooter } from "@/components/LegalFooter";
import { trackEvent } from "@/lib/analytics";
import { getSessionStatus, hasCachedSession, isAuthReturn, peekSessionStatus } from "@/lib/session-hint";
import { isNativeApp } from "@/lib/native-auth";
import { prefetchAppleAvailability } from "@/lib/apple-availability";
import { withTimeout } from "@/lib/with-timeout";

const SITE_URL = "https://ourfamilycalendar.com";
const OG_IMAGE_URL = `${SITE_URL}${ogImageAsset.url}`;

const FAQ_ITEMS = [
  {
    question: "What is a shared family calendar?",
    answer:
      "A shared family calendar is one calendar your whole household can see. School, sports, work, appointments and childcare all live in one place, so everyone knows what is happening next without texting each other to ask.",
  },
  {
    question: "Can I sync Our Family Calendar with Google Calendar?",
    answer:
      "Yes. You can connect Google Calendar so the events your family already relies on show up in Our Family Calendar — no rebuilding your schedule from scratch.",
  },
  {
    question: "Can I share the calendar with a babysitter or nanny?",
    answer:
      "Yes. Plan recurring nanny shifts or occasional babysitter coverage alongside family activities. Invite your caregiver with view-only access, choose which calendars they can see, and optionally limit their view to assigned shift days.",
  },
  {
    question: "Can I track babysitter hours and review timesheets?",
    answer:
      "Yes. For timesheet-enabled caregivers, time cards start from scheduled shifts. Caregivers record actual hours and submit, then parents review, request corrections and confirm them. Keep timesheet history and generate PDFs to download or share through supported options. Timesheets track hours, not payroll, payments or taxes.",
  },
  {
    question: "Can independent babysitters and nannies use Our Family Calendar?",
    answer:
      "Yes. No household invitation is needed. Independent caregivers manage color-coded shifts across multiple family contacts, track scheduled and confirmed actual hours, and generate family-specific PDF timesheets. Their private workspace is separate from a parent's household calendar, and families don't need an account.",
  },
  {
    question: "Can different family members have different colors?",
    answer:
      "Yes. Every family member gets their own color and initials, so you can tell who an activity belongs to at a glance without opening the event.",
  },
  {
    question: "Can I use Our Family Calendar on my phone?",
    answer:
      "Yes. Our Family Calendar works on phones, tablets and computers — there is no special hardware to buy or install.",
  },
  {
    question: "Does everyone in my family need an account?",
    answer:
      "No. You can add family members to your household without an account — including kids — and they still get their own color and place on the schedule. Adults and caregivers you invite can sign in to see the calendar themselves.",
  },
  {
    question: "Is my family calendar private?",
    answer:
      "Yes. Each household's calendar is only visible to the people you invite to it.",
  },
  {
    question: "Can I connect ChatGPT or Claude to my family calendar?",
    answer:
      "Yes. If you use a compatible AI assistant, you can connect it to your Our Family Calendar account to ask about upcoming events and schedules. It is read-only, and it can only see what that signed-in household member can already see in the app.",
  },
];

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "Family Calendar With Childcare Scheduling & Timesheets | Our Family Calendar" },
      {
        name: "description",
        content:
          "Keep family plans together, build monthly childcare schedules, compare scheduled and actual hours, and review caregiver timesheets with downloadable PDF reports.",
      },
      { property: "og:title", content: "Family Calendar With Childcare Scheduling & Timesheets | Our Family Calendar" },
      {
        property: "og:description",
        content:
          "Keep family plans together, build monthly childcare schedules, compare scheduled and actual hours, and review caregiver timesheets with downloadable PDF reports.",
      },
      { property: "og:url", content: `${SITE_URL}/` },
      { property: "og:image", content: OG_IMAGE_URL },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
      { name: "twitter:image", content: OG_IMAGE_URL },
      { name: "robots", content: "index, follow" },
    ],
    links: [{ rel: "canonical", href: `${SITE_URL}/` }],
    scripts: [
      {
        type: "application/ld+json",
        children: JSON.stringify({
          "@context": "https://schema.org",
          "@type": "FAQPage",
          mainEntity: FAQ_ITEMS.map((item) => ({
            "@type": "Question",
            name: item.question,
            acceptedAnswer: { "@type": "Answer", text: item.answer },
          })),
        }),
      },
      {
        type: "application/ld+json",
        children: JSON.stringify({
          "@context": "https://schema.org",
          "@graph": [
            {
              "@type": "WebSite",
              name: "Our Family Calendar",
              url: `${SITE_URL}/`,
            },
            {
              "@type": "Organization",
              name: "Our Family Calendar",
              url: `${SITE_URL}/`,
              logo: `${SITE_URL}/launch-logo.png`,
            },
            {
              "@type": "SoftwareApplication",
              name: "Our Family Calendar",
              applicationCategory: "ProductivityApplication",
              operatingSystem: "Web",
              url: `${SITE_URL}/`,
              description:
                "A shared family calendar for activities, childcare scheduling and caregiver timesheets, on phone, tablet and computer.",
            },
          ],
        }),
      },
    ],
  }),
  component: LandingPage,
});

const GLANCE_FEATURES = [
  {
    icon: Palette,
    title: "Everyone has their own color",
    body: "Know who an activity belongs to without opening every event.",
  },
  {
    icon: Baby,
    title: "Childcare stays visible",
    body: "See babysitter or caregiver coverage alongside the rest of the family schedule.",
  },
  {
    icon: LayoutGrid,
    title: "Day, Week & Month views",
    body: "Zoom into today or see the entire family schedule.",
  },
  {
    icon: CalendarSync,
    title: "Google Calendar stays connected",
    body: "Keep using the calendars you already rely on.",
  },
];

const MOBILE_POINTS = [
  "Clear times and activities",
  "Family-member colors and initials",
  "Babysitter and caregiver coverage built into the schedule",
];

const STEPS = [
  {
    title: "Create your household",
    body: "Add parents, kids and anyone whose schedule matters.",
  },
  {
    title: "Connect your calendar",
    body: "Bring in Google Calendar events instead of rebuilding your schedule.",
  },
  {
    title: "Invite your family and caregivers",
    body: "Give each person the access they need.",
  },
  {
    title: "Everyone knows what's next",
    body: "Check upcoming plans, then review caregiver timesheets after scheduled shifts.",
  },
];


function AuthLoadingShell() {
  // SSR keeps public content intact; the head's presentation-only hint enables
  // this cover before first paint, not after hydration.
  return <StartupSplash className="auth-startup" />;
}

function LandingPage() {
  const navigate = useNavigate();
  // The landing copy has to be in the HTML a crawler receives, so the page
  // always renders it. A visitor who is already signed in gets the opaque splash
  // overlay on top until the session check sends them to their calendar.
  const [checking, setChecking] = useState(true);

  useEffect(() => {
    // Native welcome: warm the server-gated Apple availability for the sign-in screen.
    if (isNativeApp()) void prefetchAppleAvailability();
    // No stored session: skip the loader and show the page straight away
    // (the server can't read storage, so it always renders the loader first).
    if (!isNativeApp() && !hasCachedSession() && !isAuthReturn() && peekSessionStatus() !== true) {
      document.documentElement.classList.remove("session-startup");
      setChecking(false);
    }
    let active = true;
    const showPublicPage = () => {
      if (!active) return;
      document.documentElement.classList.remove("session-startup");
      setChecking(false);
    };
    // A stale hint or stalled session lookup cannot strand the public page.
    // Timeout reveals only public content; it never grants private access.
    withTimeout(getSessionStatus(), 10_000, "Session").then((signedIn) => {
      if (!active) return;
      if (signedIn) navigate({ to: "/today", replace: true });
      else showPublicPage();
    }, showPublicPage);
    return () => {
      active = false;
      document.documentElement.classList.remove("session-startup");
    };
  }, [navigate]);

  return (
    <>
      {!checking ? (
        <main className="native-welcome hidden flex-col items-center gap-3 bg-background text-foreground [.native-shell_&]:flex">
          <div className="min-h-0 w-full max-w-sm flex-1 overflow-y-auto overscroll-contain">
            <div className="flex min-h-full flex-col justify-center gap-5 py-1">
              <header className="text-center">
                <div className="flex items-center justify-center gap-2">
                  <a href="https://www.ourfamilycalendar.com" target="_blank" rel="noopener noreferrer" aria-label="Our Family Calendar website (opens in browser)" className="shrink-0 rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                    <img src={logoAsset.url} alt="Our Family Calendar logo" className="h-14 w-14 object-contain" />
                  </a>
                  <p className="font-display text-xl font-bold tracking-normal text-primary">Our Family Calendar</p>
                </div>
                <h1 className="mt-3 font-display text-3xl leading-tight font-bold tracking-normal text-primary">Life runs better together.</h1>
                <p className="mx-auto mt-2 max-w-xs text-sm leading-5">One place for family schedules, childcare and everything in between.</p>
              </header>

              <figure aria-label="Illustrative family calendar with fictional events" className="overflow-hidden rounded-lg border border-border bg-card shadow-soft">
                <figcaption className="flex items-center justify-between border-b border-border-soft px-3 py-2 text-xs">
                  <span className="flex items-center gap-1.5 font-bold text-primary"><CalendarDays className="h-3.5 w-3.5" aria-hidden />A week together</span>
                  <span className="text-muted-foreground">Sample schedule</span>
                </figcaption>
                <div className="grid grid-cols-3 divide-x divide-border-soft text-[11px] leading-4">
                  <div className="min-w-0 space-y-2 p-2">
                    <p className="text-center font-bold text-primary">Mon <span className="font-normal">14</span></p>
                    <div className="rounded border-l-2 border-member-sky bg-member-sky-soft px-1.5 py-1 text-member-sky-ink"><p className="font-bold">School drop-off</p><p>8–8:30a</p></div>
                    <div className="rounded border-l-2 border-member-sage bg-member-sage-soft px-1.5 py-1 text-member-sage-ink"><p className="font-bold">Soccer practice</p><p>4–5p</p></div>
                  </div>
                  <div className="min-w-0 space-y-2 p-2">
                    <p className="text-center font-bold text-primary">Tue <span className="font-normal">15</span></p>
                    <div className="rounded border-l-2 border-brand-blue bg-brand-blue-soft px-1.5 py-1 text-primary"><p className="font-bold">Alex · Work</p><p>9a–5p</p></div>
                    <div className="rounded border-l-2 border-coverage-strong bg-coverage px-1.5 py-1"><p className="font-bold">Jamie · Childcare</p><p>3–6p</p></div>
                  </div>
                  <div className="min-w-0 space-y-2 p-2">
                    <p className="text-center font-bold text-primary">Wed <span className="font-normal">16</span></p>
                    <div className="rounded border-l-2 border-member-rose bg-member-rose-soft px-1.5 py-1 text-member-rose-ink"><p className="font-bold">Dentist</p><p>10–10:30a</p></div>
                    <div className="rounded border-l-2 border-member-teal bg-member-teal-soft px-1.5 py-1 text-member-teal-ink"><p className="font-bold">Family dinner</p><p>6–7p</p></div>
                  </div>
                </div>
              </figure>

              <ul className="space-y-3">
                {[
                  { icon: CalendarDays, title: "Organize family life", body: "School, work, sports and appointments." },
                  { icon: CalendarSync, title: "Connect your calendars", body: "Bring your existing schedules together." },
                  { icon: Baby, title: "Simplify childcare", body: "Coordinate babysitters, nannies and shifts." },
                  { icon: Clock3, title: "Track hours with ease", body: "Manage caregiver timesheets and approvals." },
                ].map(({ icon: Icon, title, body }) => (
                  <li key={title} className="flex items-start gap-3">
                    <Icon className="mt-1 h-5 w-5 shrink-0 text-primary" aria-hidden />
                    <div className="min-w-0">
                      <p className="text-sm leading-5 font-bold text-primary">{title}</p>
                      <p className="text-xs leading-4">{body}</p>
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          </div>
          <div className="w-full max-w-sm shrink-0 pt-1">
            <Button asChild size="lg" className="h-12 w-full rounded-full text-base font-bold">
              <Link to="/auth" search={{ from: "welcome" }}>Continue<ArrowRight aria-hidden /></Link>
            </Button>
            <a href="https://www.ourfamilycalendar.com" target="_blank" rel="noopener noreferrer" className="mt-1 flex min-h-11 items-center justify-center rounded text-center text-xs text-primary underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" aria-label="Learn more at OurFamilyCalendar.com (opens in browser)">Learn more at OurFamilyCalendar.com</a>
          </div>
        </main>
      ) : null}
      {checking ? <AuthLoadingShell /> : null}
    <div className="min-h-screen bg-background [.native-shell_&]:hidden">
      <header className="mx-auto grid w-full max-w-6xl grid-cols-[minmax(0,1fr)_auto] items-center gap-3 px-4 py-4 sm:flex sm:justify-between sm:px-6 sm:py-5 lg:px-8">
        <div className="flex min-w-0 items-center gap-2.5">
          <img
            src={logoAsset.url}
            alt="Our Family Calendar logo"
            className="h-9 w-9 shrink-0 rounded-xl object-contain sm:h-10 sm:w-10"
          />
          <span className="truncate font-display text-base font-bold sm:text-lg">
            Our Family Calendar
          </span>
        </div>
        <nav className="flex shrink-0 items-center gap-1.5 sm:gap-2" aria-label="Account">
          <Link to="/about" className="px-2 text-sm font-bold text-muted-foreground hover:text-foreground sm:px-3">
            About Us
          </Link>
          <Link to="/auth" search={{ mode: "signin" }}>
            <Button
              variant="ghost"
              className="h-10 rounded-full px-3 font-bold sm:px-4"
              onClick={() => trackEvent("sign_in_click", { location: "header" })}
            >
              Sign in
            </Button>
          </Link>
          <Link to="/auth" search={{ mode: "signup" }} className="hidden sm:inline-flex">
            <Button className="h-10 rounded-full px-5 font-bold">Get started</Button>
          </Link>
        </nav>
      </header>

      <main>
        {/* Hero */}
        <section className="mx-auto grid max-w-6xl items-center gap-8 px-4 pb-14 pt-4 sm:px-6 sm:pt-8 lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)] lg:gap-10 lg:px-8 lg:pb-20">
          <div className="min-w-0">
            <p className="text-xs font-bold tracking-widest text-primary uppercase">
              Family scheduling, simplified
            </p>
            <h1 className="mt-3 font-display text-4xl leading-tight font-bold sm:text-5xl">
              The shared family calendar that keeps everyone on the same page.
            </h1>
            <p className="mt-4 max-w-xl text-base text-muted-foreground sm:text-lg">
              One color-coded calendar for school, sports, work and appointments — synced with
              Google Calendar, with your nanny or babysitter's shifts right alongside, and
              caregiver timesheets parents can review and confirm.
            </p>
            <div className="mt-5 flex flex-col items-start gap-2.5">
              <Link to="/auth" search={{ mode: "signup" }}>
                <Button
                  size="lg"
                  className="h-12 rounded-full px-6 font-bold"
                  onClick={() => trackEvent("start_family_calendar_click", { location: "hero" })}
                >
                  Start your family calendar
                </Button>
              </Link>
              <a
                href="https://apps.apple.com/app/id6828203595"
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <img
                  src={appStoreBadge.url}
                  alt="Download on the App Store"
                  width={119.66407}
                  height={40}
                  className="block h-auto w-[120px] sm:w-[135px]"
                />
              </a>
            </div>
            <p className="mt-3 text-sm text-muted-foreground">
              Works with Google Calendar · Invite caregivers · No special hardware required
            </p>
            <Link
              to="/caregiver"
              className="mt-4 flex max-w-xl items-center gap-3 rounded-2xl border border-border-soft bg-card p-4 shadow-soft transition-colors hover:bg-accent"
            >
              <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-accent">
                <Baby className="h-5 w-5 text-accent-foreground" aria-hidden />
              </span>
              <span className="min-w-0 flex-1 text-sm">
                <span className="block font-bold">Are you a babysitter or nanny?</span>
                <span className="block text-muted-foreground">Track your shifts and hours across families in your own workspace.</span>
              </span>
              <ArrowRight className="h-4 w-4 shrink-0 text-primary" aria-hidden />
            </Link>
          </div>
          <figure className="min-w-0 overflow-hidden rounded-3xl border border-border-soft bg-card shadow-lifted">
            <picture>
              <source media="(max-width: 639px)" srcSet="/images/marketing/shared-family-calendar-month-mobile.webp" width={390} height={844} />
              <img
                src="/images/marketing/shared-family-calendar-month.webp"
                alt="Our Family Calendar Month view showing a shared family schedule with color-coded events for each family member"
                width={1440}
                height={900}
                className="mx-auto block h-auto max-h-[80vh] w-auto max-w-full sm:w-full sm:max-h-none"
                loading="eager"
                fetchPriority="high"
                decoding="async"
              />
            </picture>
          </figure>
        </section>

        {/* Problem / value */}
        <section className="border-y border-border-soft bg-surface">
          <div className="mx-auto max-w-3xl px-4 py-14 text-center sm:px-6 sm:py-20 lg:px-8">
            <h2 className="font-display text-3xl font-bold sm:text-4xl">
              Family life gets complicated fast.
            </h2>
            <p className="mt-4 text-base text-muted-foreground sm:text-lg">
              School, sports, appointments, work schedules, childcare and last-minute changes end up
              spread across texts, calendars and conversations.
            </p>
            <p className="mt-8 font-display text-xl font-bold text-primary sm:text-2xl">
              "Everyone shouldn't need another text message to know what's happening."
            </p>
            <p className="mt-4 text-base text-muted-foreground sm:text-lg">
              Our Family Calendar gives your household one shared place to see what's next.
            </p>
            <p className="mt-4 text-sm text-muted-foreground">
              See how the{" "}
              <Link to="/features/family-calendar" className="font-semibold text-primary underline underline-offset-4">shared family calendar</Link>{" "}
              works, or{" "}
              <Link to="/best-shared-calendar-app" className="font-semibold text-primary underline underline-offset-4">compare shared calendar apps</Link>.
            </p>
          </div>
        </section>

        {/* See your family at a glance */}
        <section className="mx-auto max-w-6xl px-4 py-14 sm:px-6 sm:py-20 lg:px-8">
          <div className="max-w-2xl">
            <h2 className="font-display text-3xl font-bold sm:text-4xl">
              See your family at a glance
            </h2>
          </div>
          <div className="mt-8 grid gap-4 sm:mt-10 sm:grid-cols-2 sm:gap-6 lg:grid-cols-4">
            {GLANCE_FEATURES.map(({ icon: Icon, title, body }) => (
              <article
                key={title}
                className="rounded-3xl border border-border-soft bg-card p-6 shadow-soft sm:p-7"
              >
                <div className="grid h-11 w-11 place-items-center rounded-2xl bg-accent">
                  <Icon className="h-5 w-5 text-accent-foreground" aria-hidden />
                </div>
                <h3 className="mt-4 text-lg font-bold">{title}</h3>
                <p className="mt-2 text-sm leading-relaxed text-muted-foreground">{body}</p>
              </article>
            ))}
          </div>
        </section>

        {/* Monthly planning for changing childcare needs */}
        <section aria-labelledby="monthly-babysitter-heading" className="border-y border-border-soft bg-brand-teal-soft">
          <div className="mx-auto max-w-6xl px-4 py-14 sm:px-6 sm:py-20 lg:px-8">
            <p className="text-sm font-bold uppercase tracking-wide text-primary">Monthly Babysitter Schedule Builder</p>
            <h2 id="monthly-babysitter-heading" className="mt-3 max-w-3xl font-display text-3xl font-bold sm:text-4xl">
              Your work schedule changes. Your babysitter schedule can too.
            </h2>
            <p className="mt-4 max-w-3xl text-base text-foreground sm:text-lg">
              Perfect for families with rotating shifts, unpredictable work hours, or childcare needs that change every week. Build a monthly babysitter schedule, customize individual shifts, and see where you still need coverage.
            </p>
            <p className="mt-3 max-w-3xl text-sm text-muted-foreground">
              From nurses and physicians to any household with changing plans, start with a familiar pattern without forcing every week to look the same.
            </p>

            <div className="mt-8 grid items-start gap-8 lg:grid-cols-2 lg:gap-10">
              <div className="min-w-0">
                <h3 className="font-display text-xl font-bold">One event at a time—or a month in view</h3>
                <dl className="mt-4 space-y-4 border-l-2 border-brand-teal pl-5">
                  <div>
                    <dt className="font-bold">Individual shared-calendar events</dt>
                    <dd className="mt-1 text-sm leading-relaxed text-muted-foreground">Add and edit babysitting events directly as plans come up.</dd>
                  </div>
                  <div>
                    <dt className="font-bold">OFC’s Monthly Schedule Builder</dt>
                    <dd className="mt-1 text-sm leading-relaxed text-muted-foreground">Start from a reusable template, adjust shifts together in a private monthly draft, then review changes before publishing.</dd>
                  </div>
                </dl>
                <ul className="mt-6 grid gap-x-6 gap-y-3 sm:grid-cols-2">
                  {[
                    "Reusable weekly templates",
                    "Drag-and-drop shift adjustments",
                    "Available parent work-hour summaries",
                    "Check Coverage for potential gaps",
                    "Regular and substitute caregivers",
                    "Review & Publish your changes",
                  ].map((point) => (
                    <li key={point} className="flex min-w-0 items-start gap-2 text-sm font-semibold">
                      <Check className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden />
                      <span>{point}</span>
                    </li>
                  ))}
                </ul>
              </div>
              <figure className="min-w-0">
                <img
                  src={scheduleBuilderAsset.url}
                  alt="Our Family Calendar monthly Babysitter Schedule Builder with shifts assigned to two fictional caregivers."
                  width={1440}
                  height={1510}
                  className="block h-auto w-full rounded-lg border border-border-soft shadow-lifted"
                  loading="lazy"
                  decoding="async"
                />
                <figcaption className="mt-3 text-sm text-muted-foreground">Published shifts join the shared family calendar. Shown: the monthly Babysitter Schedule Builder draft.</figcaption>
              </figure>
            </div>

            <div className="mt-8 flex flex-col items-start gap-4">
              <Button asChild size="lg" className="h-auto min-h-12 max-w-full whitespace-normal rounded-full px-6 py-3 text-center font-bold">
                <Link to="/babysitter-schedule-template">Explore the Babysitter Schedule Builder<ArrowRight className="h-4 w-4 shrink-0" aria-hidden /></Link>
              </Button>
              <p className="max-w-3xl text-sm text-muted-foreground">Build and edit monthly schedules on desktop; view published shifts on phones and tablets. Check Coverage depends on available calendar information—review incomplete-data warnings and confirm caregiver availability.</p>
            </div>
          </div>
        </section>

        {/* Childcare & caregiver timesheets (SEO differentiator) */}
        <section
          id="childcare"
          className="mx-auto max-w-6xl px-4 py-14 sm:px-6 sm:py-20 lg:px-8"
        >
          <article className="rounded-3xl border border-border-soft bg-card p-6 shadow-soft sm:p-10">
            <div className="grid h-11 w-11 place-items-center rounded-2xl bg-accent">
              <Baby className="h-5 w-5 text-accent-foreground" aria-hidden />
            </div>
            <h2 className="mt-4 font-display text-3xl font-bold sm:text-4xl">
              More than a family calendar — childcare scheduling and timesheets in one place.
            </h2>
            <p className="mt-4 max-w-2xl text-base text-muted-foreground sm:text-lg">
              Plan babysitter and nanny shifts beside your family activities. Keep scheduled
              hours connected to actual hours, so parents and caregivers have a clear record to review.
            </p>
            <ol className="mt-6 grid gap-3 sm:grid-cols-3 sm:gap-4">
              {[
                {
                  title: "Schedule caregiver shifts",
                  body: "Plan recurring nanny shifts and occasional babysitter coverage alongside family activities.",
                },
                {
                  title: "Track scheduled and actual hours",
                  body: "Caregivers record their actual hours against the shifts you scheduled.",
                },
                {
                  title: "Review and confirm timesheets",
                  body: "Parents review each pay period and confirm the hours.",
                },
              ].map((step, index) => (
                <li
                  key={step.title}
                  className="rounded-2xl border border-border-soft bg-surface-muted p-5"
                >
                  <span className="grid h-8 w-8 place-items-center rounded-full bg-primary font-display text-sm font-bold text-primary-foreground">
                    {index + 1}
                  </span>
                  <h3 className="mt-3 text-base font-bold">{step.title}</h3>
                  <p className="mt-1 text-sm leading-relaxed text-muted-foreground">{step.body}</p>
                </li>
              ))}
            </ol>
            <div className="mt-7 grid gap-6 border-t border-border-soft pt-6 sm:grid-cols-2">
              <div>
                <h3 className="font-display text-xl font-bold">For Families</h3>
                <p className="mt-2 text-sm leading-relaxed text-muted-foreground">Assign shifts, compare scheduled and actual hours, and review submitted time cards in the owner Timesheets dashboard. Request corrections, confirm periods and keep history with PDF reports.</p>
                <Button asChild variant="outline" className="mt-4 h-auto min-h-11 w-full rounded-full px-4 py-3 font-bold whitespace-normal sm:w-auto">
                  <Link to="/features/childcare-scheduling">Explore family childcare tools <ArrowRight className="size-4 shrink-0" aria-hidden /></Link>
                </Button>
              </div>
              <div>
                <h3 className="font-display text-xl font-bold">For Babysitters &amp; Nannies</h3>
                <p className="mt-2 text-sm leading-relaxed text-muted-foreground">Manage color-coded shifts across families in a private workspace, without an invitation. The caregiver Timesheets dashboard keeps scheduled and actual hours and family-specific PDF reports together.</p>
                <Button asChild variant="outline" className="mt-4 h-auto min-h-11 w-full rounded-full px-4 py-3 font-bold whitespace-normal sm:w-auto">
                  <Link to="/caregiver">Explore caregiver scheduling &amp; hours <ArrowRight className="size-4 shrink-0" aria-hidden /></Link>
                </Button>
              </div>
            </div>
            <p className="mt-6 text-sm text-muted-foreground">Explore <Link to="/features/nanny-timesheets" className="font-semibold text-primary underline underline-offset-4">caregiver scheduling and timesheets, PDF generation and sharing</Link>, or <Link to="/au-pair-scheduling" className="font-semibold text-primary underline underline-offset-4">au pair scheduling and hours tracking</Link>. Download PDFs or share where supported; email drafts require manual attachment in browsers without file sharing.</p>
          </article>
        </section>

        {/* For independent caregivers */}
        <section id="for-caregivers" className="mx-auto max-w-6xl px-4 pb-14 sm:px-6 sm:pb-20 lg:px-8">
          <div className="rounded-3xl border border-border-soft bg-surface p-6 sm:p-10">
            <p className="text-xs font-bold tracking-widest text-primary uppercase">For babysitters &amp; nannies</p>
            <h2 className="mt-3 font-display text-3xl font-bold sm:text-4xl">Not a parent? Your own caregiver workspace.</h2>
            <p className="mt-4 max-w-2xl text-base text-muted-foreground sm:text-lg">
              If you babysit or nanny for one or more families, keep your own private schedule and hours. Families don't need an account, and your workspace stays separate from any household calendar.
            </p>
            <ul className="mt-6 grid gap-3 sm:grid-cols-3">
              {[
                { icon: Clock3, title: "Every shift, one schedule", body: "See your shifts across families in Today, Day, Week and Month views." },
                { icon: Check, title: "Scheduled and actual hours", body: "Start from scheduled hours, then edit the actual times after a shift." },
                { icon: Users, title: "Timesheets per family", body: "Weekly, biweekly or monthly PDF reports to download or share through supported options." },
              ].map(({ icon: Icon, title, body }) => (
                <li key={title} className="rounded-2xl border border-border-soft bg-card p-5 shadow-soft">
                  <Icon className="h-5 w-5 text-primary" aria-hidden />
                  <h3 className="mt-3 font-bold">{title}</h3>
                  <p className="mt-1 text-sm leading-relaxed text-muted-foreground">{body}</p>
                </li>
              ))}
            </ul>
            <Button asChild size="lg" className="mt-7 h-auto min-h-12 max-w-full whitespace-normal rounded-full px-6 py-3 font-bold">
              <Link to="/caregiver">See the caregiver app <ArrowRight className="h-4 w-4 shrink-0" aria-hidden /></Link>
            </Button>
          </div>
        </section>

        {/* Mobile showcase */}
        <section className="border-y border-border-soft bg-surface">
          <div className="mx-auto grid max-w-6xl items-center gap-8 px-4 py-14 sm:px-6 sm:py-20 lg:grid-cols-[minmax(0,6fr)_minmax(0,5fr)] lg:gap-12 lg:px-8">
            <div className="order-2 min-w-0 lg:order-1">
              <img
                src="/images/marketing/family-calendar-today-agenda.webp"
                alt="Our Family Calendar Today agenda on a phone showing the day's activities, times, family members and babysitter coverage"
                width={390}
                height={844}
                className="mx-auto block h-auto w-72 max-w-full rounded-3xl border border-border-soft shadow-lifted sm:w-80"
                loading="lazy"
                decoding="async"
              />
            </div>
            <div className="order-1 min-w-0 lg:order-2">
              <h2 className="font-display text-3xl font-bold sm:text-4xl">
                Know what's happening today.
              </h2>
              <p className="mt-4 text-base text-muted-foreground sm:text-lg">
                See activities, times, family members and childcare coverage in one clear daily view
                — wherever you are.
              </p>
              <ul className="mt-6 space-y-3">
                {MOBILE_POINTS.map((point) => (
                  <li key={point} className="flex items-start gap-3">
                    <span className="mt-0.5 grid h-6 w-6 shrink-0 place-items-center rounded-full bg-success-soft">
                      <Check className="h-3.5 w-3.5 text-success" aria-hidden />
                    </span>
                    <span className="text-sm font-semibold sm:text-base">{point}</span>
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </section>

        {/* Caregiver differentiation */}
        <section className="mx-auto max-w-6xl px-4 py-14 sm:px-6 sm:py-20 lg:px-8">
          <div className="grid items-center gap-8 lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)] lg:gap-12">
            <div className="min-w-0">
              <h2 className="font-display text-3xl font-bold sm:text-4xl">
                Built for more than just Mom and Dad.
              </h2>
              <p className="mt-4 text-base text-muted-foreground sm:text-lg">
                Invite grandparents, babysitters and other caregivers with exactly the access
                they need — and nothing more.
              </p>
            </div>
            <ul className="grid gap-3 sm:grid-cols-2">
              {[
                { icon: UserPlus, label: "Invite caregivers" },
                { icon: ShieldCheck, label: "Keep your household private" },
                { icon: Users, label: "Control who can make changes" },
                { icon: Clock3, label: "Give everyone the schedule information they need" },
              ].map(({ icon: Icon, label }) => (
                <li
                  key={label}
                  className="flex items-start gap-3 rounded-2xl border border-border-soft bg-card p-4 shadow-soft"
                >
                  <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-accent">
                    <Icon className="h-4 w-4 text-accent-foreground" aria-hidden />
                  </span>
                  <span className="pt-1.5 text-sm font-semibold">{label}</span>
                </li>
              ))}
            </ul>
          </div>
        </section>

        {/* How it works */}
        <section className="border-y border-border-soft bg-surface">
          <div className="mx-auto max-w-6xl px-4 py-14 sm:px-6 sm:py-20 lg:px-8">
            <h2 className="font-display text-3xl font-bold sm:text-4xl">
              Set up your family in minutes
            </h2>
            <ol className="mt-8 grid gap-4 sm:mt-10 sm:grid-cols-2 sm:gap-6 lg:grid-cols-4">
              {STEPS.map((step, index) => (
                <li
                  key={step.title}
                  className="rounded-3xl border border-border-soft bg-card p-6 shadow-soft"
                >
                  <span className="grid h-9 w-9 place-items-center rounded-full bg-primary font-display text-base font-bold text-primary-foreground">
                    {index + 1}
                  </span>
                  <h3 className="mt-4 text-base font-bold">{step.title}</h3>
                  <p className="mt-1.5 text-sm leading-relaxed text-muted-foreground">
                    {step.body}
                  </p>
                </li>
              ))}
            </ol>
          </div>
        </section>

        {/* Comparison */}
        <section className="mx-auto max-w-6xl px-4 py-14 sm:px-6 sm:py-20 lg:px-8">
          <div className="max-w-2xl">
            <h2 className="font-display text-3xl font-bold sm:text-4xl">
              More than a shared calendar
            </h2>
          </div>

          <div className="mt-6 max-w-3xl">
            <p className="text-base text-muted-foreground sm:text-lg">
              A calendar tells you when childcare is planned. Text messages can coordinate changes,
              and a spreadsheet can record hours. Our Family Calendar connects those steps:
              scheduled shifts prefill time cards, caregivers record actual hours, and parents
              review and confirm them without matching separate records by hand.
            </p>
            <p className="mt-4 text-sm text-muted-foreground">
              See the full{" "}
              <Link
                to="/cozi-skylight-alternative"
                className="font-semibold text-primary underline underline-offset-4"
              >
                comparison with Cozi and Skylight
              </Link>
              .
            </p>
          </div>
        </section>

        {/* Email summaries */}
        <section className="border-y border-border-soft bg-surface">
          <div className="mx-auto flex max-w-3xl flex-col items-center px-4 py-14 text-center sm:px-6 sm:py-20 lg:px-8">
            <span className="grid h-14 w-14 place-items-center rounded-2xl bg-accent shadow-soft">
              <Mail className="h-6 w-6 text-accent-foreground" aria-hidden />
            </span>
            <h2 className="mt-6 font-display text-3xl font-bold sm:text-4xl">
              Your calendar can come to you.
            </h2>
            <p className="mt-4 text-base text-muted-foreground sm:text-lg">
              Daily, weekly and monthly family summaries help everyone see what's ahead without
              constantly checking another app.
            </p>
          </div>
        </section>

        {/* FAQ */}
        <section className="mx-auto max-w-3xl px-4 py-14 sm:px-6 sm:py-20 lg:px-8">
          <h2 className="font-display text-3xl font-bold sm:text-4xl">Questions, answered</h2>
          <div className="mt-8 space-y-3">
            {FAQ_ITEMS.map((item) => (
              <details
                key={item.question}
                className="group rounded-2xl border border-border-soft bg-card px-5 py-4 shadow-soft"
              >
                <summary className="flex cursor-pointer list-none items-center justify-between gap-4 text-base font-bold [&::-webkit-details-marker]:hidden">
                  {item.question}
                  <ArrowRight
                    className="h-4 w-4 shrink-0 rotate-90 text-muted-foreground transition-transform group-open:-rotate-90"
                    aria-hidden
                  />
                </summary>
                <p className="mt-3 text-sm leading-relaxed text-muted-foreground">{item.answer}</p>
              </details>
            ))}
          </div>
        </section>

        {/* Final CTA */}
        <section className="px-4 pb-16 sm:px-6 sm:pb-24 lg:px-8">
          <div className="mx-auto max-w-4xl rounded-4xl border border-border-soft bg-primary px-6 py-12 text-center shadow-lifted sm:px-10 sm:py-16">
            <CalendarDays className="mx-auto h-8 w-8 text-primary-foreground/80" aria-hidden />
            <h2 className="mt-4 font-display text-3xl font-bold text-primary-foreground sm:text-4xl">
              Less coordinating. More knowing.
            </h2>
            <p className="mx-auto mt-3 max-w-xl text-base text-primary-foreground/85 sm:text-lg">
              One shared place for school, activities, appointments, work and childcare.
            </p>
            <div className="mt-7">
              <Link to="/auth" search={{ mode: "signup" }}>
                <Button
                  size="lg"
                  variant="secondary"
                  className="h-12 rounded-full bg-primary-foreground px-7 font-bold text-primary hover:bg-primary-foreground/90"
                >
                  Create your family calendar
                </Button>
              </Link>
            </div>
            <p className="mt-4 text-sm text-primary-foreground/75">
              Get started in minutes. Invite your family when you're ready.
            </p>
          </div>
        </section>
      </main>

      <LegalFooter />
    </div>
    </>
  );
}
