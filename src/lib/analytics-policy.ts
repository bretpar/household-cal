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

const SAFE_CAMPAIGN_KEYS = [
  "utm_source",
  "utm_medium",
  "utm_campaign",
  "utm_term",
  "utm_content",
  "utm_id",
] as const;
// Plain campaign labels only: no "@", "/", "=" or long opaque strings that could carry
// an email address, a URL or a token.
const SAFE_CAMPAIGN_VALUE = /^[A-Za-z0-9._~ -]{1,100}$/;

function campaignEntries(search: string): [string, string][] | null {
  const entries: [string, string][] = [];
  for (const [key, value] of new URLSearchParams(search)) {
    if (!(SAFE_CAMPAIGN_KEYS as readonly string[]).includes(key)) return null;
    if (!SAFE_CAMPAIGN_VALUE.test(value)) return null;
    if (entries.some(([seen]) => seen === key)) return null;
    entries.push([key, value]);
  }
  return entries;
}

/** A query string is measurable only when it holds nothing but safe UTM campaign labels. */
export function hasOnlySafeCampaignParams(search: string): boolean {
  return campaignEntries(search) !== null;
}

/** The safe UTM labels in a stable order, or "" when there are none or any is unsafe. */
export function safeCampaignQuery(search: string): string {
  const entries = campaignEntries(search);
  if (!entries || entries.length === 0) return "";
  const params = new URLSearchParams();
  for (const key of SAFE_CAMPAIGN_KEYS) {
    const value = entries.find(([name]) => name === key)?.[1];
    if (value !== undefined) params.set(key, value);
  }
  return `?${params.toString()}`;
}

// Recognized social click identifiers are discarded, never measured or retained.
const SOCIAL_TRACKING_KEYS = new Set(["fbclid", "igshid", "ttclid", "twclid", "li_fat_id"]);

/** A safe public landing address after removing recognized social identifiers.
 * null means leave the actual URL untouched and do not measure it.
 */
export function cleanedPublicLandingSearch(location: {
  pathname: string;
  search: string;
  hash: string;
}): string | null {
  if (!isPublicAnalyticsPath(location.pathname) || location.hash.includes("=")) return null;
  const params = new URLSearchParams(location.search);
  let removed = false;
  for (const key of SOCIAL_TRACKING_KEYS) {
    if (params.has(key)) {
      params.delete(key);
      removed = true;
    }
  }
  if (!hasOnlySafeCampaignParams(params.toString())) return null;
  // Preserve untouched URLs when no social parameter was present.
  return removed ? safeCampaignQuery(params.toString()) : location.search;
}

/**
 * A public page whose address carries nothing sensitive: no query parameters other
 * than safe UTM labels, and no key/value fragment such as a sign-in callback.
 */
export function isPublicAnalyticsLocation(location: {
  pathname: string;
  search: string;
  hash: string;
}): boolean {
  return (
    isPublicAnalyticsPath(location.pathname) &&
    hasOnlySafeCampaignParams(location.search) &&
    !location.hash.includes("=")
  );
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
  search?: string;
  hash?: string;
  native: boolean;
  /** A stored sign-in session: signed-in visitors are never measured. */
  signedIn?: boolean;
}): boolean {
  return (
    !input.native &&
    input.signedIn !== true &&
    isProductionWebHost(input.hostname, input.protocol) &&
    isPublicAnalyticsLocation({
      pathname: input.pathname,
      search: input.search ?? "",
      hash: input.hash ?? "",
    })
  );
}

export function pathOnlyUrl(origin: string, pathname: string): string {
  return new URL(pathname, origin).toString();
}

/** The measured page address: the path plus safe UTM campaign labels, nothing else. */
export function measuredPageUrl(origin: string, pathname: string, search: string): string {
  return `${pathOnlyUrl(origin, pathname)}${safeCampaignQuery(search)}`;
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
