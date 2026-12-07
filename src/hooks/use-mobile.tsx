import * as React from "react";

const MOBILE_BREAKPOINT = 768;
export const PHONE_LANDSCAPE_QUERY = "(orientation: landscape) and (max-width: 1000px) and (max-height: 500px) and (pointer: coarse)";

export function isPhoneLandscapeViewport(width: number, height: number, coarsePointer: boolean) {
  return coarsePointer && width > height && width <= 1000 && height <= 500;
}

/** Shared phone-calendar geometry; short desktop/tablet windows stay desktop. */
export function usePhoneCalendarLayout() {
  const read = () => {
    if (typeof window === "undefined") return { isLandscape: false, isPhoneScreen: false, phoneLandscape: false };
    const phoneLandscape = isPhoneLandscapeViewport(
      window.innerWidth,
      window.innerHeight,
      window.matchMedia("(pointer: coarse)").matches,
    );
    return {
      isLandscape: window.innerWidth > window.innerHeight,
      isPhoneScreen: window.innerWidth < MOBILE_BREAKPOINT || phoneLandscape,
      phoneLandscape,
    };
  };
  const [layout, setLayout] = React.useState(read);
  React.useEffect(() => {
    const queries = [
      "(orientation: landscape)",
      `(max-width: ${MOBILE_BREAKPOINT - 1}px)`,
      "(max-width: 1000px)",
      "(max-height: 500px)",
      "(pointer: coarse)",
    ].map(query => window.matchMedia(query));
    const update = () => setLayout(read());
    queries.forEach(query => query.addEventListener("change", update));
    update();
    return () => queries.forEach(query => query.removeEventListener("change", update));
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
