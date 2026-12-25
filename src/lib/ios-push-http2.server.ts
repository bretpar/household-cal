// No HTTP/1 fallback. Some worker targets expose Node shims without HTTP/2.
function transport() {
  try { return process.getBuiltinModule?.("node:http2"); } catch { return undefined; }
}
export const supportsPushHttp2 = () => typeof transport()?.connect === "function";

export async function postPushHttp2(url: string, init: { headers: Record<string, string>; body: string }) {
  const client = transport();
  if (!client) throw new Error("HTTP/2 unavailable");
  const target = new URL(url);
  if (target.protocol !== "https:") throw new Error("TLS required");
  const session = client.connect(target.origin);
  try {
    return await new Promise<{ status: number; headers: Headers; text: () => Promise<string> }>((resolve, reject) => {
      const fail = () => reject(new Error("HTTP/2 request failed"));
      session.on("error", fail);
      session.on("close", fail);
      session.setTimeout(8000, fail);
      session.once("connect", () => {
        if (session.alpnProtocol !== "h2") return fail();
        try {
          const stream = session.request({ ":method": "POST", ":path": target.pathname, ...init.headers });
          let status = 0, body = "";
          const headers = new Headers();
          stream.on("error", fail);
          stream.on("aborted", fail);
          stream.on("response", fields => {
            status = Number(fields[":status"]);
            const id = fields["apns-id"];
            if (typeof id === "string") headers.set("apns-id", id);
          });
          stream.setEncoding("utf8");
          stream.on("data", chunk => { body += chunk; if (body.length > 8192) fail(); });
          stream.on("end", () => status ? resolve({ status, headers, text: async () => body }) : fail());
          stream.end(init.body);
        } catch { fail(); }
      });
    });
  } finally { session.destroy(); }
}
