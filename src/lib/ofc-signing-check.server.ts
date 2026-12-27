import { apnsProviderToken, resetApnsProviderTokenCache } from "./ios-push.server";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";

// No caller input, logging, JWT return, APNs transport or device data.
const publicSpki = "MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAEF+bwwqeUFibTtpZJeCaOZiPrQQRS0p8VbHZPuAaSSpaFIcckD9MuVyJx9tw/kueYkj9/o6QNdWrQHnchjHlTwQ==";
const expires = Date.parse("2026-12-28T00:00:00Z");
const pass = (b: boolean) => b ? "PASS" as const : "FAIL" as const;
async function hash(s: string) {
  const h = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return Array.from(new Uint8Array(h), n => n.toString(16).padStart(2,"0")).join("");
}
function decode(s: string) {
  return Uint8Array.from(atob(s.replace(/-/g,"+").replace(/_/g,"/")), c => c.charCodeAt(0));
}
export async function inspectSigner(ctx: {
  userId: string; claims: Record<string,unknown>; supabase: SupabaseClient<Database>;
}) {
  const now = Date.now();
  const authTime = ctx.claims["iat"];
  if (now >= expires || await hash(ctx.userId) !== "a86076f590641ba967d3e179e89f8e804ab746b53b6c836680eefe070b87fea1" ||
      ctx.claims["sub"] !== ctx.userId || !ctx.claims["session_id"] ||
      typeof authTime !== "number" || !Number.isSafeInteger(authTime)) throw new Error("Forbidden");
  const trusted = await ctx.supabase.rpc("session_trusted", {});
  const link = await ctx.supabase.from("family_users").select("family_id,role")
    .eq("user_id",ctx.userId).single();
  if (trusted.error || trusted.data !== true || link.error || link.data?.role !== "owner" ||
      await hash(link.data.family_id) !== "77e8e6ae4718c75d9d6d915c8c8d24115679c19f4b9c9e792e0e8deda20f1373") throw new Error("Forbidden");

  const env = process.env;
  const off = env["IOS_PUSH_ENABLED"] === "false" && env["IOS_PUSH_SANDBOX_QA_ENABLED"] === "false"
    && env["IOS_PUSH_REGISTRATION_MODE"] === "qa";
  const sandbox = env["APNS_ENVIRONMENT"] === "sandbox" && env["APNS_TRANSPORT"] === "cloudflare-fetch";
  const teamId = env["APNS_TEAM_ID"]?.trim() ?? "";
  const keyId = env["APNS_KEY_ID"]?.trim() ?? "";
  const privateKeyP8 = env["APNS_PRIVATE_KEY_P8"]?.trim() ?? "";
  const team = await hash(teamId) === "ab8561ccdb8b0b47d43e53d26cd44bc55200414074e41c8a7045aed2007dcd02";
  const kid = await hash(keyId) === "8d0979c47bcbf55e7eade9742d5476017a6f3f4be7e041609fef3ef0c47e2425";
  const pem = /^-----BEGIN PRIVATE KEY-----[A-Za-z0-9+/=\s]+-----END PRIVATE KEY-----$/.test(privateKeyP8);
  // Invoke with a newly authenticated session. Compare Worker UTC to signed Auth iat.
  const clock = Math.abs(Math.floor(now / 1000) - authTime) <= 90;
  const checks = { deliveryOff:pass(off), sandbox:pass(sandbox), team:pass(team), keyId:pass(kid),
    pem:pass(pem), clock:pass(clock), jwt:pass(false), signature64:pass(false), keyMatch:pass(false) };
  if (!off || !sandbox || !pem || !clock) return checks;
  try {
    // Exercise the exact deployed signer. Do not create an enabled delivery config.
    resetApnsProviderTokenCache();
    const token = await apnsProviderToken({teamId,keyId,privateKeyP8}, now);
    const parts = token.split(".");
    if (parts.length !== 3 || !parts.every(p => /^[A-Za-z0-9_-]+$/.test(p))) return checks;
    const [h,b,s] = parts as [string,string,string];
    const header = JSON.parse(new TextDecoder().decode(decode(h)));
    const body = JSON.parse(new TextDecoder().decode(decode(b)));
    checks.jwt = pass(kid && team && header.alg === "ES256" && header.kid === keyId &&
      body.iss === teamId && Number.isSafeInteger(body.iat) && body.iat === Math.floor(now/1000));
    const signature = decode(s);
    checks.signature64 = pass(signature.length === 64);
    const key = await crypto.subtle.importKey("spki", decode(publicSpki),
      {name:"ECDSA",namedCurve:"P-256"},false,["verify"]);
    checks.keyMatch = pass(await crypto.subtle.verify({name:"ECDSA",hash:"SHA-256"},
      key,signature,new TextEncoder().encode(h+"."+b)));
  } catch { return checks; }
  finally { resetApnsProviderTokenCache(); }
  return checks;
}
