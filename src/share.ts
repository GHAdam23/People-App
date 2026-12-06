import type { Database, Lane, LabeledValue, Person, Place, Relationship, RelationshipType, Tag, TimelineItem } from './types';
import { findDuplicates, nowStamp, uid } from './util';

/**
 * Sharing selected people between People App users: a small JSON file holding only the
 * people, fields, lanes and tags the sender ticked — never the whole database.
 */
export const SHARE_FORMAT = 'people-app-share';

export type ShareField = 'contact' | 'birthday' | 'photo' | 'links' | 'favorites' | 'details' | 'notes' | 'files' | 'placeMet';

export const SHARE_FIELDS: { key: ShareField; label: string; hint?: string; on: boolean }[] = [
  { key: 'contact', label: 'Phones, emails & addresses', on: true },
  { key: 'birthday', label: 'Birthday', on: true },
  { key: 'photo', label: 'Photo', on: true },
  { key: 'links', label: 'Social & web links', on: true },
  { key: 'favorites', label: 'Favorites', on: false },
  { key: 'details', label: 'More details', on: false },
  { key: 'placeMet', label: 'Where you met them', hint: 'your own context', on: false },
  { key: 'notes', label: 'Notes', hint: 'often private', on: false },
  { key: 'files', label: 'Files', hint: 'can be large', on: false },
];

export interface ShareOptions {
  personIds: string[];
  fields: Record<ShareField, boolean>;
  /** lanes whose entries go along (not the Tags lane: tags are picked one by one) */
  laneIds: string[];
  tagIds: string[];
  /** links between the people being shared */
  relationships: boolean;
}

export interface ShareFile {
  format: typeof SHARE_FORMAT;
  version: 1;
  exportedAt: string;
  people: Person[];
  relationships: Relationship[];
  tags: Tag[];
  places: Place[];
  lanes: Lane[];
  timeline: TimelineItem[];
  relationshipTypes: RelationshipType[];
  eventTypes: string[];
}

/** Your own contact log, never shared. */
const PRIVATE_EVENTS = ['Last contacted'];

export function buildShare(db: Database, o: ShareOptions): ShareFile {
  const ids = new Set(o.personIds);
  const f = o.fields;
  const people = db.people.filter((p) => ids.has(p.id)).map((p): Person => ({
    ...p,
    phones: f.contact ? p.phones : [],
    emails: f.contact ? p.emails : [],
    addresses: f.contact ? p.addresses : [],
    birthday: f.birthday ? p.birthday : '',
    photo: f.photo ? p.photo : '',
    links: f.links ? p.links : [],
    favorites: f.favorites ? p.favorites : [],
    customFields: f.details ? p.customFields : [],
    notes: f.notes ? p.notes : '',
    attachments: f.files ? p.attachments : [],
    placeMet: f.placeMet ? p.placeMet : '',
    listIds: [], // your flags stay yours
    previousNames: (p.previousNames || []).filter((n) => !n.private), // private names never leave this app
  }));
  const lanes = new Set(o.laneIds);
  const tags = new Set(o.tagIds);
  const timeline = db.timeline.filter((t) => ids.has(t.personId) && (
    t.tagId ? tags.has(t.tagId) : lanes.has(t.laneId) && !(t.eventType && PRIVATE_EVENTS.includes(t.eventType))
  )).map((t) => (t.withId && !ids.has(t.withId) ? { ...t, withId: undefined } : t));
  const relationships = o.relationships ? db.relationships.filter((r) => ids.has(r.fromId) && ids.has(r.toId)) : [];
  const usedTypes = new Set(relationships.map((r) => r.type.toLowerCase()));
  return {
    format: SHARE_FORMAT,
    version: 1,
    exportedAt: nowStamp(),
    people,
    relationships,
    tags: db.tags.filter((t) => timeline.some((i) => i.tagId === t.id)),
    places: db.places.filter((p) => timeline.some((i) => i.placeId === p.id)),
    lanes: db.lanes.filter((l) => timeline.some((i) => i.laneId === l.id)).map((l) => ({ ...l, hiddenFor: undefined })),
    timeline,
    relationshipTypes: db.relationshipTypes.filter((t) => usedTypes.has(t.name.toLowerCase())),
    eventTypes: [...new Set(timeline.map((t) => t.eventType).filter((e): e is string => !!e))],
  };
}

export function isShareFile(x: unknown): x is ShareFile {
  return !!x && typeof x === 'object' && (x as ShareFile).format === SHARE_FORMAT && Array.isArray((x as ShareFile).people);
}

export type ImportAction = { kind: 'new' } | { kind: 'merge'; targetId: string } | { kind: 'skip' };

/** A first guess per shared person: merge into a strong name match, otherwise add. */
export function defaultActions(db: Database, file: ShareFile): Record<string, ImportAction> {
  const out: Record<string, ImportAction> = {};
  for (const p of file.people) {
    const hit = findDuplicates(db.people, p.firstName, p.lastName).find((d) => d.strong && d.person.kind === p.kind);
    out[p.id] = hit ? { kind: 'merge', targetId: hit.person.id } : { kind: 'new' };
  }
  return out;
}

const unionLV = (a: LabeledValue[], b: LabeledValue[]) => {
  const have = new Set(a.map((x) => `${x.label}|${x.value}`.toLowerCase()));
  return [...a, ...b.filter((x) => !have.has(`${x.label}|${x.value}`.toLowerCase())).map((x) => ({ ...x, id: uid() }))];
};

/** Fill in what the existing entry is missing; never overwrite what you already have. */
function mergePerson(mine: Person, theirs: Person): Person {
  const pick = <K extends keyof Person>(k: K) => (mine[k] ? mine[k] : theirs[k]);
  return {
    ...mine,
    title: pick('title'), suffix: pick('suffix'), middleName: pick('middleName'), lastName: pick('lastName'),
    formerName: pick('formerName'), nickname: pick('nickname'), photo: pick('photo'), birthday: pick('birthday'),
    placeMet: pick('placeMet'), species: pick('species'),
    phones: unionLV(mine.phones, theirs.phones), emails: unionLV(mine.emails, theirs.emails),
    addresses: unionLV(mine.addresses, theirs.addresses), favorites: unionLV(mine.favorites, theirs.favorites),
    customFields: unionLV(mine.customFields, theirs.customFields), links: unionLV(mine.links || [], theirs.links || []),
    previousNames: [...(mine.previousNames || []), ...(theirs.previousNames || []).filter((n) => !(mine.previousNames || []).some((m) => m.lastName === n.lastName && m.firstName === n.firstName)).map((n) => ({ ...n, id: uid() }))],
    notes: !theirs.notes || mine.notes.includes(theirs.notes) ? mine.notes : [mine.notes, theirs.notes].filter(Boolean).join('\n\n'),
    attachments: [...mine.attachments, ...theirs.attachments.filter((a) => !mine.attachments.some((m) => m.name === a.name && m.size === a.size))],
    updatedAt: nowStamp(),
  };
}

/** Add a share file's people to the database, as new entries or merged into existing ones. */
export function importShare(db: Database, file: ShareFile, actions: Record<string, ImportAction>): { db: Database; added: number; merged: number } {
  const t = nowStamp();
  const idMap = new Map<string, string>();
  const people = [...db.people];
  let added = 0, merged = 0;
  for (const p of file.people) {
    const a = actions[p.id] || { kind: 'new' };
    if (a.kind === 'skip') continue;
    if (a.kind === 'merge') {
      const i = people.findIndex((x) => x.id === a.targetId);
      if (i < 0) continue;
      people[i] = mergePerson(people[i], p);
      idMap.set(p.id, a.targetId);
      merged++;
    } else {
      const id = uid();
      // Someone else's contact: you may not have met them yourself.
      people.push({ ...p, id, met: false, listIds: [], links: p.links || [], createdAt: t, updatedAt: t,
        phones: p.phones.map((x) => ({ ...x, id: uid() })), emails: p.emails.map((x) => ({ ...x, id: uid() })),
        addresses: p.addresses.map((x) => ({ ...x, id: uid() })), favorites: p.favorites.map((x) => ({ ...x, id: uid() })),
        customFields: p.customFields.map((x) => ({ ...x, id: uid() })) });
      idMap.set(p.id, id);
      added++;
    }
  }

  // Tags and places match by name; new ones are created.
  const tags = [...db.tags];
  const tagMap = new Map<string, string>();
  for (const tg of file.tags) {
    let mine = tags.find((x) => x.name.toLowerCase() === tg.name.toLowerCase());
    if (!mine) { mine = { ...tg, id: uid() }; tags.push(mine); }
    tagMap.set(tg.id, mine.id);
  }
  const places = [...db.places];
  const placeMap = new Map<string, string>();
  for (const pl of file.places) {
    let mine = places.find((x) => x.name.toLowerCase() === pl.name.toLowerCase());
    if (!mine) { mine = { ...pl, id: uid() }; places.push(mine); }
    placeMap.set(pl.id, mine.id);
  }

  // Lanes: built-ins are the same everywhere; a custom lane matches one of the same name the
  // person already has, otherwise it's added to that contact only (not to all your contacts).
  let lanes = [...db.lanes];
  const laneFor = (laneId: string, personId: string): string | null => {
    const theirs = file.lanes.find((l) => l.id === laneId);
    if (!theirs || theirs.builtIn) return lanes.some((l) => l.id === laneId) ? laneId : null;
    const mine = lanes.find((l) => l.name.toLowerCase() === theirs.name.toLowerCase() && (!l.personId || l.personId === personId) && l.kind === theirs.kind);
    if (mine) return mine.id;
    const lane: Lane = { id: uid(), name: theirs.name, kind: theirs.kind, builtIn: false, personId };
    lanes = [...lanes, lane];
    return lane.id;
  };

  const timeline = [...db.timeline];
  const key = (x: TimelineItem) => [x.personId, x.laneId, x.start, x.end, x.tagId, x.placeId, x.eventType, x.text].join('|');
  const existing = new Set(timeline.map(key));
  for (const it of file.timeline) {
    const personId = idMap.get(it.personId);
    if (!personId) continue;
    const laneId = laneFor(it.laneId, personId);
    if (!laneId) continue;
    const next: TimelineItem = {
      ...it, id: uid(), personId, laneId,
      tagId: it.tagId ? tagMap.get(it.tagId) : undefined,
      placeId: it.placeId ? placeMap.get(it.placeId) : undefined,
      withId: it.withId ? idMap.get(it.withId) : undefined,
    };
    if (existing.has(key(next))) continue;
    existing.add(key(next));
    timeline.push(next);
  }

  const relationships = [...db.relationships];
  const linked = new Set(relationships.map((r) => [r.fromId, r.toId].sort().join('|')));
  const pairMap = new Map<string, string>();
  for (const r of file.relationships) {
    const from = idMap.get(r.fromId), to = idMap.get(r.toId);
    if (!from || !to || from === to) continue;
    const k = [from, to].sort().join('|');
    const pairId = pairMap.get(r.pairId) || uid();
    if (!pairMap.has(r.pairId)) {
      if (linked.has(k)) continue; // they're already linked here
      pairMap.set(r.pairId, pairId);
    }
    relationships.push({ ...r, id: uid(), fromId: from, toId: to, pairId, createdAt: t });
  }

  const typeNames = new Set(db.relationshipTypes.map((x) => x.name.toLowerCase()));
  const relationshipTypes = [...db.relationshipTypes, ...file.relationshipTypes.filter((x) => !typeNames.has(x.name.toLowerCase()))];
  const eventTypes = [...db.eventTypes, ...file.eventTypes.filter((e) => !db.eventTypes.some((x) => x.toLowerCase() === e.toLowerCase()))];
  return { db: { ...db, people, tags, places, lanes, timeline, relationships, relationshipTypes, eventTypes }, added, merged };
}
