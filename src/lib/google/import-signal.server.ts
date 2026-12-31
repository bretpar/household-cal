type Db = { from: (table: string) => any };

// One replaceable hint per household. Signal delivery is best-effort and must
// never change Google cursor advancement, retry decisions or runner ownership.
export async function signalGoogleImport(db: Db, familyId: string, started: number, complete: boolean, webhook?: string) {
  let importId: string | undefined;
  try {
    const finished = Date.now();
    importId = crypto.randomUUID();
    const completedAt = new Date(finished).toISOString();
    console.info("[google-timing]", { stage: complete ? "import" : "partial", webhook, importId,
      at: completedAt, durationMs: finished - started });
    const { error } = await db.from("google_import_signals").upsert({
      family_id: familyId, import_id: importId, completed_at: completedAt,
    }, { onConflict: "family_id" }).abortSignal(AbortSignal.timeout(2000));
    if (error) throw error;
  } catch {
    console.warn("[google-timing]", { stage: "signal_unavailable", importId });
  }
}
