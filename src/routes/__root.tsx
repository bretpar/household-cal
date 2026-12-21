import { withTimeout } from "@/lib/with-timeout";
import type { ErrorComponentProps } from "@tanstack/react-router";
import { toast } from "sonner";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  Outlet,
  Link,
  createRootRouteWithContext,
  useRouter,
  HeadContent,
  Scripts,
  ScriptOnce,
} from "@tanstack/react-router";
import { useEffect, useState, type ReactNode } from "react";

import appCss from "../styles.css?url";
import { supabase } from "@/integrations/supabase/client";
import { Toaster } from "@/components/ui/sonner";
import { PreviewAccountSwitcher } from "@/components/PreviewAccountSwitcher";
import { reportLovableError } from "../lib/lovable-error-reporting";
import { installNativeAuthListener, isNativeApp } from "@/lib/native-auth";
import { sanitizeReturnPath } from "@/lib/return-path";
import { hideNativeSplash } from "@/lib/native-splash";
import { subscribeAccessLoss } from "@/lib/access-loss";
import { clearProtectedHouseholdData, clearProtectedSessionData } from "@/lib/protected-data-cleanup";
import { setSessionStatus, STARTUP_HINT_SCRIPT } from "@/lib/session-hint";
import { StartupSplash } from "@/components/StartupSplash";
import { AnalyticsManager } from "@/components/AnalyticsManager";
import { CookieConsent, CookieSettingsButton } from "@/components/CookieConsent";

const CONSENT_DEFAULTS = `window.consentAskEverywhere = false;
window.dataLayer = window.dataLayer || [];
function gtag() {
  dataLayer.push(arguments);
}
var outsideConsentRegions = window.consentAskEverywhere === true ? "denied" : "granted";
gtag("consent", "default", {
  analytics_storage: outsideConsentRegions,
  ad_storage: "denied",
  ad_user_data: "denied",
  ad_personalization: "denied",
});
gtag("consent", "default", {
  analytics_storage: "denied",
  ad_storage: "denied",
  ad_user_data: "denied",
  ad_personalization: "denied",
  wait_for_update: 500,
  region:
    "AT,BE,BG,HR,CY,CZ,DK,EE,FI,FR,DE,GR,HU,IE,IT,LV,LT,LU,MT,NL,PL,PT,RO,SK,SI,ES,SE,IS,LI,NO,GB,CH,RE,GP,MQ,GF,YT,MF,AX,CA-QC".split(
      ",",
    ),
});
(function () {
  var signals = {
    analytics: ["analytics_storage"],
    advertising: ["ad_storage", "ad_user_data", "ad_personalization"],
  };
  for (var purpose in signals) {
    var choice = null;
    try {
      var saved = JSON.parse(localStorage.getItem("cookie_consent_" + purpose) || "null");
      if (
        saved &&
        (saved.choice === "denied" || (saved.choice === "granted" && Date.now() - saved.at < 365 * 86400000))
      ) {
        choice = saved.choice;
      }
    } catch (e) {}
    if (navigator.globalPrivacyControl === true) choice = "denied";
    if (!choice) continue;
    var update = {};
    signals[purpose].forEach(function (signal) {
      update[signal] = choice;
    });
    gtag("consent", "update", update);
  }
})();`;

function NotFoundComponent() {
  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-4">
      <div className="max-w-md text-center">
        <h1 className="text-7xl font-bold text-foreground">404</h1>
        <h2 className="mt-4 text-xl font-semibold text-foreground">Page not found</h2>
        <p className="mt-2 text-sm text-muted-foreground">
          The page you're looking for doesn't exist or has been moved.
        </p>
        <div className="mt-6 flex flex-wrap items-center justify-center gap-4">
          <Link
            to="/"
            className="inline-flex items-center justify-center rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90"
          >
            Go home
          </Link>
          <CookieSettingsButton className="text-sm font-medium" />
        </div>
      </div>
    </div>
  );
}

function ErrorComponent({ error, reset }: ErrorComponentProps) {
  console.error(error);
  const router = useRouter();
  useEffect(() => {
    reportLovableError(error, { boundary: "tanstack_root_error_component" });
  }, [error]);

  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-4">
      <div className="max-w-md text-center">
        <h1 className="text-xl font-semibold tracking-tight text-foreground">
          This page didn't load
        </h1>
        <p className="mt-2 text-sm text-muted-foreground">
          Something went wrong on our end. You can try refreshing or head back home.
        </p>
        <div className="mt-6 flex flex-wrap justify-center gap-2">
          <button
            onClick={() => {
              router.invalidate();
              reset();
            }}
            className="inline-flex items-center justify-center rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90"
          >
            Try again
          </button>
          <a
            href="/"
            className="inline-flex items-center justify-center rounded-md border border-input bg-background px-4 py-2 text-sm font-medium text-foreground transition-colors hover:bg-accent"
          >
            Go home
          </a>
          <CookieSettingsButton className="text-sm font-medium" />
        </div>
      </div>
    </div>
  );
}

export const Route = createRootRouteWithContext<{ queryClient: QueryClient }>()({
  head: () => ({
    meta: [
      { charSet: "utf-8" },
      { name: "viewport", content: "width=device-width, initial-scale=1, viewport-fit=cover" },
      { title: "Family Calendar" },
      {
        name: "description",
        content:
          "A warm shared household calendar: school, activities, work and caregiver coverage.",
      },
      { property: "og:title", content: "Family Calendar" },
      {
        property: "og:description",
        content: "One friendly place to see what everyone in the household is doing.",
      },

      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
      { name: "twitter:site", content: "@Lovable" },
      { name: "apple-mobile-web-app-capable", content: "yes" },
      { name: "apple-mobile-web-app-title", content: "Our Family Calendar" },
      { name: "apple-mobile-web-app-status-bar-style", content: "default" },
      { name: "theme-color", content: "#FAF8F4" },
    ],
    links: [
      {
        rel: "stylesheet",
        href: appCss,
      },
      { rel: "preload", href: "/launch-logo.png", as: "image" },
      { rel: "icon", href: "/favicon.png", type: "image/png" },
      { rel: "icon", href: "/favicon-mark.png", type: "image/png", sizes: "64x64" },
      { rel: "apple-touch-icon", href: "/apple-touch-icon.png", sizes: "180x180" },
      { rel: "apple-touch-icon", href: "/apple-touch-icon-152.png", sizes: "152x152" },
      { rel: "apple-touch-icon", href: "/apple-touch-icon-167.png", sizes: "167x167" },
      { rel: "manifest", href: "/manifest.webmanifest" },
      { rel: "preconnect", href: "https://fonts.googleapis.com" },
      { rel: "preconnect", href: "https://fonts.gstatic.com", crossOrigin: "anonymous" },
      {
        rel: "stylesheet",
        href: "https://fonts.googleapis.com/css2?family=Fraunces:opsz,wght@9..144,500;9..144,700&family=Nunito:wght@400;600;700;800&display=swap",
      },
    ],
    scripts: [{ defer: true, children: CONSENT_DEFAULTS }],
  }),
  shellComponent: RootShell,
  component: RootComponent,
  notFoundComponent: NotFoundComponent,
  errorComponent: ErrorComponent,
});

function RootShell({ children }: { children: ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <ScriptOnce>{STARTUP_HINT_SCRIPT}</ScriptOnce>
        <HeadContent />
      </head>
      <body>
        {children}
        <Scripts />
      </body>
    </html>
  );
}

function RootComponent() {
  const { queryClient } = Route.useRouteContext();
  const router = useRouter();
  const [nativeBootstrap, setNativeBootstrap] = useState(true);

  useEffect(() => {
    if (!isNativeApp()) { setNativeBootstrap(false); return; }
    document.documentElement.classList.add("native-shell", "native-startup");
    // Single native hide owner, including direct /auth and deep-link launches.
    // Prefer the route's identical surface; the bootstrap covers routes without one.
    const surface = Array.from(document.querySelectorAll<HTMLElement>(".startup-splash-bg"))
      .find(element => getComputedStyle(element).display !== "none");
    if (!surface) return;
    void hideNativeSplash(surface).finally(() => {
      document.documentElement.classList.remove("native-startup");
      setNativeBootstrap(false);
    });
  }, []);

  useEffect(() => {
    // iOS shell only: receive the Google sign-in handoff from the system browser.
    void installNativeAuthListener(() => {
      const redirect = new URLSearchParams(window.location.search).get("redirect");
      window.location.assign(sanitizeReturnPath(redirect));
    }, (message) => toast.error(message));
  }, []);

  useEffect(() => {
    // Last signed-in user in this tab; a different user means drop all cached data.
    let lastUserId: string | null | undefined;
    const isPrivatePath = () =>
      /^\/(today|calendar|activities|family|preferences|onboarding|caregiver)(\/|$)/.test(
        window.location.pathname,
      );
    const dropSessionData = () => clearProtectedSessionData(queryClient);
    const unsubscribeAccessLoss = subscribeAccessLoss((loss) => {
      if (loss.kind === "session") {
        // A revoked token can be confirmed by the guard without Auth emitting
        // SIGNED_OUT. Run the same teardown before the guard redirects.
        setSessionStatus(false);
        // The guard result owns the redirect; invalidating here could start
        // another revocation check before that redirect commits.
        void dropSessionData();
      } else {
        void clearProtectedHouseholdData(queryClient, loss);
      }
    });
    // Fires in this tab and (via the auth client's cross-tab broadcast) in other open tabs.
    const { data: sub } = supabase.auth.onAuthStateChange((event, session) => {
      const userId = session?.user.id ?? null;
      const switched = lastUserId !== undefined && lastUserId !== userId;
      lastUserId = userId;
      if (event === "SIGNED_OUT") {
        setSessionStatus(false);
        void dropSessionData().then(() => {
          router.invalidate();
          if (isPrivatePath()) router.navigate({ to: isNativeApp() ? "/" : "/auth", replace: true });
        });
        return;
      }
      if (event !== "SIGNED_IN" && event !== "USER_UPDATED") return;
      if (switched) {
        void dropSessionData().then(() => router.invalidate());
        return;
      }
      router.invalidate();
      queryClient.invalidateQueries();
    });

    // Safari back/forward cache: a restored private page is hidden behind a cream
    // curtain until the current session is confirmed for the same user.
    const onPageShow = (e: PageTransitionEvent) => {
      if (!e.persisted || !isPrivatePath()) return;
      const curtain = document.createElement("div");
      curtain.setAttribute("aria-hidden", "true");
      curtain.style.cssText = "position:fixed;inset:0;z-index:70;background:var(--background)";
      document.body.appendChild(curtain);
      // Bounded: if the check stalls, fail closed by reloading, which reruns
      // the full verification instead of leaving the curtain up forever.
      void withTimeout(supabase.auth.getUser(), 10_000, "Auth").then(({ data, error }) => {
        const userId = data.user?.id ?? null;
        // Network/server failures are not proof the session is gone: keep the
        // restored page and only bounce to sign-in on a definitive auth answer.
        const status = (error as { status?: number } | null)?.status;
        const transient = !navigator.onLine || (error && (!status || status >= 500));
        if (transient) {
          curtain.remove();
          return;
        }
        if (error || !userId || (lastUserId && userId !== lastUserId)) {
          window.location.replace(userId ? window.location.href : "/auth");
          return;
        }
        curtain.remove();
      }, () => window.location.reload());
    };
    window.addEventListener("pageshow", onPageShow);
    return () => {
      unsubscribeAccessLoss();
      sub.subscription.unsubscribe();
      window.removeEventListener("pageshow", onPageShow);
    };
  }, [router, queryClient]);

  return (
    <QueryClientProvider client={queryClient}>
      <div id="app-content">
        {nativeBootstrap && <StartupSplash className="startup-bootstrap" />}
        {/* Required: nested routes render here. Removing <Outlet /> breaks all child routes. */}
        <Outlet />
        <Toaster />
        <PreviewAccountSwitcher />
      </div>
      <AnalyticsManager />
      <CookieConsent />
    </QueryClientProvider>
  );
}

