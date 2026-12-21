import { useEffect, useRef, useState } from "react";
import { Link, useLocation } from "@tanstack/react-router";

import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { isProductionWebHost, isPublicAnalyticsPath } from "@/lib/analytics-policy";
import { needsAnswer, readChoice, saveChoices } from "@/lib/consent";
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
  const policyOpen = pathname === "/privacy";
  const modal = !policyOpen;
  const gpc = available && globalPrivacyControl();

  useEffect(() => setAvailable(productionWeb()), []);

  useEffect(() => {
    let active = true;
    // Never put a blocking dialog in front of a returning or signing-in visitor:
    // they are not measured, and the app must open without waiting for a choice.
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
      setAnalytics(readChoice("analytics") === "granted" && !globalPrivacyControl());
      setSettings(true);
      setVisible(true);
    };
    window.addEventListener(OPEN_SETTINGS_EVENT, open);
    return () => window.removeEventListener(OPEN_SETTINGS_EVENT, open);
  }, [available]);

  useEffect(() => {
    if (!visible) return;
    const panel = panelRef.current;
    const content = document.getElementById("app-content");
    if (!panel) return;

    if (!modal) {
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
    }

    const previousFocus =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const previousOverflow = document.body.style.overflow;
    content?.setAttribute("inert", "");
    content?.setAttribute("aria-hidden", "true");
    document.body.style.overflow = "hidden";
    panel.querySelector<HTMLElement>("button, a[href]")?.focus();

    const keepFocus = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        return;
      }
      if (event.key !== "Tab") return;
      const focusable = Array.from(
        panel.querySelectorAll<HTMLElement>(
          "button:not([disabled]), a[href], [tabindex]:not([tabindex='-1'])",
        ),
      );
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (!first || !last) return;
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", keepFocus);
    return () => {
      document.removeEventListener("keydown", keepFocus);
      content?.removeAttribute("inert");
      content?.removeAttribute("aria-hidden");
      document.body.style.overflow = previousOverflow;
      if (previousFocus?.isConnected) previousFocus.focus();
    };
  }, [visible, modal, settings]);

  if (!available || !visible) return null;

  const save = (choice: "granted" | "denied") => {
    saveChoices({ analytics: choice });
    setVisible(false);
  };

  return (
    <>
      {modal ? <div className="fixed inset-0 z-[79] bg-foreground/35" aria-hidden="true" /> : null}
      <div
        ref={panelRef}
        role={modal ? "dialog" : "region"}
        aria-modal={modal ? true : undefined}
        aria-labelledby="cookie-consent-title"
        className={cn(
          "z-[80] max-h-[85dvh] overflow-y-auto border border-border-soft bg-surface p-5 text-foreground shadow-lifted",
          modal
            ? "fixed inset-x-4 top-1/2 mx-auto max-w-lg -translate-y-1/2 rounded-3xl sm:inset-x-6"
            : "fixed inset-x-0 bottom-0 rounded-t-3xl pb-[max(1.25rem,env(safe-area-inset-bottom))]",
        )}
      >
        <div className={cn("space-y-4", !modal && "mx-auto max-w-3xl")}>
          <div className="space-y-2">
            <h2 id="cookie-consent-title" className="font-display text-2xl font-bold">
              {settings ? "Cookie settings" : "Your privacy choices"}
            </h2>
            <p className="text-sm leading-relaxed text-muted-foreground">
              We count visits without identifying you. If you accept, we also measure clicks and
              other actions, using optional analytics cookies on our public website. This helps us
              improve the site.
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
            <div className="space-y-3">
              <div className="flex flex-col gap-2 sm:flex-row">
                <Button variant="secondary" className="flex-1" onClick={() => save("denied")}>
                  Reject all
                </Button>
                <Button variant="secondary" className="flex-1" onClick={() => save("granted")}>
                  Accept all
                </Button>
              </div>
              <Button
                variant="ghost"
                className="w-full"
                onClick={() => {
                  setAnalytics(readChoice("analytics") === "granted" && !gpc);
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
