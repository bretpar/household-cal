// Production public-web Google Tag Manager wiring. The former direct GA4
// loader is intentionally replaced so the two integrations cannot double-count.
import {
  analyticsEligible,
  analyticsEventPayload,
  cleanedPublicLandingSearch,
  GTM_CONTAINER_ID,
  isPublicAnalyticsLocation,
  isPublicAnalyticsPath,
  measuredPageUrl,
  sanitizedPublicReferrer,
  type AnalyticsEventLocation,
  type AnalyticsEventName,
} from "@/lib/analytics-policy";
import { canTrack, effectiveChoice, onConsentChange, saveChoices } from "@/lib/consent";
import { isNativeApp } from "@/lib/native-auth";
import { hasCachedSession } from "@/lib/session-hint";

declare global {
  interface Window {
    dataLayer?: unknown[];
    gtag?: (...args: unknown[]) => void;
  }
}

let containerInstalled = false;
let trackingPermitted = false;
let requestVersion = 0;
let withdrawalReloadRequested = false;

const containerListeners = new Set<() => void>();

function currentPathIsEligible(): boolean {
  const search = cleanedPublicLandingSearch(window.location);
  if (search === null) return false;
  return analyticsEligible({
    hostname: window.location.hostname,
    protocol: window.location.protocol,
    pathname: window.location.pathname,
    search,
    hash: window.location.hash,
    native: isNativeApp(),
    // A signed-in visitor is on their way into the app: never load a container
    // that would then force a reload at the private-route boundary.
    signedIn: hasCachedSession(),
  });
}

export function preparePublicPage(pathname: string, search = ""): void {
  if (withdrawalReloadRequested || effectiveChoice("analytics") !== "granted") return;
  if (!isPublicAnalyticsLocation({ pathname, search, hash: "" })) return;
  window.dataLayer = window.dataLayer || [];
  window.gtag =
    window.gtag ??
    ((...args: unknown[]) => {
      window.dataLayer?.push(args);
    });
  window.gtag("set", {
    page_location: measuredPageUrl(window.location.origin, pathname, search),
    page_path: pathname,
    page_referrer: sanitizedPublicReferrer(document.referrer),
  });
}

function markContainerInstalled(): void {
  containerInstalled = true;
  // Stay subscribed for this document's lifetime, including React effect handoffs.
  onConsentChange(initAnalytics);
  for (const listener of containerListeners) listener();
}

/** Notifies when a container becomes active, so the route boundary registers only then. */
export function onContainerChange(listener: () => void): () => void {
  containerListeners.add(listener);
  return () => {
    containerListeners.delete(listener);
  };
}

/** Google's official GTM web snippet, loaded only after the privacy gates pass. */
function installGoogleTagManager(): void {
  if (containerInstalled) return;
  const existing = document.querySelector<HTMLScriptElement>(
    `script[src*="googletagmanager.com/gtm.js?id=${GTM_CONTAINER_ID}"]`,
  );
  if (existing) {
    markContainerInstalled();
    return;
  }

  markContainerInstalled();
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

/**
 * Fire-and-forget: returns synchronously, never throws and never awaits, so it
 * cannot hold up sign-in, session hydration or app readiness.
 */
export function initAnalytics(): void {
  if (typeof window === "undefined") return;
  const version = ++requestVersion;
  try {
    if (withdrawalReloadRequested) return;
    // A container is only ever installed after the location lookup finished, so a
    // missing permission here is a real withdrawal, never an unresolved default.
    if (containerInstalled && effectiveChoice("analytics") !== "granted") {
      trackingPermitted = false;
      if (!isNativeApp()) {
        // Set the latch before persisting: saveChoices synchronously notifies listeners.
        // Denial survives the new document; that document installs no GTM and never reloads.
        withdrawalReloadRequested = true;
        try {
          saveChoices({ analytics: "denied" });
        } finally {
          window.location.reload();
        }
      }
      return;
    }
    if (!currentPathIsEligible()) {
      trackingPermitted = false;
      return;
    }
    void canTrack("analytics").then(
      (permitted) => {
        if (version !== requestVersion) return;
        try {
          trackingPermitted =
            permitted && effectiveChoice("analytics") === "granted" && currentPathIsEligible();
          if (trackingPermitted) {
            const search = cleanedPublicLandingSearch(window.location);
            if (search === null) return;
            if (search !== window.location.search) {
              // Preserve router/session history state. Never rewrite private or callback URLs.
              window.history.replaceState(
                window.history.state,
                "",
                `${window.location.pathname}${search}${window.location.hash}`,
              );
            }
            // Only initialize GTM after the actual browser address has been cleaned.
            preparePublicPage(window.location.pathname, window.location.search);
            installGoogleTagManager();
          }
        } catch {
          trackingPermitted = false;
        }
      },
      () => {
        if (version === requestVersion) trackingPermitted = false;
      },
    );
  } catch {
    trackingPermitted = false;
  }
}

export function hasGtmContainer(): boolean {
  return containerInstalled;
}

function canSendEvent(): boolean {
  return !(
    typeof window === "undefined" ||
    !containerInstalled ||
    !trackingPermitted ||
    withdrawalReloadRequested ||
    effectiveChoice("analytics") !== "granted" ||
    !currentPathIsEligible()
  );
}

export function trackAppStoreClick(): void {
  if (!canSendEvent()) return;
  const path = window.location.pathname.replace(/\/+$/, "") || "/";
  if (!isPublicAnalyticsPath(path) || path === "/privacy" || path === "/terms") return;
  const page = path === "/" ? "home" : path.slice(1).replaceAll("/", "_");
  window.dataLayer?.push({ event: "app_store_click", marketing_page: page });
}

export function trackEvent(
  eventName: AnalyticsEventName,
  params: { location: AnalyticsEventLocation },
): void {
  if (!canSendEvent()) return;
  window.dataLayer?.push(analyticsEventPayload(eventName, params.location));
}
