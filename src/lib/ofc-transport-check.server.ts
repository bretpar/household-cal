import { getRequestHeader, setResponseHeader } from "@tanstack/react-start/server";
import { postPushHttp2, supportsPushHttp2 } from "./ios-push-http2.server";

const target = "https://tls.peet.ws/api/all";
async function probe(node: boolean): Promise<string> {
  try {
    if (node && !supportsPushHttp2()) return "unavailable";
    const init = { headers: { "content-type": "application/json" }, body: "{}" };
    // Deliberately construct a fresh request without any inbound headers or data.
    const response = node
      ? await postPushHttp2(target, init)
      : await fetch(target, { ...init, method: "POST", redirect: "error", credentials: "omit", signal: AbortSignal.timeout(8000) });
    if (response.status !== 200) return "status-" + response.status;
    const text = await response.text();
    if (text.length > 32768) return "oversize";
    const report = JSON.parse(text);
    if (report.method !== "POST") return "unexpected-method";
    if (report.http_version === "h2" && report.http2?.sent_frames?.length > 0) return "h2";
    return report.http_version === "HTTP/1.1" ? "http1" : "other";
  } catch { return "failed"; }
}

export async function checkTransport(user: string) {
  if (getRequestHeader("x-ofc-transport-check") !== "compatibility" ||
      Date.now() >= Date.parse("2026-12-26T17:07:00Z") ||
      process.env["IOS_PUSH_REGISTRATION_MODE"] !== "qa" ||
      process.env["IOS_PUSH_QA_USER_IDS"]?.trim().toLowerCase() !== user.toLowerCase()) return;
  setResponseHeader("Cache-Control", "no-store");
  if (process.env["IOS_PUSH_REGISTRATION_ENABLED"] !== "false" ||
      process.env["IOS_PUSH_ENABLED"] !== "false") {
    setResponseHeader("x-ofc-transport-result", "blocked");
    return;
  }
  const bounded = (node: boolean) => Promise.race([probe(node),
    new Promise<string>(resolve => setTimeout(() => resolve("timeout"), 9500))]);
  const [native, node] = await Promise.all([bounded(false), bounded(true)]);
  setResponseHeader("x-ofc-transport-result", "both-off,fetch-" + native + ",node-" + node);
}
