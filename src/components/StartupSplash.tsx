import { useEffect, useRef, useState, useSyncExternalStore } from "react";

/**
 * Three softly pulsing dots — the subtle "still working" cue used on the
 * neutral cream startup screen. Decorative: the surrounding status element
 * carries the text announced to screen readers.
 */
export function StartupLoadingDots({ className = "" }: { className?: string }) {
  return (
    <span className={`startup-loading-dots ${className}`} aria-hidden="true">
      <span />
      <span />
      <span />
    </span>
  );
}

/**
 * Account/setup waits reuse the same branded startup surface.
 */
export function StartupWaitScreen({ label = "Loading…" }: { label?: string }) {
  return <StartupSplash message={label} />;
}

/**
 * Full-screen startup screen. Matches the iOS LaunchScreen.storyboard exactly:
 * cream background and the same 144px logo image, centered in the
 * full screen (fixed inset-0, so body safe-area padding can't shift it). The
 * message sits below the logo without moving it. Native dismissal is owned
 * by the root's painted-surface handoff. `revealing` briefly fades the surface.
 */
export function StartupSplash({
  message = "Loading…",
  revealing = false,
  onRevealEnd,
  className = "",
}: {
  message?: string;
  revealing?: boolean;
  onRevealEnd?: () => void;
  className?: string;
}) {
  const revealClass = revealing ? "startup-reveal" : "";

  return (
    <div
      role="status"
      aria-live="polite"
      aria-hidden={revealing || undefined}
      onAnimationEnd={
        revealing ? (e) => { if (e.target === e.currentTarget) onRevealEnd?.(); } : undefined
      }
      className={`startup-splash-bg fixed inset-0 z-[60] ${className} ${revealing ? `${revealClass} pointer-events-none` : ""}`}
    >
      <img
        src="/launch-logo.png"
        alt=""
        width={144}
        height={144}
        decoding="sync"
        fetchPriority="high"
        className="startup-splash-logo absolute left-1/2 top-1/2 h-36 w-36 -translate-x-1/2 -translate-y-1/2 object-contain"
      />
      <p className="startup-splash-text absolute left-0 right-0 top-1/2 mt-[92px] text-center font-display text-sm font-semibold text-muted-foreground">
        {message}
      </p>
      <StartupLoadingDots className="absolute left-0 right-0 top-1/2 mt-[118px] justify-center" />
    </div>
  );
}

/** One startup reveal per app launch — never on tab switches or foreground returns. */
let revealUsed = false;

/**
 * One-shot request for the startup reveal outside the initial launch — currently
 * onboarding's "Go to Calendar" finish. Resets the once-per-launch guard and
 * notifies the mounted reveal so it can hold again until the calendar is ready.
 */
let revealRequestVersion = 0;
const revealRequestListeners = new Set<() => void>();
export function requestHeartReveal(): void {
  revealUsed = false;
  revealRequestVersion += 1;
  revealRequestListeners.forEach((l) => l());
}
function subscribeRevealRequests(listener: () => void) {
  revealRequestListeners.add(listener);
  return () => void revealRequestListeners.delete(listener);
}

/**
 * Keep the existing one-shot API; reveal the verified, mounted layout with a
 * short fade rather than an expanding mask. Events may load in place.
 */
export function StartupHeartReveal({ loading, failed }: { loading: boolean; failed: boolean }) {
  const [phase, setPhase] = useState<"hold" | "reveal" | "done">(() =>
    revealUsed ? "done" : "hold",
  );
  const requestVersion = useSyncExternalStore(
    subscribeRevealRequests,
    () => revealRequestVersion,
    () => revealRequestVersion,
  );
  const seenRequestVersion = useRef(requestVersion);
  /** A finish request is waiting for its destination to become ready. */
  const requestedReveal = useRef(false);

  useEffect(() => {
    if (requestVersion === seenRequestVersion.current) return;
    seenRequestVersion.current = requestVersion;
    // A finish request arrives while the splash is done (e.g. onboarding):
    // hold again so the reveal waits for the calendar to be ready.
    requestedReveal.current = true;
    setPhase("hold");
  }, [requestVersion]);

  useEffect(() => {
    if (phase !== "hold" || loading) return;
    if (failed) {
      // A finish request (e.g. leaving onboarding) holds through the source
      // page's failed state until the destination is ready. Genuine load
      // errors end the splash immediately, and a bounded timeout guarantees
      // the overlay can never stick over an in-page error.
      if (!requestedReveal.current) {
        setPhase("done");
        return;
      }
      const t = window.setTimeout(() => setPhase("done"), 10_000);
      return () => window.clearTimeout(t);
    }
    requestedReveal.current = false;
    revealUsed = true;
    // Two frames let the destination commit its range and initial layout before
    // revealing it; no timed startup delay or Google-sync dependency.
    let secondFrame = 0;
    const frame = requestAnimationFrame(() => {
      secondFrame = requestAnimationFrame(() => {
        setPhase(window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "done" : "reveal");
      });
    });
    return () => { cancelAnimationFrame(frame); cancelAnimationFrame(secondFrame); };
  }, [phase, loading, failed]);

  useEffect(() => {
    if (phase !== "reveal") return;
    // Safety net if animationend never fires.
    const t = window.setTimeout(() => setPhase("done"), 250);
    return () => window.clearTimeout(t);
  }, [phase]);

  if (phase === "done") return null;
  return <StartupSplash revealing={phase === "reveal"} onRevealEnd={() => setPhase("done")} />;
}
