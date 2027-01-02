const appId = "6828203595";
const listing = `https://apps.apple.com/us/app/id${appId}`;

export const smartAppBanner = { name: "apple-itunes-app", content: `app-id=${appId}` };
export const appPlatforms = {
  operatingSystem: ["Web", "iOS", "iPadOS"],
  downloadUrl: listing,
};

// Only accept an App Store Connect link for this listing. Never forward visitor parameters.
export function appStoreHref(campaign?: string): string {
  if (campaign) {
    try {
      const url = new URL(campaign);
      const parts = url.pathname.split("/");
      if (
        url.origin === "https://apps.apple.com" &&
        !url.username &&
        !url.password &&
        !url.hash &&
        parts.includes("app") &&
        parts.at(-1) === `id${appId}` &&
        url.searchParams.get("pt") &&
        url.searchParams.get("ct")
      )
        return url.href;
    } catch {
      // A malformed configuration must not break the download link.
    }
  }
  return `https://apps.apple.com/app/id${appId}`;
}
