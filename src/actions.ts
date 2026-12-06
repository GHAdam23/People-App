import { FLAGGED_LIST_ID, newPerson, TAG_COLORS } from './defaults';
import { birthStart, typesFor, type SuggestedLink } from './kinship';
import { update } from './store';
import type { Database, Lane, Person, Place, Relationship, Tag, TimelineItem } from './types';
import { nowStamp, uid } from './util';

const markDeleted = (db: Database, ids: string[]) => {
  const t = nowStamp();
  const deleted = { ...db.deleted };
  for (const id of ids) deleted[id] = t;
  return deleted;
};

// ---- people --------------------------------------------------------------

/** Mark which entry is the app's user. */
export function setSelf(id: string) {
  update((db) => ({ ...db, selfId: id }));
}

export function addPerson(patch: Partial<Person> = {}): Person {
  const p = newPerson(patch);
  update((db) => ({ ...db, people: [...db.people, p] }));
  return p;
}

export function updatePerson(id: string, patch: Partial<Person>, undoKey = '') {
  update(
    (db) => ({
      ...db,
      people: db.people.map((p) => (p.id === id ? { ...p, ...patch, updatedAt: nowStamp() } : p)),
    }),
    undoKey ? `${id}:${undoKey}` : '',
  );
}

/** Mark a person as edited (used when their timeline / links change). */
const touch = (db: Database, ...ids: string[]): Person[] =>
  db.people.map((p) => (ids.includes(p.id) ? { ...p, updatedAt: nowStamp() } : p));

export function deletePerson(id: string) {
  update((db) => {
    if (id === db.selfId) return db; // you can't delete yourself
    const rels = db.relationships.filter((r) => r.fromId === id || r.toId === id).map((r) => r.id);
    const items = db.timeline.filter((t) => t.personId === id).map((t) => t.id);
    const lanes = db.lanes.filter((l) => l.personId === id).map((l) => l.id);
    return {
      ...db,
      lanes: db.lanes.filter((l) => l.personId !== id),
      people: db.people.filter((p) => p.id !== id),
      relationships: db.relationships.filter((r) => !rels.includes(r.id)),
      timeline: db.timeline.filter((t) => t.personId !== id),
      deleted: markDeleted(db, [id, ...rels, ...items, ...lanes]),
    };
  });
}

export function toggleList(personId: string, listId: string = FLAGGED_LIST_ID) {
  update((db) => ({
    ...db,
    people: db.people.map((p) =>
      p.id !== personId
        ? p
        : {
            ...p,
            listIds: p.listIds.includes(listId) ? p.listIds.filter((l) => l !== listId) : [...p.listIds, listId],
            updatedAt: nowStamp(),
          },
    ),
  }));
}

// ---- tags on a person ----------------------------------------------------

/** Put a tag on a person (creating the tag if it's new). Returns the tag's id. */
export function addPersonTag(personId: string, tagName: string): string {
  const name = tagName.trim();
  if (!name) return '';
  let id = '';
  update((db) => {
    let tags = db.tags;
    let tag = tags.find((t) => t.name.toLowerCase() === name.toLowerCase());
    if (!tag) {
      tag = { id: uid(), name, color: TAG_COLORS[tags.length % TAG_COLORS.length] };
      tags = [...tags, tag];
    }
    const tagId = tag.id;
    id = tagId;
    if (db.timeline.some((t) => t.personId === personId && t.tagId === tagId)) return { ...db, tags };
    return {
      ...db,
      tags,
      timeline: [...db.timeline, { id: uid(), personId, laneId: 'lane-tags', start: '', end: '', tagId, note: '' }],
      people: touch(db, personId),
    };
  });
  return id;
}

/** Remove every period of a tag from one person. */
export function removePersonTag(personId: string, tagId: string) {
  update((db) => {
    const ids = db.timeline.filter((t) => t.personId === personId && t.tagId === tagId).map((t) => t.id);
    return {
      ...db,
      timeline: db.timeline.filter((t) => !ids.includes(t.id)),
      people: touch(db, personId),
      deleted: markDeleted(db, ids),
    };
  });
}

// ---- relationships -------------------------------------------------------

export function addRelationship(fromId: string, toId: string, type: string, alsoInverse: string,
  dates: Partial<Pick<Relationship, 'start' | 'end' | 'startPrecision' | 'endPrecision' | 'approx'>> = {}) {
  const clean = Object.fromEntries(Object.entries(dates).filter(([, v]) => v !== undefined && v !== ''));
  update((db) => {
    const pairId = uid();
    const rels: Relationship[] = [
      ...db.relationships,
      { id: uid(), fromId, toId, type, pairId, createdAt: nowStamp(), ...clean },
    ];
    if (alsoInverse) rels.push({ id: uid(), fromId: toId, toId: fromId, type: alsoInverse, pairId, createdAt: nowStamp(), ...clean });
    return { ...db, relationships: rels, people: touch(db, fromId, toId) };
  });
}

/** Add inferred family links (both directions), and any new relationship words, as one undo step. */
export function acceptSuggestions(list: SuggestedLink[]) {
  update((db) => {
    const rels = [...db.relationships];
    for (const s of list) {
      const pairId = uid();
      // Born-into ties (cousin, aunt…) start at the younger one's birth.
      const born = birthStart(db, s.aId, s.bId, s.aToB);
      const dates = born ? { start: born.date, end: 'present' as const } : {};
      rels.push({ id: uid(), fromId: s.aId, toId: s.bId, type: s.aToB, pairId, createdAt: nowStamp(), ...dates });
      rels.push({ id: uid(), fromId: s.bId, toId: s.aId, type: s.bToA, pairId, createdAt: nowStamp(), ...dates });
    }
    return {
      ...db,
      relationships: rels,
      relationshipTypes: [...db.relationshipTypes, ...typesFor(db, list.flatMap((s) => [s.aToB, s.bToA]))],
      people: touch(db, ...list.flatMap((s) => [s.aId, s.bId])),
    };
  });
}

/** Don't suggest this inferred family link again. */
export function dismissSuggestion(key: string) {
  update((db) => ({ ...db, dismissedSuggestions: [...(db.dismissedSuggestions || []), key] }));
}

/** Dates for a link (both directions of the pair). */
export function setRelationshipDates(id: string, dates: Pick<Relationship, 'start' | 'end' | 'startPrecision' | 'endPrecision' | 'approx'>) {
  update((db) => {
    const r = db.relationships.find((x) => x.id === id);
    if (!r) return db;
    const clean = Object.fromEntries(Object.entries(dates).filter(([, v]) => v !== undefined && v !== ''));
    return {
      ...db,
      relationships: db.relationships.map((x) => {
        if (!(x.id === id || (r.pairId && x.pairId === r.pairId))) return x;
        const { start: _s, end: _e, startPrecision: _sp, endPrecision: _ep, approx: _a, ...rest } = x;
        return { ...rest, ...clean };
      }),
      people: touch(db, r.fromId, r.toId),
    };
  });
}

/** Removes the link in both directions. */
export function deleteRelationship(id: string) {
  update((db) => {
    const r = db.relationships.find((x) => x.id === id);
    if (!r) return db;
    const ids = db.relationships.filter((x) => x.id === id || (r.pairId && x.pairId === r.pairId)).map((x) => x.id);
    return {
      ...db,
      relationships: db.relationships.filter((x) => !ids.includes(x.id)),
      people: touch(db, r.fromId, r.toId),
      deleted: markDeleted(db, ids),
    };
  });
}

// ---- timeline ------------------------------------------------------------

export function saveTimelineItem(item: TimelineItem) {
  update((db) => {
    const exists = db.timeline.some((t) => t.id === item.id);
    let timeline = exists ? db.timeline.map((t) => (t.id === item.id ? item : t)) : [...db.timeline, item];
    const removed: string[] = [];
    if (item.tagId && item.start) {
      // A dated period replaces the undated "has this tag" placeholder.
      timeline = timeline.filter((t) => {
        const placeholder = t.id !== item.id && t.personId === item.personId && t.tagId === item.tagId && !t.start;
        if (placeholder) removed.push(t.id);
        return !placeholder;
      });
    }
    return { ...db, timeline, people: touch(db, item.personId), deleted: removed.length ? markDeleted(db, removed) : db.deleted };
  });
}

/** Set fields on many timeline items at once (e.g. show a tag on the timeline). */
export function patchTimelineItems(ids: string[], patch: Partial<TimelineItem>) {
  update((db) => {
    const personIds = db.timeline.filter((t) => ids.includes(t.id)).map((t) => t.personId);
    return {
      ...db,
      timeline: db.timeline.map((t) => (ids.includes(t.id) ? { ...t, ...patch } : t)),
      people: touch(db, ...personIds),
    };
  });
}

export function deleteTimelineItem(id: string) {
  update((db) => {
    const it = db.timeline.find((t) => t.id === id);
    if (!it) return db;
    let timeline = db.timeline.filter((t) => t.id !== id);
    // Deleting the last period of a tag keeps the tag on the person (undated).
    if (it.tagId && !timeline.some((t) => t.personId === it.personId && t.tagId === it.tagId)) {
      timeline = [...timeline, { id: uid(), personId: it.personId, laneId: it.laneId, start: '', end: '', tagId: it.tagId, note: '' }];
    }
    return { ...db, timeline, people: touch(db, it.personId), deleted: markDeleted(db, [id]) };
  });
}

// ---- settings: tags, places, lists, lanes, types -------------------------

export function addTag(name: string): Tag {
  const t: Tag = { id: uid(), name: name.trim(), color: '' };
  update((db) => {
    t.color = TAG_COLORS[db.tags.length % TAG_COLORS.length];
    return { ...db, tags: [...db.tags, t] };
  });
  return t;
}
export function updateTag(id: string, patch: Partial<Tag>) {
  update((db) => ({ ...db, tags: db.tags.map((t) => (t.id === id ? { ...t, ...patch } : t)) }), `tag:${id}`);
}
export function deleteTag(id: string) {
  update((db) => {
    const items = db.timeline.filter((t) => t.tagId === id).map((t) => t.id);
    return {
      ...db,
      tags: db.tags.filter((t) => t.id !== id),
      timeline: db.timeline.filter((t) => t.tagId !== id),
      deleted: markDeleted(db, [id, ...items]),
    };
  });
}

export function addPlace(name: string): Place {
  const p: Place = { id: uid(), name: name.trim() };
  update((db) => ({ ...db, places: [...db.places, p] }));
  return p;
}
export function updatePlace(id: string, name: string) {
  update((db) => ({ ...db, places: db.places.map((t) => (t.id === id ? { ...t, name } : t)) }), `place:${id}`);
}
export function deletePlace(id: string) {
  update((db) => {
    const items = db.timeline.filter((t) => t.placeId === id).map((t) => t.id);
    return {
      ...db,
      places: db.places.filter((t) => t.id !== id),
      timeline: db.timeline.filter((t) => t.placeId !== id),
      deleted: markDeleted(db, [id, ...items]),
    };
  });
}

/** Tag many people at once (Search → "Tag all results"). Undated, like adding a tag by hand. */
export function tagPeople(personIds: string[], tagId: string) {
  update((db) => {
    const add = personIds
      .filter((pid) => !db.timeline.some((t) => t.personId === pid && t.tagId === tagId))
      .map((pid): TimelineItem => ({ id: uid(), personId: pid, laneId: 'lane-tags', start: '', end: '', tagId, note: '' }));
    return add.length ? { ...db, timeline: [...db.timeline, ...add], people: touch(db, ...add.map((a) => a.personId)) } : db;
  });
}

/** A custom lane on everyone's timeline, or (with personId) on one contact's only. */
export function addLane(name: string, personId?: string): Lane {
  const lane: Lane = { id: uid(), name: name.trim(), kind: 'custom', builtIn: false, ...(personId ? { personId } : {}) };
  update((db) => ({ ...db, lanes: [...db.lanes, lane] }));
  return lane;
}
export function setLaneScope(id: string, personId: string | undefined) {
  update((db) => ({
    ...db,
    lanes: db.lanes.map((l) => {
      if (l.id !== id) return l;
      const { personId: _old, ...rest } = l;
      return personId ? { ...rest, personId } : rest;
    }),
  }));
}
/** Remove a shared lane from one contact's timeline (or bring it back). Their entries on it are kept. */
export function setLaneHidden(id: string, personId: string, hidden: boolean) {
  update((db) => ({
    ...db,
    lanes: db.lanes.map((l) => {
      if (l.id !== id) return l;
      const set = new Set(l.hiddenFor || []);
      if (hidden) set.add(personId); else set.delete(personId);
      return set.size ? { ...l, hiddenFor: [...set] } : (({ hiddenFor: _h, ...rest }) => rest)(l);
    }),
  }));
}
export function renameLane(id: string, name: string) {
  update((db) => ({ ...db, lanes: db.lanes.map((l) => (l.id === id ? { ...l, name } : l)) }), `lane:${id}`);
}
export function moveLane(id: string, dir: -1 | 1) {
  update((db) => {
    const lanes = [...db.lanes];
    const i = lanes.findIndex((l) => l.id === id);
    const j = i + dir;
    if (i < 0 || j < 0 || j >= lanes.length) return db;
    [lanes[i], lanes[j]] = [lanes[j], lanes[i]];
    return { ...db, lanes };
  });
}
export function deleteLane(id: string) {
  update((db) => {
    const items = db.timeline.filter((t) => t.laneId === id).map((t) => t.id);
    return {
      ...db,
      lanes: db.lanes.filter((l) => l.id !== id),
      timeline: db.timeline.filter((t) => t.laneId !== id),
      deleted: markDeleted(db, [id, ...items]),
    };
  });
}

export function setEventTypes(eventTypes: string[]) {
  update((db) => ({ ...db, eventTypes }), 'eventTypes');
}
export function setRelationshipTypes(relationshipTypes: Database['relationshipTypes']) {
  update((db) => ({ ...db, relationshipTypes }), 'relTypes');
}
