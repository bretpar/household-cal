import * as React from "react";

import type { TemplateEntry } from "./registry";
import { ReviewEmailShell, ShellText } from "./review-email-shell";

export function AccountVerificationEmail({ code = "000000", verifyUrl = "https://ourfamilycalendar.com/secure-account" }: { code?: string; verifyUrl?: string }) {
  return (
    <ReviewEmailShell
      preview={`Your Our Family Calendar code is ${code}`}
      heading="Secure your account"
      url={verifyUrl}
      actionLabel="Verify email"
      browserLabel="Open verification link in browser"
      footerNote="You received this because someone asked to secure an Our Family Calendar account with this email. If it wasn't you, ignore this email."
    >
      <ShellText>Enter this code in Our Family Calendar to confirm this email address:</ShellText>
      <ShellText><strong style={{ fontSize: "28px", letterSpacing: "6px" }}>{code}</strong></ShellText>
      <ShellText muted>The code and link expire in 15 minutes. Open the link on the same device you used to start.</ShellText>
    </ReviewEmailShell>
  );
}

export const template = {
  component: AccountVerificationEmail,
  displayName: "Account verification",
  subject: (data: Record<string, any>) => `${data?.["code"] ?? "Your code"} is your Our Family Calendar code`,
  previewData: { code: "482913", verifyUrl: "https://ourfamilycalendar.com/secure-account?token=example" },
} satisfies TemplateEntry;
