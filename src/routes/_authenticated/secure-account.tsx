import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { z } from "zod";

import { AppShell } from "@/components/AppShell";
import { SecureAccountDialog } from "@/components/GuestAccess";

export const Route = createFileRoute("/_authenticated/secure-account")({
  validateSearch: z.object({ token: z.string().max(200).optional() }),
  component: SecureAccountPage,
});

/** Confirmation-link fallback for Secure My Account (same signed-in device). */
function SecureAccountPage() {
  const { token } = Route.useSearch();
  const navigate = useNavigate();
  const [open, setOpen] = useState(true);
  return (
    <AppShell>
      <SecureAccountDialog
        open={open}
        linkToken={token}
        resumeProved={!token}
        onOpenChange={(o) => { setOpen(o); if (!o) void navigate({ to: "/family", replace: true }); }}
      />
    </AppShell>
  );
}
