import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";

import { supabase } from "@/integrations/supabase/client";
import {
  DEFAULT_PREFERENCES,
  PREFERENCES_CACHE_KEY as CACHE_KEY,
  parseCachedPreferences,
} from "@/lib/calendar-initial-view";
import type { CalendarViewMode, UserPreferences, WeekStart } from "@/lib/user-preferences.types";

export type { CalendarViewMode, UserPreferences, WeekStart };
export { DEFAULT_PREFERENCES };

function readCache(): UserPreferences | null {
  if (typeof window === "undefined") return null;
  try {
    return parseCachedPreferences(window.localStorage.getItem(CACHE_KEY));
  } catch {
    return null;
  }
}

function writeCache(prefs: UserPreferences) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(CACHE_KEY, JSON.stringify(prefs));
  } catch {
    /* storage unavailable — the backend row is still the source of truth */
  }
}

interface PreferencesContextValue extends UserPreferences {
  ready: boolean;
  savePreferences: (patch: Partial<UserPreferences>) => Promise<void>;
}

const PreferencesContext = createContext<PreferencesContextValue | null>(null);

/**
 * Per-user display preferences stored in the backend so they follow the user
 * across devices. The last known values are cached locally purely to avoid a
 * flash of defaults before the first fetch resolves.
 */
export function UserPreferencesProvider({ children }: { children: ReactNode }) {
  const [prefs, setPrefs] = useState<UserPreferences>(DEFAULT_PREFERENCES);
  const [ready, setReady] = useState(false);

  // Apply the cached values before the browser paints, so views that depend on
  // a saved preference (e.g. the Calendar default view) never flash a default.
  useLayoutEffect(() => {
    const cached = readCache();
    if (cached) {
      setPrefs(cached);
      setReady(true);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;

    (async () => {
      const { data: auth } = await supabase.auth.getUser();
      const userId = auth.user?.id;
      if (!userId) {
        if (!cancelled) setReady(true);
        return;
      }
      const { data } = await supabase
        .from("user_preferences")
        .select("week_start, default_calendar_view, default_calendar_view_mobile")
        .eq("user_id", userId)
        .maybeSingle();
      if (cancelled) return;
      if (data) {
        const next: UserPreferences = {
          weekStart: data.week_start === 0 ? 0 : 1,
          defaultView: (data.default_calendar_view as CalendarViewMode) ?? "month",
          ...(data.default_calendar_view_mobile
            ? { mobileDefaultView: data.default_calendar_view_mobile as CalendarViewMode }
            : {}),
        };
        setPrefs(next);
        writeCache(next);
      }
      setReady(true);
    })().catch(() => {
      if (!cancelled) setReady(true);
    });

    return () => {
      cancelled = true;
    };
  }, []);

  const savePreferences = useCallback(
    async (patch: Partial<UserPreferences>) => {
      const next = { ...prefs, ...patch };
      setPrefs(next);
      writeCache(next);
      const { data: auth } = await supabase.auth.getUser();
      const userId = auth.user?.id;
      if (!userId) return;
      await supabase.from("user_preferences").upsert(
        {
          user_id: userId,
          week_start: next.weekStart,
          default_calendar_view: next.defaultView,
          default_calendar_view_mobile: next.mobileDefaultView ?? null,
        },
        { onConflict: "user_id" },
      );
    },
    [prefs],
  );

  const value = useMemo<PreferencesContextValue>(
    () => ({ ...prefs, ready, savePreferences }),
    [prefs, ready, savePreferences],
  );

  return <PreferencesContext.Provider value={value}>{children}</PreferencesContext.Provider>;
}

export function useUserPreferences(): PreferencesContextValue {
  const ctx = useContext(PreferencesContext);
  if (ctx) return ctx;
  // Public routes render outside the provider; fall back to defaults.
  return {
    ...DEFAULT_PREFERENCES,
    ready: false,
    savePreferences: async () => {},
  };
}
