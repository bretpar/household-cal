export const GTM_CONTAINER_ID = "GTM-5M7D69XN";

const PUBLIC_ANALYTICS_PATHS = new Set([
  "/",
  "/about",
  "/privacy",
  "/terms",
  "/caregiver",
  "/au-pair-scheduling",
  "/babysitter-schedule-template",
  "/best-shared-calendar-app",
  "/cozi-skylight-alternative",
  "/features/family-calendar",
  "/features/childcare-scheduling",
  "/features/nanny-timesheets",
]);

export type AnalyticsEventName = "sign_in_click" | "start_family_calendar_click";
export type AnalyticsEventLocation = "header" | "hero";

export function isPublicAnalyticsPath(pathname: string): boolean {
  const normalized = pathname.length > 1 ? pathname.replace(/\/+$/, "") : pathname;
  return PUBLIC_ANALYTICS_PATHS.has(normalized);
}

export function isProductionWebHost(hostname: string, protocol: string): boolean {
  return (
    protocol === "https:" &&
    (hostname === "ourfamilycalendar.com" || hostname === "www.ourfamilycalendar.com")
  );
}

export function analyticsEligible(input: {
  hostname: string;
  protocol: string;
  pathname: string;
  native: boolean;
}): boolean {
  return (
    !input.native &&
    isProductionWebHost(input.hostname, input.protocol) &&
    isPublicAnalyticsPath(input.pathname)
  );
}

export function privacyBoundaryRequiresReload(
  containerInstalled: boolean,
  nextPathname: string,
): boolean {
  return containerInstalled && !isPublicAnalyticsPath(nextPathname);
}

export function pathOnlyUrl(origin: string, pathname: string): string {
  return new URL(pathname, origin).toString();
}

export function sanitizedPublicReferrer(raw: string): string {
  try {
    const referrer = new URL(raw);
    if (
      !isProductionWebHost(referrer.hostname, referrer.protocol) ||
      !isPublicAnalyticsPath(referrer.pathname)
    ) {
      return "";
    }
    return pathOnlyUrl(referrer.origin, referrer.pathname);
  } catch {
    return "";
  }
}

/** Only these fixed fields may leave the app as a custom analytics event. */
export function analyticsEventPayload(
  event: AnalyticsEventName,
  location: AnalyticsEventLocation,
): { event: AnalyticsEventName; location: AnalyticsEventLocation } {
  return { event, location };
}
