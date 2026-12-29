import type { Database, Lane, Person, RelationshipType, TimelineItem } from './types';
import { kinGeneration, kinInverse, kinWord, neutralWord, parseKin, withLinkedPets } from './kinship';
import { nowStamp, tidyDetails, uid } from './util';
import { fillK12Cohorts, withoutStrayCohorts, guessPlaceType, placeKind, setPlaceTypeKinds, splitCity } from './places';

export const DEFAULT_EVENT_TYPES = [
  'First met',
  'Last contacted',
  'Engagement',
  'Wedding',
  'Marriage',
  'Child’s birth',
  'Adoption',
  'Graduation',
  'Divorce',
  'Moved',
  'New job',
  'Retirement',
  'Passed away',
];

// name / inverse / family / generation (of the linked person relative to this one)
export const DEFAULT_RELATIONSHIP_TYPES: RelationshipType[] = [
  { name: 'Spouse', inverse: 'Spouse', family: true, generation: 0 },
  { name: 'Husband', inverse: 'Wife', family: true, generation: 0 },
  { name: 'Wife', inverse: 'Husband', family: true, generation: 0 },
  { name: 'Fiancé(e)', inverse: 'Fiancé(e)', family: true, generation: 0 },
  { name: 'Partner', inverse: 'Partner', family: true, generation: 0 },
  { name: 'Ex-spouse', inverse: 'Ex-spouse', family: true, generation: 0 },
  { name: 'Parent', inverse: 'Child', family: true, generation: -1 },
  { name: 'Mother', inverse: 'Child', family: true, generation: -1 },
  { name: 'Father', inverse: 'Child', family: true, generation: -1 },
  { name: 'Child', inverse: 'Parent', family: true, generation: 1 },
  { name: 'Daughter', inverse: 'Parent', family: true, generation: 1 },
  { name: 'Son', inverse: 'Parent', family: true, generation: 1 },
  { name: 'Sibling', inverse: 'Sibling', family: true, generation: 0 },
  { name: 'Sister', inverse: 'Sibling', family: true, generation: 0 },
  { name: 'Brother', inverse: 'Sibling', family: true, generation: 0 },
  { name: 'Grandparent', inverse: 'Grandchild', family: true, generation: -2 },
  { name: 'Grandmother', inverse: 'Grandchild', family: true, generation: -2 },
  { name: 'Grandfather', inverse: 'Grandchild', family: true, generation: -2 },
  { name: 'Grandchild', inverse: 'Grandparent', family: true, generation: 2 },
  { name: 'Grandson', inverse: 'Grandparent', family: true, generation: 2 },
  { name: 'Granddaughter', inverse: 'Grandparent', family: true, generation: 2 },
  { name: 'Great-grandparent', inverse: 'Great-grandchild', family: true, generation: -3 },
  { name: 'Great-grandchild', inverse: 'Great-grandparent', family: true, generation: 3 },
  { name: 'Aunt/Uncle', inverse: 'Niece/Nephew', family: true, generation: -1 },
  { name: 'Aunt', inverse: 'Niece/Nephew', family: true, generation: -1 },
  { name: 'Uncle', inverse: 'Niece/Nephew', family: true, generation: -1 },
  { name: 'Niece/Nephew', inverse: 'Aunt/Uncle', family: true, generation: 1 },
  { name: 'Niece', inverse: 'Aunt/Uncle', family: true, generation: 1 },
  { name: 'Nephew', inverse: 'Aunt/Uncle', family: true, generation: 1 },
  { name: 'Cousin', inverse: 'Cousin', family: true, generation: 0 },
  { name: 'In-law', inverse: 'In-law', family: true, generation: 0 },
  { name: 'Relative', inverse: 'Relative', family: true, generation: 0 },
  { name: 'Parent-in-law', inverse: 'Child-in-law', family: true, generation: -1 },
  { name: 'Mother-in-law', inverse: 'Child-in-law', family: true, generation: -1 },
  { name: 'Father-in-law', inverse: 'Child-in-law', family: true, generation: -1 },
  { name: 'Child-in-law', inverse: 'Parent-in-law', family: true, generation: 1 },
  { name: 'Daughter-in-law', inverse: 'Parent-in-law', family: true, generation: 1 },
  { name: 'Son-in-law', inverse: 'Parent-in-law', family: true, generation: 1 },
  { name: 'Sibling-in-law', inverse: 'Sibling-in-law', family: true, generation: 0 },
  { name: 'Sister-in-law', inverse: 'Sibling-in-law', family: true, generation: 0 },
  { name: 'Brother-in-law', inverse: 'Sibling-in-law', family: true, generation: 0 },
  { name: 'Step-parent', inverse: 'Step-child', family: true, generation: -1 },
  { name: 'Step-child', inverse: 'Step-parent', family: true, generation: 1 },
  { name: 'Stepmother', inverse: 'Step-child', family: true, generation: -1 },
  { name: 'Stepfather', inverse: 'Step-child', family: true, generation: -1 },
  { name: 'Pet', inverse: 'Owner', family: true, generation: 0 },
  { name: 'Owner', inverse: 'Pet', family: true, generation: 0 },
  { name: 'Friend', inverse: 'Friend', family: false, generation: 0 },
  { name: 'Neighbor', inverse: 'Neighbor', family: false, generation: 0 },
  { name: 'Coworker', inverse: 'Coworker', family: false, generation: 0 },
  { name: 'Boss', inverse: 'Employee', family: false, generation: 0 },
  { name: 'Employee', inverse: 'Boss', family: false, generation: 0 },
  { name: 'Classmate', inverse: 'Classmate', family: false, generation: 0 },
  { name: 'Teammate', inverse: 'Teammate', family: false, generation: 0 },
  { name: 'Mentor', inverse: 'Mentee', family: true, chosen: true, generation: -1 },
  { name: 'Mentee', inverse: 'Mentor', family: true, chosen: true, generation: 1 },
  { name: 'Godparent', inverse: 'Godchild', family: true, chosen: true, generation: -1 },
  { name: 'Godmother', inverse: 'Godchild', family: true, chosen: true, generation: -1 },
  { name: 'Godfather', inverse: 'Godchild', family: true, chosen: true, generation: -1 },
  { name: 'Godchild', inverse: 'Godparent', family: true, chosen: true, generation: 1 },
  { name: 'Goddaughter', inverse: 'Godparent', family: true, chosen: true, generation: 1 },
  { name: 'Godson', inverse: 'Godparent', family: true, chosen: true, generation: 1 },
  { name: 'Chosen family', inverse: 'Chosen family', family: true, chosen: true, generation: 0 },
  { name: 'Roommate', inverse: 'Roommate', family: false, generation: 0 },
  { name: 'Best friend', inverse: 'Best friend', family: false, generation: 0 },
];

export const DEFAULT_FAVORITE_TYPES = [
  'Food', 'Restaurant', 'Dessert', 'Candy / snack', 'Drink', 'Coffee order', 'Color', 'Flower', 'Music', 'Band / artist', 'Song',
  'Book', 'Author', 'Movie', 'TV show', 'Podcast', 'Game', 'Activity', 'Hobby', 'Sport', 'Sports team', 'Place', 'Vacation spot',
  'Holiday', 'Season', 'Animal', 'Store', 'Scent', 'Quote',
];

/** Built-in lanes; tag categories go between Relationships and the general Tags lane. */
export const DEFAULT_LANES: Lane[] = [
  { id: 'lane-events', name: 'Life events', kind: 'events', builtIn: true },
  { id: 'lane-locations', name: 'Locations', kind: 'locations', builtIn: true },
  // v3.15: time at a school, workplace or group gets its own lane (shown once someone has one)
  { id: 'lane-education', name: 'Education', kind: 'locations', builtIn: true },
  { id: 'lane-employment', name: 'Employment', kind: 'locations', builtIn: true },
  { id: 'lane-groups', name: 'Groups', kind: 'locations', builtIn: true },
  { id: 'lane-people', name: 'Relationships', kind: 'people', builtIn: true },
  { id: 'lane-tags', name: 'Tags', kind: 'tags', builtIn: true },
];

export const TAG_COLORS = [
  '#3b82c4', '#d9822b', '#3a9d5d', '#c2414b', '#8a63d2',
  '#b8860b', '#2a9d9d', '#c65aa8', '#6b7a8f', '#7a9a3a',
];

export const FLAGGED_LIST_ID = 'list-flagged';

/** Kinds of places and groups to start with; more can be added in Tags & types. */
export const DEFAULT_PLACE_TYPES = ['City', 'School', 'College', 'Workplace', 'Church', 'Club', 'Team', 'Group', 'Neighborhood', 'Other'];

export function emptyDatabase(): Database {
  return {
    version: 6,
    selfId: '',
    people: [],
    relationships: [],
    tags: [],
    places: [],
    lists: [{ id: FLAGGED_LIST_ID, name: 'Flagged' }],
    lanes: DEFAULT_LANES.map((l) => ({ ...l })),
    eventTypes: [...DEFAULT_EVENT_TYPES],
    favoriteTypes: [...DEFAULT_FAVORITE_TYPES],
    relationshipTypes: DEFAULT_RELATIONSHIP_TYPES.map((r) => ({ ...r })),
    placeTypes: [...DEFAULT_PLACE_TYPES],
    timeline: [],
    deleted: {},
    savedAt: nowStamp(),
  };
}

export function newPerson(patch: Partial<Person> = {}): Person {
  const t = nowStamp();
  return {
    id: uid(),
    kind: 'person',
    species: '',
    title: '',
    suffix: '',
    met: true,
    firstName: '',
    middleName: '',
    lastName: '',
    formerName: '',
    previousNames: [],
    nickname: '',
    photo: '',
    phones: [],
    emails: [],
    addresses: [],
    birthday: '',
    placeMet: '',
    favorites: [],
    links: [],
    customFields: [],
    attachments: [],
    notes: '',
    listIds: [],
    createdAt: t,
    updatedAt: t,
    ...patch,
  };
}

/** Fill in anything an older or hand-edited file is missing. */
export function normalize(db: Partial<Database>): Database {
  setPlaceTypeKinds(db.placeTypeKinds);
  const base = emptyDatabase();
  const out: Database = { ...base, ...db } as Database;
  out.people = (db.people || []).map((p) => newPerson({ ...p }));
  // The trash keeps deleted people `trashDays` days (30 by default); older entries go for good.
  const keep = (db.trashDays || 30) * 86400000;
  out.trash = (db.trash || []).filter((e) => Date.now() - new Date(e.deletedAt).getTime() < keep);
  // Recent batches of added people: 60 days, at most 20.
  out.batches = (db.batches || []).filter((b) => Date.now() - new Date(b.at).getTime() < 60 * 86400000).slice(0, 20);
  // Keep-in-touch reminders set before v2 counted from when the entry was added; count from the last edit instead.
  out.people = out.people.map((p) => (p.keepInTouch && !p.keepInTouchSince ? { ...p, keepInTouchSince: p.updatedAt.slice(0, 10) } : p));
  // One phone format, and no phone / email / address / link listed twice (merges used to leave repeats).
  out.people = out.people.map(tidyDetails);
  for (const k of ['relationships', 'tags', 'places', 'timeline'] as const) {
    (out as any)[k] = (db as any)[k] || [];
  }
  if (!db.lists?.length) out.lists = base.lists;
  if (!db.lanes?.length) out.lanes = base.lanes;
  for (const l of DEFAULT_LANES) {
    if (out.lanes.some((x) => x.id === l.id)) continue;
    // New built-in lanes go after the other built-ins, older ones at the top.
    if (l.id === 'lane-people') out.lanes.splice(out.lanes.filter((x) => x.builtIn).length, 0, { ...l });
    else if (['lane-education', 'lane-employment', 'lane-groups'].includes(l.id)) {
      // after Locations (and each other), in this order
      const prev = DEFAULT_LANES[DEFAULT_LANES.findIndex((d) => d.id === l.id) - 1].id;
      const at = out.lanes.findIndex((x) => x.id === prev);
      out.lanes.splice(at < 0 ? out.lanes.filter((x) => x.builtIn).length : at + 1, 0, { ...l });
    } else out.lanes.unshift({ ...l });
  }
  // Lists were folded into tags (round 4): only the built-in "Flagged" list remains.
  const extraLists = out.lists.filter((l) => l.id !== FLAGGED_LIST_ID);
  if (extraLists.length) {
    for (const l of extraLists) {
      let tag = out.tags.find((t) => t.name.toLowerCase() === l.name.toLowerCase());
      if (!tag) { tag = { id: l.id, name: l.name, color: TAG_COLORS[out.tags.length % TAG_COLORS.length] }; out.tags = [...out.tags, tag]; }
      for (const p of out.people) {
        if (p.listIds.includes(l.id) && !out.timeline.some((t) => t.personId === p.id && t.tagId === tag!.id)) {
          out.timeline = [...out.timeline, { id: `${l.id}-${p.id}`, personId: p.id, laneId: 'lane-tags', start: '', end: '', tagId: tag.id, note: '' }];
        }
      }
    }
    out.people = out.people.map((p) => ({ ...p, listIds: p.listIds.filter((x) => x === FLAGGED_LIST_ID) }));
  }
  out.lists = [{ id: FLAGGED_LIST_ID, name: 'Flagged' }];
  if (!db.eventTypes) out.eventTypes = base.eventTypes;
  if (!db.favoriteTypes) out.favoriteTypes = base.favoriteTypes;
  if (!db.relationshipTypes) out.relationshipTypes = base.relationshipTypes;
  if (!db.placeTypes?.length) out.placeTypes = [...DEFAULT_PLACE_TYPES];
  // A place type in use (typed on another device, or since removed from the list) stays offered.
  for (const t of new Set(out.places.map((p) => p.type).filter((t): t is string => !!t))) {
    if (!out.placeTypes!.some((x) => x.toLowerCase() === t.toLowerCase())) out.placeTypes = [...out.placeTypes!, t];
  }
  // A city's state and country, read from its name ("East Bethel, MN" → MN, USA), unless set.
  out.places = out.places.map((p) => {
    if (p.region || p.country || placeKind(p.type) !== 'area') return p;
    const { region, country } = splitCity(p.name);
    return region || country ? { ...p, ...(region ? { region } : {}), ...(country ? { country } : {}) } : p;
  });
  out.deleted = db.deleted || {};
  out.selfId = db.selfId && out.people.some((p) => p.id === db.selfId) ? db.selfId : '';
  out.relationships = out.relationships.map((r) => (r.pairId ? r : { ...r, pairId: r.id }));
  // Life events are always single days; a tag with dates is always drawn (no "hidden").
  out.timeline = out.timeline.map((t) => {
    let x = t.laneId === 'lane-events' && t.end ? { ...t, end: '' } : t;
    if (x.hidden !== undefined) { x = { ...x }; delete x.hidden; }
    return x;
  });
  out.lanes = out.lanes.filter((l) => !l.personId || out.people.some((p) => p.id === l.personId));
  // A tag whose category was deleted (e.g. on another device) goes back to "Tags".
  out.tags = out.tags.map((t) => (t.categoryId && !out.lanes.some((l) => l.id === t.categoryId) ? (({ categoryId: _c, ...rest }) => rest)(t) : t));
  // A lane can't be removed from one contact if it's one of the core lanes.
  out.lanes = out.lanes.map((l) => (l.hiddenFor && (l.kind === 'events' || l.kind === 'tags') ? { ...l, hiddenFor: undefined } : l));
  // v3.15: the lane is geography only again — "Locations" (it was "Places" from v3.11)
  out.lanes = out.lanes.map((l) => (l.id === 'lane-locations' && /^(places?|locations?)$/i.test(l.name) ? { ...l, name: 'Locations' } : l));
  if ((db.version || 1) < 2) {
    // v2: new default relationship types; known family words become family links.
    const names = new Set(out.relationshipTypes.map((t) => t.name.toLowerCase()));
    const defaults = new Map(DEFAULT_RELATIONSHIP_TYPES.map((t) => [t.name.toLowerCase(), t]));
    out.relationshipTypes = out.relationshipTypes.map((t) => {
      const d = defaults.get(t.name.toLowerCase());
      return d && !t.family ? { ...t, family: true, generation: d.generation, inverse: t.inverse || d.inverse } : t;
    });
    for (const d of DEFAULT_RELATIONSHIP_TYPES) if (!names.has(d.name.toLowerCase())) out.relationshipTypes.push({ ...d });
  }
  if ((db.version || 1) < 3) {
    // v3: only kinship words are family links (a "family?" box used to start ticked, so
    // words like Roommate or Best friend became family); kin words get their generation
    // (a typed "Grandson" used to sit in your own generation); new default words; "Marriage".
    const defaults = new Map(DEFAULT_RELATIONSHIP_TYPES.map((t) => [t.name.toLowerCase(), t]));
    out.relationshipTypes = out.relationshipTypes.map((t) => {
      const d = defaults.get(t.name.toLowerCase());
      if (d && !d.family) return { ...t, family: false };
      if (d) return t.family && !t.generation && d.generation ? { ...t, generation: d.generation } : t;
      const k = parseKin(t.name);
      if (!k) return t.family ? { ...t, family: false } : t;
      return { ...t, family: true, generation: t.generation || kinGeneration(k.kin), inverse: t.inverse || kinWord(kinInverse(k.kin), undefined) };
    });
    const names = new Set(out.relationshipTypes.map((t) => t.name.toLowerCase()));
    for (const d of DEFAULT_RELATIONSHIP_TYPES) if (!names.has(d.name.toLowerCase())) out.relationshipTypes.push({ ...d });
    if (!out.eventTypes.some((e) => e.toLowerCase() === 'marriage')) {
      const i = out.eventTypes.indexOf('Wedding');
      out.eventTypes = [...out.eventTypes];
      out.eventTypes.splice(i < 0 ? out.eventTypes.length : i + 1, 0, 'Marriage');
    }
  }
  {
    // v3.15: "Place met" is gone. Where someone was met becomes a circle they're in (undated, noted
    // "Where you met"), and the old field is cleared — on every load, so a record synced in from an
    // older device is moved over too.
    const byName = new Map(out.places.map((p) => [p.name.trim().toLowerCase(), p]));
    const added: TimelineItem[] = [];
    out.people = out.people.map((p) => {
      const n = (p.placeMet || '').trim();
      if (!n) return p.placeMet === '' ? p : { ...p, placeMet: '' };
      let place = byName.get(n.toLowerCase());
      if (!place) {
        const type = guessPlaceType(n, out.placeTypes || []);
        place = { id: uid(), name: n, ...(type ? { type } : {}) };
        byName.set(n.toLowerCase(), place);
        out.places = [...out.places, place];
      }
      const pid = place.id;
      if (!out.timeline.some((t) => t.personId === p.id && t.placeId === pid) && !added.some((t) => t.personId === p.id && t.placeId === pid)) {
        added.push({ id: uid(), personId: p.id, laneId: 'lane-locations', placeId: pid, start: '', end: '', note: 'Where you met' });
      }
      return { ...p, placeMet: '' };
    });
    if (added.length) out.timeline = [...out.timeline, ...added];
  }
  // v5: the single "maiden / former name" becomes the first previous name.
  out.people = out.people.map((p) => {
    if (!p.formerName.trim()) return p;
    const parts = p.formerName.trim().split(/\s+/);
    const last = parts.pop() || '';
    const first = parts.join(' ');
    return { ...p, formerName: '', previousNames: [...p.previousNames, { id: `pn-${p.id}`, kind: 'birth', firstName: first === p.firstName ? '' : first, lastName: last }] };
  });
  if ((db.version || 1) < 6) {
    // v6: custom lanes become tag categories. Each entry's text becomes a tag in that
    // category (with the same dates), and the core lanes go first, general Tags last.
    let tags = [...out.tags];
    let timeline = out.timeline;
    for (const l of out.lanes.filter((x) => x.kind === 'custom')) {
      timeline = timeline.map((t) => {
        if (t.laneId !== l.id) return t;
        const name = (t.text || '').trim() || l.name;
        let tag = tags.find((x) => x.name.trim().toLowerCase() === name.toLowerCase());
        if (!tag) { tag = { id: `tag-${t.id}`, name, color: TAG_COLORS[tags.length % TAG_COLORS.length], categoryId: l.id }; tags.push(tag); }
        else if (!tag.categoryId) { const c = { ...tag, categoryId: l.id }; tags = tags.map((x) => (x.id === c.id ? c : x)); tag = c; }
        return { ...t, laneId: 'lane-tags', tagId: tag.id, text: undefined };
      });
    }
    out.tags = tags;
    out.timeline = timeline;
    const cats = out.lanes.filter((x) => !x.builtIn).map((x): Lane => ({ id: x.id, name: x.name, kind: 'tags', builtIn: false }));
    const core = (id: string) => out.lanes.find((x) => x.id === id) || DEFAULT_LANES.find((x) => x.id === id)!;
    out.lanes = [core('lane-events'), core('lane-locations'), core('lane-education'), core('lane-employment'), core('lane-groups'), core('lane-people'), ...cats, core('lane-tags')];
  }
  if ((db.version || 1) < 6) {
    // v6: godparents, mentors and "chosen family" join the family view without a line.
    const defaults = new Map(DEFAULT_RELATIONSHIP_TYPES.map((t) => [t.name.toLowerCase(), t]));
    out.relationshipTypes = out.relationshipTypes.map((t) => {
      const d = defaults.get(t.name.toLowerCase());
      if (d?.chosen) return { ...t, family: true, chosen: true, generation: t.generation || d.generation };
      const k = parseKin(t.name)?.kin;
      return k === 'godparent' || k === 'godchild' ? { ...t, family: true, chosen: true } : t;
    });
    const names = new Set(out.relationshipTypes.map((t) => t.name.toLowerCase()));
    for (const d of DEFAULT_RELATIONSHIP_TYPES) if (d.chosen && !names.has(d.name.toLowerCase())) out.relationshipTypes.push({ ...d });
  }
  // v3.16: a type's other word has no gender ("Mom ↔ Son" was saved from the first link made).
  out.relationshipTypes = out.relationshipTypes.map((t) => (t.inverse && neutralWord(t.inverse) !== t.inverse ? { ...t, inverse: neutralWord(t.inverse) } : t));
  out.timeline = dedupeStints(out.timeline);
  out.dismissedSuggestions = db.dismissedSuggestions || [];
  out.unsureSuggestions = db.unsureSuggestions || [];
  out.version = 6;
  // Someone linked as a pet but still marked as a person (added before the link): a pet.
  return withoutStrayCohorts(fillK12Cohorts(withLinkedPets(dedupeNamed(out))));
}

/**
 * One location / tag per name. Two devices (or an old file being upgraded) can each create
 * "Duluth"; the copies are folded into the first and every entry pointing at them is moved.
 */
export function dedupeNamed(db: Database): Database {
  return dropOrphans(foldNamed(db));
}

/**
 * Timeline entries whose tag, location or person no longer exists (e.g. deleted on another
 * device while this one still had them) would linger as "(deleted …)" — drop them.
 */
function dropOrphans(db: Database): Database {
  const tags = new Set(db.tags.map((t) => t.id)), places = new Set(db.places.map((p) => p.id)), people = new Set(db.people.map((p) => p.id));
  const bad = db.timeline.filter((t) => (t.tagId && !tags.has(t.tagId)) || (t.placeId && !places.has(t.placeId)) || !people.has(t.personId));
  if (!bad.length) return db;
  const gone = new Set(bad.map((t) => t.id));
  const deleted = { ...db.deleted };
  gone.forEach((id) => { deleted[id] = deleted[id] || db.savedAt || new Date().toISOString(); });
  return { ...db, timeline: db.timeline.filter((t) => !gone.has(t.id)), deleted };
}

function foldNamed(db: Database): Database {
  const fold = <T extends { id: string; name: string }>(xs: T[]) => {
    const byName = new Map<string, T>();
    const remap = new Map<string, string>();
    for (const x of xs) {
      const k = x.name.trim().toLowerCase();
      const first = byName.get(k);
      if (first) remap.set(x.id, first.id); else byName.set(k, x);
    }
    return { list: [...byName.values()], remap };
  };
  const places = fold(db.places);
  const tags = fold(db.tags);
  if (!places.remap.size && !tags.remap.size) return db;
  const deleted = { ...db.deleted };
  [...places.remap.keys(), ...tags.remap.keys()].forEach((id) => { deleted[id] = db.savedAt || new Date().toISOString(); });
  return {
    ...db,
    places: places.list,
    tags: tags.list,
    timeline: db.timeline.map((t) => {
      const placeId = t.placeId && places.remap.get(t.placeId);
      const tagId = t.tagId && tags.remap.get(t.tagId);
      return placeId || tagId ? { ...t, ...(placeId ? { placeId } : {}), ...(tagId ? { tagId } : {}) } : t;
    }),
    deleted,
  };
}

/**
 * Someone listed at a circle twice for the same time (v3.16): an undated entry when they also have
 * a dated one there (its role / note move over if the dated one has none), or two entries with the
 * same dates and role. One is kept.
 */
const sameRole = (a?: string, b?: string) => (a || '').trim().toLowerCase() === (b || '').trim().toLowerCase();
export function dedupeStints(timeline: TimelineItem[]): TimelineItem[] {
  const by = new Map<string, TimelineItem[]>();
  for (const t of timeline) if (t.placeId) by.set(`${t.personId}|${t.placeId}`, [...(by.get(`${t.personId}|${t.placeId}`) || []), t]);
  const drop = new Set<string>();
  const patch = new Map<string, Partial<TimelineItem>>();
  for (const list of by.values()) {
    if (list.length < 2) continue;
    const dated = list.filter((t) => t.start);
    const undated = list.filter((t) => !t.start);
    if (dated.length) {
      for (const u of undated) {
        // A role of its own ("Staff", beside a dated "Student") is a second role, not a leftover (v3.23).
        const d = u.role?.trim() ? dated.find((x) => sameRole(x.role, u.role)) : dated[0];
        if (!d) continue;
        drop.add(u.id);
        const p = { ...(patch.get(d.id) || {}) };
        if (u.note && !d.note && !p.note) p.note = u.note;
        if (u.cohort && !d.cohort && !p.cohort) p.cohort = u.cohort;
        patch.set(d.id, p);
      }
    }
    undated.forEach((u, i) => { if (undated.slice(0, i).some((x) => sameRole(x.role, u.role))) drop.add(u.id); });
    const seen = new Map<string, TimelineItem>();
    for (const d of dated) {
      const k = [d.start, d.end, (d.role || '').toLowerCase(), d.cohort || ''].join('|');
      if (seen.has(k)) drop.add(d.id); else seen.set(k, d);
    }
    // The same dates, one with a role and one without: the one without was a leftover.
    for (const d of dated) {
      if (drop.has(d.id) || d.role) continue;
      if (dated.some((x) => x !== d && !drop.has(x.id) && x.role && x.start === d.start && x.end === d.end)) drop.add(d.id);
    }
  }
  if (!drop.size && !patch.size) return timeline;
  return timeline.filter((t) => !drop.has(t.id)).map((t) => (patch.has(t.id) ? { ...t, ...patch.get(t.id) } : t));
}
