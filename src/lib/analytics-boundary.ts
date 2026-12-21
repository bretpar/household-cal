import type { BlockerFn, RouterHistory } from "@tanstack/history";

import { isPublicAnalyticsLocation } from "@/lib/analytics-policy";

export type PrivacyBoundaryDeps = {
  /** True once a GTM container has been loaded into this document. */
  containerActive: () => boolean;
  native: () => boolean;
  /** Replaces the client-side navigation with a full-document load. */
  reload: (href: string) => void;
  preparePublicPage: (pathname: string, search: string) => void;
};

/**
 * TanStack history blocks a navigation when the blocker returns `true`.
 * Permitted navigation therefore returns `false`; only a navigation that is
 * replaced by a full-document reload returns `true`.
 */
export function privacyBoundaryBlocker(deps: PrivacyBoundaryDeps): BlockerFn {
  return ({ nextLocation }) => {
    try {
      if (deps.native() || !deps.containerActive()) return false;
      if (isPublicAnalyticsLocation(nextLocation)) {
        deps.preparePublicPage(nextLocation.pathname, nextLocation.search);
        return false;
      }
      // GTM's history listener must never observe a private or credential-bearing URL.
      // A full navigation discards the container before that route is committed.
      deps.reload(nextLocation.href);
      return true;
    } catch {
      // Analytics must never be the reason a navigation fails.
      return false;
    }
  };
}

/**
 * Registers the boundary only while a container is active outside the native
 * shell. Returns null when no blocker is needed, so sign-in, session startup
 * and private navigation run with no blocker at all.
 */
export function registerPrivacyBoundary(
  history: Pick<RouterHistory, "block">,
  deps: PrivacyBoundaryDeps,
): (() => void) | null {
  if (deps.native() || !deps.containerActive()) return null;
  return history.block({
    blockerFn: privacyBoundaryBlocker(deps),
    // Never prompt on unload: redirects to sign-in providers must leave freely.
    enableBeforeUnload: false,
  });
}
