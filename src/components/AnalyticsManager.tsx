import { useEffect, useSyncExternalStore } from "react";
import { useLocation, useRouter } from "@tanstack/react-router";

import {
  hasGtmContainer,
  initAnalytics,
  onContainerChange,
  preparePublicPage,
} from "@/lib/analytics";
import { registerPrivacyBoundary } from "@/lib/analytics-boundary";
import { onConsentChange } from "@/lib/consent";
import { isNativeApp } from "@/lib/native-auth";

const noContainer = () => false;

/** Owns GTM consent refresh and the boundary between public pages and private routes. */
export function AnalyticsManager() {
  const router = useRouter();
  const href = useLocation({ select: (location) => location.href });
  const containerActive = useSyncExternalStore(onContainerChange, hasGtmContainer, noContainer);

  useEffect(() => {
    initAnalytics();
    return onConsentChange(initAnalytics);
  }, [href]);

  useEffect(() => {
    if (!containerActive) return;
    const unregister = registerPrivacyBoundary(router.history, {
      containerActive: hasGtmContainer,
      native: isNativeApp,
      reload: (target) => window.location.assign(target),
      preparePublicPage,
    });
    return unregister ?? undefined;
  }, [router, containerActive]);

  return null;
}
