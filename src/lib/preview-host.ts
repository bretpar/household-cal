/** Selects Preview-only behaviour; never authorises anyone. */
export function isPreviewHost(hostname: string): boolean {
  const host = hostname.toLowerCase();
  if (host === "localhost" || host === "127.0.0.1") return true;
  if (/\.(lovableproject|lovableproject-dev)\.com$/.test(host)) return true;
  const suffix = /\.(lovable\.app|gpt-eng\.com|gptengineer\.run)$/.exec(host);
  if (!suffix) return false;
  const labels = host.slice(0, suffix.index).split(".");
  const first = labels[0] ?? "";
  if (/^(?:id-preview|preview)(?:-[a-z0-9]+)?--.+$/.test(first)) return true;
  if (/^project--[0-9a-f-]{36}-dev$/.test(first)) return true;
  return labels.length === 2 && /^live--[0-9a-f-]{36}(?:-thr_[a-z0-9]+)?$/.test(first);
}
