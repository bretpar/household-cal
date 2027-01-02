import appStoreBadge from "@/assets/app-store-badge.svg.asset.json";
import { trackAppStoreClick } from "@/lib/analytics";
import { appStoreHref } from "@/lib/app-store";

const href = appStoreHref(import.meta.env.VITE_APP_STORE_CAMPAIGN_URL);

export function AppStoreBadge() {
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      onClick={trackAppStoreClick}
      className="inline-flex rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      <img
        src={appStoreBadge.url}
        alt="Download on the App Store"
        width={119.66407}
        height={40}
        className="block h-auto w-[120px] sm:w-[135px]"
      />
    </a>
  );
}
