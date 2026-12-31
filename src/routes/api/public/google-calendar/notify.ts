import { createFileRoute } from "@tanstack/react-router";

/**
 * Google Calendar push notification receiver.
 *
 * Google sends an empty body with channel headers, so the handler verifies the
 * channel token we registered, resolves the household from the channel id, and
 * then runs an incremental pull. Anything unverified is rejected.
 */
export const Route = createFileRoute("/api/public/google-calendar/notify")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const received = Date.now();
        const channelId = request.headers.get("x-goog-channel-id");
        const token = request.headers.get("x-goog-channel-token");
        const state = request.headers.get("x-goog-resource-state");

        const expected = process.env["LOVABLE_CRON_SECRET"];
        if (!expected || !token || token !== expected) {
          return new Response("Unauthorized", { status: 401 });
        }
        if (!channelId) return new Response("Missing channel", { status: 400 });
        // the first "sync" ping just confirms the channel is live
        if (state === "sync") return new Response("ok");

        const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
        const { familyForChannel, pullHousehold } = await import("@/lib/google/sync.server");
        const owner = await familyForChannel(supabaseAdmin, channelId);
        if (!owner) return new Response("Unknown channel", { status: 404 });

        const webhook = crypto.randomUUID();
        const at = new Date(received).toISOString();
        console.info("[google-timing]", { stage: "webhook", webhook, at });

        // Health visibility: proves near-real-time push delivery is actually
        // happening rather than silently falling back to the reconcile cron.
        await supabaseAdmin
          .from("calendar_sources")
          .update({ google_channel_last_notified_at: at })
          .eq("google_channel_id", channelId);

        const result = await pullHousehold(supabaseAdmin, owner.familyId, false, webhook);
        console.info("[google-timing]", { stage: "pull_returned", webhook,
          durationMs: Date.now() - received, skipped: Boolean(result.skipped) });

        return Response.json({ ok: true, ...result });
      },
    },
  },
});
