const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;

export function importFamilies(ids: readonly string[]) {
  return [...new Set(ids.filter(id => uuid.test(id)))].sort();
}

export type ImportHint = { family_id: string; import_id: string; completed_at: string };
type Reason = "import" | "online" | "resume" | "open" | "pull";

// The browser online event and native recovery can describe the same transition.
// Always revalidate OFC on reconnect. Only the existing server function decides
// whether a Google pull is necessary, under its household lease and 90s window.
export function calendarRefresh(options: {
  families: string[];
  current: () => boolean;
  visible?: () => boolean;
  refresh: (reason: Reason) => Promise<void>;
  check?: (() => Promise<{ applied?: number; skipped?: string }>) | undefined;
}) {
  let stopped = false;
  let lastCheck = -Infinity;
  let checking = false;
  let lastReconnect = -Infinity;
  let pending: ReturnType<typeof setTimeout> | undefined;
  let latest: ImportHint | undefined;
  const seen = new Set<string>();
  const live = () => !stopped && options.current();

  async function reload(reason: Reason, hint?: ImportHint) {
    if (!live()) return;
    const start = Date.now();
    let ok = false;
    try {
      await options.refresh(reason);
      ok = true;
    } catch { /* Retain the existing query retry and polling fallback. */ }
    if (hint && live()) {
      const finish = Date.now();
      console.info("[google-timing]", { stage: ok ? "client_refresh" : "client_refresh_failed",
        importId: hint.import_id, at: new Date(finish).toISOString(), durationMs: finish - start,
        sinceImportMs: finish - Date.parse(hint.completed_at) });
    }
  }

  async function wake(reason: "open" | "resume" | "online") {
    if (!live()) return;
    const now = Date.now();
    if (reason === "online") {
      if (now - lastReconnect < 1000) return;
      lastReconnect = now;
    }
    if (reason !== "open") void reload(reason);
    if (!options.check || checking || now - lastCheck < 15_000) return;
    checking = true;
    lastCheck = now;
    try {
      const result = await options.check();
      if ((result.applied ?? 0) > 0 || result.skipped === "google_disconnected") await reload("pull");
    } catch {
      // Partial writes can precede a failed pull.
      lastCheck = -Infinity;
      await reload("pull");
    } finally { checking = false; }
  }

  function signal(row: Partial<ImportHint>) {
    if (!live() || !row.family_id || !options.families.includes(row.family_id) ||
        !row.import_id || !uuid.test(row.import_id) || seen.has(row.import_id) ||
        !row.completed_at || !Number.isFinite(Date.parse(row.completed_at))) return;
    seen.add(row.import_id);
    if (seen.size > 64) seen.delete(seen.values().next().value!);
    latest = row as ImportHint;
    flush();
  }
  function flush() {
    if (!latest || !live() || options.visible?.() === false) return;
    // Bound coalescing so busy households never starve a visible window.
    pending ??= setTimeout(() => {
      pending = undefined;
      if (options.visible?.() === false) return;
      const hint = latest;
      latest = undefined;
      void reload("import", hint);
    }, 250);
  }
  return { signal, wake, flush, stop() { stopped = true; clearTimeout(pending); } };
}
