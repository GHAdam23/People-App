import { dedupeNamed } from './defaults';
import type { Database } from './types';

type WithId = { id: string; updatedAt?: string };

function mergeById<T extends WithId>(
  a: T[],
  b: T[],
  deleted: Record<string, string>,
  bIsNewer: boolean,
): T[] {
  const map = new Map<string, T>();
  for (const x of a) map.set(x.id, x);
  for (const y of b) {
    const x = map.get(y.id);
    if (!x) map.set(y.id, y);
    else if (x.updatedAt && y.updatedAt) {
      if (y.updatedAt > x.updatedAt) map.set(y.id, y);
    } else if (bIsNewer) map.set(y.id, y);
  }
  return [...map.values()].filter((x) => !deleted[x.id]);
}

/**
 * Merge two copies of the database (e.g. this device and the synced file
 * edited on another device). People merge per record by updatedAt; other
 * records by id, preferring the copy saved most recently; deletions win.
 */
export function mergeDatabases(local: Database, remote: Database): Database {
  const deleted = { ...remote.deleted, ...local.deleted };
  const remoteNewer = remote.savedAt > local.savedAt;
  const newer = remoteNewer ? remote : local;
  const people = mergeById(local.people, remote.people, deleted, remoteNewer);
  // listIds are stored on people; lists are small settings records
  return dedupeNamed({
    version: 6,
    selfId: newer.selfId || local.selfId || remote.selfId,
    people,
    relationships: mergeById(local.relationships, remote.relationships, deleted, remoteNewer),
    tags: mergeById(local.tags, remote.tags, deleted, remoteNewer),
    places: mergeById(local.places, remote.places, deleted, remoteNewer),
    lists: mergeById(local.lists, remote.lists, deleted, remoteNewer),
    lanes: mergeById(local.lanes, remote.lanes, deleted, remoteNewer),
    timeline: mergeById(local.timeline, remote.timeline, deleted, remoteNewer),
    eventTypes: newer.eventTypes,
    favoriteTypes: newer.favoriteTypes,
    relationshipTypes: newer.relationshipTypes,
    placeTypes: newer.placeTypes || local.placeTypes || remote.placeTypes,
    placeTypeKinds: newer.placeTypeKinds || local.placeTypeKinds || remote.placeTypeKinds,
    dismissedTidy: [...new Set([...(local.dismissedTidy || []), ...(remote.dismissedTidy || [])])],
    dismissedSuggestions: [...new Set([...(local.dismissedSuggestions || []), ...(remote.dismissedSuggestions || [])])],
    unsureSuggestions: (newer.unsureSuggestions || local.unsureSuggestions || remote.unsureSuggestions),
    trash: mergeById(local.trash || [], remote.trash || [], deleted, remoteNewer),
    trashDays: newer.trashDays ?? local.trashDays ?? remote.trashDays,
    batches: mergeById((local.batches || []).map((b) => ({ ...b, updatedAt: b.at })), (remote.batches || []).map((b) => ({ ...b, updatedAt: b.at })), deleted, remoteNewer)
      .map(({ updatedAt: _u, ...b }) => b).sort((a, b) => b.at.localeCompare(a.at)),
    deleted,
    savedAt: newer.savedAt,
  });
}
