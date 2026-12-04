/**
 * Hide the native iOS launch screen once the web app has painted something
 * that matches it. The root owns the only successful-launch hide trigger;
 * the bundled network-error page handles failed launches separately.
 */
let hidden = false;

export async function hideNativeSplash(surface: HTMLElement): Promise<void> {
  if (hidden || typeof window === "undefined") return;
  hidden = true;
  try {
    const { Capacitor } = await import("@capacitor/core");
    if (!Capacitor.isNativePlatform()) return;
    const { SplashScreen } = await import("@capacitor/splash-screen");
    const logo = surface.querySelector("img");
    if (logo) await logo.decode().catch(() => {});
    // The first rAF runs before paint; the second follows a painted frame.
    await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
    await SplashScreen.hide({ fadeOutDuration: 150 });
    // The native watchdog runs before HTML/React. A successful painted handoff
    // cancels it; the per-document attempt prevents stale retries dismissing recovery.
    const startup = window as Window & {
      __ofcNativeStartupAttempt?: string;
      webkit?: { messageHandlers?: { ofcStartupRecovery?: { postMessage: (body: { attempt: string; status: string }) => void } } };
    };
    const attempt = startup.__ofcNativeStartupAttempt;
    if (attempt) startup.webkit?.messageHandlers?.ofcStartupRecovery?.postMessage({ attempt, status: "ready" });
  } catch {
    // Older shells may not expose the plugin; their configured auto-hide remains.
  }
}
