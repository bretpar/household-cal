import { ReviewEmailShell, ShellText } from "./review-email-shell";
import type { TemplateEntry } from "./registry";

function ScheduleNotice({ url, published }: { url: string; published: boolean }) {
  const title = published ? "Your schedule was published" : "A schedule needs your review";
  return (
    <ReviewEmailShell
      preview={title}
      heading={title}
      url={url}
      actionLabel={published ? "View schedule" : "Review schedule"}
      browserLabel="Open in browser"
      footerNote="You can change schedule emails in your notification settings."
      showMotif
    >
      <ShellText>
        {published
          ? "The agreed shifts are now on the calendar."
          : "Open the latest schedule to review the changes and respond."}
      </ShellText>
    </ReviewEmailShell>
  );
}
export const scheduleNotice: TemplateEntry = {
  component: ScheduleNotice,
  subject: (data) =>
    data["published"] ? "Your schedule was published" : "A schedule needs your review",
};
