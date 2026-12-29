import { FLAGGED_LIST_ID, newPerson, TAG_COLORS } from './defaults';
import { birthStart, parseKin, withLinkedPets, genderOf, kinLinks, kinWord, regender, typesFor, type Kin, type SuggestedLink } from './kinship';
import { getDB, update } from './store';
import { CIRCLE_LANES, type CircleLane, KIND_OF_LANE, setPlaceTypeKinds, fillK12Cohorts, guessPlaceType, hasClassOf, isAreaPlace, laneOfKind, laneOfPlace, laneOfStint, isK12, isStudent, placeKind, roleHeld, splitCity } from './places';
import type { Batch, Database, Lane, Person, Place, Relationship, Tag, TimelineItem, TrashEntry } from './types';
import { bdayCode, dedupeDetails, fromBdayCode, nowStamp, uid } from './util';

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

export interface BulkRow { firstName: string; lastName: string; birthday: string; phone: string; email: string; notes: string }
export interface BulkCommon {
  kind: Person['kind'];
  met: boolean;
  placeMet: string;
  /** tag names (new ones are created), each with the shared dates below */
  tags: string[];
  /** location names, each with the shared dates below */
  places: string[];
  /** shared dates for the tags and locations ('' start = undated) */
  dates?: Pick<TimelineItem, 'start' | 'end' | 'startPrecision' | 'endPrecision' | 'approx'>;
  /** link everyone to this person, "Kim is <linkTo>'s Coworker" */
  linkTo?: { personId: string; type: string; inverse: string };
}

/** Add many people at once with what they have in common (one undo step). Returns the new ids. */
export function bulkAddPeople(rows: BulkRow[], common: BulkCommon): string[] {
  const ids: string[] = [];
  update((db) => {
    let tags = db.tags, places = db.places;
    const tagIds = common.tags.map((n) => {
      let t = tags.find((x) => x.name.toLowerCase() === n.trim().toLowerCase());
      if (!t) { t = { id: uid(), name: n.trim(), color: TAG_COLORS[tags.length % TAG_COLORS.length] }; tags = [...tags, t]; }
      return t.id;
    });
    const placeIds = common.places.map((n) => {
      let p = places.find((x) => x.name.toLowerCase() === n.trim().toLowerCase());
      if (!p) { p = { id: uid(), name: n.trim() }; places = [...places, p]; }
      return p.id;
    });
    if (common.placeMet.trim() && !places.some((x) => x.name.toLowerCase() === common.placeMet.trim().toLowerCase())) {
      places = [...places, { id: uid(), name: common.placeMet.trim() }];
    }
    const d = common.dates?.start ? common.dates : { start: '', end: '' as const };
    const people: Person[] = [], timeline: TimelineItem[] = [], relationships: Relationship[] = [];
    for (const r of rows) {
      if (!r.firstName.trim()) continue;
      const p = newPerson({
        kind: common.kind, met: common.met, firstName: r.firstName.trim(), lastName: common.kind === 'pet' ? '' : r.lastName.trim(),
        birthday: r.birthday, placeMet: common.placeMet.trim(), notes: r.notes.trim(),
        phones: r.phone.trim() ? [{ id: uid(), label: 'Mobile', value: r.phone.trim() }] : [],
        emails: r.email.trim() ? [{ id: uid(), label: 'Personal', value: r.email.trim() }] : [],
      });
      people.push(p);
      ids.push(p.id);
      for (const tagId of tagIds) timeline.push({ id: uid(), personId: p.id, laneId: 'lane-tags', tagId, note: '', ...d });
      for (const placeId of placeIds) timeline.push({ id: uid(), personId: p.id, laneId: 'lane-locations', placeId, note: '', ...d });
      if (common.linkTo) {
        const pairId = uid();
        relationships.push({ id: uid(), fromId: common.linkTo.personId, toId: p.id, type: common.linkTo.type, pairId, createdAt: nowStamp() });
        if (common.linkTo.inverse) relationships.push({ id: uid(), fromId: p.id, toId: common.linkTo.personId, type: common.linkTo.inverse, pairId, createdAt: nowStamp() });
      }
    }
    if (!people.length) return db;
    return withLinkedPets({
      ...db, tags, places,
      people: [...(common.linkTo ? touch(db, common.linkTo.personId) : db.people), ...people],
      timeline: [...db.timeline, ...timeline],
      relationships: [...db.relationships, ...relationships],
    });
  });
  return ids;
}

/** Mark a person as edited (used when their timeline / links change). */
const touch = (db: Database, ...ids: string[]): Person[] =>
  db.people.map((p) => (ids.includes(p.id) ? { ...p, updatedAt: nowStamp() } : p));

/** Delete someone: they go to the trash (with their timeline and links) for `trashDays` days. */
export function deletePerson(id: string) {
  update((db) => {
    if (id === db.selfId) return db; // you can't delete yourself
    const person = db.people.find((p) => p.id === id);
    const entry: TrashEntry | null = person ? {
      id: uid(), person, deletedAt: nowStamp(),
      timeline: db.timeline.filter((t) => t.personId === id),
      relationships: db.relationships.filter((r) => r.fromId === id || r.toId === id),
      lanes: db.lanes.filter((l) => l.personId === id),
    } : null;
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
      trash: entry ? [...(db.trash || []), entry] : db.trash,
    };
  });
}

/**
 * Bring someone back from the trash. They get fresh ids (the old ones stay deleted, so
 * other devices syncing the deletion can't remove them again); links to people who are
 * still here come back too.
 */
export function restoreFromTrash(entryId: string): string {
  let newId = '';
  update((db) => {
    const e = (db.trash || []).find((x) => x.id === entryId);
    if (!e) return db;
    newId = uid();
    const map = new Map<string, string>([[e.person.id, newId]]);
    const laneMap = new Map(e.lanes.map((l) => [l.id, uid()]));
    const here = new Set(db.people.map((p) => p.id));
    const pairMap = new Map<string, string>();
    const rels = e.relationships
      .filter((r) => (r.fromId === e.person.id ? here.has(r.toId) : here.has(r.fromId)))
      .map((r) => {
        if (r.pairId && !pairMap.has(r.pairId)) pairMap.set(r.pairId, uid());
        return { ...r, id: uid(), pairId: r.pairId ? pairMap.get(r.pairId)! : r.pairId, fromId: map.get(r.fromId) || r.fromId, toId: map.get(r.toId) || r.toId };
      });
    return {
      ...db,
      people: [...db.people, { ...e.person, id: newId, updatedAt: nowStamp() }],
      timeline: [...db.timeline, ...e.timeline.map((t) => ({ ...t, id: uid(), personId: newId, laneId: laneMap.get(t.laneId) || t.laneId, withId: t.withId && here.has(t.withId) ? t.withId : undefined }))],
      relationships: [...db.relationships, ...rels],
      lanes: [...db.lanes, ...e.lanes.map((l) => ({ ...l, id: laneMap.get(l.id)!, personId: newId }))],
      trash: (db.trash || []).filter((x) => x.id !== entryId),
      deleted: markDeleted(db, [entryId]),
    };
  });
  return newId;
}

/** Delete trash entries for good (all of them when no ids are given). */
export function emptyTrash(ids?: string[]) {
  update((db) => {
    const gone = (db.trash || []).filter((x) => !ids || ids.includes(x.id)).map((x) => x.id);
    if (!gone.length) return db;
    return { ...db, trash: (db.trash || []).filter((x) => !gone.includes(x.id)), deleted: markDeleted(db, gone) };
  });
}

export function setTrashDays(days: number) {
  update((db) => ({ ...db, trashDays: days }));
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
export function addPersonTag(personId: string, tagName: string, categoryId?: string): string {
  const name = tagName.trim();
  if (!name) return '';
  let id = '';
  update((db) => {
    let tags = db.tags;
    let tag = tags.find((t) => t.name.toLowerCase() === name.toLowerCase());
    if (!tag) {
      tag = { id: uid(), name, color: TAG_COLORS[tags.length % TAG_COLORS.length], ...(categoryId ? { categoryId } : {}) };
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
/**
 * Take a tag off one person. If nobody else has it, it leaves the list of tags too (returned as
 * `tag`, so Undo can put it back). Circles are never removed this way: one can sit empty.
 */
export function removePersonTag(personId: string, tagId: string): TimelineItem[] & { tag?: Tag } {
  let removed: TimelineItem[] & { tag?: Tag } = [];
  update((db) => {
    removed = db.timeline.filter((t) => t.personId === personId && t.tagId === tagId);
    const ids = removed.map((t) => t.id);
    const timeline = db.timeline.filter((t) => !ids.includes(t.id));
    const last = !timeline.some((t) => t.tagId === tagId) ? db.tags.find((t) => t.id === tagId) : undefined;
    if (last) removed.tag = last;
    return {
      ...db,
      timeline,
      tags: last ? db.tags.filter((t) => t.id !== tagId) : db.tags,
      people: touch(db, personId),
      deleted: markDeleted(db, last ? [...ids, tagId] : ids),
    };
  });
  return removed;
}

/** Put back timeline entries that were just removed (the "Undo" on a toast). */
export function restoreTimelineItems(items: TimelineItem[] & { tag?: Tag }) {
  if (!items.length) return;
  const tag = items.tag;
  update((db) => {
    const ids = new Set(items.map((t) => t.id));
    const deleted = { ...db.deleted };
    ids.forEach((id) => delete deleted[id]);
    if (tag) delete deleted[tag.id];
    return {
      ...db,
      tags: tag && !db.tags.some((t) => t.id === tag.id) ? [...db.tags, tag] : db.tags,
      timeline: [...db.timeline.filter((t) => !ids.has(t.id)), ...items],
      people: touch(db, ...new Set(items.map((t) => t.personId))),
      deleted,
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
    // Linked as someone's pet (or with them as its owner): it's a pet, even if added as a person.
    return withBirthFromLink(withLinkedPets({ ...db, relationships: rels, people: touch(db, fromId, toId) }), { fromId, toId, type, ...clean });
  });
}

/**
 * She / he / they for one person. Every standard word for them follows: "Sibling" becomes
 * "Sister", a wrong guess ("Stephanie is Larry's Brother") is corrected, and "they" turns
 * them back to neutral words — in the same undo step.
 */
export function withGender(db: Database, personId: string, gender: 'f' | 'm' | 'x' | undefined): Database {
  const fixed = gender ? db.relationships.map((r) => (r.toId === personId && regender(r.type, gender) !== r.type ? { ...r, type: regender(r.type, gender) } : r)) : db.relationships;
  const words = fixed.filter((r, i) => r !== db.relationships[i]).map((r) => r.type);
  return {
    ...db,
    relationships: fixed,
    relationshipTypes: [...db.relationshipTypes, ...typesFor(db, words)],
    people: db.people.map((p) => (p.id === personId ? { ...p, gender, updatedAt: nowStamp() } : p)),
  };
}
export function setGender(personId: string, gender: 'f' | 'm' | 'x' | undefined) {
  update((db) => { const d = withGender(db, personId, gender); return { ...d, people: d.people.map((p) => (p.id === personId ? { ...p, genderSetByHand: true } : p)) }; });
}

/** Add inferred family links (both directions), and any new relationship words, as one undo step. */
export function acceptSuggestions(list: SuggestedLink[], genders: Record<string, 'f' | 'm'> = {}) {
  update((db0) => {
    const db = Object.entries(genders).reduce((d, [id, g]) => withGender(d, id, g), db0);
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

/** Life events that involve someone else, and how that person is linked. */
export const EVENT_PARTNERS: Record<string, { ask: string; kin: Kin; mirror: boolean }> = {
  Wedding: { ask: 'Who did they marry?', kin: 'spouse', mirror: true },
  Marriage: { ask: 'Who did they marry?', kin: 'spouse', mirror: true },
  Engagement: { ask: 'Engaged to', kin: 'partner', mirror: true },
  Divorce: { ask: 'Divorced from', kin: 'exspouse', mirror: true },
  'Child’s birth': { ask: 'Which child?', kin: 'child', mirror: false },
  Adoption: { ask: 'Who was adopted?', kin: 'child', mirror: false },
};
export const eventPartner = (eventType = '') =>
  EVENT_PARTNERS[Object.keys(EVENT_PARTNERS).find((k) => k.toLowerCase() === eventType.toLowerCase().replace("'", '’')) || ''];

/**
 * After a life event with someone else is saved: put the event on their timeline too (a wedding is
 * both people's), link the two if they aren't linked yet, and date the link from the event.
 * Child's birth sets the child's birthday when it's missing; a divorce ends the marriage link.
 */
export function applyEventPartner(item: TimelineItem) {
  const cfg = eventPartner(item.eventType);
  const otherId = item.withId;
  if (!cfg || !otherId || otherId === item.personId || !item.start) return;
  update((db) => {
    const other = db.people.find((p) => p.id === otherId);
    if (!other) return db;
    let timeline = db.timeline;
    let people = db.people;
    let relationships = db.relationships;
    let relationshipTypes = db.relationshipTypes;
    const dates = { start: item.start, startPrecision: item.startPrecision, approx: item.approx };
    // The same event on the other person's timeline.
    const mirrorType = item.eventType === 'Adoption' ? 'Adoption' : cfg.mirror ? item.eventType! : '';
    if (mirrorType && !timeline.some((t) => t.personId === otherId && t.eventType === mirrorType && t.start === item.start)) {
      timeline = [...timeline, { id: uid(), personId: otherId, laneId: 'lane-events', start: item.start, end: '', eventType: mirrorType,
        startPrecision: item.startPrecision, approx: item.approx, note: '', withId: item.personId }];
    }
    if (item.eventType === 'Child’s birth' && !other.birthday && !item.startPrecision) {
      people = people.map((p) => (p.id === otherId ? { ...p, birthday: item.start, updatedAt: nowStamp() } : p));
    }
    const existing = kinLinks(db, item.personId).find((l) => l.otherId === otherId);
    const pair = relationships.find((r) => (r.fromId === item.personId && r.toId === otherId) || (r.fromId === otherId && r.toId === item.personId));
    if (cfg.kin === 'exspouse') {
      // Divorce: end the marriage link (or record an ex-spouse link).
      if (pair && existing && (existing.kin === 'spouse' || existing.kin === 'partner')) {
        relationships = relationships.map((r) => (r.pairId === pair.pairId ? { ...r, end: item.start, endPrecision: item.startPrecision } : r));
        return { ...db, timeline, people: touch({ ...db, people }, item.personId, otherId), relationships };
      }
    }
    if (!pair) {
      const engaged = item.eventType === 'Engagement';
      const word = engaged ? 'Fiancé(e)' : kinWord(cfg.kin, genderOf(db, otherId));
      const back = engaged ? 'Fiancé(e)' : kinWord(cfg.kin === 'child' ? 'parent' : cfg.kin, genderOf(db, item.personId));
      const pairId = uid();
      const d = cfg.kin === 'child'
        ? (item.eventType === 'Adoption' ? { ...dates, end: 'present' as const } : {})
        : cfg.kin === 'exspouse' ? { ...dates, end: item.start, endPrecision: item.startPrecision } : { ...dates, end: 'present' as const };
      const clean = Object.fromEntries(Object.entries(d).filter(([, v]) => v !== undefined));
      relationships = [...relationships,
        { id: uid(), fromId: item.personId, toId: otherId, type: word, pairId, createdAt: nowStamp(), ...clean },
        { id: uid(), fromId: otherId, toId: item.personId, type: back, pairId, createdAt: nowStamp(), ...clean }];
      relationshipTypes = [...relationshipTypes, ...typesFor(db, [word, back])];
    } else if (!pair.start && (cfg.kin === 'spouse' || cfg.kin === 'partner' || item.eventType === 'Adoption')) {
      relationships = relationships.map((r) => (r.pairId === pair.pairId ? { ...r, ...Object.fromEntries(Object.entries(dates).filter(([, v]) => v !== undefined)), end: r.end || 'present' } : r));
    }
    return { ...db, timeline, people: touch({ ...db, people }, item.personId, otherId), relationships, relationshipTypes };
  });
}

/** Don't suggest this inferred family link again. */
/**
 * Change the words of a link between two people: what `otherId` is to `personId`, and back.
 * Both directions of the pair follow; a blank word drops that direction (a one-way link).
 */
export function setLinkWords(personId: string, otherId: string, pairId: string, otherIs: string, personIs: string) {
  update((db) => {
    const inPair = (r: Relationship) => (r.pairId || r.id) === pairId;
    const fwd = db.relationships.find((r) => inPair(r) && r.fromId === personId && r.toId === otherId);
    const back = db.relationships.find((r) => inPair(r) && r.fromId === otherId && r.toId === personId);
    const base = fwd || back;
    if (!base) return db;
    const dates = { start: base.start, end: base.end, startPrecision: base.startPrecision, endPrecision: base.endPrecision, approx: base.approx };
    let rels = db.relationships.filter((r) => r !== fwd && r !== back);
    const make = (from: string, to: string, type: string, old?: Relationship): Relationship =>
      ({ ...(old || { id: uid(), createdAt: nowStamp(), ...dates }), fromId: from, toId: to, type, pairId });
    if (otherIs.trim()) rels = [...rels, make(personId, otherId, otherIs.trim(), fwd)];
    if (personIs.trim()) rels = [...rels, make(otherId, personId, personIs.trim(), back)];
    if (!otherIs.trim() && !personIs.trim()) return db;
    // A word typed in that isn't one of yours yet is added, as when linking.
    const words = [otherIs, personIs].map((w) => w.trim()).filter(Boolean);
    return withLinkedPets({ ...db, relationships: rels, relationshipTypes: [...db.relationshipTypes, ...typesFor(db, words)], people: touch(db, personId, otherId) });
  }, 'link-words');
}

/** "Don't know": stop asking, but keep it in a "not sure" list to answer later. */
export function unsureSuggestion(key: string, unsure = true) {
  update((db) => ({ ...db, unsureSuggestions: unsure ? [...new Set([...(db.unsureSuggestions || []), key])] : (db.unsureSuggestions || []).filter((k) => k !== key) }));
}

export function dismissSuggestion(key: string) {
  update((db) => ({ ...db, dismissedSuggestions: [...(db.dismissedSuggestions || []), key] }));
}

/** Dates for a link (both directions of the pair). */
export function setRelationshipDates(id: string, dates: Pick<Relationship, 'start' | 'end' | 'startPrecision' | 'endPrecision' | 'approx'>) {
  update((db) => {
    const r = db.relationships.find((x) => x.id === id);
    if (!r) return db;
    const clean = Object.fromEntries(Object.entries(dates).filter(([, v]) => v !== undefined && v !== ''));
    return withBirthFromLink({
      ...db,
      relationships: db.relationships.map((x) => {
        if (!(x.id === id || (r.pairId && x.pairId === r.pairId))) return x;
        const { start: _s, end: _e, startPrecision: _sp, endPrecision: _ep, approx: _a, ...rest } = x;
        return { ...rest, ...clean };
      }),
      people: touch(db, r.fromId, r.toId),
    }, { fromId: r.fromId, toId: r.toId, type: r.type, ...clean });
  });
}

/**
 * Someone's child "since 6/15/2020" was born then (v3.21): fill the child's birthday when it's
 * missing, or sharpen one that only had the year (or month) the date falls in. Not for step,
 * adopted, foster, god- or in-law children: their "since" isn't a birth.
 */
export function withBirthFromLink(db: Database, r: Pick<Relationship, 'fromId' | 'toId' | 'type' | 'start' | 'startPrecision' | 'approx'>): Database {
  if (!r.start || /step|adopt|foster|god|in.?law|bonus|guardian|ward/i.test(r.type)) return db;
  const kin = parseKin(r.type)?.kin;
  const childId = kin === 'child' ? r.toId : kin === 'parent' ? r.fromId : '';
  const child = childId ? db.people.find((p) => p.id === childId) : undefined;
  if (!child || child.kind === 'pet') return db;
  const prec = r.startPrecision === 'year' || r.startPrecision === 'month' ? r.startPrecision : undefined;
  const rank = (x?: string) => (x === 'year' ? 1 : x === 'month' ? 2 : 3);
  if (child.birthday) {
    // Only make it sharper, and only when it agrees with what's there.
    const keep = child.birthdayPrecision === 'year' ? 4 : child.birthdayPrecision === 'month' ? 7 : 10;
    if (rank(prec) <= rank(child.birthdayPrecision) || child.birthday.slice(0, keep) !== r.start.slice(0, keep)) return db;
  }
  return {
    ...db,
    people: db.people.map((p) => {
      if (p.id !== childId) return p;
      const next: Person = { ...p, birthday: r.start!, updatedAt: nowStamp() };
      if (prec) next.birthdayPrecision = prec; else delete next.birthdayPrecision;
      if (r.approx) next.birthdayApprox = true; else delete next.birthdayApprox;
      return next;
    }),
  };
}

/** Siblings oldest → youngest (birth order without birthdays). Empty list or clear = forget the order. */
export function setBirthOrder(orderedIds: string[], clear = false) {
  update((db) => {
    const t = nowStamp();
    return {
      ...db,
      people: db.people.map((p) => {
        const i = orderedIds.indexOf(p.id);
        if (i < 0) return p;
        if (clear) { const { birthOrder: _b, ...rest } = p; return { ...rest, updatedAt: t }; }
        return p.birthOrder === i + 1 ? p : { ...p, birthOrder: i + 1, updatedAt: t };
      }),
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
    if (item.placeId && item.start && !exists) {
      // A new dated time at a place replaces the undated "was there" entry (its role and class carry
      // over) — but not an undated entry for a different role: someone can hold two roles at once.
      const ph = timeline.find((t) => t.id !== item.id && t.personId === item.personId && t.placeId === item.placeId && !t.start
        && (!t.role || !item.role || t.role.toLowerCase() === item.role.toLowerCase()));
      if (ph) {
        removed.push(ph.id);
        timeline = timeline.filter((t) => t.id !== ph.id)
          .map((t) => (t.id === item.id ? { ...t, role: t.role || ph.role, cohort: t.cohort || ph.cohort } : t));
      }
    }
    if (item.tagId && item.start) {
      // A dated period replaces the undated "has this tag" placeholder.
      timeline = timeline.filter((t) => {
        const placeholder = t.id !== item.id && t.personId === item.personId && t.tagId === item.tagId && !t.start;
        if (placeholder) removed.push(t.id);
        return !placeholder;
      });
    }
    // A new school before high school picks up their class year from the others.
    return fillK12Cohorts({ ...db, timeline, people: touch(db, item.personId), deleted: removed.length ? markDeleted(db, removed) : db.deleted }, [item.personId]);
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

export function addTag(name: string, categoryId?: string): Tag {
  const existing = getDB().tags.find((x) => x.name.trim().toLowerCase() === name.trim().toLowerCase());
  if (existing) return existing;
  const t: Tag = { id: uid(), name: name.trim(), color: '', ...(categoryId ? { categoryId } : {}) };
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
    const items = db.timeline.filter((t) => t.tagId === id);
    const who = new Set(items.map((t) => t.personId));
    return {
      ...db,
      tags: db.tags.filter((t) => t.id !== id),
      people: db.people.map((p) => (who.has(p.id) ? { ...p, updatedAt: nowStamp() } : p)),
      timeline: db.timeline.filter((t) => t.tagId !== id),
      deleted: markDeleted(db, [id, ...items.map((t) => t.id)]),
    };
  });
}

export function addPlace(name: string): Place {
  const existing = getDB().places.find((x) => x.name.trim().toLowerCase() === name.trim().toLowerCase());
  if (existing) return existing; // one location per name
  // A new place gets a type when its name says it ("… High School", "Duluth, MN").
  const type = guessPlaceType(name, getDB().placeTypes || []) || undefined;
  const where = placeKind(type) === 'area' ? splitCity(name) : { region: '', country: '' };
  const p: Place = { id: uid(), name: name.trim(), ...(type ? { type } : {}), ...(where.region ? { region: where.region } : {}), ...(where.country ? { country: where.country } : {}) };
  update((db) => ({ ...db, places: [...db.places, p] }));
  return p;
}
export function updatePlace(id: string, name: string) {
  update((db) => ({ ...db, places: db.places.map((t) => (t.id === id ? { ...t, name } : t)) }), `place:${id}`);
}
export function deletePlace(id: string) {
  update((db) => {
    const place = db.places.find((p) => p.id === id);
    const was = place?.name.trim().toLowerCase() || '\u0000';
    const items = db.timeline.filter((t) => t.placeId === id).map((t) => t.id);
    // The name is also typed free text in "Place met" and "First met at …" — clear those too,
    // or editing that person would quietly add the location back.
    const touched = new Set([
      ...db.people.filter((p) => p.placeMet?.trim().toLowerCase() === was).map((p) => p.id),
      ...db.timeline.filter((t) => t.placeId === id || (t.laneId === 'lane-events' && t.text?.trim().toLowerCase() === was)).map((t) => t.personId),
    ]);
    return {
      ...db,
      places: db.places.filter((t) => t.id !== id),
      people: db.people.map((p) => (touched.has(p.id)
        ? { ...p, placeMet: p.placeMet?.trim().toLowerCase() === was ? '' : p.placeMet, updatedAt: nowStamp() } : p)),
      timeline: db.timeline.filter((t) => t.placeId !== id)
        .map((t) => (t.laneId === 'lane-events' && t.text?.trim().toLowerCase() === was ? { ...t, text: '' } : t)),
      deleted: markDeleted(db, [id, ...items]),
    };
  });
}

/**
 * A circle in someone's list (undated until dates are typed). A new one gets a type that fits the
 * lane it was added under: its name's guess if that's the same lane, else the lane's own type.
 */
export function addPersonPlace(personId: string, name: string, lane?: CircleLane, role = ''): { placeId: string; entryId: string } | null {
  const n = name.trim();
  if (!n) return null;
  let entryId = '';
  const guess = guessPlaceType(n, getDB().placeTypes || []);
  const want = CIRCLE_LANES.find((l) => l.id === lane);
  const place = getDB().places.find((p) => p.name.toLowerCase() === n.toLowerCase())
    || addPlaceOfType(n, want && (!guess || laneOfKind(placeKind(guess)) !== want.id) ? want.type : guess || undefined);
  update((db) => {
    // Already there in this lane (or, when a role is given, in that role): nothing to add. Someone can
    // hold several roles at one circle, each its own entry (v3.23).
    const theirRole = role.trim() || roleForLane(place, lane);
    const target = lane || laneOfPlace(place);
    const mine = db.timeline.filter((t) => t.personId === personId && t.placeId === place.id);
    const same = mine.find((t) => (role.trim() ? roleHeld(place, t).toLowerCase() === role.trim().toLowerCase() : laneOfStint(place, t.role) === target));
    if (same) { entryId = same.id; return db; }
    entryId = uid();
    return {
      ...db,
      // An entry with no role gets the one it stood for (Student, Employee…), so the two stay apart.
      timeline: [...db.timeline.map((t) => (theirRole && mine.includes(t) && !t.role?.trim() ? { ...t, role: roleHeld(place, t) } : t)),
        { id: entryId, personId, laneId: 'lane-locations', start: '', end: '', placeId: place.id, note: '', ...(theirRole ? { role: theirRole } : {}) }],
      people: touch(db, personId),
    };
  });
  return { placeId: place.id, entryId };
}

/** Remove a circle from one person: every entry there, or only those given (one of their roles). */
export function removePersonPlace(personId: string, placeId: string, only?: string[]): TimelineItem[] {
  let removed: TimelineItem[] = [];
  update((db) => {
    removed = db.timeline.filter((t) => t.personId === personId && t.placeId === placeId && (!only || only.includes(t.id)));
    const ids = removed.map((t) => t.id);
    return { ...db, timeline: db.timeline.filter((t) => !ids.includes(t.id)), people: touch(db, personId), deleted: markDeleted(db, ids) };
  });
  return removed;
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

/** A new tag category (Employment, Schools…): its tags get their own lane on the timeline. */
export function addTagCategory(name: string): Lane | null {
  const n = name.trim();
  // "Employment", "Schools", "Locations"…: those are lanes of circles already, not tag categories.
  const builtIn = getDB().lanes.find((l) => l.builtIn && l.kind !== 'tags' && l.name.trim().toLowerCase() === n.toLowerCase())
    || (/^(schools?|jobs?|work(places?)?|employers?|churches|clubs|teams|homes?|cities|places)$/i.test(n) ? { name: n } : undefined);
  if (builtIn) {
    alert(`“${n}” has its own lane already (Locations, Education, Employment or Groups). Add schools, workplaces, groups and homes with “+ Add to timeline”, or on Circles.`);
    return null;
  }
  const existing = getDB().lanes.find((l) => l.kind === 'tags' && l.name.trim().toLowerCase() === n.toLowerCase());
  if (existing) return existing;
  const lane: Lane = { id: uid(), name: n, kind: 'tags', builtIn: false };
  update((db) => {
    // New categories go just above the general Tags lane.
    const lanes = [...db.lanes];
    const i = lanes.findIndex((l) => l.id === 'lane-tags');
    lanes.splice(i < 0 ? lanes.length : i, 0, lane);
    return { ...db, lanes };
  });
  return lane;
}
export function setTagCategory(tagId: string, categoryId: string | undefined) {
  update((db) => ({
    ...db,
    tags: db.tags.map((t) => (t.id !== tagId ? t : categoryId ? { ...t, categoryId } : (({ categoryId: _c, ...rest }) => rest)(t))),
  }));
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
/** Delete a lane. For a tag category, its tags stay (they move to "Other tags"). */
export function deleteLane(id: string) {
  update((db) => {
    const items = db.timeline.filter((t) => t.laneId === id).map((t) => t.id);
    return {
      ...db,
      lanes: db.lanes.filter((l) => l.id !== id),
      timeline: db.timeline.filter((t) => t.laneId !== id),
      tags: db.tags.map((t) => (t.categoryId === id ? (({ categoryId: _c, ...rest }) => rest)(t) : t)),
      deleted: markDeleted(db, [id, ...items]),
    };
  });
}

export function setFavoriteTypes(favoriteTypes: string[]) {
  update((db) => ({ ...db, favoriteTypes }));
}
export function setEventTypes(eventTypes: string[]) {
  update((db) => ({ ...db, eventTypes }), 'eventTypes');
}
export function setRelationshipTypes(relationshipTypes: Database['relationshipTypes']) {
  update((db) => ({ ...db, relationshipTypes }), 'relTypes');
}

/** Rename a relationship word everywhere: the type, other types' "other side", and every link using it. */
export function renameRelationshipType(oldName: string, newName: string) {
  const n = newName.trim();
  if (!n || n === oldName) return;
  update((db) => {
    const same = (x: string) => x.toLowerCase() === oldName.toLowerCase();
    const touched = new Set<string>();
    const relationships = db.relationships.map((r) => {
      if (!same(r.type)) return r;
      touched.add(r.fromId); touched.add(r.toId);
      return { ...r, type: n };
    });
    return {
      ...db,
      relationshipTypes: db.relationshipTypes.map((t) => ({ ...t, name: same(t.name) ? n : t.name, inverse: same(t.inverse) ? n : t.inverse })),
      relationships,
      people: touch(db, ...touched),
    };
  });
}

/**
 * Rename a tag or location. Every contact refers to it by id, so they all change. If the new
 * name is one that already exists, the two are folded into one (entries move to the existing one).
 */
export function renameNamed(kind: 'tag' | 'place', id: string, newName: string) {
  const n = newName.trim();
  if (!n) return;
  update((db) => {
    const list: { id: string; name: string }[] = kind === 'tag' ? db.tags : db.places;
    const old = list.find((x) => x.id === id);
    if (!old) return db;
    const other = list.find((x) => x.id !== id && x.name.trim().toLowerCase() === n.toLowerCase());
    const key = kind === 'tag' ? 'tagId' : 'placeId';
    // A location's name is also free text elsewhere: "Place met" on people and "First met at …" events.
    let people = db.people, timeline = db.timeline;
    if (kind === 'place') {
      const was = old.name.trim().toLowerCase();
      const final = other ? other.name : n;
      people = people.map((p) => (p.placeMet && p.placeMet.trim().toLowerCase() === was ? { ...p, placeMet: final, updatedAt: nowStamp() } : p));
      timeline = timeline.map((t) => (t.laneId === 'lane-events' && t.text && t.text.trim().toLowerCase() === was ? { ...t, text: final } : t));
    }
    if (!other) {
      return kind === 'tag'
        ? { ...db, tags: db.tags.map((t) => (t.id === id ? { ...t, name: n } : t)) }
        : { ...db, people, timeline, places: db.places.map((p) => (p.id === id ? { ...p, name: n } : p)) };
    }
    timeline = timeline.map((t) => (t[key] === id ? { ...t, [key]: other.id } : t));
    return {
      ...db,
      people,
      timeline,
      tags: kind === 'tag' ? db.tags.filter((t) => t.id !== id) : db.tags,
      places: kind === 'place' ? db.places.filter((p) => p.id !== id)
        .map((p) => (p.id === other.id && !p.type && (old as Place).type ? { ...p, type: (old as Place).type, updatedAt: nowStamp() } : p)) : db.places,
      deleted: markDeleted(db, [id]),
    };
  });
}

/** Rename a life event type everywhere it's used. */
export function renameEventType(oldName: string, newName: string) {
  const n = newName.trim();
  if (!n || n === oldName) return;
  update((db) => ({
    ...db,
    eventTypes: db.eventTypes.map((x) => (x === oldName ? n : x)),
    timeline: db.timeline.map((t) => (t.eventType === oldName ? { ...t, eventType: n } : t)),
  }));
}

// ---- merging two entries for the same person ------------------------------

const unionValues = (a: Person['phones'], b: Person['phones']) => {
  const have = new Set(a.map((x) => `${x.label}|${x.value}`.trim().toLowerCase()));
  return [...a, ...b.filter((x) => x.value.trim() && !have.has(`${x.label}|${x.value}`.trim().toLowerCase()))];
};
/** Phones, emails, addresses and links: the same number / address under another label or format counts once. */
const unionDetails = (kind: 'phones' | 'emails' | 'addresses' | 'links', a: Person['phones'], b: Person['phones']) => dedupeDetails([...a, ...b.filter((x) => x.value.trim())], kind);

/**
 * Fold `dropId` into `keepId`: fields the kept entry lacks are filled in (`choose` picks between
 * two different values), lists are combined, and the timeline, links, lanes and files all move
 * over. The dropped entry is deleted. One undo step.
 */
export function mergePeople(keepId: string, dropId: string, choose: Partial<Person>, extraNames: Person['previousNames'] = []) {
  if (keepId === dropId) return;
  update((db) => {
    const keep = db.people.find((p) => p.id === keepId);
    const drop = db.people.find((p) => p.id === dropId);
    if (!keep || !drop) return db;
    const fill = <K extends keyof Person>(k: K): Person[K] => (keep[k] ? keep[k] : drop[k]);
    const merged: Person = {
      ...keep,
      title: fill('title'), suffix: fill('suffix'), firstName: fill('firstName'), middleName: fill('middleName'), lastName: fill('lastName'),
      nickname: fill('nickname'), photo: fill('photo'), birthday: fill('birthday'), placeMet: fill('placeMet'), species: fill('species'), breed: fill('breed'),
      met: keep.met || drop.met,
      phones: unionDetails('phones', keep.phones, drop.phones), emails: unionDetails('emails', keep.emails, drop.emails),
      addresses: unionDetails('addresses', keep.addresses, drop.addresses), favorites: unionValues(keep.favorites, drop.favorites),
      customFields: unionValues(keep.customFields, drop.customFields), links: unionDetails('links', keep.links || [], drop.links || []),
      previousNames: [...(keep.previousNames || []), ...(drop.previousNames || []).filter((n) => !(keep.previousNames || []).some((k) => k.lastName === n.lastName && k.firstName === n.firstName)), ...extraNames],
      attachments: [...keep.attachments, ...drop.attachments.filter((a) => !keep.attachments.some((k) => k.name === a.name && k.size === a.size))],
      notes: !drop.notes.trim() || keep.notes.includes(drop.notes.trim()) ? keep.notes : [keep.notes, drop.notes].filter((x) => x.trim()).join('\n\n'),
      listIds: [...new Set([...keep.listIds, ...drop.listIds])],
      createdAt: keep.createdAt < drop.createdAt ? keep.createdAt : drop.createdAt,
      updatedAt: nowStamp(),
      ...choose,
    };
    // The birthday's precision goes with whichever birthday was kept.
    const bdaySrc = merged.birthday === keep.birthday ? keep : drop;
    merged.birthdayPrecision = bdaySrc.birthdayPrecision; merged.birthdayApprox = bdaySrc.birthdayApprox;
    if (!merged.birthdayPrecision) delete merged.birthdayPrecision;
    if (!merged.birthdayApprox) delete merged.birthdayApprox;
    // Every photo either had is kept: the one not chosen as main joins the extra photos.
    const allPhotos = [keep.photo, drop.photo, ...(keep.photos || []), ...(drop.photos || [])].filter(Boolean);
    const extra = [...new Set(allPhotos)].filter((x) => x !== merged.photo);
    if (extra.length) merged.photos = extra; else delete merged.photos;
    const removed: string[] = [dropId];

    // Timeline: everything moves over; exact repeats (and an undated copy of a tag already there) go.
    const key = (t: TimelineItem) => [t.laneId, t.start, t.end, t.tagId, t.placeId, t.role, t.eventType, t.text].join('|');
    const keepItems = db.timeline.filter((t) => t.personId === keepId);
    const seen = new Set(keepItems.map(key));
    const keepTags = new Set(keepItems.filter((t) => t.tagId).map((t) => t.tagId));
    const timeline: TimelineItem[] = [];
    for (const t of db.timeline) {
      let x = t.withId === dropId ? { ...t, withId: keepId === t.personId ? undefined : keepId } : t;
      if (x.personId === dropId) {
        x = { ...x, personId: keepId };
        if (seen.has(key(x)) || (x.tagId && !x.start && keepTags.has(x.tagId))) { removed.push(x.id); continue; }
        seen.add(key(x));
      }
      timeline.push(x);
    }

    // Links: re-pointed; a link between the two entries goes; a second link to someone already
    // linked goes too (its dates fill in the kept link's if it had none).
    const keepPairs = new Map<string, Relationship>();
    for (const r of db.relationships) if (r.fromId === keepId || r.toId === keepId) keepPairs.set(r.fromId === keepId ? r.toId : r.fromId, r);
    let relationships = db.relationships.map((r) => ({ ...r, fromId: r.fromId === dropId ? keepId : r.fromId, toId: r.toId === dropId ? keepId : r.toId }));
    const dropPairs = new Set(db.relationships.filter((r) => r.fromId === dropId || r.toId === dropId).map((r) => r.pairId));
    relationships = relationships.filter((r) => {
      if (!dropPairs.has(r.pairId)) return true;
      const other = r.fromId === keepId ? r.toId : r.fromId;
      if (other === keepId || keepPairs.has(other)) { removed.push(r.id); return false; }
      return true;
    });
    for (const r of db.relationships) {
      if (!dropPairs.has(r.pairId) || !r.start) continue;
      const other = r.fromId === dropId ? r.toId : r.fromId;
      const k = keepPairs.get(other);
      if (k && !k.start) {
        relationships = relationships.map((x) => (x.pairId === k.pairId
          ? { ...x, start: r.start, startPrecision: r.startPrecision, end: r.end, endPrecision: r.endPrecision, approx: r.approx } : x));
      }
    }

    const deleted = { ...db.deleted };
    removed.forEach((id) => { deleted[id] = nowStamp(); });
    return {
      ...db,
      selfId: db.selfId === dropId ? keepId : db.selfId,
      people: db.people.filter((p) => p.id !== dropId).map((p) => (p.id === keepId ? merged : p)),
      timeline,
      relationships,
      lanes: db.lanes.map((l) => ({
        ...l,
        personId: l.personId === dropId ? keepId : l.personId,
        hiddenFor: l.hiddenFor ? l.hiddenFor.filter((id) => id !== dropId) : l.hiddenFor, // shown unless the kept entry hid it
      })),
      deleted,
    };
  });
}

/** One row of the people grid (edit matrix). `personId` is set for people already in the app. */
export interface GridRow {
  key: string;
  personId?: string;
  kind: Person['kind'];
  firstName: string; lastName: string; nickname: string;
  /** a birthday code (util bdayCode): ISO date, --MM-DD, 1980-06, 1980, ~ in front for a guess; or '' */
  birthday: string;
  phone: string; email: string; placeMet: string; met: boolean; notes: string;
  /** tag / location names */
  tags: string[]; places: string[];
  /** new rows, when linking: this row is the linked person's <rel>, and they are this row's <relInverse> */
  rel?: string; relInverse?: string;
}

/** The grid's starting values for someone already in the app. */
export function gridRowOf(db: Database, p: Person): GridRow {
  const items = db.timeline.filter((t) => t.personId === p.id);
  const uniq = (xs: (string | undefined)[]) => [...new Set(xs.filter(Boolean) as string[])];
  return {
    key: p.id, personId: p.id, kind: p.kind,
    firstName: p.firstName, lastName: p.lastName, nickname: p.nickname || '', birthday: bdayCode(p),
    phone: p.phones[0]?.value || '', email: p.emails[0]?.value || '', placeMet: p.placeMet || '', met: p.met !== false, notes: p.notes || '',
    tags: uniq(items.filter((t) => t.laneId === 'lane-tags').map((t) => db.tags.find((x) => x.id === t.tagId)?.name)),
    places: uniq(items.filter((t) => t.laneId === 'lane-locations').map((t) => db.places.find((x) => x.id === t.placeId)?.name)),
  };
}

/**
 * Save the grid in one undo step: changed fields of existing people, tags and locations
 * added (with `dates`) or removed, and new rows created (optionally linked to someone).
 * Returns how many were changed and the ids of the new people.
 */
export function applyGrid(rows: GridRow[], original: Map<string, GridRow>, dates?: BulkCommon['dates'], linkTo?: BulkCommon['linkTo'], batchLabel = '', oneFamily = false) {
  const result = { changed: 0, added: [] as string[] };
  update((db) => {
    let tags = db.tags, places = db.places;
    const tagId = (n: string) => {
      let t = tags.find((x) => x.name.toLowerCase() === n.trim().toLowerCase());
      if (!t) { t = { id: uid(), name: n.trim(), color: TAG_COLORS[tags.length % TAG_COLORS.length] }; tags = [...tags, t]; }
      return t.id;
    };
    const placeId = (n: string) => {
      let p = places.find((x) => x.name.toLowerCase() === n.trim().toLowerCase());
      if (!p) { p = { id: uid(), name: n.trim() }; places = [...places, p]; }
      return p.id;
    };
    const d = dates?.start ? dates : { start: '', end: '' as const };
    const lower = (xs: string[]) => xs.map((x) => x.toLowerCase());
    let people = db.people, timeline = db.timeline;
    const newPeople: Person[] = [], newItems: TimelineItem[] = [], relationships: Relationship[] = [];
    const dropItems = new Set<string>();
    const contact = (list: Person['phones'], value: string, label: string) => {
      const v = value.trim();
      if (!v) return list.slice(1);
      return list.length ? [{ ...list[0], value: v }, ...list.slice(1)] : [{ id: uid(), label, value: v }];
    };
    for (const r of rows) {
      if (r.personId) {
        const o = original.get(r.key);
        const p = people.find((x) => x.id === r.personId);
        if (!o || !p) continue;
        const patch: Partial<Person> = {};
        if (r.firstName.trim() !== o.firstName) patch.firstName = r.firstName.trim();
        if (r.lastName.trim() !== o.lastName) patch.lastName = r.lastName.trim();
        if (r.nickname.trim() !== o.nickname) patch.nickname = r.nickname.trim();
        if (r.birthday !== o.birthday) Object.assign(patch, fromBdayCode(r.birthday));
        if (r.placeMet.trim() !== o.placeMet) patch.placeMet = r.placeMet.trim();
        if (r.met !== o.met) patch.met = r.met;
        if (r.notes !== o.notes) patch.notes = r.notes;
        if (r.phone.trim() !== o.phone) patch.phones = contact(p.phones, r.phone, 'Mobile');
        if (r.email.trim() !== o.email) patch.emails = contact(p.emails, r.email, 'Personal');
        const addTags = r.tags.filter((t) => !lower(o.tags).includes(t.toLowerCase()));
        const delTags = o.tags.filter((t) => !lower(r.tags).includes(t.toLowerCase()));
        const addPlaces = r.places.filter((t) => !lower(o.places).includes(t.toLowerCase()));
        const delPlaces = o.places.filter((t) => !lower(r.places).includes(t.toLowerCase()));
        for (const n of addTags) newItems.push({ id: uid(), personId: p.id, laneId: 'lane-tags', tagId: tagId(n), note: '', ...d });
        for (const n of addPlaces) newItems.push({ id: uid(), personId: p.id, laneId: 'lane-locations', placeId: placeId(n), note: '', ...d });
        const delTagIds = new Set(delTags.map((n) => tags.find((x) => x.name.toLowerCase() === n.toLowerCase())?.id));
        const delPlaceIds = new Set(delPlaces.map((n) => places.find((x) => x.name.toLowerCase() === n.toLowerCase())?.id));
        for (const t of timeline) {
          if (t.personId !== p.id) continue;
          if ((t.laneId === 'lane-tags' && delTagIds.has(t.tagId)) || (t.laneId === 'lane-locations' && delPlaceIds.has(t.placeId))) dropItems.add(t.id);
        }
        if (Object.keys(patch).length || addTags.length || delTags.length || addPlaces.length || delPlaces.length) {
          result.changed++;
          people = people.map((x) => (x.id === p.id ? { ...x, ...patch, updatedAt: nowStamp() } : x));
        }
      } else if (r.firstName.trim()) {
        const p = newPerson({
          kind: r.kind, met: r.met, firstName: r.firstName.trim(), lastName: r.kind === 'pet' ? '' : r.lastName.trim(),
          nickname: r.nickname.trim(), ...fromBdayCode(r.birthday), placeMet: r.placeMet.trim(), notes: r.notes.trim(),
          phones: r.phone.trim() ? [{ id: uid(), label: 'Mobile', value: r.phone.trim() }] : [],
          emails: r.email.trim() ? [{ id: uid(), label: 'Personal', value: r.email.trim() }] : [],
        });
        newPeople.push(p);
        result.added.push(p.id);
        for (const n of r.tags) newItems.push({ id: uid(), personId: p.id, laneId: 'lane-tags', tagId: tagId(n), note: '', ...d });
        for (const n of r.places) newItems.push({ id: uid(), personId: p.id, laneId: 'lane-locations', placeId: placeId(n), note: '', ...d });
        // A pet row is the linked person's Pet (their Owner), whatever the default word for people is.
        const own = (r.rel ?? '').trim();
        const isPet = r.kind === 'pet' && !own;
        const type = own || (isPet ? (linkTo ? 'Pet' : '') : linkTo?.type || '');
        const inverse = own ? (r.relInverse || '').trim() : isPet ? 'Owner' : linkTo?.inverse || '';
        if (linkTo && type) {
          const pairId = uid();
          relationships.push({ id: uid(), fromId: linkTo.personId, toId: p.id, type, pairId, createdAt: nowStamp() });
          if (inverse) relationships.push({ id: uid(), fromId: p.id, toId: linkTo.personId, type: inverse, pairId, createdAt: nowStamp() });
        }
      }
      if (r.placeMet.trim()) placeId(r.placeMet);
    }
    // "These are one family" (v3.16): everyone in the grid not already in a family with the first
    // one becomes their Relative, so they share a family bubble; the exact words can be fixed there.
    if (oneFamily) {
      const ids = [...rows.filter((r) => r.personId).map((r) => r.personId!), ...newPeople.map((p) => p.id)];
      const sameFamily = new Set(ids.length ? [...familyOf({ ...db, relationships: [...db.relationships, ...relationships] }, ids[0])] : []);
      for (const id of ids.slice(1)) {
        if (sameFamily.has(id)) continue;
        const pairId = uid();
        relationships.push({ id: uid(), fromId: ids[0], toId: id, type: 'Relative', pairId, createdAt: nowStamp() });
        relationships.push({ id: uid(), fromId: id, toId: ids[0], type: 'Relative', pairId, createdAt: nowStamp() });
        sameFamily.add(id);
      }
    }
    if (!result.changed && !newPeople.length && !relationships.length) return db;
    const deleted = { ...db.deleted };
    dropItems.forEach((id) => { deleted[id] = nowStamp(); });
    // A tag taken off its last person leaves the tag list too (circles can sit empty).
    const was = new Set(timeline.filter((t) => dropItems.has(t.id) && t.tagId).map((t) => t.tagId!));
    timeline = timeline.filter((t) => !dropItems.has(t.id));
    const orphan = new Set([...was].filter((id) => !timeline.some((t) => t.tagId === id) && !newItems.some((t) => t.tagId === id)));
    if (orphan.size) { tags = tags.filter((t) => !orphan.has(t.id)); orphan.forEach((id) => { deleted[id] = nowStamp(); }); }
    if (linkTo && newPeople.length) people = people.map((x) => (x.id === linkTo.personId ? { ...x, updatedAt: nowStamp() } : x));
    return withBatch(withLinkedPets({
      ...db, tags, places, deleted,
      people: [...people, ...newPeople],
      timeline: [...timeline, ...newItems],
      relationships: [...db.relationships, ...relationships],
      relationshipTypes: relationships.some((r) => r.type === 'Relative') && !db.relationshipTypes.some((t) => t.name === 'Relative')
        ? [...db.relationshipTypes, { name: 'Relative', inverse: 'Relative', family: true, generation: 0 }] : db.relationshipTypes,
    }), 'grid', batchLabel || `${newPeople.length} added in the grid`, newPeople.length > 1 ? newPeople.map((p) => p.id) : []);
  });
  return result;
}

/** Add a "people added together" record to a database being updated (part of the same undo step). */
export function withBatch(db: Database, source: Batch['source'], label: string, personIds: string[]): Database {
  if (!personIds.length) return db;
  return { ...db, batches: [{ id: uid(), at: nowStamp(), source, label, personIds }, ...(db.batches || [])].slice(0, 20) };
}
export function forgetBatch(id: string) {
  update((db) => ({ ...db, batches: (db.batches || []).filter((b) => b.id !== id), deleted: markDeleted(db, [id]) }));
}

// ---- places & groups -----------------------------------------------------

/** Change a place's type, parent place or note (or name, without folding into another). */
export function setPlaceInfo(id: string, patch: Partial<Omit<Place, 'id'>>) {
  update((db) => ({ ...db, places: db.places.map((p) => (p.id === id ? { ...p, ...patch, updatedAt: nowStamp() } : p)) }), `placeinfo:${id}`);
}

/** Add a place (or find it by name) with a type. */
export function addPlaceOfType(name: string, type?: string): Place {
  const p = addPlace(name);
  if (type && !p.type) setPlaceInfo(p.id, { type });
  return getDB().places.find((x) => x.id === p.id) || p;
}

export function setPlaceTypes(types: string[]) {
  update((db) => ({ ...db, placeTypes: [...new Set(types.map((t) => t.trim()).filter(Boolean))] }));
}
/** Which lane a circle type is drawn in (Education, Employment, Groups or Locations); a built-in type's own lane clears it. */
export function setPlaceTypeLane(type: string, lane: CircleLane) {
  update((db) => {
    const key = type.trim().toLowerCase();
    const m = { ...(db.placeTypeKinds || {}) };
    delete m[key];
    setPlaceTypeKinds(m);
    if (laneOfKind(placeKind(type)) !== lane) m[key] = KIND_OF_LANE[lane];
    setPlaceTypeKinds(db.placeTypeKinds);
    return { ...db, placeTypeKinds: m };
  });
}
/** Rename a kind of place everywhere it's used. */
export function renamePlaceType(oldName: string, newName: string) {
  const n = newName.trim();
  if (!n || n === oldName) return;
  update((db) => ({
    ...db,
    placeTypes: (db.placeTypes || []).map((t) => (t === oldName ? n : t)),
    placeTypeKinds: db.placeTypeKinds?.[oldName.toLowerCase()]
      ? Object.fromEntries(Object.entries(db.placeTypeKinds).map(([k, v]) => [k === oldName.toLowerCase() ? n.toLowerCase() : k, v])) : db.placeTypeKinds,
    places: db.places.map((p) => (p.type === oldName ? { ...p, type: n, updatedAt: nowStamp() } : p)),
  }));
}

/** Change one time-at-a-place entry (role, class, dates). */
export function patchStint(id: string, patch: Partial<TimelineItem>) {
  update((db) => {
    const it = db.timeline.find((t) => t.id === id);
    if (!it) return db;
    // Class year at a K–12 school: the same at their other K–12 schools (where blank or the same as before).
    const k12 = new Set(db.places.filter((p) => isK12(p) && hasClassOf(p)).map((p) => p.id));
    const carry = 'cohort' in patch && it.placeId && k12.has(it.placeId) && isStudent(patch.role ?? it.role);
    const timeline = db.timeline.map((t) => (t.id === id ? { ...t, ...patch }
      : carry && t.personId === it.personId && t.placeId && k12.has(t.placeId) && isStudent(t.role) && (!t.cohort || t.cohort === it.cohort) ? { ...t, cohort: patch.cohort } : t));
    return fillK12Cohorts({ ...db, timeline, people: touch(db, it.personId) }, [it.personId]);
  }, `stint:${id}:${Object.keys(patch).join(',')}`);
}

export type StintRow = {
  /** an existing person, or a new one by name */
  personId?: string;
  firstName?: string;
  lastName?: string;
} & Pick<TimelineItem, 'start' | 'end' | 'startPrecision' | 'endPrecision' | 'approx' | 'role' | 'cohort'>;

/** Put many people at a place at once (new people are created), as one undo step. */
export function addPeopleAtPlace(placeId: string, rows: StintRow[]): string[] {
  const ids: string[] = [];
  update((db) => {
    const place = db.places.find((p) => p.id === placeId);
    if (!place) return db;
    const people: Person[] = [], timeline: TimelineItem[] = [];
    const created: string[] = [];
    for (const r of rows) {
      let pid = r.personId;
      if (!pid) {
        if (!(r.firstName || '').trim() && !(r.lastName || '').trim()) continue;
        const p = newPerson({ firstName: (r.firstName || '').trim(), lastName: (r.lastName || '').trim(), met: true });
        people.push(p);
        created.push(p.id);
        pid = p.id;
      }
      ids.push(pid);
      timeline.push({
        id: uid(), personId: pid, laneId: 'lane-locations', placeId, note: '',
        start: r.start || '', end: r.start ? r.end ?? 'present' : '', startPrecision: r.startPrecision, endPrecision: r.endPrecision,
        approx: r.approx, role: r.role || undefined, cohort: r.cohort || undefined,
      });
    }
    // An existing person's undated entry at this place gives way to the new one.
    // (not one for a different role: that's a second role there).
    const dropped = db.timeline.filter((t) => t.placeId === placeId && !t.start && timeline.some((n) => n.personId === t.personId
      && (!t.role || !n.role || t.role.toLowerCase() === n.role.toLowerCase()))).map((t) => t.id);
    const next = {
      ...db,
      people: [...touch(db, ...ids.filter((id) => !created.includes(id))), ...people],
      timeline: [...db.timeline.filter((t) => !dropped.includes(t.id)), ...timeline],
      deleted: dropped.length ? markDeleted(db, dropped) : db.deleted,
    };
    return withBatch(fillK12Cohorts(next, ids), 'grid', `${created.length} added at ${place.name}`, created.length > 1 ? created : []);
  });
  return ids;
}

/**
 * Tidy: turn person-to-person links ("Classmate", "Coworker") into time at a place. Each person
 * in a link gets an entry there (unless they already have one), dated from the link if it has
 * dates; then the links are removed. One undo step.
 */
export function convertLinksToPlace(relIds: string[], placeId: string, role: string, cohort?: string) {
  update((db) => {
    const rels = db.relationships.filter((r) => relIds.includes(r.id));
    const pairIds = new Set(rels.map((r) => r.pairId || r.id));
    const drop = db.relationships.filter((r) => pairIds.has(r.pairId || r.id)).map((r) => r.id);
    const has = new Set(db.timeline.filter((t) => t.placeId === placeId).map((t) => t.personId));
    const timeline: TimelineItem[] = [];
    const touched = new Set<string>();
    for (const r of rels) {
      for (const pid of [r.fromId, r.toId]) {
        touched.add(pid);
        if (has.has(pid)) continue;
        has.add(pid);
        timeline.push({
          id: uid(), personId: pid, laneId: 'lane-locations', placeId, note: '',
          start: r.start || '', end: r.start ? (r.end || 'present') : '', startPrecision: r.startPrecision, endPrecision: r.endPrecision,
          approx: r.approx, role: role || undefined, cohort: cohort || undefined,
        });
      }
    }
    return {
      ...db,
      relationships: db.relationships.filter((r) => !drop.includes(r.id)),
      timeline: [...db.timeline, ...timeline],
      people: touch(db, ...touched),
      deleted: markDeleted(db, drop),
    };
  });
}

/** Tidy: a tag that is really a place (a school, an employer) becomes one, keeping every period. */
export function convertTagToPlace(tagId: string, type: string, role: string) {
  update((db) => tagToPlaceIn(db, tagId, type, role));
}

function tagToPlaceIn(db: Database, tagId: string, type: string, role: string): Database {
  {
    const tag = db.tags.find((t) => t.id === tagId);
    if (!tag) return db;
    let places = db.places;
    let place = places.find((p) => p.name.trim().toLowerCase() === tag.name.trim().toLowerCase());
    if (!place) { place = { id: uid(), name: tag.name.trim(), type: type || undefined, updatedAt: nowStamp() }; places = [...places, place]; }
    else if (!place.type && type) places = places.map((p) => (p.id === place!.id ? { ...p, type, updatedAt: nowStamp() } : p));
    const pid = place.id;
    const moved = db.timeline.filter((t) => t.tagId === tagId);
    return {
      ...db,
      places,
      tags: db.tags.filter((t) => t.id !== tagId),
      timeline: db.timeline.map((t) => (t.tagId === tagId
        ? (({ tagId: _t, ...rest }) => ({ ...rest, laneId: 'lane-locations', placeId: pid, role: role || undefined }))(t) : t)),
      people: touch(db, ...new Set(moved.map((t) => t.personId))),
      deleted: markDeleted(db, [tagId]),
    };
  }
}

export function dismissTidy(key: string) {
  update((db) => ({ ...db, dismissedTidy: [...new Set([...(db.dismissedTidy || []), key])] }));
}

/** Tidy → Dismissed → "Ask again": forget a No / Skip / Fine as is / Don't know answer. */
export function askAgain(key: string) {
  update((db) => ({
    ...db,
    dismissedTidy: (db.dismissedTidy || []).filter((k) => k !== key),
    dismissedSuggestions: (db.dismissedSuggestions || []).filter((k) => k !== key),
    unsureSuggestions: (db.unsureSuggestions || []).filter((k) => k !== key),
  }));
}

/**
 * An old tag category that's really a circle lane ("Employment", "Schools", "Churches"): each of its
 * tags becomes a circle of that kind (dates kept), then the empty category goes.
 */
export function convertCategoryToCircles(catId: string, type: string, role: string) {
  update((db) => {
    let out = db;
    for (const t of db.tags.filter((x) => x.categoryId === catId)) out = tagToPlaceIn(out, t.id, type, role);
    return { ...out, lanes: out.lanes.filter((l) => l.id !== catId), deleted: markDeleted(out, [catId]) };
  });
}

/** Several "don't ask again" answers at once (one undo step). */
export function dismissTidyAll(keys: string[]) {
  update((db) => ({ ...db, dismissedTidy: [...new Set([...(db.dismissedTidy || []), ...keys])] }));
}

/** "They live there too": the same dates as the person who's listed, as residents. */
export function addToHome(item: TimelineItem, personIds: string[]) {
  addPeopleAtPlace(item.placeId!, personIds.map((personId) => ({
    personId, start: item.start, end: item.end, startPrecision: item.startPrecision, endPrecision: item.endPrecision, approx: item.approx, role: 'Resident',
  })));
}

/**
 * Where a place is: in a city/town already there (picked by name), or a new one ("Duluth, MN"
 * → City, state MN). For a city itself, its state / province and country.
 */
export function setPlaceWhere(placeId: string, city: string, region = '', country = '') {
  const db = getDB();
  const place = db.places.find((p) => p.id === placeId);
  if (!place) return;
  if (placeKind(place.type) === 'area') {
    setPlaceInfo(placeId, { region: region.trim() || undefined, country: country.trim() || undefined });
    return;
  }
  const c = city.trim();
  if (!c) return;
  const name = region.trim() && !c.includes(',') ? `${c}, ${region.trim()}` : c;
  // An existing city matches however it was written: "Duluth MN", "Duluth, Minnesota", or plain "Duluth".
  const lo = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  const areas = db.places.filter(isAreaPlace);
  const want = splitCity(name);
  const cityOf = (p: Place) => splitCity(p.name).city || p.name.split(',')[0];
  const regionOf = (p: Place) => (p.region || splitCity(p.name).region).toLowerCase();
  const found = areas.find((p) => lo(p.name) === lo(name))
    || areas.find((p) => lo(cityOf(p)) === lo(want.city || c) && (!want.region || !regionOf(p) || regionOf(p) === want.region.toLowerCase()));
  const parent = found || addPlaceOfType(name, 'City');
  if (!found && country.trim()) setPlaceInfo(parent.id, { country: country.trim() });
  setPlaceInfo(placeId, { parentId: parent.id });
}

// ---- life events that start or end time in a circle (v3.15) -------------

export interface LifeEventDay { personId: string; start: string; startPrecision?: TimelineItem['startPrecision']; approx?: boolean }

/** Find a circle by name, or make one of this type, inside an update. */
function circleIn(db: Database, name: string, type: string): { db: Database; id: string } {
  const n = name.trim();
  const found = db.places.find((p) => p.name.trim().toLowerCase() === n.toLowerCase());
  if (found) return { db, id: found.id };
  const guess = guessPlaceType(n, db.placeTypes || []);
  const want = CIRCLE_LANES.find((l) => l.type === type);
  const t = want && guess && laneOfKind(placeKind(guess)) === want.id ? guess : type;
  const p: Place = { id: uid(), name: n, ...(t ? { type: t } : {}), updatedAt: nowStamp() };
  return { db: { ...db, places: [...db.places, p] }, id: p.id };
}

/**
 * New job / Started school: an entry in Employment / Education from that day (still going). An
 * existing life event (`eventId`) becomes that entry, so nothing is left behind in Life events.
 */
export function startCircleFromEvent(day: LifeEventDay, name: string, lane: CircleLane, role: string, eventId?: string) {
  update((db0) => {
    const { db, id } = circleIn(db0, name, CIRCLE_LANES.find((l) => l.id === lane)!.type);
    const stint: TimelineItem = {
      id: eventId || uid(), personId: day.personId, laneId: 'lane-locations', placeId: id, start: day.start, end: 'present',
      startPrecision: day.startPrecision, approx: day.approx || undefined, role: role.trim() || undefined, note: '',
    };
    const old = eventId ? db.timeline.find((t) => t.id === eventId) : undefined;
    if (old?.note) stint.note = old.note;
    return fillK12Cohorts({ ...db, timeline: [...db.timeline.filter((t) => t.id !== stint.id), stint], people: touch(db, day.personId) });
  });
}

/** Retirement / Left job / Graduation: that day ends one of their entries, marked with a word. */
export function endCircleFromEvent(day: LifeEventDay, stintId: string, label: string, cohort?: string, eventId?: string) {
  update((db) => ({
    ...db,
    timeline: db.timeline.filter((t) => t.id !== eventId).map((t) => (t.id === stintId
      ? { ...t, end: day.start, endPrecision: day.startPrecision, endLabel: label, ...(cohort ? { cohort } : {}) } : t)),
    people: touch(db, day.personId),
    deleted: eventId ? markDeleted(db, [eventId]) : db.deleted,
  }));
}

/** Moved: the locations ticked end that day, and the new one starts. */
export function moveFromEvent(day: LifeEventDay, toName: string, endIds: string[], eventId?: string) {
  update((db0) => {
    let db = db0;
    let added: TimelineItem[] = [];
    if (toName.trim()) {
      const c = circleIn(db, toName, 'City');
      db = c.db;
      added = [{ id: eventId || uid(), personId: day.personId, laneId: 'lane-locations', placeId: c.id, start: day.start, end: 'present',
        startPrecision: day.startPrecision, approx: day.approx || undefined, note: '' }];
    }
    const keep = new Set(added.map((t) => t.id));
    return {
      ...db,
      timeline: [...db.timeline.filter((t) => t.id !== eventId)
        .map((t) => (endIds.includes(t.id) ? { ...t, end: day.start, endPrecision: day.startPrecision } : t)), ...added],
      people: touch(db, day.personId),
      deleted: eventId && !keep.has(eventId) ? markDeleted(db, [eventId]) : db.deleted,
    };
  });
}

/** Everyone connected to someone through family links (themselves included). */
function familyOf(db: Database, id: string): Set<string> {
  const fam = new Set(db.relationshipTypes.filter((t) => t.family && !t.chosen).map((t) => t.name.toLowerCase()));
  fam.add('relative');
  const out = new Set([id]);
  const queue = [id];
  while (queue.length) {
    const x = queue.shift()!;
    for (const r of db.relationships) {
      if (!fam.has(r.type.toLowerCase())) continue;
      const o = r.fromId === x ? r.toId : r.toId === x ? r.fromId : '';
      if (o && !out.has(o)) { out.add(o); queue.push(o); }
    }
  }
  return out;
}

/**
 * A circle added under a lane its type doesn't belong to (v3.18): the role that puts it there.
 * A school or church under Employment → Staff; a workplace under Groups → Client; a school under Groups → Parent.
 */
export function roleForLane(place: Place, lane?: CircleLane): string | undefined {
  if (!lane || laneOfPlace(place) === lane) return undefined;
  const kind = placeKind(place.type);
  if (lane === 'lane-employment' && (kind === 'school' || kind === 'group')) return 'Staff';
  if (lane === 'lane-groups' && kind === 'work') return 'Client';
  if (lane === 'lane-groups' && kind === 'school') return 'Parent';
  return undefined;
}
