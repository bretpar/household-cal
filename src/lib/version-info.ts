/** Only explicit version fields belong in support text, never account or bridge payloads. */
export interface InstalledIosVersion { version: string | null; build: string | null }

const versionField = (value: unknown): string | null =>
  typeof value === "string" && /^[\w.+-]{1,64}$/.test(value) ? value : null;

export async function readInstalledIosVersion(): Promise<InstalledIosVersion | null> {
  try {
    const { Capacitor } = await import("@capacitor/core");
    if (!Capacitor.isNativePlatform() || Capacitor.getPlatform() !== "ios") return null;
    if (!Capacitor.isPluginAvailable("App")) return { version: null, build: null };
    try {
      const { App } = await import("@capacitor/app");
      const info = await App.getInfo();
      return { version: versionField(info.version), build: versionField(info.build) };
    } catch { return { version: null, build: null }; }
  } catch { return null; }
}

export function versionInfoText(webBuild: string, ios: InstalledIosVersion | null): string {
  return ["Our Family Calendar", `Web build (UTC date · revision): ${webBuild}`,
    ...(ios ? [`Installed iPhone app: ${versionField(ios.version) ?? "unavailable"} · build ${versionField(ios.build) ?? "unavailable"}`] : []),
  ].join("\n");
}