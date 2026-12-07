import { createServerFn } from "@tanstack/react-start";
import { getRequest, setResponseHeader } from "@tanstack/react-start/server";
import { z } from "zod";
import { canSwitchPreviewExamples } from "./preview-example-access";

const accounts = [
  { label: "Maya — independent babysitter", email: "maya.sitter@example.com" },
  { label: "Daniel — family owner", email: "demo@example.com" },
  { label: "Viktor — connected caregiver", email: "viktor@example.com" },
];

function available() {
  setResponseHeader("Cache-Control", "no-store");
  return canSwitchPreviewExamples(getRequest().url, process.env["SUPABASE_URL"]);
}

export const getPreviewExampleAccounts = createServerFn({ method: "GET" })
  .handler(() => available() ? accounts : []);

/** Generates no email and can reach only the isolated local draft backend. */
export const switchPreviewExample = createServerFn({ method: "POST" })
  .inputValidator(z.object({ email: z.enum(["maya.sitter@example.com", "demo@example.com", "viktor@example.com"]) }))
  .handler(async ({ data }) => {
    if (!available()) throw new Error("Example switching is available only in an isolated draft.");
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const result = await supabaseAdmin.auth.admin.generateLink({ type: "magiclink", email: data.email });
    if (result.error || !result.data.properties?.hashed_token) throw new Error("Example account is unavailable.");
    return { tokenHash: result.data.properties.hashed_token };
  });