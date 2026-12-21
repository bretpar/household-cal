// Production public-web Google Tag Manager wiring. The former direct GA4
// loader is intentionally replaced so the two integrations cannot double-count.
import {
  analyticsEligible,
  analyticsEventPayload,
  GTM_CONTAINER_ID,
  isPublicAnalyticsPath,
  pathOnlyUrl,
  sanitizedPublicReferrer,
  type AnalyticsEventLocation,
  type AnalyticsEventName,
} from "@/lib/analytics-policy";
import { canTrack, readChoice } from "@/lib/consent";
import { isNativeApp } from "@/lib/native-auth";

declare global {
  interface Window {
    dataLayer?: unknown[];
    gtag?: (...args: unknown[]) => void;
  }
}

let containerInstalled = false;
let trackingPermitted = false;
let requestVersion = 0;

function currentPathIsEligible(): boolean {
  return (
    analyticsEligible({
      hostname: window.location.hostname,
      protocol: window.location.protocol,
      pathname: window.location.pathname,
      native: isNativeApp(),
    }) &&
    // A history change must never carry a loaded container into an account or callback URL.
    isPublicAnalyticsPath(window.location.pathname)
  );
}

export function preparePublicPage(pathname: string): void {
  if (!isPublicAnalyticsPath(pathname)) return;
  window.dataLayer = window.dataLayer || [];
  window.gtag =
    window.gtag ??
    ((...args: unknown[]) => {
      window.dataLayer?.push(args);
    });
  window.gtag("set", {
    page_location: pathOnlyUrl(window.location.origin, pathname),
    page_path: pathname,
    page_referrer: sanitizedPublicReferrer(document.referrer),
  });
}

/** Google's official GTM web snippet, loaded only after the privacy gates pass. */
function installGoogleTagManager(): void {
  if (containerInstalled) return;
  const existing = document.querySelector<HTMLScriptElement>(
    `script[src*="googletagmanager.com/gtm.js?id=${GTM_CONTAINER_ID}"]`,
  );
  if (existing) {
    containerInstalled = true;
    return;
  }

  containerInstalled = true;
  window.dataLayer = window.dataLayer || [];
  window.dataLayer.push({ "gtm.start": new Date().getTime(), event: "gtm.js" });
  const firstScript = document.getElementsByTagName("script")[0];
  const script = document.createElement("script");
  script.id = "ofc-google-tag-manager";
  script.async = true;
  script.src = `https://www.googletagmanager.com/gtm.js?id=${encodeURIComponent(GTM_CONTAINER_ID)}`;
  if (firstScript?.parentNode) firstScript.parentNode.insertBefore(script, firstScript);
  else document.head.appendChild(script);

  // Deliberately no <noscript> iframe: it cannot respect a stored consent choice
  // or the public-route boundary when JavaScript is unavailable.
}

export function initAnalytics(): void {
  if (typeof window === "undefined") return;
  const version = ++requestVersion;
  if (!currentPathIsEligible()) {
    trackingPermitted = false;
    return;
  }
  preparePublicPage(window.location.pathname);

  void canTrack("analytics").then(
    (permitted) => {
      if (version !== requestVersion) return;
      trackingPermitted = permitted && currentPathIsEligible();
      if (trackingPermitted) installGoogleTagManager();
    },
    () => {
      if (version === requestVersion) trackingPermitted = false;
    },
  );
}

export function hasGtmContainer(): boolean {
  return containerInstalled;
}

export function trackEvent(
  eventName: AnalyticsEventName,
  params: { location: AnalyticsEventLocation },
): void {
  if (
    typeof window === "undefined" ||
    !containerInstalled ||
    !trackingPermitted ||
    readChoice("analytics") === "denied" ||
    !currentPathIsEligible()
  ) {
    return;
  }
  window.dataLayer?.push(analyticsEventPayload(eventName, params.location));
}
