export const PREF_KEY = "ofc-app-badge-enabled";

/** Default on; only an explicit "0" is an opt-out. */
export function appBadgePreference(): boolean {
  if (typeof window === "undefined") return false;
  try { return window.localStorage.getItem(PREF_KEY) !== "0"; } catch { return false; }
}
