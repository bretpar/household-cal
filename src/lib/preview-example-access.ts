import { isPreviewHost } from "./preview-host";

/** Both checks are required: a preview hostname alone must never unlock live accounts. */
export function canSwitchPreviewExamples(requestUrl: string, backendUrl: string | undefined): boolean {
  if (!backendUrl) return false;
  try {
    const backend = new URL(backendUrl);
    return isPreviewHost(new URL(requestUrl).hostname)
      && backend.protocol === "http:"
      && backend.hostname === "127.0.0.1"
      && backend.port === "8001";
  } catch { return false; }
}