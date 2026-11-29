import type { QueryClient } from "@tanstack/react-query";
import type { getCaregiverTimesheet, getCaregiverWorkspace, saveCaregiverClient } from "./independent-caregiver.functions";

type Workspace = Awaited<ReturnType<typeof getCaregiverWorkspace>>;
type Timesheet = Awaited<ReturnType<typeof getCaregiverTimesheet>>;
type SavedContact = Awaited<ReturnType<typeof saveCaregiverClient>>;

/** Replace only this verified user's contact data, retaining shifts and actuals. */
export async function reconcileCaregiverContact(
  queryClient: QueryClient, userId: string, saved: SavedContact, isCurrent: () => boolean,
) {
  const work = { queryKey: ["caregiver-work", userId] };
  const sheets = { queryKey: ["caregiver-timesheet", userId, saved.id] };
  // Stop older in-flight reads from overwriting the persisted response.
  await Promise.all([queryClient.cancelQueries(work), queryClient.cancelQueries(sheets)]);
  if (!isCurrent()) return;
  queryClient.setQueriesData<Workspace>(work, current => {
    if (!current) return current;
    const clients = current.clients.some(client => client.id === saved.id)
      ? current.clients.map(client => client.id === saved.id ? saved : client)
      : [...current.clients, saved];
    return { ...current, clients: clients.sort((a, b) => a.name.localeCompare(b.name)) };
  });
  queryClient.setQueriesData<Timesheet>(sheets, current => current ? { ...current, client: saved } : current);
}