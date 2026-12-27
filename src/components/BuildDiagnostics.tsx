import { useEffect, useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { readInstalledIosVersion, versionInfoText, type InstalledIosVersion } from "@/lib/version-info";

/** The stamp is compiled into THIS bundle, not fetched from a newer deployment. */
export function BuildDiagnostics({ maintenance }: { maintenance?: ReactNode } = {}) {
  const [ios, setIos] = useState<InstalledIosVersion | null>(null);
  const [copyStatus, setCopyStatus] = useState("");
  const [showMaintenance, setShowMaintenance] = useState(false);
  useEffect(() => {
    let active = true;
    void readInstalledIosVersion().then(info => { if (active) setIos(info); });
    return () => { active = false; };
  }, []);
  async function copy() {
    try {
      await navigator.clipboard.writeText(versionInfoText(__OFC_BUILD_ID__, ios));
      setCopyStatus("Version info copied.");
    } catch { setCopyStatus("Could not copy. Select the version text above to copy it."); }
  }
  return (
    <section aria-label="Version information" className="space-y-1 border-t border-border-soft pt-3 text-xs text-muted-foreground">
      <dl className="space-y-1">
        <div><dt className="inline font-semibold">Web build (UTC date · revision): </dt><dd className="inline break-words font-mono">{__OFC_BUILD_ID__}</dd></div>
        {ios ? <div><dt className="inline font-semibold">Installed iPhone app: </dt><dd className="inline font-mono">{ios.version ?? "unavailable"} · build {ios.build ?? "unavailable"}</dd></div> : null}
      </dl>
      <div className="flex flex-wrap gap-x-2">
        <Button type="button" variant="ghost" className="min-h-11 px-2 text-xs" onClick={() => void copy()}>Copy version info</Button>
        {maintenance ? <Button type="button" variant="ghost" className="min-h-11 px-2 text-xs" aria-expanded={showMaintenance} onClick={() => setShowMaintenance(value => !value)}>{showMaintenance ? "Hide support tools" : "Support tools"}</Button> : null}
      </div>
      {copyStatus ? <p role="status">{copyStatus}</p> : null}
      {showMaintenance ? maintenance : null}
    </section>
  );
}
