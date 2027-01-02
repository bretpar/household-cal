import { smartAppBanner } from "@/lib/app-store";
import { createFileRoute, Link } from "@tanstack/react-router";

import logoAsset from "@/assets/logo.png.asset.json";
import { Button } from "@/components/ui/button";
import { LegalFooter } from "@/components/LegalFooter";
import { SITE_URL, linkClass } from "@/components/MarketingFeaturePage";
import { SUPPORT_EMAIL } from "@/lib/support-contact";

const TITLE = "About Us | Our Family Calendar";
const DESCRIPTION =
  "Discover the story behind Our Family Calendar, a Seattle-based family scheduling and childcare coordination platform built by a parent for busy families.";
const URL = `${SITE_URL}/about`;

export const Route = createFileRoute("/about")({
  head: () => ({
    meta: [
      smartAppBanner,
      { title: TITLE },
      { name: "description", content: DESCRIPTION },
      { property: "og:title", content: TITLE },
      { property: "og:description", content: DESCRIPTION },
      { property: "og:url", content: URL },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
      { name: "robots", content: "index, follow" },
    ],
    links: [{ rel: "canonical", href: URL }],
    scripts: [
      {
        type: "application/ld+json",
        children: JSON.stringify({
          "@context": "https://schema.org",
          "@type": "AboutPage",
          name: TITLE,
          url: URL,
          description: DESCRIPTION,
        }),
      },
    ],
  }),
  component: AboutPage,
});

function AboutPage() {
  const mail = (
    <a href={`mailto:${SUPPORT_EMAIL}`} className={linkClass}>
      {SUPPORT_EMAIL}
    </a>
  );
  return (
    <div className="min-h-screen bg-background">
      <header className="mx-auto grid w-full max-w-6xl grid-cols-[minmax(0,1fr)_auto] items-center gap-3 px-4 py-4 sm:flex sm:justify-between sm:px-6 sm:py-5 lg:px-8">
        <Link to="/" className="flex min-w-0 items-center gap-2">
          <img src={logoAsset.url} alt="Our Family Calendar logo" className="h-9 w-9 shrink-0 rounded-xl object-contain sm:h-10 sm:w-10" />
          <span className="truncate font-display text-sm font-bold sm:text-lg">Our Family Calendar</span>
        </Link>
        <Button asChild className="h-11 shrink-0 rounded-full px-4 font-bold">
          <Link to="/auth" search={{ mode: "signup" }}>Get started</Link>
        </Button>
      </header>

      <main>
        <section className="mx-auto max-w-3xl px-4 pb-12 pt-8 text-center sm:px-6 sm:pt-14">
          <p className="text-sm font-bold uppercase tracking-wide text-primary">About Us</p>
          <h1 className="mt-3 font-display text-4xl font-bold sm:text-5xl">Built by a parent, for busy families.</h1>
          <p className="mx-auto mt-5 max-w-xl text-base italic text-muted-foreground sm:text-lg">
            Born in Seattle. Built for the everyday challenges of family life.
          </p>
        </section>

        <article className="mx-auto max-w-2xl space-y-14 px-4 pb-16 text-base leading-relaxed text-muted-foreground sm:px-6 sm:text-lg">
          <section className="space-y-4">
            <h2 className="border-l-4 border-primary pl-4 font-display text-2xl font-bold text-foreground sm:text-3xl">Our Story</h2>
            <p>
              As a family of five living in Northeast Seattle, we know how challenging it can be to keep everyone's
              schedules organized. Between irregular work hours, school, sports, kids' activities, and coordinating
              childcare, managing our family calendar often felt like a job of its own.
            </p>
            <p>
              Our Family Calendar started as a simple solution to that problem. We wanted one place where we could
              coordinate our schedules, plan childcare, and keep everyone on the same page.
            </p>
            <p>As we continued using it, we realized that other families and caregivers could benefit from it too.</p>
          </section>

          <section className="space-y-4">
            <h2 className="border-l-4 border-primary pl-4 font-display text-2xl font-bold text-foreground sm:text-3xl">More Than Just a Calendar</h2>
            <p>
              Our Family Calendar has grown into a platform that helps families and caregivers organize their daily
              lives, coordinate babysitter and nanny schedules, identify childcare coverage gaps, and simplify
              timesheets.
            </p>
            <p>
              Whether you're a busy parent, a nanny working with multiple families, or a babysitter managing your own
              schedule, our goal is to make everyday scheduling a little easier.
            </p>
          </section>

          <section className="space-y-4">
            <h2 className="border-l-4 border-primary pl-4 font-display text-2xl font-bold text-foreground sm:text-3xl">Built Around Real Family Life</h2>
            <p>
              We're an independent, Seattle-based business building a product around the needs of real families.
              We're always looking for ways to improve and welcome feedback from parents and caregivers.
            </p>
            <div className="rounded-3xl border border-border-soft bg-card px-6 py-5 shadow-soft">
              <p className="font-display text-lg font-bold text-foreground">Brendan Parker</p>
              <p className="text-sm">Founder, Our Family Calendar</p>
            </div>
          </section>

          <section className="space-y-4">
            <h2 className="border-l-4 border-primary pl-4 font-display text-2xl font-bold text-foreground sm:text-3xl">Community &amp; Partnerships</h2>
            <p>
              We believe that supporting families starts with building stronger connections within our community. We
              welcome opportunities to collaborate with childcare organizations, nanny agencies, parenting groups, and
              other businesses that share our mission of making family life easier.
            </p>
            <p>Interested in working together? We'd love to hear from you.</p>
            <p>Contact: {mail}</p>
          </section>
        </article>

        <section className="px-4 pb-16 sm:px-6 sm:pb-24">
          <div className="mx-auto max-w-3xl rounded-4xl border border-border-soft bg-primary px-6 py-12 text-center shadow-lifted sm:px-10">
            <h2 className="font-display text-3xl font-bold text-primary-foreground sm:text-4xl">Make family scheduling easier</h2>
            <p className="mx-auto mt-3 max-w-xl text-base text-primary-foreground/85 sm:text-lg">
              One place for family plans, childcare and caregiver hours.
            </p>
            <Button asChild size="lg" variant="secondary" className="mt-7 h-12 rounded-full bg-primary-foreground px-7 font-bold text-primary hover:bg-primary-foreground/90">
              <Link to="/auth" search={{ mode: "signup" }}>Get started</Link>
            </Button>
          </div>
        </section>
      </main>

      <LegalFooter marketing />
    </div>
  );
}
