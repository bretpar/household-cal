import { useEffect, useRef } from "react";
import { useServerFn } from "@tanstack/react-start";
import { supabase } from "@/integrations/supabase/client";
import { getVerifiedMembership } from "@/lib/auth-guard";
import { refreshHouseholdCalendar } from "@/lib/google.functions";
import { useAppResume } from "@/lib/use-app-resume";
import { calendarRefresh, importFamilies } from "./calendar-refresh";

let nextChannel = 0;
type Refresh = Parameters<typeof calendarRefresh>[0]["refresh"];

export function useGoogleImports(
  membership: ReturnType<typeof getVerifiedMembership>, ids: readonly string[], workspace: boolean, refresh: Refresh,
) {
  const check = useServerFn(refreshHouseholdCalendar);
  const callbacks = useRef({ check, refresh });
  callbacks.current = { check, refresh };
  const key = importFamilies(ids).join(",");
  const controller = useRef<ReturnType<typeof calendarRefresh> | null>(null);

  useEffect(() => {
    if (!membership || (!key && !workspace)) return;
    const families = key ? key.split(",") : [];
    const manager = calendarRefresh({
      families,
      visible: () => document.visibilityState !== "hidden",
      current: () => membership === getVerifiedMembership() && navigator.onLine !== false,
      // Keep the existing server-selected household. Synthetic private
      // workspaces never initiate a household pull on behalf of another user.
      check: families.includes(membership.family_id) ? () => callbacks.current.check() : undefined,
      refresh: reason => callbacks.current.refresh(reason),
    });
    controller.current = manager;
    const reconnect = () => { void manager.wake("online"); };
    document.addEventListener("visibilitychange", manager.flush);
    window.addEventListener("online", reconnect);
    window.addEventListener("ofc-calendar-reconnected", reconnect);
    if (!workspace) void manager.wake("open");

    // Realtime carries no calendar data. Fetch through the existing authorized
    // queries, including the caregiver range and assignment fences.
    const channels: ReturnType<typeof supabase.channel>[] = [];
    for (let i = 0; i < families.length; i += 100) {
      const filter = "family_id=in.(" + families.slice(i, i + 100).join(",") + ")";
      try {
        const channel = supabase.channel("calendar-import:" + ++nextChannel);
        channel.on("postgres_changes", { event: "*", schema: "public", table: "google_import_signals", filter },
          payload => { if (payload.eventType !== "DELETE") manager.signal(payload.new); });
        channels.push(channel);
        channel.subscribe();
      } catch { /* WebSocket unavailable: existing periodic OFC refresh remains active. */ }
    }
    return () => {
      controller.current = null;
      manager.stop();
      document.removeEventListener("visibilitychange", manager.flush);
      window.removeEventListener("online", reconnect);
      window.removeEventListener("ofc-calendar-reconnected", reconnect);
      for (const channel of channels) void supabase.removeChannel(channel);
    };
  }, [membership, key, workspace]);

  useAppResume(() => { if (!workspace) void controller.current?.wake("resume"); });
}
