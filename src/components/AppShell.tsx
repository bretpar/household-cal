import {useReviewHouseholds, useScheduleNotices} from "./ScheduleNotices";
import {actionCount} from "@/lib/schedule-notices";
import { Link, useElementScrollRestoration, useRouterState } from "@tanstack/react-router";
import { CalendarDays, ClipboardList, Home, Settings, Sparkles, Users } from "lucide-react";
import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";

import logoAsset from "@/assets/logo.png.asset.json";
import { SyncStatusIndicator } from "@/components/SyncStatusIndicator";
import { reportShellMount, reportShellUnmount } from "@/lib/shell-remount-probe";
import { cn } from "@/lib/utils";
import { useCaregiver } from "@/lib/use-caregiver";
import { useMyTimesheetActionCount, useNativeReviewBadge, usePendingTimesheetCount } from "@/components/TimesheetSettings";
import { useCalendar } from "@/lib/calendar-store";
import { hasFeature } from "@/lib/features";
import { useTimesheetsStatus } from "@/lib/use-timesheets-status";

/** Content-only placeholder: the header and bottom nav stay visible around it. */
export function PageContentSkeleton() {
  return (
    <div className="animate-pulse space-y-4" aria-hidden>
      <div className="h-8 w-2/3 rounded-2xl bg-secondary" />
      <div className="h-12 w-full rounded-2xl bg-secondary/70" />
      <div className="h-24 w-full rounded-3xl bg-secondary/60" />
      <div className="h-24 w-full rounded-3xl bg-secondary/50" />
    </div>
  );
}



const NAV = [
  { to: "/today", label: "Today", icon: Home },
  { to: "/calendar", label: "Calendar", icon: CalendarDays },
  { to: "/activities", label: "Activities", icon: Sparkles },
  { to: "/family", label: "Family", icon: Users },
] as const;

const CAREGIVER_NAV = [
  { to: "/today", label: "Today", icon: Home },
  { to: "/calendar", label: "Calendar", icon: CalendarDays },
  { to: "/timesheet", label: "Timesheet", icon: ClipboardList },
  { to: "/settings", label: "Settings", icon: Settings },
] as const;

const INDEPENDENT_NAV = [
  { to: "/caregiver/today", label: "Today", icon: Home },
  { to: "/caregiver/calendar", label: "Calendar", icon: CalendarDays },
  { to: "/caregiver/timesheets", label: "Timesheets", icon: ClipboardList },
  { to: "/caregiver/settings", label: "Settings", icon: Settings },
] as const;

/** Same OFC frame without mounting household hooks or sync for private accounts. */
export function IndependentCaregiverShell({ workEnabled=false, children, syncControl, fitViewport = false, compactMobileLandscape = false, scheduleCount=0, pendingReview = 0 }: {
  workEnabled?: boolean; children: ReactNode; syncControl: ReactNode; fitViewport?: boolean; compactMobileLandscape?: boolean; pendingReview?: number; scheduleCount?:number;
}) {
  const pathname = useRouterState({ select: s => s.location.pathname });
  return <ShellChrome active fitViewport={fitViewport} compactMobileLandscape={compactMobileLandscape} lockChrome={false}
    nav={workEnabled ? INDEPENDENT_NAV.map(item => item.to === "/caregiver/timesheets" ? {...item, label: "Work"} : item) : INDEPENDENT_NAV} home="/caregiver/today" syncControl={syncControl} pathname={pathname}
    caregiverResolved accessFailed={false} retryAccess={() => {}} pendingReview={pendingReview} scheduleCount={scheduleCount}
    badgeTo="/caregiver/timesheets" isCaregiver>{children}</ShellChrome>;
}

type ShellOptions = { fitViewport: boolean; compactMobileLandscape: boolean; lockChrome: boolean };
type ShellRegistry = { register: (id: object, o: ShellOptions) => void; unregister: (id: object) => void };
const ShellContext = createContext<ShellRegistry | null>(null);

/**
 * Page-level shell declaration. Inside the authenticated layout it only
 * registers this page's shell options with the one persistent frame, so the
 * header and bottom nav never remount across tab changes.
 */
export function AppShell({
  children,
  /**
   * Mobile-only full-screen mode: the shell fills the viewport, the page body
   * never scrolls, and children get a flex column with the remaining height.
   * Desktop/tablet layout is unchanged.
   */
  fitViewport = false,
  compactMobileLandscape = false,
  lockChrome = false,
}: {
  children: ReactNode;
  fitViewport?: boolean;
  /** Compact chrome for the phone Calendar in landscape. */
  compactMobileLandscape?: boolean;
  /**
   * Access-error pages: keep the header/tabs from the last verified role and
   * never swap the content for permission skeletons. With no verified role
   * yet, a minimal neutral shell (no tabs) is shown instead of privileged
   * links.
   */
  lockChrome?: boolean;
}) {
  const registry = useContext(ShellContext);
  const id = useRef({}).current;
  useLayoutEffect(() => {
    registry?.register(id, { fitViewport, compactMobileLandscape, lockChrome });
  }, [registry, id, fitViewport, compactMobileLandscape, lockChrome]);
  useLayoutEffect(() => () => registry?.unregister(id), [registry, id]);
  if (!registry) {
    return (
      <ShellFrame active fitViewport={fitViewport} compactMobileLandscape={compactMobileLandscape} lockChrome={lockChrome}>
        {children}
      </ShellFrame>
    );
  }
  return <>{children}</>;
}

/**
 * The single persistent shell for authenticated routes. Chrome shows only
 * while a page has declared an AppShell (onboarding has none); the content
 * slot keeps a stable position so route content never remounts on toggle.
 */
export function PersistentAppShell({ children }: { children: ReactNode }) {
  const entries = useRef(new Map<object, ShellOptions>());
  const [opts, setOpts] = useState<ShellOptions | null>(null);
  const [registry] = useState<ShellRegistry>(() => {
    const sync = () => {
      const all = [...entries.current.values()];
      const last = all[all.length - 1] ?? null;
      setOpts((prev) =>
        prev && last && prev.fitViewport === last.fitViewport && prev.compactMobileLandscape === last.compactMobileLandscape && prev.lockChrome === last.lockChrome
          ? prev
          : last,
      );
    };
    return {
      register: (id, o) => { entries.current.set(id, o); sync(); },
      unregister: (id) => { entries.current.delete(id); sync(); },
    };
  });
  return (
    <ShellContext.Provider value={registry}>
      <ShellFrame
        active={!!opts}
        fitViewport={opts?.fitViewport ?? false}
        compactMobileLandscape={opts?.compactMobileLandscape ?? false}
        lockChrome={opts?.lockChrome ?? false}
      >
        {children}
      </ShellFrame>
    </ShellContext.Provider>
  );
}

function ShellFrame({
  children,
  active,
  fitViewport,
  compactMobileLandscape,
  lockChrome,
}: {
  children: ReactNode;
  active: boolean;
  fitViewport: boolean;
  compactMobileLandscape: boolean;
  lockChrome: boolean;
}) {
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const { isCaregiver, resolved: caregiverResolved, failed: accessFailed, retry: retryAccess } = useCaregiver();
  const { isOwner, canEdit, family } = useCalendar();
  const ts = useTimesheetsStatus();
  // Caregivers keep a read-only tab while past time cards exist.
  const timesheetsOn = hasFeature("timesheets", { familyId: family?.id }) && (ts.active || ts.history);
  const timesheetsActive = timesheetsOn && ts.active;
  // Last verified, identity-scoped role answer. On access-error pages
  // (lockChrome) it keeps the correct tabs visible while a retry re-verifies;
  // with no verified answer yet, the shell stays neutral (no tabs).
  const lastVerified = useRef<{ isCaregiver: boolean; timesheetsOn: boolean } | null>(null);
  useEffect(() => {
    if (caregiverResolved) lastVerified.current = { isCaregiver, timesheetsOn };
  }, [caregiverResolved, isCaregiver, timesheetsOn]);
  const chromeResolved = caregiverResolved || (lockChrome && lastVerified.current !== null);
  const chromeCaregiver = caregiverResolved ? isCaregiver : (lastVerified.current?.isCaregiver ?? false);
  const chromeTimesheetsOn = caregiverResolved ? timesheetsOn : (lastVerified.current?.timesheetsOn ?? false);
  // No tabs until caregiver status is known, so a caregiver never sees parent tabs.
  const nav = !chromeResolved
    ? []
    : chromeCaregiver
      ? CAREGIVER_NAV.filter((n) => n.to !== "/timesheet" || chromeTimesheetsOn)
      : NAV;
  const ownerPending = usePendingTimesheetCount(!isCaregiver && isOwner && timesheetsActive);
  const myActions = useMyTimesheetActionCount(isCaregiver && timesheetsActive);
  // Owners mirror submitted reviews; caregivers mirror only their actionable timesheets.
  const badgeEligible = active && timesheetsActive && (isOwner || isCaregiver);
  const actionableCount = isCaregiver ? myActions : ownerPending;
  const reviewIds = useReviewHouseholds();
  const canReview = active && caregiverResolved && !lockChrome && !!family && reviewIds.includes(family.id) && (isCaregiver || canEdit);
  const badgeTo = isCaregiver ? "/timesheet" : "/activities";
  const pendingReview = isCaregiver ? myActions : ownerPending;
  const scheduleCount = actionCount(useScheduleNotices(isCaregiver ? "caregiver" : "owner",
    canReview && family ? [family.id] : [],
  ));
  useNativeReviewBadge((badgeEligible ? actionableCount : 0) + scheduleCount, badgeEligible || canReview,
    active && caregiverResolved && !lockChrome ? (isCaregiver ? "caregiver" : "owner") : undefined, active);
  return <ShellChrome active={active} fitViewport={fitViewport} compactMobileLandscape={compactMobileLandscape}
    lockChrome={lockChrome} nav={nav} home="/today" syncControl={<SyncStatusIndicator />} pathname={pathname}
    caregiverResolved={caregiverResolved} accessFailed={accessFailed} retryAccess={retryAccess}
    pendingReview={pendingReview} scheduleCount={scheduleCount} badgeTo={badgeTo} isCaregiver={isCaregiver}>{children}</ShellChrome>;
}

function ShellChrome({ children, active, fitViewport, compactMobileLandscape, lockChrome, nav, home, syncControl,
  pathname, caregiverResolved, accessFailed, retryAccess, pendingReview:timesheetCount, scheduleCount, badgeTo, isCaregiver }: {
  children: ReactNode; active: boolean; fitViewport: boolean; compactMobileLandscape: boolean; lockChrome: boolean;
  nav: readonly { to: (typeof NAV)[number]["to"] | (typeof CAREGIVER_NAV)[number]["to"] | (typeof INDEPENDENT_NAV)[number]["to"]; label: string; icon: typeof Home }[];
  home: "/today" | "/caregiver/today"; syncControl: ReactNode; pathname: string;
  caregiverResolved: boolean; accessFailed: boolean; retryAccess: () => void;
  pendingReview: number; scheduleCount:number; badgeTo: string; isCaregiver: boolean;
}) {
  const pendingReview = timesheetCount + scheduleCount;
  const badgeLabel = scheduleCount
    ? [`${scheduleCount} schedule review${scheduleCount === 1 ? "" : "s"}`, timesheetCount && `${timesheetCount} timesheet${timesheetCount === 1 ? "" : "s"}`].filter(Boolean).join(", ")
    : `${timesheetCount} timesheet${timesheetCount === 1 ? "" : "s"} ${isCaregiver ? "need your attention" : "to review"}`;
  const badgeFor = (to: string) =>
    to === badgeTo && pendingReview > 0 ? (
      <span
        className="absolute top-1 right-[calc(50%-1.5rem)] min-w-4 rounded-full bg-destructive px-1 text-center text-[10px] leading-4 font-bold text-destructive-foreground"
        aria-label={badgeLabel}
      >
        {pendingReview}
      </span>
    ) : null;
  // Optimistic tab selection: the tap highlights instantly, before the
  // destination screen has mounted or loaded anything.
  const [tapped, setTapped] = useState<string | null>(null);
  useEffect(() => {
    setTapped(null);
  }, [pathname]);
  const activeTab = tapped ?? pathname;

  // Dev-only: warn if the shared header / bottom nav remount across a tab change.
  useEffect(() => {
    reportShellMount("header", pathname);
    reportShellMount("bottom-nav", pathname);
    return () => {
      reportShellUnmount("header", pathname);
      reportShellUnmount("bottom-nav", pathname);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Router transition between the four primary tabs: swap only the central
  // content for a light skeleton, never the shell.
  const isTransitioning = useRouterState({
    select: (s) => s.status === "pending" && s.location.pathname !== s.resolvedLocation?.pathname,
  });
  const tabPaths = nav.map((n) => n.to) as readonly string[];
  const showContentSkeleton =
    isTransitioning && tabPaths.some((to) => activeTab.startsWith(to)) && !fitViewport;

  // The router saves this container's position, but its first restoration can
  // run while async route content still has no scroll range. Retry only when
  // that content changes, and never pull the page back after user interaction.
  const mainRef = useRef<HTMLElement>(null);
  const locationHref = useRouterState({ select: (s) => s.location.href });
  const savedScroll = useElementScrollRestoration({ id: "app-shell-main" });
  useLayoutEffect(() => {
    const main = mainRef.current;
    if (!main || window.getComputedStyle(main).overflowY !== "auto") return;
    if (!savedScroll) {
      main.scrollTo({ top: 0, left: 0, behavior: "auto" });
      return;
    }
    const element: HTMLElement = main;
    const saved = savedScroll;

    let frame = 0;
    let stopped = false;
    const mutations = new MutationObserver(attempt);
    const resize = new ResizeObserver(attempt);
    const stop = () => {
      stopped = true;
      cancelAnimationFrame(frame);
      mutations.disconnect();
      resize.disconnect();
      element.removeEventListener("load", attempt, true);
      element.removeEventListener("pointerdown", stop);
      element.removeEventListener("touchstart", stop);
      element.removeEventListener("wheel", stop);
      element.removeEventListener("keydown", stop);
    };
    function attempt() {
      if (stopped) return;
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        if (stopped) return;
        const range = Math.max(0, element.scrollHeight - element.clientHeight);
        if (range + 1 < saved.scrollY) return;
        element.scrollTo({ top: saved.scrollY, left: saved.scrollX, behavior: "auto" });
        stop();
      });
    }

    mutations.observe(element, { childList: true, subtree: true });
    resize.observe(element);
    element.addEventListener("load", attempt, true);
    element.addEventListener("pointerdown", stop, { passive: true });
    element.addEventListener("touchstart", stop, { passive: true });
    element.addEventListener("wheel", stop, { passive: true });
    element.addEventListener("keydown", stop);
    attempt();
    return stop;
  }, [locationHref, savedScroll]);

  return (

    <div
      className={cn(
        !active && "contents",
        active && "app-shell-root",
        active && fitViewport && "app-shell-fit",
        active && "bg-background",
        compactMobileLandscape && "calendar-three-day-landscape",
        !active ? null : fitViewport
          ? "flex h-[100dvh] min-h-0 flex-col overflow-hidden md:h-auto md:min-h-screen md:overflow-visible"
          : "min-h-screen",
      )}
    >
      {active && <header className="app-shell-header sticky top-0 z-30 shrink-0 border-b border-border-soft bg-surface/90 backdrop-blur">
        <div className="app-shell-header-inner mx-auto grid max-w-6xl grid-cols-[minmax(0,1fr)_auto] items-center gap-3 px-4 py-3 lg:px-8">

          <Link to={home} className="flex min-w-0 items-center gap-2">
            <img
              src={logoAsset.url}
              alt="Our Family Calendar logo"
              className="h-9 w-9 shrink-0 rounded-xl object-contain sm:h-10 sm:w-10"
            />
            <span className="truncate font-display text-base font-bold sm:text-lg">
              Our Family Calendar
            </span>
          </Link>
          <div className="flex items-center gap-1">
            {syncControl}
            <nav className="hidden items-center gap-1 md:flex">
              {nav.map(({ to, label, icon: Icon }) => (
                <Link
                  key={to}
                  to={to}
                  data-tour-target={to}
                  preload="intent"
                  className="flex h-10 items-center gap-2 rounded-full px-3 text-sm font-semibold text-muted-foreground transition-colors hover:bg-secondary lg:px-4"
                  activeProps={{ className: "bg-secondary text-foreground" }}
                >
                  <span className="relative"><Icon className="h-4 w-4" aria-hidden />{pendingReview > 0 && to === badgeTo ? <span aria-label={badgeLabel} className="absolute -top-1.5 -right-2 min-w-4 rounded-full bg-destructive px-1 text-center text-[10px] leading-4 font-bold text-destructive-foreground">{pendingReview}</span> : null}</span>
                  <span className="hidden lg:inline">{label}</span>
                </Link>
              ))}
            </nav>
          </div>

        </div>
      </header>}

      <main
        ref={mainRef}
        data-scroll-restoration-id="app-shell-main"
        className={cn(
          !active ? "contents" : "app-shell-main mx-auto w-full max-w-6xl",
          !active ? null : fitViewport
            ? "flex min-h-0 flex-1 flex-col overflow-hidden px-3 pt-2 pb-[calc(6.5rem+env(safe-area-inset-bottom))] md:block md:min-h-0 md:flex-none md:overflow-visible md:px-4 md:pt-5 md:pb-12 lg:px-8"
            : "px-4 pt-5 pb-[calc(6.5rem+env(safe-area-inset-bottom))] md:pb-12 lg:px-8",
        )}
      >
        {active && !lockChrome && accessFailed && !caregiverResolved ? (
          <div className="mx-auto max-w-sm space-y-3 py-12 text-center">
            <p className="text-sm text-muted-foreground">We couldn't confirm your access.</p>
            <button
              type="button"
              onClick={retryAccess}
              className="rounded-full bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground"
            >
              Try again
            </button>
          </div>
        ) : active && !lockChrome && (!caregiverResolved || showContentSkeleton) ? (
          <PageContentSkeleton />
        ) : null}
        {/* Route content stays mounted (it declares the shell); it is only
            hidden while access or a tab transition is pending. Locked-chrome
            (access-error) pages always render their own content. */}
        <div
          className={
            active && !lockChrome && (!caregiverResolved || showContentSkeleton) ? "hidden" : "contents"
          }
        >
          {children}
        </div>
      </main>



      {/* Phone bottom navigation */}
      {active && <nav className="app-shell-bottom-nav fixed right-3 bottom-[calc(0.75rem+env(safe-area-inset-bottom))] left-3 z-30 mx-auto max-w-lg rounded-3xl border border-border-soft bg-surface/95 p-1.5 shadow-lifted backdrop-blur md:hidden">
        <div className="grid gap-1" style={{ gridTemplateColumns: `repeat(${nav.length}, minmax(0, 1fr))` }}>
          {nav.map(({ to, label, icon: Icon }) => (
            <Link
              key={to}
              to={to}
              data-tour-target={to}
              preload="intent"
              // preload="intent" already warms the route on touch/hover; only
              // highlight the tab here so we don't fire duplicate preloads.
              onPointerDown={() => setTapped(to)}
              className={cn(
                "app-shell-bottom-link",
                "relative flex h-16 min-h-16 w-full flex-col items-center justify-center gap-1 rounded-2xl text-xs font-semibold text-muted-foreground",
                "transition-all duration-150 ease-out",
                "active:scale-95 active:bg-secondary/60 active:text-foreground",
                "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary/40",
                activeTab.startsWith(to) && "bg-accent text-primary",
              )}
            >
              <Icon className="h-7 w-7 transition-transform duration-150 ease-out" aria-hidden />
              <span className="leading-none">{label}</span>
              {badgeFor(to)}
            </Link>
          ))}
        </div>
      </nav>}

    </div>
  );
}
