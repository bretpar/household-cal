/** Native Sign in with Apple (iOS shell only) via the in-tree AppleSignIn bridge. */
import { registerPlugin } from "@capacitor/core";

import { supabase } from "@/integrations/supabase/client";
import { saveAppleAuthorization } from "@/lib/apple-auth.functions";

type AppleResult = { identityToken: string; authorizationCode?: string; email?: string; givenName?: string; familyName?: string };
const AppleSignIn = registerPlugin<{ authorize: (o: { nonce: string }) => Promise<AppleResult> }>("AppleSignIn");

function randomNonce(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

/** Opens a fresh Apple sheet without changing the current OFC account or session. */
export async function retryNativeAppleAuthorization(): Promise<boolean> {
  const result = await AppleSignIn.authorize({ nonce: await sha256Hex(randomNonce()) });
  if (!result.authorizationCode) return false;
  const saved = await saveAppleAuthorization({ data: { code: result.authorizationCode } });
  return saved.stored;
}

/** A consumed code cannot be re-exchanged: offer a fresh sheet while keeping sign-in successful. */
export async function startNativeAppleSignIn(): Promise<"signed_in" | "canceled" | "authorization_required"> {
  const raw = randomNonce();
  let result: AppleResult;
  try {
    result = await AppleSignIn.authorize({ nonce: await sha256Hex(raw) });
  } catch (error) {
    if ((error as { code?: string })?.code === "canceled") return "canceled";
    throw error;
  }
  const { error } = await supabase.auth.signInWithIdToken({ provider: "apple", token: result.identityToken, nonce: raw });
  if (error) throw error;
  // Apple sends the name only on first authorization; keep it if the profile has none.
  const fullName = [result.givenName, result.familyName].filter(Boolean).join(" ");
  if (fullName) {
    const { data } = await supabase.auth.getUser();
    if (!data.user?.user_metadata?.["full_name"]) await supabase.auth.updateUser({ data: { full_name: fullName } }).catch(() => undefined);
  }
  // The server durably saves the code and the dedicated scheduler owns retries.
  // Never overwrite its expiry/attempt budget by resubmitting the same code.
  if (result.authorizationCode) {
    const first = await saveAppleAuthorization({ data: { code: result.authorizationCode } }).catch(() => undefined);
    if (!first || first.fresh_authorization_required) return "authorization_required";
  } else {
    return "authorization_required";
  }
  return "signed_in";
}
