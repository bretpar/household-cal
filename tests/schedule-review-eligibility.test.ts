import { expect, it, vi } from "vitest";
import { approvalAvailable } from "@/lib/schedule-agreement.server";

vi.mock("@/lib/schedule-agreement-gate", () => ({ scheduleAgreementsEnabled: true }));
vi.mock("@/integrations/supabase/client.server", () => ({
  supabaseAdmin: { from: () => ({ select: () => ({ in: () => ({ data: [{ family_id: "home" }] }) }) }) },
}));

it("offers approval only for an enabled household with one active connection per affected caregiver", async () => {
  const links = ["a", "b"];
  const members = ["a", "b"];
  const db = {
    from(table: string) {
      const query = {
        select: () => query,
        eq: () => query,
        is: () => query,
        in: () => ({ data: table === "family_users"
          ? links.map(id => ({ family_member_id: id, user_id: "user-" + id }))
          : members.map(id => ({ id })) }),
      };
      return query;
    },
  };
  const eligible = () => approvalAvailable(db, "home", ["a", "b"]);
  expect(await eligible()).toBe(true);
  expect(await approvalAvailable(db, "elsewhere", ["a", "b"])).toBe(false);
  members.pop();
  expect(await eligible()).toBe(false);
  members.push("b");
  links.pop();
  expect(await eligible()).toBe(false);
  links.push("a");
  expect(await eligible()).toBe(false);
});
