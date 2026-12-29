/**
 * Circles: locations (cities, neighborhoods), schools, workplaces and groups (churches, clubs,
 * teams). In the data each is a Place; someone's time at one is a timeline entry with a role
 * (Student, Employee…) and, at schools, a class year. It's drawn in the lane for its kind —
 * Locations, Education, Employment or Groups. Neighbors, classmates, coworkers and teammates are
 * worked out from those entries — who was there, in what role, at the same time — instead of
 * being linked one by one.
 */
import type { Database, Person, Place, TimelineItem } from './types';
import { dayNum, displayName, fmtFuzzy, todayISO } from './util';

/** How a kind of place connects people. Custom types are groups people are members of. */
export type PlaceKind = 'school' | 'work' | 'team' | 'neighborhood' | 'area' | 'group';

/** Kinds chosen for custom types in Tags & types ("Hospital" → work), by type name in lower case. */
let typeKinds: Record<string, PlaceKind> = {};
export function setPlaceTypeKinds(m?: Record<string, PlaceKind>) { typeKinds = m || {}; }

export function placeKind(type?: string): PlaceKind {
  const t = (type || '').toLowerCase();
  if (typeKinds[t]) return typeKinds[t];
  if (/school|college|university|academy|seminary|preschool|kindergarten|class/.test(t)) return 'school';
  if (/work|employer|company|job|office|business|firm/.test(t)) return 'work';
  if (/team|league|squad|band|choir/.test(t)) return 'team';
  // Where people live near each other: those there at the same time are neighbors.
  if (/neighbo|subdivision|apartment|condo|townhome|street|block|building|dorm|residence hall/.test(t)) return 'neighborhood';
  if (/city|town|country|state|county|village|area|region/.test(t)) return 'area';
  return 'group';
}

/** Roles offered for a kind of place (any other can be typed). */
export const ROLES: Record<PlaceKind, string[]> = {
  school: ['Student', 'Teacher', 'Faculty', 'Staff', 'Coach', 'Parent'],
  work: ['Employee', 'Manager', 'Owner', 'Intern', 'Contractor', 'Volunteer', 'Client'],
  team: ['Player', 'Coach', 'Member'],
  neighborhood: ['Resident', 'Owner', 'Renter', 'Landlord'],
  area: ['Resident'],
  group: ['Member', 'Leader', 'Volunteer', 'Staff'],
};
export const defaultRole = (type?: string) => ROLES[placeKind(type)][0];
/** The role an entry stands for: a blank one is the usual role there (Student at a school). */
export const roleHeld = (place: Place | undefined, it: Pick<TimelineItem, 'role'>) => it.role?.trim() || defaultRole(place?.type);

const TEACHING = /teacher|coach|professor|instructor|principal|faculty|tutor|lecturer|dean/i;
/** A student role: "Student", "Freshman", "Alum"… but not "Student worker" or "Student teacher". */
export const isStudent = (role?: string) => !role?.trim()
  || (/student|pupil|alum|graduate|\bgrad\b|freshman|sophomore|junior|senior|undergrad|learner|camper/i.test(role)
    && !/worker|employee|staff|assistant|teacher|aide|ambassador|\bta\b|intern/i.test(role));
/** Guess a place type from its name ("Hermantown High School" → School). '' = no idea. */
export function guessPlaceType(name: string, types: string[]): string {
  const n = name.toLowerCase();
  const pick = (want: string) => types.find((t) => t.toLowerCase() === want.toLowerCase()) || want;
  if (/\b(university|college|community college|institute of)\b/.test(n)) return pick('College');
  if (/\b(school|high|elementary|middle|academy|preschool|kindergarten|montessori|prep)\b/.test(n)) return pick('School');
  if (/\b(church|parish|chapel|cathedral|synagogue|temple|mosque|ministries|fellowship)\b/.test(n)) return pick('Church');
  if (/\b(inc|llc|ltd|corp|corporation|company|co\.|group inc|hospital|clinic|bank|store|restaurant|agency|services|partners|associates|technologies|labs?)\b/.test(n)) return pick('Workplace');
  if (/\b(neighbou?rhood|subdivision|apartments|condos|townhomes|street|avenue|road|lane|drive|court|boulevard)\b/.test(n)) return pick('Neighborhood');
  if (/\b(team|league|fc|united|club)\b/.test(n)) return /\bclub\b/.test(n) ? pick('Club') : pick('Team');
  if (splitCity(name).region || splitCity(name).country) return pick('City');
  return '';
}

const US = 'AL AK AZ AR CA CO CT DE FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY DC PR'.split(' ');
const US_NAMES = ['Alabama', 'Alaska', 'Arizona', 'Arkansas', 'California', 'Colorado', 'Connecticut', 'Delaware', 'Florida', 'Georgia', 'Hawaii',
  'Idaho', 'Illinois', 'Indiana', 'Iowa', 'Kansas', 'Kentucky', 'Louisiana', 'Maine', 'Maryland', 'Massachusetts', 'Michigan', 'Minnesota', 'Mississippi',
  'Missouri', 'Montana', 'Nebraska', 'Nevada', 'New Hampshire', 'New Jersey', 'New Mexico', 'New York', 'North Carolina', 'North Dakota', 'Ohio',
  'Oklahoma', 'Oregon', 'Pennsylvania', 'Rhode Island', 'South Carolina', 'South Dakota', 'Tennessee', 'Texas', 'Utah', 'Vermont', 'Virginia',
  'Washington', 'West Virginia', 'Wisconsin', 'Wyoming'];
const CA = 'AB BC MB NB NL NS NT NU ON PE QC SK YT'.split(' ');
const CA_NAMES = ['Alberta', 'British Columbia', 'Manitoba', 'New Brunswick', 'Newfoundland', 'Nova Scotia', 'Ontario', 'Quebec', 'Saskatchewan', 'Yukon'];
const COUNTRIES = ['USA', 'US', 'United States', 'Canada', 'Mexico', 'UK', 'United Kingdom', 'England', 'Scotland', 'Wales', 'Ireland', 'Northern Ireland',
  'France', 'Germany', 'Spain', 'Portugal', 'Italy', 'Netherlands', 'Belgium', 'Switzerland', 'Austria', 'Denmark', 'Norway', 'Sweden', 'Finland', 'Iceland',
  'Poland', 'Czechia', 'Czech Republic', 'Hungary', 'Greece', 'Turkey', 'Ukraine', 'Russia', 'Romania', 'Israel', 'Egypt', 'Morocco', 'Kenya', 'Nigeria',
  'Ghana', 'Ethiopia', 'South Africa', 'India', 'Pakistan', 'Bangladesh', 'Nepal', 'China', 'Hong Kong', 'Taiwan', 'Japan', 'South Korea', 'Korea',
  'Philippines', 'Vietnam', 'Thailand', 'Malaysia', 'Singapore', 'Indonesia', 'Australia', 'New Zealand', 'Brazil', 'Argentina', 'Chile', 'Peru',
  'Colombia', 'Ecuador', 'Guatemala', 'Honduras', 'El Salvador', 'Costa Rica', 'Cuba', 'Jamaica', 'Haiti', 'Dominican Republic', 'Puerto Rico',
  'Somalia', 'Liberia', 'Laos', 'Cambodia', 'Myanmar', 'Lebanon', 'Jordan', 'Iran', 'Iraq', 'Syria', 'Afghanistan', 'Sri Lanka', 'Venezuela', 'Bolivia'];
/** Country names for pickers (no abbreviations). */
export const COUNTRY_NAMES = [...new Set(COUNTRIES.filter((c) => c.length > 3 || c === 'USA').map((c) => (c === 'United States' ? 'USA' : c)))].sort();
const lower = (xs: string[]) => new Map(xs.map((x) => [x.toLowerCase(), x]));
const US_SET = new Set(US), CA_SET = new Set(CA), US_N = lower(US_NAMES),
  CA_N = lower(CA_NAMES), CO_N = lower(COUNTRIES);

/**
 * "Duluth, MN", "Duluth MN", "Duluth, Minnesota", "Toronto, ON, Canada", "Manila, Philippines":
 * the city and its state / region and country. Empty region and country = not recognisably a city.
 */
export function splitCity(name: string): { city: string; region: string; country: string } {
  const raw = name.trim().replace(/\s+/g, ' ');
  const none = { city: raw, region: '', country: '' };
  if (!raw || /\d/.test(raw)) return none;
  let parts = raw.split(/\s*,\s*/).filter(Boolean);
  // "Duluth MN" — a trailing state / province code without a comma.
  if (parts.length === 1) {
    const m = raw.match(/^(.+?)\s+([A-Z]{2})$/);
    if (!m || !(US_SET.has(m[2]) || CA_SET.has(m[2]))) return none;
    parts = [m[1], m[2]];
  }
  if (parts.length < 2 || parts.length > 3) return none;
  const [city, ...rest] = parts;
  let region = '', country = '';
  for (const r of rest) {
    const up = r.toUpperCase(), lo = r.toLowerCase();
    if (!region && US_SET.has(up) && r.length === 2) { region = up; country ||= 'USA'; }
    else if (!region && CA_SET.has(up) && r.length === 2) { region = up; country ||= 'Canada'; }
    else if (!region && US_N.has(lo)) { region = US_N.get(lo)!; country ||= 'USA'; }
    else if (!region && CA_N.has(lo)) { region = CA_N.get(lo)!; country ||= 'Canada'; }
    else if (CO_N.has(lo)) country = /^(us|usa|united states)$/.test(lo) ? 'USA' : /^(uk|united kingdom)$/.test(lo) ? 'UK' : CO_N.get(lo)!;
    else if (!region && rest.length === 2 && r === rest[0]) region = r; // "Leeds, West Yorkshire, England"
    else return none;
  }
  return { city, region, country };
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
  Teacher: 'teacher', Student: 'student', Coach: 'coach', Staff: 'staff', 'Fellow member': 'member',
  Neighbor: 'neighbor', Landlord: 'landlord', Tenant: 'tenant', Client: 'client',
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
    else if (sa && !sb) word = /coach/i.test(b.role || '') ? 'Coach' : TEACHING.test(b.role || '') ? 'Teacher' : 'Staff';
    else if (!sa && sb) word = 'Student';
    else word = 'Coworker'; // staff with staff, a student worker with the people they work with
  } else if (kind === 'work') {
    // A client of a firm, a patient of a clinic (v3.18): the staff serve them; clients aren't anything to each other.
    const ca = CLIENT.test(a.role || ''), cb = CLIENT.test(b.role || '');
    if (ca && cb) return null;
    word = cb ? 'Client' : ca ? 'Staff' : 'Coworker';
  }
  // A church, club or other group: people on staff together are coworkers (v3.16); members, fellow members.
  else if (kind === 'group' && STAFF.test(a.role || '') && STAFF.test(b.role || '')) word = 'Coworker';
  else if (kind === 'team') word = /coach/i.test(b.role || '') && !/coach/i.test(a.role || '') ? 'Coach' : 'Teammate';
  else if (kind === 'neighborhood') {
    const la = /landlord|manager/i.test(a.role || ''), lb = /landlord|manager/i.test(b.role || '');
    word = lb && !la ? 'Landlord' : la && !lb ? 'Tenant' : 'Neighbor';
  }
  return { word, current, from, to, cohort: a.cohort && a.cohort === b.cohort ? a.cohort : undefined };
}

/** Roles that mean working somewhere rather than belonging to it. */
const STAFF = /staff|employee|pastor|priest|minister|chaplain|rabbi|imam|deacon|secretary|admin|director|coordinator|manager|worker|custodian|janitor|organist|music director|youth leader|bookkeeper|receptionist|teacher|clerk/i;

const RANK = ['Classmate', 'Teacher', 'Coach', 'Teammate', 'Coworker', 'Client', 'Neighbor', 'Landlord', 'Tenant', 'Schoolmate', 'Student', 'Staff', 'Fellow member'];

/**
 * How two people were connected at each place. Someone can hold two roles at one place (a student
 * who is also a student worker), so each kind of connection is kept — strongest first, current over past.
 */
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
    const key = `${place.id}|${c.word}`;
    const prev = out.get(key);
    if (!prev) { out.set(key, { placeId: place.id, ...c }); continue; }
    // The same kind twice (two periods): keep the whole span, current if either is.
    out.set(key, { ...prev, current: prev.current || c.current,
      from: prev.from == null ? c.from : c.from == null ? prev.from : Math.min(prev.from, c.from),
      to: prev.to == null ? c.to : c.to == null ? prev.to : Math.max(prev.to, c.to) });
  }
  return [...out.values()].sort((x, y) => Number(y.current) - Number(x.current) || RANK.indexOf(x.word) - RANK.indexOf(y.word));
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

/** All of someone's connections at one place in one line: "Coworker & student at UNW (since 2022)". */
export function connectionsText(db: Database, cs: Connection[]): string {
  if (cs.length === 1) return connectionText(db, cs[0]);
  const words = cs.map((c, i) => (i ? c.word.toLowerCase() : c.word)).join(' & ');
  const merged: Connection = { ...cs[0], current: cs.some((c) => c.current),
    from: cs.every((c) => c.from != null) ? Math.min(...cs.map((c) => c.from!)) : null,
    to: cs.every((c) => c.to != null) ? Math.max(...cs.map((c) => c.to!)) : null };
  return connectionText(db, merged).replace(cs[0].word, words);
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
    // The circle's own details too (v3.16): its notes, address, region and what it's part of.
    const parent = place?.parentId ? db.places.find((p) => p.id === place.parentId)?.name : '';
    return [place?.name, place?.type, place?.note, place?.address, place?.region, place?.country, parent, t.role, t.cohort ? `class of ${t.cohort}` : '', t.note].filter(Boolean).join(' ');
  }).join(' ');
}

/**
 * "past classmates", "current coworkers", "coworkers 2018-2024", "former teammates": the
 * connection part of a search, taken out of the text so the rest still searches as usual.
 */
export type ConnectionQuery = { word: string; when: 'any' | 'current' | 'past'; from: number | null; to: number | null };
const Q_WORDS: Record<string, string> = {
  classmate: 'classmate', schoolmate: 'schoolmate', coworker: 'coworker', 'co-worker': 'coworker', colleague: 'coworker',
  teammate: 'teammate', teacher: 'teacher', coach: 'coach', student: 'student', staff: 'staff', member: 'member', 'fellow member': 'member',
  neighbor: 'neighbor', neighbour: 'neighbor', landlord: 'landlord', tenant: 'tenant', client: 'client', customer: 'client', patient: 'client',
};
/** `extended`: also students / staff / members (for "Sarah's students", where it can't mean a role). */
export function parseConnectionQuery(text: string, extended = false): { q: ConnectionQuery | null; rest: string } {
  const re = extended
    ? /\b(?:(current|present|now|past|former|old|ex)\s+)?(classmate|schoolmate|co-?worker|colleague|teammate|teacher|coach|student|staff|member|fellow member|neighbou?r|landlord|tenant)s?\b(?:\s+(?:from|in|during|between)?\s*(\d{4})(?:\s*(?:-|–|to|through)\s*(\d{4}|now|present))?)?/i
    : /\b(?:(current|present|now|past|former|old|ex)\s+)?(classmate|schoolmate|co-?worker|colleague|teammate|teacher|coach)s?\b(?:\s+(?:from|in|during|between)?\s*(\d{4})(?:\s*(?:-|–|to|through)\s*(\d{4}|now|present))?)?/i;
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
  return filterConnections(yourConnections(db).get(personId) || [], q);
}

/** Does `personId` match a connection query from someone else's point of view ("Sarah's coworkers")? */
export function matchesConnectionFrom(db: Database, fromId: string, personId: string, q: ConnectionQuery): Connection[] {
  if (fromId === db.selfId) return matchesConnection(db, personId, q);
  return filterConnections(connectionsBetween(db, fromId, personId), q);
}

function filterConnections(cs: Connection[], q: ConnectionQuery): Connection[] {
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
/** Kinds of places, A–Z (Other last). */
export const placeTypesOf = (db: Database) => [...(db.placeTypes || [])].sort((a, b) =>
  Number(a === 'Other') - Number(b === 'Other') || a.localeCompare(b, undefined, { sensitivity: 'base' }));

/**
 * Roles to suggest at a place: those already used there (most used first — type "cyb" and
 * "Cybersecurity analyst" comes up), then those used at other places of its kind, then the defaults.
 */
export function rolesFor(db: Database, placeId?: string, kind: PlaceKind = placeKind(db.places.find((p) => p.id === placeId)?.type)): string[] {
  const here = new Map<string, number>(), alike = new Map<string, number>();
  const kindOf = new Map(db.places.map((p) => [p.id, placeKind(p.type)]));
  for (const t of db.timeline) {
    const r = t.role?.trim();
    if (!r || !t.placeId) continue;
    const m = t.placeId === placeId ? here : kindOf.get(t.placeId) === kind ? alike : null;
    m?.set(r, (m.get(r) || 0) + 1);
  }
  const byUse = (m: Map<string, number>) => [...m.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([r]) => r);
  const out: string[] = [];
  for (const r of [...byUse(here), ...byUse(alike), ...ROLES[kind]]) if (!out.some((x) => x.toLowerCase() === r.toLowerCase())) out.push(r);
  return out;
}

export const placeName = (db: Database, id?: string) => (id && db.places.find((p) => p.id === id)?.name) || '';

/** People at a place, each with their entries there. */
export function membersOf(db: Database, placeId: string): { person: Person; stints: TimelineItem[] }[] {
  const by = new Map<string, TimelineItem[]>();
  for (const t of stintsAt(db, placeId)) by.set(t.personId, [...(by.get(t.personId) || []), t]);
  return [...by.entries()].map(([id, stints]) => ({ person: db.people.find((p) => p.id === id)!, stints })).filter((m) => m.person)
    .sort((a, b) => displayName(a.person).localeCompare(displayName(b.person)));
}

/**
 * Kindergarten through high school: one class year all the way ("Class of 2014" at the
 * elementary, middle and high school alike). College, grad school… each have their own.
 */
export function isK12(place?: { name: string; type?: string }): boolean {
  if (!place || placeKind(place.type) !== 'school') return false;
  return !/college|universit|seminary|graduate|grad school|law school|medical school|polytechnic|institute of tech|conservatory|vocational|trade school|community college|cc\b/i.test(`${place.type || ''} ${place.name}`);
}

/**
 * Only high schools, colleges and universities have a "Class of" (v3.21) — not a preschool,
 * an elementary or a middle school. By name ("Hermantown High", "UMD — University of Minnesota
 * Duluth") or by type ("High school", "College").
 */
export function hasClassOf(place?: { name: string; type?: string }): boolean {
  if (!place || placeKind(place.type) !== 'school' || isLowerSchool(place)) return false;
  return /\bhigh\b|\bhs\b|secondary|college|universit/i.test(`${place.type || ''} ${place.name}`);
}
/** Clearly before high school: preschool, elementary, middle, junior high… */
export function isLowerSchool(place: { name: string; type?: string }): boolean {
  const s = `${place.type || ''} ${place.name}`;
  return /junior high|jr\.? high|middle|elementary|grade school|primary|preschool|pre-school|pre-k|nursery|montessori|kindergarten|daycare|day care|child care|early childhood|head start/i.test(s)
    && !/college|universit/i.test(s);
}

/**
 * Drop a "Class of" from entries at a school that's clearly before high school (a preschool's
 * "Class of 2014", filled in by earlier versions). A school whose name doesn't say keeps what was typed.
 */
export function withoutStrayCohorts(db: Database): Database {
  const ok = new Set(db.places.filter((p) => !isLowerSchool(p)).map((p) => p.id));
  if (!db.timeline.some((t) => t.cohort && t.placeId && !ok.has(t.placeId))) return db;
  return { ...db, timeline: db.timeline.map((t) => (t.cohort && t.placeId && !ok.has(t.placeId) ? (({ cohort: _c, ...rest }) => rest)(t) : t)) };
}

/**
 * Give someone's K–12 student entries the class year they already have at another K–12
 * school, when theirs is blank (only if they have just one such year). Same database if none.
 */
export function fillK12Cohorts(db: Database, personIds?: string[]): Database {
  const k12 = new Set(db.places.filter((p) => isK12(p) && hasClassOf(p)).map((p) => p.id));
  if (!k12.size) return db;
  const years = new Map<string, Set<string>>();
  for (const t of db.timeline) {
    if (!t.placeId || !k12.has(t.placeId) || !t.cohort || !isStudent(t.role)) continue;
    if (personIds && !personIds.includes(t.personId)) continue;
    const s = years.get(t.personId) || new Set(); s.add(t.cohort); years.set(t.personId, s);
  }
  let changed = false;
  const timeline = db.timeline.map((t) => {
    const ys = years.get(t.personId);
    if (!ys || ys.size !== 1 || t.cohort || !t.placeId || !k12.has(t.placeId) || !isStudent(t.role)) return t;
    changed = true;
    return { ...t, cohort: [...ys][0] };
  });
  return changed ? { ...db, timeline } : db;
}

/** A city, town, state… — typed so, or untyped with a name that reads like one ("Duluth MN"). */
export const isAreaPlace = (p: { name: string; type?: string }) =>
  placeKind(p.type) === 'area' || (!p.type && (!!splitCity(p.name).region || !!splitCity(p.name).country));

/** The four timeline lanes for time at a circle. */
export type CircleLane = 'lane-locations' | 'lane-education' | 'lane-employment' | 'lane-groups';
export const CIRCLE_LANES: { id: CircleLane; name: string; one: string; kinds: PlaceKind[]; type: string }[] = [
  { id: 'lane-locations', name: 'Locations', one: 'Location', kinds: ['area', 'neighborhood'], type: 'City' },
  { id: 'lane-education', name: 'Education', one: 'School', kinds: ['school'], type: 'School' },
  { id: 'lane-employment', name: 'Employment', one: 'Workplace', kinds: ['work'], type: 'Workplace' },
  { id: 'lane-groups', name: 'Groups', one: 'Group', kinds: ['team', 'group'], type: 'Group' },
];
export const isCircleLane = (id?: string): id is CircleLane => CIRCLE_LANES.some((l) => l.id === id);
export const laneOfKind = (k: PlaceKind): CircleLane => CIRCLE_LANES.find((l) => l.kinds.includes(k))!.id;
/** The lane a place's entries are drawn in. An untyped place that reads like a city is a location; otherwise a group. */
export const laneOfPlace = (p?: { name: string; type?: string }): CircleLane =>
  !p ? 'lane-groups' : !p.type && isAreaPlace(p) ? 'lane-locations' : laneOfKind(placeKind(p.type));
/** Someone served by a place rather than part of it: a client of a firm, a patient of a clinic. */
export const CLIENT = /client|customer|patient|patron|guest|vendor|supplier|donor|subscriber/i;
/** Working somewhere: staff at a school, a church, a club (and anyone teaching or coaching there). */
export const isStaffRole = (role?: string) => !!role?.trim() && !CLIENT.test(role) && (STAFF.test(role) || TEACHING.test(role) || /teach|assistant|\bta\b|professor|instructor|tutor|dean|faculty|principal|nurse|counsel|librar|aide|\bpara|cook|driver|intern|volunteer coordinator/i.test(role));

/**
 * The lane one entry at a circle goes in (v3.18): the circle's type, unless the role says otherwise.
 * A teacher at a school, or staff at a church, is working there → Employment. A client or patient
 * of a workplace, or a parent at a school, belongs to it without working there → Groups.
 */
export function laneOfStint(place: { name: string; type?: string } | undefined, role?: string): CircleLane {
  const base = laneOfPlace(place);
  if (!place || !role?.trim() || base === 'lane-locations') return base;
  if (CLIENT.test(role)) return base === 'lane-employment' || base === 'lane-education' ? 'lane-groups' : base;
  if (base === 'lane-education') return !isStudent(role) && isStaffRole(role) ? 'lane-employment' : !isStudent(role) && /parent|guardian|pta|pto|booster/i.test(role) ? 'lane-groups' : base;
  if (base === 'lane-groups' && placeKind(place.type) === 'group' && isStaffRole(role) && !/^(member|leader|volunteer)$/i.test(role.trim())) return 'lane-employment';
  return base;
}

/** The kind each lane's choice in Tags & types stands for. */
export const KIND_OF_LANE: Record<CircleLane, PlaceKind> = { 'lane-locations': 'area', 'lane-education': 'school', 'lane-employment': 'work', 'lane-groups': 'group' };
export const CIRCLE_ICON: Record<string, string> = { 'lane-locations': '📍', 'lane-education': '🎓', 'lane-employment': '💼', 'lane-groups': '👥' };

/** Where you met someone: the circle that their old "Place met" became (noted "Where you met"). */
export function metAtName(db: { timeline: TimelineItem[]; places: Place[] }, personId: string): string {
  const it = db.timeline.find((t) => t.personId === personId && t.placeId && t.note === 'Where you met');
  return (it && db.places.find((p) => p.id === it.placeId)?.name) || '';
}

/** Circles whose name, notes, address, region or type has every word of a search (v3.16). */
export function circlesMatching(db: Database, text: string): Place[] {
  const words = text.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  return db.places.filter((p) => {
    const hay = [p.name, p.type, p.note, p.address, p.region, p.country].filter(Boolean).join(' ').toLowerCase();
    return words.every((w) => hay.includes(w));
  }).sort((a, b) => a.name.localeCompare(b.name));
}
