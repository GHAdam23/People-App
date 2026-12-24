import { useSyncExternalStore } from 'react';
import { emptyQuery, type Query } from './search';

/**
 * The people list's search box and filters, shared between the sidebar list (which shows the
 * matching people) and the Filters panel (which sets them and acts on the results). Kept for
 * the session, so opening someone and coming back keeps the filtered list.
 */
let query: Query = emptyQuery();
const listeners = new Set<() => void>();

export const getQuery = () => query;
export function setQuery(patch: Partial<Query>) {
  query = { ...query, ...patch };
  listeners.forEach((l) => l());
}
export function resetQuery(keepText = false) {
  query = { ...emptyQuery(), text: keepText ? query.text : '' };
  listeners.forEach((l) => l());
}
export function useQuery(): Query {
  return useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l); }, () => query);
}

/** How many filters (besides the search text) are on. */
export function filterCount(q: Query): number {
  return [q.tagIds.length, q.placeIds.length, q.eventTypes.length, q.relTypes.length, q.roles?.length, q.flagged, q.from || q.to,
    q.birthdayMonth, q.hasPhoto !== 'any', q.met !== 'any', q.kind !== 'any', (q.living || 'any') !== 'any', q.unconnected].filter(Boolean).length;
}
