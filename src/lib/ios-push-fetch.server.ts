// Explicit sandbox opt-in only. Fetch cannot expose ALPN to the caller.
// Never proxy a caller-supplied Request, follow redirects, or retry here.
const endpoint = /^https:\/\/api\.sandbox\.push\.apple\.com\/3\/device\/(?:[a-f0-9]{2}){1,1024}$/;

export async function postSandboxPushFetch(
  url: string,
  init: { headers: Record<string, string>; body: string },
) {
  if (!endpoint.test(url)) throw new Error("Invalid sandbox destination");
  try {
    const response = await fetch(url, {
      method: "POST",
      headers: init.headers,
      body: init.body,
      credentials: "omit",
      redirect: "error",
      signal: AbortSignal.timeout(8000),
    });
    const reader = response.body?.getReader();
    const decoder = new TextDecoder();
    let size = 0;
    let body = "";
    if (reader) {
      try {
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          size += value.byteLength;
          if (size > 8192) {
            void reader.cancel().catch(() => {});
            throw new Error("Oversized response");
          }
          body += decoder.decode(value, { stream: true });
        }
        body += decoder.decode();
      } finally {
        reader.releaseLock();
      }
    }
    return { status: response.status, headers: response.headers, text: async () => body };
  } catch {
    // Network errors can include the complete URL (device token).
    throw new Error("Push transport failed");
  }
}
