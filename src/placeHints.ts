import { divorcedPair, kinLinks } from './kinship';
import { isAreaPlace, placeKind, stintRange } from './places';
import type { Database, Person, Place, TimelineItem } from './types';
import { displayName } from './util';

/**
 * Smarter places: questions worked out from what's there.
 * - Someone lives in a neighborhood but their spouse or children aren't listed there.
 * - A neighborhood, church, school… with no city; a city with no state or country.
 * - People with nothing linking them to anyone or anything (a bare contact).
 * Each has a key: answering "no" puts it in dismissedTidy so it isn't asked again.
 */

export interface HomeHint {
  /** one per place and person who has the stint */
  key: string;
  place: Place;
  from: Person;
  item: TimelineItem;
  /** family members who may live there too, each with its own dismiss key and what they are to `from` */
  add: { person: Person; word: string; key: string }[];
}

const yearOf = (d?: string) => (d && /^\d{4}/.test(d) ? Number(d.slice(0, 4)) : null);

export function householdHints(db: Database, onlyIds?: string[]): HomeHint[] {
  const dismissed = new Set(db.dismissedTidy || []);
  const byId = new Map(db.people.map((p) => [p.id, p]));
  const placeById = new Map(db.places.map((p) => [p.id, p]));
  const at = new Map<string, Set<string>>(); // placeId → people with a stint there
  for (const t of db.timeline) if (t.placeId) { const s = at.get(t.placeId) || new Set(); s.add(t.personId); at.set(t.placeId, s); }
  const asked = new Set<string>();
  const out: HomeHint[] = [];
  const thisYear = new Date().getFullYear();
  for (const it of db.timeline) {
    const place = it.placeId ? placeById.get(it.placeId) : undefined;
    if (!place || placeKind(place.type) !== 'neighborhood') continue;
    const from = byId.get(it.personId);
    if (!from || from.kind === 'pet') continue;
    const there = at.get(place.id)!;
    const [y0, y1] = (() => { const r = stintRange(it); return r ? [new Date(r[0] * 86400000).getUTCFullYear(), new Date(r[1] * 86400000).getUTCFullYear()] : [null, null]; })();
    const add: HomeHint['add'] = [];
    for (const l of kinLinks(db, from.id)) {
      const m = byId.get(l.otherId);
      if (!m || m.kind === 'pet' || there.has(m.id)) continue;
      if (onlyIds && !onlyIds.includes(from.id) && !onlyIds.includes(m.id) && !onlyIds.includes(place.id)) continue;
      let ok = false;
      if (l.kin === 'spouse' || l.kin === 'partner') ok = !divorcedPair(db, from.id, m.id);
      else if (l.kin === 'child' || l.kin === 'stepchild') {
        // A child who lived at home then: born by the time they left, and not grown up (25+) when they came.
        const born = yearOf(m.birthday);
        ok = born === null || ((y1 === null || born <= y1) && (y0 === null ? thisYear - born < 25 : y0 - born < 25));
      }
      if (!ok) continue;
      const key = `home:${place.id}:${m.id}`;
      if (dismissed.has(key) || asked.has(key)) continue;
      asked.add(key);
      add.push({ person: m, key, word: l.kin === 'child' || l.kin === 'stepchild' ? 'child' : 'partner' });
    }
    if (add.length) out.push({ key: `home:${place.id}:${it.id}`, place, from, item: it, add });
  }
  return out;
}

export interface WhereHint { key: string; place: Place; ask: 'city' | 'region'; people: number }

/** Kinds of group that are somewhere (a church has a town; a book club or a cause may not). */
const PHYSICAL_GROUP = /church|parish|chapel|temple|mosque|synagog|congregation|gym|library|hospital|clinic|camp|lodge/i;

/** Is a place in a city/town (itself, or through the places it's part of)? */
function inArea(db: Database, p: Place): boolean {
  const seen = new Set<string>();
  for (let q: Place | undefined = p; q && !seen.has(q.id); q = db.places.find((x) => x.id === q!.parentId)) {
    seen.add(q.id);
    if (q !== p && isAreaPlace(q)) return true;
    if (q.address?.trim()) return true;
  }
  return false;
}

export function whereHints(db: Database): WhereHint[] {
  const dismissed = new Set(db.dismissedTidy || []);
  const count = new Map<string, Set<string>>();
  for (const t of db.timeline) if (t.placeId) { const s = count.get(t.placeId) || new Set(); s.add(t.personId); count.set(t.placeId, s); }
  const out: WhereHint[] = [];
  for (const p of db.places) {
    const people = count.get(p.id)?.size || 0;
    if (!people) continue;
    const kind = placeKind(p.type);
    if (kind === 'area') {
      if (!/city|town|village|county|suburb/i.test(p.type || '') || p.region || p.country || p.parentId) continue;
      const key = `region:${p.id}`;
      if (!dismissed.has(key)) out.push({ key, place: p, ask: 'region', people });
      continue;
    }
    if (!p.type || (kind === 'group' && !PHYSICAL_GROUP.test(`${p.type} ${p.name}`))) continue;
    if (inArea(db, p)) continue;
    const key = `where:${p.id}`;
    if (!dismissed.has(key)) out.push({ key, place: p, ask: 'city', people });
  }
  return out.sort((a, b) => b.people - a.people || a.place.name.localeCompare(b.place.name));
}

/** Cities and towns already there, to pick from ("Duluth, MN"). */
export function areaPlaces(db: Database): Place[] {
  return db.places.filter(isAreaPlace).sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * People with nothing tying them in: no link to anyone, no place, group or tag on their timeline.
 * You aren't counted, and neither is anyone set aside with "Fine as is".
 */
/** Everyone linked to someone, or in a circle or tag (or named in someone's life event). */
export function connectedIds(db: Database): Set<string> {
  const tied = new Set<string>();
  for (const r of db.relationships) { tied.add(r.fromId); tied.add(r.toId); }
  for (const t of db.timeline) if (t.placeId || t.tagId || t.withId) { tied.add(t.personId); if (t.withId) tied.add(t.withId); }
  return tied;
}

export function unlinkedPeople(db: Database): Person[] {
  const dismissed = new Set(db.dismissedTidy || []);
  const tied = connectedIds(db);
  return db.people
    .filter((p) => p.id !== db.selfId && !tied.has(p.id) && !dismissed.has(`float:${p.id}`))
    .sort((a, b) => displayName(a).localeCompare(displayName(b)));
}
