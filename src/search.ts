import type { Database, Person, TimelineItem } from './types';
import { dayNum, overlaps, passedAway, previousNamesText } from './util';
import { genderOf, inferKinWord, parseKin, type Kin } from './kinship';
import { yourFamily } from './components/FamilyView';
import { connectionSearchText, matchesConnection, parseConnectionQuery, stintsText } from './places';

/** Everyday words for each family tie, so "mom", "grandma" or "auntie" find the right people. */
const FAMILY_WORDS: Partial<Record<Kin, [string, string, string]>> = {
  parent: ['parent parents', 'mom mum mama mommy mother', 'dad daddy papa father'],
  grandparent: ['grandparent grandparents', 'grandma granny nana grandmother', 'grandpa granddad gramps grandfather'],
  greatgrandparent: ['great-grandparent great grandparent', 'great-grandma great grandma great-grandmother', 'great-grandpa great grandpa great-grandfather'],
  sibling: ['sibling siblings', 'sister sis', 'brother bro'],
  child: ['child children kid kids', 'daughter', 'son'],
  grandchild: ['grandchild grandkid grandkids', 'granddaughter', 'grandson'],
  spouse: ['spouse', 'wife', 'husband'],
  partner: ['partner', 'partner', 'partner'],
  auntuncle: ['', 'aunt auntie', 'uncle'],
  niecenephew: ['', 'niece', 'nephew'],
  cousin: ['cousin cousins', 'cousin', 'cousin'],
  parentinlaw: ['in-law in law inlaws', 'mother-in-law', 'father-in-law'],
  childinlaw: ['in-law in law inlaws', 'daughter-in-law', 'son-in-law'],
  siblinginlaw: ['in-law in law inlaws', 'sister-in-law', 'brother-in-law'],
  stepparent: ['step-parent stepparent', 'stepmom stepmother', 'stepdad stepfather'],
  stepchild: ['stepchild', 'stepdaughter', 'stepson'],
  stepsibling: ['stepsibling', 'stepsister', 'stepbrother'],
};
const familyCache = new WeakMap<Database, Map<string, string>>();
/** "family aunt auntie …" for everyone in your family, by what they are to you. */
function familyText(db: Database, personId: string): string {
  let m = familyCache.get(db);
  if (!m) {
    m = new Map();
    const fam = db.selfId ? yourFamily(db) : new Map<string, string>();
    for (const [id, direct] of fam) {
      const word = direct || inferKinWord(db, db.selfId!, id) || '';
      const k = parseKin(word);
      const g = genderOf(db, id);
      const w = k && FAMILY_WORDS[k.kin];
      const extra = w ? [w[0], g === 'f' ? w[1] : g === 'm' ? w[2] : `${w[1]} ${w[2]}`].join(' ') : '';
      m.set(id, `family relative relatives ${word} ${extra}`);
    }
    familyCache.set(db, m);
  }
  return m.get(personId) || '';
}

export interface Query {
  text: string;
  tagIds: string[];
  placeIds: string[];
  eventTypes: string[];
  /** only flagged people */
  flagged: boolean;
  relTypes: string[];
  /** YYYY, YYYY-MM or YYYY-MM-DD; empty = open-ended */
  from: string;
  to: string;
  /** what the date range applies to */
  dateField: 'timeline' | 'created' | 'edited' | 'birthday';
  birthdayMonth: number; // 0 = any, 1-12
  hasPhoto: 'any' | 'yes' | 'no';
  met: 'any' | 'yes' | 'no';
  kind: 'any' | 'person' | 'pet';
  /** living, or remembered (passed away) */
  living: 'any' | 'living' | 'remembered';
}

export const emptyQuery = (): Query => ({
  text: '',
  tagIds: [],
  placeIds: [],
  eventTypes: [],
  flagged: false,
  relTypes: [],
  from: '',
  to: '',
  dateField: 'timeline',
  birthdayMonth: 0,
  hasPhoto: 'any',
  met: 'any',
  kind: 'any',
  living: 'any',
});

export function isEmptyQuery(q: Query) {
  return (
    !q.text.trim() && !q.tagIds.length && !q.placeIds.length && !q.eventTypes.length &&
    !q.flagged && !q.relTypes.length && !q.from && !q.to && !q.birthdayMonth && q.hasPhoto === 'any' &&
    q.met === 'any' && q.kind === 'any' && q.living === 'any'
  );
}

/** Expand a partial date to the first or last day it covers. */
export function expandDate(s: string, edge: 'start' | 'end'): number | null {
  s = s.trim();
  if (!s) return null;
  const m = s.match(/^(\d{4})(?:-(\d{1,2}))?(?:-(\d{1,2}))?$/);
  if (!m) return null;
  const y = Number(m[1]);
  const mo = m[2] ? Number(m[2]) : edge === 'start' ? 1 : 12;
  if (m[3]) return dayNum(`${y}-${String(mo).padStart(2, '0')}-${String(Number(m[3])).padStart(2, '0')}`);
  if (edge === 'start') return dayNum(`${y}-${String(mo).padStart(2, '0')}-01`);
  // last day of month
  return Math.floor(Date.UTC(y, mo, 0) / 86400000);
}

export function personText(p: Person, db: Database): string {
  const lv = (xs: { label: string; value: string }[]) => xs.map((x) => `${x.label} ${x.value}`).join(' ');
  const items = db.timeline.filter((t) => t.personId === p.id);
  return [
    p.title, p.firstName, p.middleName, p.lastName, p.suffix, previousNamesText(p), p.nickname, p.species, p.breed || '', p.placeMet, p.notes,
    lv(p.phones), lv(p.emails), lv(p.addresses), lv(p.favorites), lv(p.customFields), lv(p.links || []),
    p.attachments.map((a) => a.name).join(' '),
    items.map((t) => `${t.text || ''} ${t.note} ${t.eventType || ''}`).join(' '),
    familyText(db, p.id),
    stintsText(db, p.id),
    connectionSearchText(db, p.id),
  ].join(' ').toLowerCase();
}

export interface Hit {
  person: Person;
  /** timeline items that satisfied the timeline filters (for "why it matched") */
  items: TimelineItem[];
}

export function runQuery(db: Database, q: Query): Hit[] {
  // "past classmates", "current coworkers", "coworkers 2018-2024": worked out from places.
  const { q: conn, rest } = parseConnectionQuery(q.text);
  const words = rest.toLowerCase().split(/\s+/).filter(Boolean);
  const from = expandDate(q.from, 'start') ?? -Infinity;
  const to = expandDate(q.to, 'end') ?? Infinity;
  const hasRange = from !== -Infinity || to !== Infinity;
  const timelineFilters = q.tagIds.length || q.placeIds.length || q.eventTypes.length;
  // A location also matches the people whose "Place met" is that location (it has no dates).
  const placeNames = new Set(db.places.filter((p) => q.placeIds.includes(p.id)).map((p) => p.name.trim().toLowerCase()));

  const byPerson = new Map<string, TimelineItem[]>();
  for (const t of db.timeline) {
    const arr = byPerson.get(t.personId);
    if (arr) arr.push(t);
    else byPerson.set(t.personId, [t]);
  }

  const hits: Hit[] = [];
  for (const p of db.people) {
    if (words.length) {
      const text = personText(p, db);
      if (!words.every((w) => text.includes(w))) continue;
    }
    let connItems: TimelineItem[] = [];
    if (conn) {
      const cs = matchesConnection(db, p.id, conn);
      if (!cs.length) continue;
      // Why they matched: their time at the place(s).
      connItems = db.timeline.filter((t) => t.personId === p.id && cs.some((c) => c.placeId === t.placeId));
    }
    if (q.flagged && !p.listIds.includes('list-flagged')) continue;
    if (q.hasPhoto === 'yes' && !p.photo) continue;
    if (q.hasPhoto === 'no' && p.photo) continue;
    if (q.met === 'yes' && !p.met) continue;
    if (q.met === 'no' && p.met) continue;
    if (q.kind !== 'any' && p.kind !== q.kind) continue;
    if (q.living !== 'any' && !!passedAway(db, p.id) !== (q.living === 'remembered')) continue;
    if (q.birthdayMonth) {
      const parts = p.birthday.split('-');
      if (!p.birthday || Number(parts[parts.length - 2]) !== q.birthdayMonth) continue;
    }
    if (q.relTypes.length) {
      const has = db.relationships.some(
        (r) => (r.fromId === p.id || r.toId === p.id) && q.relTypes.includes(r.type),
      );
      if (!has) continue;
    }

    let items: TimelineItem[] = [];
    const own = byPerson.get(p.id) || [];
    const inRange = (t: TimelineItem) => !hasRange || q.dateField !== 'timeline' || overlaps(t, from, to);

    if (timelineFilters) {
      // Each kind of filter must be met by at least one item inside the date range.
      const tagOk = !q.tagIds.length || own.some((t) => t.tagId && q.tagIds.includes(t.tagId) && inRange(t));
      const placeOk = !q.placeIds.length || own.some((t) => t.placeId && q.placeIds.includes(t.placeId) && inRange(t))
        || (!(hasRange && q.dateField === 'timeline') && !!p.placeMet && placeNames.has(p.placeMet.trim().toLowerCase()));
      const evOk = !q.eventTypes.length || own.some((t) => t.eventType && q.eventTypes.includes(t.eventType) && inRange(t));
      if (!(tagOk && placeOk && evOk)) continue;
      items = own.filter(
        (t) =>
          inRange(t) &&
          ((t.tagId && q.tagIds.includes(t.tagId)) ||
            (t.placeId && q.placeIds.includes(t.placeId)) ||
            (t.eventType && q.eventTypes.includes(t.eventType))),
      );
    } else if (hasRange && q.dateField === 'timeline') {
      items = own.filter(inRange);
      if (!items.length) continue;
    }

    if (hasRange && q.dateField !== 'timeline') {
      let d: number | null = null;
      if (q.dateField === 'created') d = dayNum(p.createdAt.slice(0, 10));
      if (q.dateField === 'edited') d = dayNum(p.updatedAt.slice(0, 10));
      if (q.dateField === 'birthday' && p.birthday && !p.birthday.startsWith('--')) d = dayNum(p.birthday);
      if (d === null || d < from || d > to) continue;
    }

    hits.push({ person: p, items: [...items, ...connItems.filter((t) => !items.includes(t))] });
  }
  return hits;
}
