// Build capability only. The server and database also require a household opt-in.
export const scheduleAgreementsEnabled = import.meta.env["VITE_SCHEDULE_AGREEMENTS"] === "true";
