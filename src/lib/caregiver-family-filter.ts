/** Presentation-only filtering of the already authorized collection. */
export function filterCaregiverFamilies<T extends { category_id: string | null }>(events: T[], family: string | null): T[] {
  return family === null ? events : events.filter(event => event.category_id === family);
}