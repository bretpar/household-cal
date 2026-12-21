import { useEffect, useRef, useState } from "react";
import { Link, useLocation } from "@tanstack/react-router";

import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { isProductionWebHost, isPublicAnalyticsPath } from "@/lib/analytics-policy";
import { effectiveChoice, needsAnswer, saveChoices } from "@/lib/consent";
import { isNativeApp } from "@/lib/native-auth";
import { hasCachedSession, isAuthReturn } from "@/lib/session-hint";
import { cn } from "@/lib/utils";

const OPEN_SETTINGS_EVENT = "ofc-open-cookie-settings";

function productionWeb(): boolean {
  return (
    typeof window !== "undefined" &&
    !isNativeApp() &&
    isProductionWebHost(window.location.hostname, window.location.protocol)
  );
}

function globalPrivacyControl(): boolean {
  return (navigator as unknown as { globalPrivacyControl?: boolean }).globalPrivacyControl === true;
}

export function CookieSettingsButton({ className }: { className?: string }) {
  const [available, setAvailable] = useState(false);
  useEffect(() => setAvailable(productionWeb()), []);
  if (!available) return null;

  return (
    <button
      type="button"
      className={cn("hover:text-foreground", className)}
      onClick={() => window.dispatchEvent(new Event(OPEN_SETTINGS_EVENT))}
    >
      Cookie settings
    </button>
  );
}

export function CookieConsent() {
  const pathname = useLocation({ select: (location) => location.pathname });
  const [available, setAvailable] = useState(false);
  const [visible, setVisible] = useState(false);
  const [settings, setSettings] = useState(false);
  const [analytics, setAnalytics] = useState(false);
  const panelRef = useRef<HTMLDivElement>(null);
  const gpc = available && globalPrivacyControl();

  useEffect(() => setAvailable(productionWeb()), []);

  useEffect(() => {
    let active = true;
    // Returning or signing-in visitors are not measured and never wait for a choice.
    if (!available || !isPublicAnalyticsPath(pathname) || hasCachedSession() || isAuthReturn()) {
      setVisible(false);
      return () => {
        active = false;
      };
    }
    void needsAnswer(["analytics"]).then((needed) => {
      if (active) setVisible(needed);
    });
    return () => {
      active = false;
    };
  }, [available, pathname]);

  useEffect(() => {
    if (!available) return;
    const open = () => {
      setAnalytics(effectiveChoice("analytics") === "granted" && !globalPrivacyControl());
      setSettings(true);
      setVisible(true);
    };
    window.addEventListener(OPEN_SETTINGS_EVENT, open);
    return () => window.removeEventListener(OPEN_SETTINGS_EVENT, open);
  }, [available]);

  useEffect(() => {
    if (!visible) return;
    const panel = panelRef.current;
    if (!panel) return;
    // Reserve space without locking scrolling, hiding content or moving focus.
    const previousPadding = document.body.style.paddingBottom;
    const resize = () => {
      document.body.style.paddingBottom = `${panel.getBoundingClientRect().height}px`;
    };
    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(panel);
    return () => {
      observer.disconnect();
      document.body.style.paddingBottom = previousPadding;
    };
  }, [visible, settings]);

  if (!available || !visible) return null;

  const save = (choice: "granted" | "denied") => {
    saveChoices({ analytics: choice });
    setVisible(false);
  };

  return (
    <>
      <div
        ref={panelRef}
        role="region"
        aria-labelledby="cookie-consent-title"
        className="fixed inset-x-0 bottom-0 z-[80] max-h-[50dvh] overflow-y-auto rounded-t-2xl border border-border-soft bg-surface p-4 pb-[max(1rem,env(safe-area-inset-bottom))] text-foreground shadow-lifted"
      >
        <div className="mx-auto max-w-3xl space-y-3">
          <div className="space-y-1">
            <h2 id="cookie-consent-title" className="font-display text-lg font-bold">
              {settings ? "Cookie settings" : "Your privacy choices"}
            </h2>
            <p className="text-sm leading-relaxed text-muted-foreground">
              We count visits without identifying you. If you accept, we also measure clicks and
              other actions, using optional analytics cookies on our public website. This helps us
              improve the site. You can browse, register or sign in without choosing.
            </p>
            <Link
              to="/privacy"
              className="inline-block text-sm font-semibold text-primary underline underline-offset-4"
            >
              Read our Privacy Policy
            </Link>
          </div>

          {settings ? (
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-4 rounded-2xl bg-surface-muted/60 p-4">
                <div>
                  <p className="text-sm font-bold">Necessary</p>
                  <p className="text-xs text-muted-foreground">
                    Required for security, sign-in and site operation.
                  </p>
                </div>
                <span className="text-xs font-semibold text-muted-foreground">Always on</span>
              </div>
              <div className="flex items-center justify-between gap-4 rounded-2xl bg-surface-muted/60 p-4">
                <div>
                  <p className="text-sm font-bold">Analytics, provided by Lovable and Google</p>
                  <p className="text-xs text-muted-foreground">
                    Measures visits and interactions so we can improve the site.
                  </p>
                </div>
                <Switch
                  aria-label="Analytics cookies"
                  checked={analytics && !gpc}
                  disabled={gpc}
                  onCheckedChange={setAnalytics}
                />
              </div>
              {gpc ? (
                <p className="text-xs text-muted-foreground" role="status">
                  Your browser's Global Privacy Control signal applies, so analytics stays off.
                </p>
              ) : null}
              <Button
                className="w-full"
                onClick={() => save(analytics && !gpc ? "granted" : "denied")}
              >
                Save choices
              </Button>
            </div>
          ) : (
            <div className="flex flex-wrap items-center gap-2">
              <Button
                variant="secondary"
                size="sm"
                className="flex-1"
                onClick={() => save("denied")}
              >
                Reject all
              </Button>
              <Button
                variant="secondary"
                size="sm"
                className="flex-1"
                onClick={() => save("granted")}
              >
                Accept all
              </Button>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => {
                  setAnalytics(effectiveChoice("analytics") === "granted" && !gpc);
                  setSettings(true);
                }}
              >
                Cookie settings
              </Button>
            </div>
          )}
        </div>
      </div>
    </>
  );
}
