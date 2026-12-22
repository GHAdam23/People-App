/**
 * Places & groups: schools, workplaces, churches, clubs, teams… Someone's time at a place is a
 * timeline entry on the Locations lane with a role (Student, Employee…) and, at schools, a class
 * year. Classmates, coworkers and teammates are worked out from those entries — who was at the
 * same place, in what role, at the same time — instead of being linked one by one.
 */
import type { Database, Person, Place, TimelineItem } from './types';
import { dayNum, displayName, fmtFuzzy, todayISO } from './util';

/** How a kind of place connects people. Custom types are groups people are members of. */
export type PlaceKind = 'school' | 'work' | 'team' | 'area' | 'group';

export function placeKind(type?: string): PlaceKind {
  const t = (type || '').toLowerCase();
  if (/school|college|university|academy|seminary|preschool|kindergarten|class/.test(t)) return 'school';
  if (/work|employer|company|job|office|business|firm/.test(t)) return 'work';
  if (/team|league|squad|band|choir/.test(t)) return 'team';
  if (/city|town|neighbo|country|state|county|village|area|region/.test(t)) return 'area';
  return 'group';
}

/** Roles offered for a kind of place (any other can be typed). */
export const ROLES: Record<PlaceKind, string[]> = {
  school: ['Student', 'Teacher', 'Coach', 'Staff'],
  work: ['Employee', 'Manager', 'Owner', 'Intern', 'Contractor', 'Volunteer'],
  team: ['Player', 'Coach', 'Member'],
  area: ['Resident'],
  group: ['Member', 'Leader', 'Volunteer', 'Staff'],
};
export const defaultRole = (type?: string) => ROLES[placeKind(type)][0];

const STAFF = /teacher|coach|staff|professor|instructor|principal|faculty|tutor|counselor|aide|admin/i;
const isStudent = (role?: string) => !role || /student|pupil|alum|graduate|grad\b|freshman|senior/i.test(role) || !STAFF.test(role);

/** Guess a place type from its name ("Hermantown High School" → School). '' = no idea. */
export function guessPlaceType(name: string, types: string[]): string {
  const n = name.toLowerCase();
  const pick = (want: string) => types.find((t) => t.toLowerCase() === want.toLowerCase()) || want;
  if (/\b(university|college|community college|institute of)\b/.test(n)) return pick('College');
  if (/\b(school|high|elementary|middle|academy|preschool|kindergarten|montessori|prep)\b/.test(n)) return pick('School');
  if (/\b(church|parish|chapel|cathedral|synagogue|temple|mosque|ministries|fellowship)\b/.test(n)) return pick('Church');
  if (/\b(inc|llc|ltd|corp|corporation|company|co\.|group inc|hospital|clinic|bank|store|restaurant|agency|services|partners|associates|technologies|labs?)\b/.test(n)) return pick('Workplace');
  if (/\b(team|league|fc|united|club)\b/.test(n)) return /\bclub\b/.test(n) ? pick('Club') : pick('Team');
  if (/^[^,]+,\s*[a-z]{2}$/i.test(name.trim()) || /,\s*(usa|us|canada|uk)$/i.test(name.trim())) return pick('City');
  return '';
}

/** First and last day an entry covers (a year-only date covers the whole year). Null = no dates. */
export function stintRange(it: TimelineItem, today = todayISO()): [number, number] | null {
  if (!it.start || it.start.startsWith('--')) return null;
  const s = dayNum(it.start);
  const endOf = (d: string, p?: string) => {
    if (p === 'year') return dayNum(`${d.slice(0, 4)}-12-31`);
    if (p === 'month') { const [y, m] = d.split('-').map(Number); return Math.floor(Date.UTC(y, m, 0) / 86400000); }
    return dayNum(d);
  };
  if (!it.end) return [s, it.startPrecision === 'year' || it.startPrecision === 'month' ? endOf(it.start, it.startPrecision) : s];
  const e = it.end === 'present' ? dayNum(today) : endOf(it.end, it.endPrecision);
  return [s, Math.max(s, e)];
}

/** Everyone's entries at a place. */
export const stintsAt = (db: Database, placeId: string) => db.timeline.filter((t) => t.placeId === placeId);

/** What someone else is to a person through a place they shared. */
export type Connection = {
  placeId: string;
  /** Classmate, Schoolmate, Coworker, Teammate, Teacher, Student, Fellow member */
  word: string;
  /** both are still there */
  current: boolean;
  /** the time they were there together (day numbers); null when dates aren't known */
  from: number | null;
  to: number | null;
  cohort?: string;
};

const SEARCH_GROUP: Record<string, string> = {
  Classmate: 'classmate', Schoolmate: 'schoolmate', Coworker: 'coworker', Teammate: 'teammate',
  Teacher: 'teacher', Student: 'student', Coach: 'coach', 'Fellow member': 'member',
};

/** What `b` is to `a` through one pair of entries at the same place, or null if nothing. */
function connect(place: Place, a: TimelineItem, b: TimelineItem): Omit<Connection, 'placeId'> | null {
  const kind = placeKind(place.type);
  if (kind === 'area') return null; // living in the same city doesn't make two people anything
  const ra = stintRange(a), rb = stintRange(b);
  let from: number | null = null, to: number | null = null;
  if (ra && rb) {
    from = Math.max(ra[0], rb[0]); to = Math.min(ra[1], rb[1]);
    // Both dated and never there at the same time: no connection — except a class: they're
    // classmates by the class they belonged to, even if one left early or started late.
    if (from > to && !(kind === 'school' && a.cohort && a.cohort === b.cohort)) return null;
    if (from > to) { from = null; to = null; }
  }
  const current = a.end === 'present' && b.end === 'present';
  let word = 'Fellow member';
  if (kind === 'school') {
    const sa = isStudent(a.role), sb = isStudent(b.role);
    if (sa && sb) word = a.cohort && a.cohort === b.cohort ? 'Classmate' : 'Schoolmate';
    else if (sa && !sb) word = /coach/i.test(b.role || '') ? 'Coach' : 'Teacher';
    else if (!sa && sb) word = 'Student';
    else word = 'Coworker';
  } else if (kind === 'work') word = 'Coworker';
  else if (kind === 'team') word = /coach/i.test(b.role || '') && !/coach/i.test(a.role || '') ? 'Coach' : 'Teammate';
  return { word, current, from, to, cohort: a.cohort && a.cohort === b.cohort ? a.cohort : undefined };
}

const RANK = ['Classmate', 'Teacher', 'Coach', 'Teammate', 'Coworker', 'Schoolmate', 'Student', 'Fellow member'];

/** Each place's connections between two people: the strongest per place, current over past. */
export function connectionsBetween(db: Database, aId: string, bId: string): Connection[] {
  if (aId === bId) return [];
  const mine = db.timeline.filter((t) => t.personId === aId && t.placeId);
  if (!mine.length) return [];
  const theirs = db.timeline.filter((t) => t.personId === bId && t.placeId);
  const out = new Map<string, Connection>();
  for (const a of mine) for (const b of theirs) {
    if (a.placeId !== b.placeId) continue;
    const place = db.places.find((p) => p.id === a.placeId);
    if (!place) continue;
    const c = connect(place, a, b);
    if (!c) continue;
    const prev = out.get(place.id);
    const better = !prev || (c.current && !prev.current) || (c.current === prev.current && RANK.indexOf(c.word) < RANK.indexOf(prev.word));
    if (better) out.set(place.id, { placeId: place.id, ...c });
  }
  return [...out.values()];
}

const selfCache = new WeakMap<Database, Map<string, Connection[]>>();
/** What everyone is to you through places (cached per database version). */
export function yourConnections(db: Database): Map<string, Connection[]> {
  let m = selfCache.get(db);
  if (m) return m;
  m = new Map();
  if (db.selfId) {
    const mine = db.timeline.filter((t) => t.personId === db.selfId && t.placeId);
    const placeIds = new Set(mine.map((t) => t.placeId!));
    const others = new Set(db.timeline.filter((t) => t.placeId && placeIds.has(t.placeId) && t.personId !== db.selfId).map((t) => t.personId));
    for (const id of others) {
      const cs = connectionsBetween(db, db.selfId, id);
      if (cs.length) m.set(id, cs);
    }
  }
  selfCache.set(db, m);
  return m;
}

const yearOf = (d: number) => new Date(d * 86400000).getUTCFullYear();

/** "Classmate at Hermantown High School (2009–2013)" / "Coworker at Acme · now". */
export function connectionText(db: Database, c: Connection, short = false): string {
  const place = db.places.find((p) => p.id === c.placeId)?.name || 'a place';
  const when = c.current ? (c.from !== null ? `since ${yearOf(c.from)}` : 'now')
    : c.from !== null && c.to !== null ? (yearOf(c.from) === yearOf(c.to) ? `${yearOf(c.from)}` : `${yearOf(c.from)}–${yearOf(c.to)}`) : '';
  const cls = c.word === 'Classmate' && c.cohort ? `class of ${c.cohort}` : '';
  const extra = [cls, when].filter(Boolean).join(', ');
  return short ? `${c.word}${c.current ? '' : c.from !== null ? ' (past)' : ''}` : `${c.word} at ${place}${extra ? ` (${extra})` : ''}`;
}

/** Words for plain-text search: "classmate schoolmate hermantown high school past class of 2013". */
export function connectionSearchText(db: Database, personId: string): string {
  const cs = yourConnections(db).get(personId) || [];
  return cs.map((c) => {
    const g = SEARCH_GROUP[c.word] || '';
    return `${g} ${g}s ${g === 'classmate' ? 'schoolmate schoolmates' : ''} ${c.current ? 'current' : 'past former'}`;
  }).join(' ');
}

/** Where someone was, with role and class, for search and lists: "Hermantown High School Student Class of 2013". */
export function stintsText(db: Database, personId: string): string {
  return db.timeline.filter((t) => t.personId === personId && t.placeId).map((t) => {
    const place = db.places.find((p) => p.id === t.placeId);
    return [place?.name, place?.type, t.role, t.cohort ? `class of ${t.cohort}` : ''].filter(Boolean).join(' ');
  }).join(' ');
}

/**
 * "past classmates", "current coworkers", "coworkers 2018-2024", "former teammates": the
 * connection part of a search, taken out of the text so the rest still searches as usual.
 */
export type ConnectionQuery = { word: string; when: 'any' | 'current' | 'past'; from: number | null; to: number | null };
const Q_WORDS: Record<string, string> = {
  classmate: 'classmate', schoolmate: 'schoolmate', coworker: 'coworker', 'co-worker': 'coworker', colleague: 'coworker',
  teammate: 'teammate', teacher: 'teacher', coach: 'coach',
};
export function parseConnectionQuery(text: string): { q: ConnectionQuery | null; rest: string } {
  const re = /\b(?:(current|present|now|past|former|old|ex)\s+)?(classmate|schoolmate|co-?worker|colleague|teammate|teacher|coach)s?\b(?:\s+(?:from|in|during|between)?\s*(\d{4})(?:\s*(?:-|–|to|through)\s*(\d{4}|now|present))?)?/i;
  const m = text.match(re);
  if (!m) return { q: null, rest: text };
  const w = m[2].toLowerCase().replace('coworker', 'coworker').replace('co-worker', 'coworker');
  const word = Q_WORDS[w] || Q_WORDS[w.replace('-', '')] || w;
  const when = !m[1] ? 'any' : /current|present|now/i.test(m[1]) ? 'current' : 'past';
  const y1 = m[3] ? Number(m[3]) : null;
  const y2 = m[4] ? (/now|present/i.test(m[4]) ? new Date().getFullYear() : Number(m[4])) : y1;
  return {
    q: { word, when, from: y1 ? dayNum(`${y1}-01-01`) : null, to: y2 ? dayNum(`${y2}-12-31`) : null },
    rest: (text.slice(0, m.index) + ' ' + text.slice(m.index! + m[0].length)).trim(),
  };
}

/** Does a person match a connection query (relative to you)? */
export function matchesConnection(db: Database, personId: string, q: ConnectionQuery): Connection[] {
  const cs = yourConnections(db).get(personId) || [];
  return cs.filter((c) => {
    const g = SEARCH_GROUP[c.word];
    const wordOk = g === q.word || (q.word === 'schoolmate' && g === 'classmate');
    if (!wordOk) return false;
    if (q.when === 'current' && !c.current) return false;
    if (q.when === 'past' && c.current) return false;
    if (q.from !== null && q.to !== null) {
      if (c.from === null || c.to === null) return false;
      if (c.from > q.to || c.to < q.from) return false;
    }
    return true;
  });
}

/** "Student · Class of 2013" for a stint. */
export function stintRoleText(it: TimelineItem): string {
  return [it.role, it.cohort ? `Class of ${it.cohort}` : ''].filter(Boolean).join(' · ');
}

/** "Sep 2009 – 2013" / "2019 – now" / "" */
export function stintDates(it: TimelineItem): string {
  if (!it.start) return '';
  const a = fmtFuzzy(it.start, it.startPrecision || 'day', it.approx);
  if (!it.end) return a;
  return `${a} – ${it.end === 'present' ? 'now' : fmtFuzzy(it.end, it.endPrecision || 'day')}`;
}

/** Place types in use or offered, in list order. */
export const placeTypesOf = (db: Database) => db.placeTypes?.length ? db.placeTypes : [];

export const placeName = (db: Database, id?: string) => (id && db.places.find((p) => p.id === id)?.name) || '';

/** People at a place, each with their entries there. */
export function membersOf(db: Database, placeId: string): { person: Person; stints: TimelineItem[] }[] {
  const by = new Map<string, TimelineItem[]>();
  for (const t of stintsAt(db, placeId)) by.set(t.personId, [...(by.get(t.personId) || []), t]);
  return [...by.entries()].map(([id, stints]) => ({ person: db.people.find((p) => p.id === id)!, stints })).filter((m) => m.person)
    .sort((a, b) => displayName(a.person).localeCompare(displayName(b.person)));
}
