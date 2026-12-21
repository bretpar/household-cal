import { useEffect } from "react";
import { useLocation, useRouter } from "@tanstack/react-router";

import { hasGtmContainer, initAnalytics, preparePublicPage } from "@/lib/analytics";
import { isPublicAnalyticsPath, privacyBoundaryRequiresReload } from "@/lib/analytics-policy";
import { onConsentChange } from "@/lib/consent";

/** Owns GTM consent refresh and the boundary between public pages and private routes. */
export function AnalyticsManager() {
  const router = useRouter();
  const pathname = useLocation({ select: (location) => location.pathname });

  useEffect(() => {
    initAnalytics();
    return onConsentChange(initAnalytics);
  }, [pathname]);

  useEffect(
    () =>
      router.history.block({
        blockerFn: ({ nextLocation }) => {
          const loaded = hasGtmContainer();
          if (!privacyBoundaryRequiresReload(loaded, nextLocation.pathname)) {
            if (loaded && isPublicAnalyticsPath(nextLocation.pathname)) {
              preparePublicPage(nextLocation.pathname);
            }
            return true;
          }
          // GTM's history listener must never observe a private or credential-bearing URL.
          // A full navigation discards the container before that route can be committed.
          window.location.assign(nextLocation.href);
          return false;
        },
      }),
    [router],
  );

  return null;
}
