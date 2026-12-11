import { getAppleSignInAvailability } from "@/lib/apple-auth.functions";
import { isNativeApp } from "@/lib/native-auth";

// Short-lived, presentation-only cache of the server gate. The server still
// enforces availability when the Apple sign-in is actually submitted.
const TTL_MS = 60_000;
let cached: { enabled: boolean; at: number } | null = null;
let inflight: Promise<boolean> | null = null;

export function peekAppleAvailability(): boolean {
  return !!cached && cached.enabled && Date.now() - cached.at < TTL_MS;
}

export function prefetchAppleAvailability(): Promise<boolean> {
  if (!isNativeApp()) return Promise.resolve(false);
  if (cached && Date.now() - cached.at < TTL_MS) return Promise.resolve(cached.enabled);
  inflight ??= getAppleSignInAvailability()
    .then((r) => { cached = { enabled: !!r.enabled, at: Date.now() }; return cached.enabled; }, () => false)
    .finally(() => { inflight = null; });
  return inflight;
}
