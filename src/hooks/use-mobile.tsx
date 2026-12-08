import * as React from "react";

const MOBILE_BREAKPOINT = 768;
export const PHONE_LANDSCAPE_QUERY = "(orientation: landscape) and (max-width: 1000px) and (max-height: 500px) and (pointer: coarse)";

export function isPhoneLandscapeViewport(width: number, height: number, coarsePointer: boolean) {
  return coarsePointer && width > height && width <= 1000 && height <= 500;
}

/** A touch device whose short side is phone-sized stays a phone in every
 * orientation, including mid-rotation frames where width/height disagree. */
export function isPhoneViewport(width: number, height: number, coarsePointer: boolean) {
  return width < MOBILE_BREAKPOINT || (coarsePointer && Math.min(width, height) <= 500 && Math.max(width, height) <= 1000);
}

/** Shared phone-calendar geometry; short desktop/tablet windows stay desktop. */
export function usePhoneCalendarLayout() {
  const read = () => {
    if (typeof window === "undefined") return { isLandscape: false, isPhoneScreen: false, phoneLandscape: false };
    const coarse = window.matchMedia("(pointer: coarse)").matches;
    const phoneLandscape = isPhoneLandscapeViewport(window.innerWidth, window.innerHeight, coarse);
    return {
      isLandscape: window.innerWidth > window.innerHeight,
      isPhoneScreen: isPhoneViewport(window.innerWidth, window.innerHeight, coarse) || phoneLandscape,
      phoneLandscape,
    };
  };
  const [layout, setLayout] = React.useState(read);
  React.useEffect(() => {
    const queries = [
      PHONE_LANDSCAPE_QUERY,
      "(orientation: landscape)",
      `(max-width: ${MOBILE_BREAKPOINT - 1}px)`,
      "(max-width: 1000px)",
      "(max-height: 500px)",
      "(pointer: coarse)",
    ].map(query => window.matchMedia(query));
    // Rotation fires several events while the viewport is still transitional
    // (iOS can report stale innerWidth/innerHeight on the first one). Coalesce
    // into one read after the viewport settles, and only commit real changes
    // so the calendar never re-renders or flickers on duplicate events.
    let frame = 0;
    let settle = 0;
    const commit = () => setLayout(prev => {
      const next = read();
      return prev.isLandscape === next.isLandscape
        && prev.isPhoneScreen === next.isPhoneScreen
        && prev.phoneLandscape === next.phoneLandscape ? prev : next;
    });
    const update = () => {
      cancelAnimationFrame(frame);
      window.clearTimeout(settle);
      frame = requestAnimationFrame(() => { frame = requestAnimationFrame(commit); });
      // Late safety read for browsers that finish resizing after the frames.
      settle = window.setTimeout(commit, 250);
    };
    queries.forEach(query => query.addEventListener("change", update));
    window.addEventListener("resize", update);
    window.addEventListener("orientationchange", update);
    commit();
    return () => {
      cancelAnimationFrame(frame);
      window.clearTimeout(settle);
      queries.forEach(query => query.removeEventListener("change", update));
      window.removeEventListener("resize", update);
      window.removeEventListener("orientationchange", update);
    };
  }, []);
  return layout;
}

export function useIsMobile() {
  const [isMobile, setIsMobile] = React.useState<boolean | undefined>(() =>
    typeof window === "undefined" ? undefined : window.innerWidth < MOBILE_BREAKPOINT,
  );

  React.useEffect(() => {
    const mql = window.matchMedia(`(max-width: ${MOBILE_BREAKPOINT - 1}px)`);
    const onChange = () => {
      setIsMobile(window.innerWidth < MOBILE_BREAKPOINT);
    };
    mql.addEventListener("change", onChange);
    setIsMobile(window.innerWidth < MOBILE_BREAKPOINT);
    return () => mql.removeEventListener("change", onChange);
  }, []);

  return !!isMobile;
}
