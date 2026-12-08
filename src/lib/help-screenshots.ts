import type { HelpGuideId, TutorialAudience, TutorialDevice } from "@/lib/help-guides";

/**
 * Locally bundled WebP help screenshots, keyed `${guide}.${slide}.${device}`
 * with an optional `.${role}` suffix for role-specific variants. Empty until
 * real screenshots are supplied; slides fall back to their icon meanwhile.
 * Example: "calendar.1.mobile": { src: calendarMobile1, alt: "…" }
 * (import calendarMobile1 from "@/assets/help/calendar-1-mobile.webp").
 */
export type HelpScreenshot = { src: string; alt: string; /** CSS object-position for cropped shots */ crop?: string };
export const helpScreenshots: Record<string, HelpScreenshot> = {};

export function resolveHelpScreenshot(guide: HelpGuideId, slide: number, device: TutorialDevice, audience: TutorialAudience): HelpScreenshot | undefined {
  const base = `${guide}.${slide}.${device}`;
  return helpScreenshots[`${base}.${audience}`] ?? helpScreenshots[base];
}
