import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const source = readFileSync("src/components/IndependentCaregiverWorkspace.tsx", "utf8");
// Execute the workspace's actual initialization/selection bodies without its data-loading shell.
const initialization = source.match(/useLayoutEffect\(\(\) => \{([\s\S]*?)\}, \[defaultView\]\);/)?.[1];
const selection = source.match(/const selectView = \(next: "month" \| "week" \| "day"\) => \{([\s\S]*?)\n  \};/)?.[1];
if (!initialization || !selection) throw new Error("Missing caregiver view initialization or selection");
const initialize = new Function("appliedDefaultView", "defaultView", "setView", initialization);
const select = new Function("appliedDefaultView", "next", "setView", selection);
type View = "month" | "week" | "day";

function workspace() {
  const applied = { current: false };
  let view: View = "month";
  const setView = (next: View) => { view = next; };
  return {
    initialize: (preference: View | null) => initialize(applied, preference, setView),
    select: (next: View) => select(applied, next, setView),
    view: () => view,
  };
}

describe("caregiver view initialization", () => {
  it("preserves each manual choice when the backend preference arrives late", () => {
    for (const choice of ["month", "week", "day"] as const) {
      const state = workspace();
      state.initialize(null);
      state.select(choice);
      state.initialize(choice === "day" ? "week" : "day");
      expect(state.view()).toBe(choice);
    }
  });

  it("initializes each cached or delayed preference when no manual choice occurred", () => {
    for (const preference of ["month", "week", "day"] as const) {
      for (const delayed of [false, true]) {
        const state = workspace();
        if (delayed) state.initialize(null);
        state.initialize(preference);
        expect(state.view()).toBe(preference);
        state.initialize(preference === "day" ? "week" : "day");
        expect(state.view()).toBe(preference);
      }
    }
  });

  it("preserves subsequent manual choices after preference initialization", () => {
    const state = workspace();
    state.initialize("day");
    state.select("week");
    state.select("month");
    state.initialize("day");
    expect(state.view()).toBe("month");
  });
});