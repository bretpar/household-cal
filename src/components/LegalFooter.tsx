import { AppStoreBadge } from "@/components/AppStoreBadge";
import { Link } from "@tanstack/react-router";

import { CookieSettingsButton } from "@/components/CookieConsent";

export function LegalFooter({ marketing = false }: { marketing?: boolean }) {
  const year = new Date().getFullYear();

  return (
    <footer className="border-t border-border-soft bg-surface">
      <div className="mx-auto flex max-w-6xl flex-col items-start justify-between gap-4 px-4 py-3 text-[11px] text-muted-foreground sm:flex-row sm:items-center lg:px-8">
        {marketing && (
          <div className="flex shrink-0 flex-col items-start gap-1">
            <AppStoreBadge />
            <span>Available for iPhone and iPad</span>
          </div>
        )}
        <span>© {year} Parker Med LLC. Our Family Calendar is a product of Parker Med LLC.</span>
        <nav className="flex flex-wrap items-center justify-end gap-x-4 gap-y-1">
          <Link to="/features/family-calendar" className="hover:text-foreground">
            Family calendar
          </Link>
          <Link to="/features/childcare-scheduling" className="hover:text-foreground">
            Childcare scheduling
          </Link>
          <Link to="/au-pair-scheduling" className="hover:text-foreground">
            Au pair scheduling
          </Link>
          <Link to="/caregiver" className="hover:text-foreground">
            For babysitters &amp; nannies
          </Link>
          <Link to="/best-shared-calendar-app" className="hover:text-foreground">
            Compare
          </Link>
          <Link to="/about" className="hover:text-foreground">
            About Us
          </Link>
          <Link to="/privacy" className="hover:text-foreground">
            Privacy
          </Link>
          <CookieSettingsButton />
          <Link to="/terms" className="hover:text-foreground">
            Terms
          </Link>
        </nav>
      </div>
    </footer>
  );
}
