import type { DatePrecision, ISODate, Lane, Person, Place, PreviousName, PreviousNameKind, Tag, TimelineItem } from './types';
import { parseKin } from './kinship';
import { laneOfStint } from './places';

export const uid = () =>
  Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

export const nowStamp = () => new Date().toISOString();

export const todayISO = (): ISODate => toISO(new Date());

export function toISO(d: Date): ISODate {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/** Days since epoch for a YYYY-MM-DD (UTC, so no DST drift). */
export function dayNum(d: ISODate): number {
  const [y, m, day] = d.split('-').map(Number);
  return Math.floor(Date.UTC(y, (m || 1) - 1, day || 1) / 86400000);
}

export function fromDayNum(n: number): ISODate {
  const d = new Date(n * 86400000);
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function fmtDate(d: ISODate | 'present' | ''): string {
  if (!d) return '';
  if (d === 'present') return 'present';
  if (d.startsWith('--')) {
    const [, , m, day] = d.split('-');
    return `${MONTHS[Number(m) - 1]} ${Number(day)}`;
  }
  const [y, m, day] = d.split('-').map(Number);
  return `${MONTHS[m - 1]} ${day}, ${y}`;
}

export function fmtStamp(s: string): string {
  if (!s) return '';
  const d = new Date(s);
  return d.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
}

export function fullName(p: Pick<Person, 'firstName' | 'middleName' | 'lastName'> & Partial<Pick<Person, 'title' | 'suffix'>>): string {
  const core = [p.firstName, p.middleName, p.lastName].filter(Boolean).join(' ');
  if (!core) return '(no name)';
  return [p.title, core].filter(Boolean).join(' ') + (p.suffix ? `, ${p.suffix}` : '');
}

/** A date shown at the precision it is known, e.g. "2007", "Jun 2007", "~Jun 2007". */
export function fmtFuzzy(d: ISODate | 'present' | '', precision: DatePrecision = 'day', approx = false): string {
  if (!d || d === 'present' || d.startsWith('--')) return fmtDate(d);
  const [y, m] = d.split('-').map(Number);
  const s = precision === 'year' ? String(y) : precision === 'month' ? `${MONTHS[m - 1]} ${y}` : fmtDate(d);
  return approx ? `~${s}` : s;
}

/** Snap a date to the first or last day of its year / month. */
export function snapDate(d: ISODate, precision: DatePrecision, edge: 'start' | 'end'): ISODate {
  if (!d || precision === 'day') return d;
  const [y, m] = d.split('-').map(Number);
  if (precision === 'year') return edge === 'start' ? `${y}-01-01` : `${y}-12-31`;
  if (edge === 'start') return `${y}-${String(m).padStart(2, '0')}-01`;
  return fromDayNum(Math.floor(Date.UTC(y, m, 0) / 86400000));
}

/** Lower-case, accents removed, for name comparison. */
export function norm(s: string): string {
  return s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '');
}

function editDistance(a: string, b: string): number {
  if (Math.abs(a.length - b.length) > 2) return 3;
  const dp = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let prev = dp[0];
    dp[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const tmp = dp[j];
      dp[j] = Math.min(dp[j] + 1, dp[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = tmp;
    }
  }
  return dp[b.length];
}

export interface DuplicateHit {
  person: Person;
  reason: string;
  strong: boolean;
}

/**
 * People whose names look like the one being entered (same name, a typo away,
 * nickname or maiden-name match). Used while adding someone to avoid repeats.
 */
export function findDuplicates(people: Person[], first: string, last: string, excludeId = ''): DuplicateHit[] {
  const f = norm(first);
  const l = norm(last);
  if (!f && !l) return [];
  const hits: DuplicateHit[] = [];
  for (const p of people) {
    if (p.id === excludeId) continue;
    const pf = norm(p.firstName);
    const pl = norm(p.lastName);
    const pn = norm(p.nickname);
    // Any earlier last name counts (maiden name, an earlier married name…).
    const formerLasts = (p.previousNames || []).map((n) => norm(n.lastName)).filter(Boolean);
    const pformer = formerLasts.includes(l) ? l : norm(p.formerName.split(/\s+/).pop() || '');
    const firstSame = !!f && (pf === f || pn === f);
    const firstClose = !!f && f.length > 2 && pf.length > 2 && (pf.startsWith(f) || f.startsWith(pf) || editDistance(pf, f) <= 1);
    const lastSame = !!l && (pl === l || pformer === l);
    const lastClose = !!l && l.length > 2 && pl.length > 2 && editDistance(pl, l) <= 1;
    if (firstSame && lastSame) hits.push({ person: p, reason: pl === l ? 'Same name' : 'Matches their former name', strong: true });
    else if (firstSame && (!l || !pl)) hits.push({ person: p, reason: 'Same first name', strong: !!l || !!pl ? false : true });
    else if ((firstSame && lastClose) || (firstClose && lastSame)) hits.push({ person: p, reason: 'Very similar name', strong: false });
    else if (!f && lastSame) hits.push({ person: p, reason: 'Same last name', strong: false });
  }
  return hits.sort((a, b) => Number(b.strong) - Number(a.strong)).slice(0, 6);
}

/**
 * People whose names match what's typed so far, best first: every typed word must
 * start one of their names (first, middle, last, nickname or a previous name);
 * looser in-the-middle matches come after.
 */
export function matchPeople(people: Person[], text: string, excludeId = '', limit = 8): Person[] {
  const words = text.toLowerCase().trim().split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  const scored: { p: Person; score: number }[] = [];
  for (const p of people) {
    if (p.id === excludeId) continue;
    const names = [p.firstName, p.middleName, p.lastName, p.nickname, previousNamesText(p)]
      .join(' ').toLowerCase().split(/[\s,()“”"'-]+/).filter(Boolean);
    const hay = names.join(' ');
    let score = 0;
    let ok = true;
    for (const w of words) {
      if (names.some((n) => n === w)) score += 3;
      else if (names.some((n) => n.startsWith(w))) score += 2;
      else if (hay.includes(w)) score += 0;
      else { ok = false; break; }
    }
    if (ok) scored.push({ p, score });
  }
  return scored
    .sort((a, b) => b.score - a.score || sortKey(a.p).localeCompare(sortKey(b.p)))
    .slice(0, limit).map((x) => x.p);
}

/** A previous name written out: "Jane Miller" (first name taken from now when not given). */
export const previousNameFull = (pn: PreviousName, p: Pick<Person, 'firstName'>) =>
  [pn.firstName || p.firstName, pn.middleName, pn.lastName].filter(Boolean).join(' ');

export const PREVIOUS_NAME_KINDS: { kind: PreviousNameKind; label: string; word: string }[] = [
  { kind: 'birth', label: 'Birth / maiden name', word: 'born' },
  { kind: 'married', label: 'Earlier married name', word: 'formerly' },
  { kind: 'legal', label: 'Earlier legal name', word: 'formerly' },
  { kind: 'other', label: 'Other earlier name', word: 'also known as' },
];

/** Oldest first: the birth name, then by the date each stopped being used. */
export function sortedPreviousNames(p: Pick<Person, 'previousNames'>): PreviousName[] {
  return [...(p.previousNames || [])].sort((a, b) =>
    (a.kind === 'birth' ? 0 : 1) - (b.kind === 'birth' ? 0 : 1) || (a.until || '9999').localeCompare(b.until || '9999'));
}

/** "born Jane Miller · formerly Jane Smith (until 2009)" — private names left out. */
export function previousNamesLine(p: Pick<Person, 'firstName' | 'previousNames'>): string {
  return sortedPreviousNames(p).filter((n) => !n.private && n.lastName.trim()).map((n) => {
    const word = PREVIOUS_NAME_KINDS.find((k) => k.kind === n.kind)?.word || 'formerly';
    const until = n.until ? ` (until ${fmtFuzzy(n.until, n.untilPrecision || 'day')})` : '';
    return `${word} ${previousNameFull(n, p)}${until}`;
  }).join(' · ');
}

/** Every earlier name as text, for search (private ones included). */
export const previousNamesText = (p: Pick<Person, 'firstName' | 'previousNames' | 'formerName'>) =>
  [...(p.previousNames || []).map((n) => previousNameFull(n, p)), p.formerName].filter(Boolean).join(' ');

export function displayName(p: Person): string {
  const base = [p.firstName, p.lastName].filter(Boolean).join(' ') || p.nickname || '(no name)';
  if (!p.firstName && !p.lastName) return base;
  return p.nickname ? `${base} “${p.nickname}”` : base;
}

/** Full name, with the birth year (or a short note) added when someone else has the same name. */
export function fullNameIn(people: Person[], p: Person): string {
  const plain = (x: Person) => [x.firstName, x.lastName].filter(Boolean).join(' ') || displayName(x);
  const base = plain(p);
  const same = people.filter((x) => x.id !== p.id && plain(x) === base);
  if (!same.length) return base;
  const year = p.birthday && !p.birthday.startsWith('--') ? p.birthday.slice(0, 4) : '';
  return year ? `${base} (b. ${year})` : base;
}

/** First name when it is the only one like it among `people`, otherwise the full name. */
export function shortNameIn(people: Person[], p: Person): string {
  if (!p.firstName) return displayName(p);
  const clash = people.some((x) => x.id !== p.id && x.firstName.trim().toLowerCase() === p.firstName.trim().toLowerCase());
  return clash ? fullNameIn(people, p) : p.firstName;
}

export function initials(p: Person): string {
  return ((p.firstName[0] || '') + (p.lastName[0] || '')).toUpperCase() || '?';
}

export function sortKey(p: Person, by: 'last' | 'first' = 'last'): string {
  return (by === 'first' ? `${p.firstName || p.lastName} ${p.lastName}` : `${p.lastName || p.firstName} ${p.firstName}`).toLowerCase();
}

/** Age in whole years on a date, or null when the birth year is unknown. */
export function ageOn(birthday: ISODate, on: ISODate = todayISO()): number | null {
  if (!birthday || birthday.startsWith('--')) return null;
  const [by, bm, bd] = birthday.split('-').map(Number);
  const [y, m, d] = on.split('-').map(Number);
  let age = y - by;
  if (m < bm || (m === bm && d < bd)) age--;
  return age;
}

/** The "Passed away" life event on someone's timeline, if any. */
export function passedAway(db: { timeline: TimelineItem[] }, personId: string): TimelineItem | undefined {
  // A dated one first; a "Passed away" with no date (not known when) still counts.
  const all = db.timeline.filter((t) => t.personId === personId && t.laneId === 'lane-events' && t.eventType === 'Passed away');
  return all.find((t) => t.start) || all[0];
}

/** Age today, or the age they reached when they passed away (frozen, not counting on). */
type BdayFields = Pick<Person, 'id' | 'birthday'> & Partial<Pick<Person, 'birthdayPrecision' | 'birthdayApprox'>>;

/** The birthday as it should read: "Jun 15, 1980", "Jun 15", "Jun 2005", "~2005". */
export function fmtBirthday(p: Pick<Person, 'birthday'> & Partial<Pick<Person, 'birthdayPrecision' | 'birthdayApprox'>>): string {
  return fmtFuzzy(p.birthday, p.birthdayPrecision || 'day', !!p.birthdayApprox);
}

/** The birthday for yearly reminders and the calendar: '' unless the month and day are known. */
export const yearlyBirthday = (p: Pick<Person, 'birthday'> & Partial<Pick<Person, 'birthdayPrecision'>>): ISODate =>
  p.birthdayPrecision ? '' : p.birthday;

/** Birth month (1–12), if known. */
export function birthMonth(p: Pick<Person, 'birthday'> & Partial<Pick<Person, 'birthdayPrecision'>>): number | null {
  if (!p.birthday || p.birthdayPrecision === 'year') return null;
  const parts = p.birthday.split('-');
  return Number(parts[parts.length - 2]) || null;
}

export function lifeAge(db: { timeline: TimelineItem[] }, p: BdayFields): { age: number | null; died?: TimelineItem } {
  const died = passedAway(db, p.id);
  if (!died) return { age: ageOn(p.birthday) };
  return { age: died.start ? ageOn(p.birthday, died.start) : null, died };
}

/** "age 49", or "passed away at 85" / "passed away in 2019". */
export function ageText(db: { timeline: TimelineItem[] }, p: BdayFields): string {
  const { age, died } = lifeAge(db, p);
  const rough = p.birthdayPrecision || p.birthdayApprox ? '~' : '';
  if (died) return age !== null ? `passed away at ${died.approx || died.startPrecision || rough ? '~' : ''}${age}` : died.start ? `passed away in ${died.approx ? '~' : ''}${died.start.slice(0, 4)}` : 'passed away';
  return age !== null ? `age ${rough}${age}` : '';
}

/** "Passed away on Mar 1, 2019 at 89" (or "in 2019", "in Jun 2019" for less exact dates). */
export function passedAwayText(db: { timeline: TimelineItem[] }, p: BdayFields): string {
  const { age, died } = lifeAge(db, p);
  if (!died) return '';
  if (!died.start) return 'Passed away (date unknown)';
  const when = fmtFuzzy(died.start, died.startPrecision, died.approx);
  return `Passed away ${died.startPrecision ? 'in' : 'on'} ${when}${age !== null ? ` at ${died.approx || died.startPrecision || p.birthdayPrecision || p.birthdayApprox ? '~' : ''}${age}` : ''}`;
}

/** A date written the short way, at the precision it's known: "1/5/1924", "5/1986", "~1986". */
export function fmtShort(d: ISODate, precision: DatePrecision = 'day', approx = false): string {
  if (!d) return '';
  if (d.startsWith('--')) { const [, , m, day] = d.split('-'); return `${Number(m)}/${Number(day)}`; }
  const [y, m, day] = d.split('-').map(Number);
  const s = precision === 'year' ? String(y) : precision === 'month' ? `${m}/${y}` : `${m}/${day}/${y}`;
  return approx ? `~${s}` : s;
}

/** "1/5/1924 – 4/3/1986" for someone who passed away ("? – ~1986" when the birthday is unknown). */
export function lifeDates(db: { timeline: TimelineItem[] }, p: BdayFields): string {
  const died = passedAway(db, p.id);
  if (!died) return '';
  const born = p.birthday && !p.birthday.startsWith('--') ? fmtShort(p.birthday, p.birthdayPrecision || 'day', !!p.birthdayApprox) : '?';
  if (born === '?' && !died.start) return 'dates unknown';
  return `${born} – ${died.start ? fmtShort(died.start, died.startPrecision, died.approx) : '?'}`;
}

/** Years only, for small cards: "1924 – ~1986". */
export function lifeYears(db: { timeline: TimelineItem[] }, p: BdayFields): string {
  const died = passedAway(db, p.id);
  if (!died) return '';
  const born = p.birthday && !p.birthday.startsWith('--') ? `${p.birthdayApprox ? '~' : ''}${p.birthday.slice(0, 4)}` : '?';
  if (born === '?' && !died.start) return 'remembered';
  return `${born} – ${died.start ? `${died.approx || died.startPrecision ? '~' : ''}${died.start.slice(0, 4)}` : '?'}`;
}

/** Days until the next occurrence of a birthday / anniversary (month-day). */
export function daysUntilAnniversary(date: ISODate, from: ISODate = todayISO()): number | null {
  if (!date) return null;
  const parts = date.split('-');
  const m = Number(parts[parts.length - 2]);
  const d = Number(parts[parts.length - 1]);
  if (!m || !d) return null;
  const [fy] = from.split('-').map(Number);
  const f = dayNum(from);
  let next = dayNum(`${fy}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`);
  if (next < f) next = dayNum(`${fy + 1}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`);
  return next - f;
}

/** Inclusive day range of a timeline item. */
export function itemRange(it: TimelineItem, today: ISODate = todayISO()): [number, number] {
  if (!it.start) return [NaN, NaN];
  const s = dayNum(it.start);
  if (!it.end) return [s, s];
  const e = it.end === 'present' ? dayNum(today) : dayNum(it.end);
  return [s, Math.max(s, e)];
}

export function overlaps(it: TimelineItem, from: number, to: number): boolean {
  if (!it.start) return false;
  const [s, e] = itemRange(it);
  return s <= to && e >= from;
}

export function fileToDataUrl(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(r.error);
    r.readAsDataURL(file);
  });
}

/** Downscale an image file to a square-ish JPEG so the database stays small. */
export async function imageToThumb(file: Blob, max = 480): Promise<string> {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    await new Promise((res, rej) => {
      img.onload = res;
      img.onerror = rej;
      img.src = url;
    });
    const scale = Math.min(1, max / Math.max(img.width, img.height));
    const c = document.createElement('canvas');
    c.width = Math.round(img.width * scale);
    c.height = Math.round(img.height * scale);
    c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height);
    return c.toDataURL('image/jpeg', 0.85);
  } finally {
    URL.revokeObjectURL(url);
  }
}

export function fmtBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

export function download(name: string, data: string | Blob | Uint8Array, type = 'application/json') {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(data instanceof Blob ? data : new Blob([data as BlobPart], { type }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

const MONTH_WORDS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

export interface LooseDate {
  date: ISODate;
  precision: DatePrecision;
  approx: boolean;
}

const fullYear = (y: string) => {
  if (y.length === 4) return Number(y);
  const yy = Number(y);
  const nowYY = new Date().getFullYear() % 100;
  return yy <= nowYY + 1 ? 2000 + yy : 1900 + yy;
};

/**
 * Read what someone typed as a date: "2007", "6/2007", "06/07", "6/15/07",
 * "06/15/2007", "2007-06-15", "Jun 2007", "June 15, 2007". A leading "~",
 * "c." or "about" marks it approximate. Returns null when it can't be read.
 * Month- and year-only dates snap to the start or end of that period (`edge`).
 */
export function parseLooseDate(text: string, edge: 'start' | 'end' = 'start'): LooseDate | null {
  let s = text.trim().toLowerCase();
  let approx = false;
  const a = s.match(/^(~|c\.|ca\.|circa|about|approximately|approx\.?|around)\s*/);
  if (a) { approx = true; s = s.slice(a[0].length); }
  if (s.endsWith('?')) { approx = true; s = s.slice(0, -1).trim(); } // "2007?", "6/2007?" 
  let y = 0, m = 0, d = 0;
  let mt: RegExpMatchArray | null;
  if ((mt = s.match(/^(\d{4})$/))) y = Number(mt[1]);
  else if ((mt = s.match(/^(\d{1,2})[/.-](\d{4}|\d{2})$/))) { m = Number(mt[1]); y = fullYear(mt[2]); }
  else if ((mt = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4}|\d{2})$/))) { m = Number(mt[1]); d = Number(mt[2]); y = fullYear(mt[3]); }
  else if ((mt = s.match(/^(\d{4})-(\d{1,2})(?:-(\d{1,2}))?$/))) { y = Number(mt[1]); m = Number(mt[2]); d = Number(mt[3] || 0); }
  else if ((mt = s.match(/^(\d{1,2})(?:st|nd|rd|th)?\s+([a-z]{3})[a-z]*\.?,?\s+(\d{4})$/))) { // 15 June 2020
    m = MONTH_WORDS.indexOf(mt[2]) + 1;
    if (!m) return null;
    d = Number(mt[1]);
    y = Number(mt[3]);
  } else if ((mt = s.match(/^([a-z]{3})[a-z]*\.?\s+(?:(\d{1,2})(?:st|nd|rd|th)?,?\s+)?(\d{4})$/))) {
    m = MONTH_WORDS.indexOf(mt[1]) + 1;
    if (!m) return null;
    d = Number(mt[2] || 0);
    y = Number(mt[3]);
  } else return null;
  if (y < 1800 || y > 2200 || m < 0 || m > 12) return null;
  const pad = (n: number) => String(n).padStart(2, '0');
  if (!m) return { date: snapDate(`${y}-01-01`, 'year', edge), precision: 'year', approx };
  if (!d) return { date: snapDate(`${y}-${pad(m)}-01`, 'month', edge), precision: 'month', approx };
  const iso = `${y}-${pad(m)}-${pad(d)}`;
  if (fromDayNum(dayNum(iso)) !== iso) return null; // e.g. 02/30
  return { date: iso, precision: 'day', approx };
}

/**
 * A birthday as one short code, for grids (v3.17): "1980-06-15", "--06-15" (no year), "1980-06"
 * (month), "1980" (year), with "~" in front when it's a guess.
 */
export function bdayCode(p: Pick<Person, 'birthday'> & Partial<Pick<Person, 'birthdayPrecision' | 'birthdayApprox'>>): string {
  if (!p.birthday) return '';
  const core = p.birthdayPrecision === 'year' ? p.birthday.slice(0, 4) : p.birthdayPrecision === 'month' ? p.birthday.slice(0, 7) : p.birthday;
  return (p.birthdayApprox ? '~' : '') + core;
}
/** A code from bdayCode → the birthday fields to store. */
export function fromBdayCode(code: string): Pick<Person, 'birthday' | 'birthdayPrecision' | 'birthdayApprox'> {
  const approx = code.startsWith('~');
  const c = approx ? code.slice(1) : code;
  const extra = approx ? { birthdayApprox: true } : { birthdayApprox: undefined };
  if (/^\d{4}$/.test(c)) return { birthday: `${c}-01-01`, birthdayPrecision: 'year', ...extra };
  if (/^\d{4}-\d\d$/.test(c)) return { birthday: `${c}-01`, birthdayPrecision: 'month', ...extra };
  return { birthday: c, birthdayPrecision: undefined, ...extra };
}
/** What someone typed as a birthday → a code; '' for blank, null when it can't be read. 6/15, June 15 (no year) work too. */
export function typedBday(text: string): string | null {
  const b = text.trim();
  if (!b) return '';
  // A day that exists (in some year): not 2/30 or 6/31.
  const noYear = (m: number, d: number) => (m >= 1 && m <= 12 && d >= 1 && d <= new Date(Date.UTC(2000, m, 0)).getUTCDate()
    ? `--${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}` : null);
  const md = b.match(/^(\d{1,2})[/.-](\d{1,2})$/);
  if (md && +md[1] <= 12 && +md[2] <= 31) return noYear(+md[1], +md[2]);
  // "June 15" / "15 June": a day without the year.
  const lo = b.toLowerCase();
  const mw = lo.match(/^([a-z]{3})[a-z]*\.?\s+(\d{1,2})(?:st|nd|rd|th)?$/);
  const dw = lo.match(/^(\d{1,2})(?:st|nd|rd|th)?\s+([a-z]{3})[a-z]*\.?$/);
  const [mon, day] = mw ? [mw[1], mw[2]] : dw ? [dw[2], dw[1]] : ['', ''];
  if (mon) {
    const m = MONTH_WORDS.indexOf(mon) + 1;
    if (m && +day <= 31) return noYear(m, +day);
  }
  const d = parseLooseDate(b);
  if (!d) return null;
  return bdayCode({ birthday: d.date, birthdayPrecision: d.precision === 'day' ? undefined : d.precision, birthdayApprox: d.approx });
}
/** What someone typed as a birthday → a date to store; the same reading as typedBday. */
export function parseBirthday(text: string): LooseDate | null {
  const code = typedBday(text);
  if (!code) return null;
  const b = fromBdayCode(code);
  return { date: b.birthday, precision: b.birthdayPrecision || 'day', approx: !!b.birthdayApprox };
}
/** A code → what you'd type back: 6/15/1980, 6/15, 6/2020, 1980, ~1980. */
export function bdayCodeText(code: string): string {
  if (!code) return '';
  const approx = code.startsWith('~') ? '~' : '';
  const c = approx ? code.slice(1) : code;
  let m: RegExpMatchArray | null;
  if ((m = c.match(/^--(\d\d)-(\d\d)$/))) return `${approx}${+m[1]}/${+m[2]}`;
  if ((m = c.match(/^(\d{4})-(\d\d)-(\d\d)$/))) return `${approx}${+m[2]}/${+m[3]}/${m[1]}`;
  if ((m = c.match(/^(\d{4})-(\d\d)$/))) return `${approx}${+m[2]}/${m[1]}`;
  return code;
}

/** The editable text for a stored date (inverse of parseLooseDate). */
export function formatLooseDate(d: ISODate, precision: DatePrecision = 'day', approx = false): string {
  if (!d) return '';
  if (d.startsWith('--')) return `${approx ? '~' : ''}${d.slice(2).replace('-', '/')}`; // a birthday without its year
  const [y, m, day] = d.split('-');
  const s = precision === 'year' ? y : precision === 'month' ? `${m}/${y}` : `${m}/${day}/${y}`;
  return approx ? `~${s}` : s;
}

/** Lanes that can be picked for one contact: the core lanes (unless removed from them) and every tag category. */
export const lanesFor = (db: { lanes: Lane[] }, personId: string): Lane[] =>
  db.lanes.filter((l) => (!l.personId || l.personId === personId) && !l.hiddenFor?.includes(personId));

// ---- siblings & birth order ----------------------------------------------

type RelDB = { people: Person[]; relationships: { fromId: string; toId: string; type: string }[]; relationshipTypes: { name: string; family: boolean; generation: number }[] };

/** Parent/child and sibling links (step-, in-law and chosen family don't count). */
function familyLinks(db: RelDB) {
  const types = new Map(db.relationshipTypes.map((t) => [t.name.toLowerCase(), t]));
  const parents = new Map<string, Set<string>>(); // child → parents
  const children = new Map<string, Set<string>>(); // parent → children
  const sibs = new Map<string, Set<string>>();
  const add = (m: Map<string, Set<string>>, k: string, v: string) => { if (!m.has(k)) m.set(k, new Set()); m.get(k)!.add(v); };
  for (const r of db.relationships) {
    const t = types.get(r.type.toLowerCase());
    if (t && !t.family) continue;
    const kin = parseKin(r.type)?.kin;
    // "to is from's <type>"
    if (kin === 'parent') { add(parents, r.fromId, r.toId); add(children, r.toId, r.fromId); }
    else if (kin === 'child') { add(parents, r.toId, r.fromId); add(children, r.fromId, r.toId); }
    else if (kin === 'sibling') { add(sibs, r.fromId, r.toId); add(sibs, r.toId, r.fromId); }
  }
  return { parents, children, sibs };
}

/** Everyone who is a brother or sister of this person (shared parent or a sibling link), including them. */
export function siblingGroup(db: RelDB, personId: string): Person[] {
  const { parents, children, sibs } = familyLinks(db);
  const group = new Set([personId]);
  const queue = [personId];
  while (queue.length) {
    const id = queue.shift()!;
    const next = [...(sibs.get(id) || [])];
    for (const p of parents.get(id) || []) next.push(...(children.get(p) || []));
    for (const n of next) if (!group.has(n)) { group.add(n); queue.push(n); }
  }
  const byId = new Map(db.people.map((p) => [p.id, p]));
  return [...group].map((id) => byId.get(id)!).filter((p) => p && p.kind !== 'pet');
}

const birthYearKnown = (p: Person) => !!p.birthday && !p.birthday.startsWith('--');

/** Oldest first: a set birth order wins; people without one follow, by birthday, then name. */
export function sortByBirth(ps: Person[]): Person[] {
  const ranked = ps.filter((p) => p.birthOrder).sort((a, b) => a.birthOrder! - b.birthOrder!);
  const rest = ps.filter((p) => !p.birthOrder).sort((a, b) =>
    birthYearKnown(a) && birthYearKnown(b) ? a.birthday.localeCompare(b.birthday)
    : birthYearKnown(a) ? -1 : birthYearKnown(b) ? 1 : displayName(a).localeCompare(displayName(b)));
  if (!ranked.length) return rest;
  return [...ranked, ...rest];
}

/** Is `a` older than `b`? null = not known (no birth order and no birth years for both). */
export function isOlder(a: Person, b: Person): boolean | null {
  if (a.birthOrder && b.birthOrder) return a.birthOrder < b.birthOrder;
  if (birthYearKnown(a) && birthYearKnown(b) && a.birthday !== b.birthday) return a.birthday < b.birthday;
  return null;
}

/** Position words for one person in their sibling group: "oldest of 3", "2nd of 4", "youngest". null if not known. */
export function birthPosition(group: Person[], p: Person): string | null {
  if (group.length < 2) return null;
  const sorted = sortByBirth(group);
  // Only when this person's place is known against every sibling.
  if (sorted.some((q) => q.id !== p.id && isOlder(p, q) === null)) return null;
  const i = sorted.findIndex((q) => q.id === p.id);
  const n = sorted.length;
  if (i === 0) return `oldest of ${n}`;
  if (i === n - 1) return `youngest of ${n}`;
  const ord = (k: number) => `${k}${['th', 'st', 'nd', 'rd'][(k % 100 - 20) % 10] || ['th', 'st', 'nd', 'rd'][k % 100] || 'th'}`;
  return `${ord(i + 1)} of ${n}`;
}

// ---- keep in touch --------------------------------------------------------

export const KEEP_IN_TOUCH: { days: number; label: string }[] = [
  { days: 14, label: 'Every 2 weeks' },
  { days: 30, label: 'Every month' },
  { days: 91, label: 'Every 3 months' },
  { days: 182, label: 'Every 6 months' },
  { days: 365, label: 'Every year' },
];

/** People who asked for "keep in touch" and are due (or overdue) for a call, most overdue first. */
export function dueToReachOut(db: { people: Person[]; timeline: TimelineItem[] }, withinDays = 3) {
  const t0 = dayNum(todayISO());
  const last = new Map<string, string>();
  for (const t of db.timeline) {
    if (t.eventType !== 'Last contacted' || !t.start) continue;
    if ((last.get(t.personId) || '') < t.start) last.set(t.personId, t.start);
  }
  return db.people
    .filter((p) => p.keepInTouch && !passedAway(db, p.id))
    .map((p) => {
      // Count from the last logged contact, or else from when the reminder was switched on
      // (never from when the entry was added: a 2-week reminder set today isn't overdue).
      const since = last.get(p.id) || p.keepInTouchSince || p.updatedAt.slice(0, 10);
      return { person: p, lastContact: last.get(p.id) || '', dueIn: dayNum(since) + p.keepInTouch! - t0 };
    })
    .filter((x) => x.dueIn <= withinDays)
    .sort((a, b) => a.dueIn - b.dueIn);
}

export function dueText(dueIn: number): string {
  if (dueIn > 0) return `due in ${dueIn} day${dueIn === 1 ? '' : 's'}`;
  if (dueIn === 0) return 'due today';
  const d = -dueIn;
  return d < 14 ? `${d} day${d === 1 ? '' : 's'} overdue` : d < 60 ? `${Math.round(d / 7)} weeks overdue` : `${Math.round(d / 30)} months overdue`;
}
/**
 * The lane a timeline entry is drawn in: a tag goes to its category's lane (or the general Tags lane);
 * time at a circle goes to Locations, Education, Employment or Groups by the circle's type (it's
 * stored on the Locations lane whatever its kind, so a change of type moves it).
 */
export function laneOfItem(db: { lanes: Lane[]; tags: Tag[]; places?: Place[] }, it: TimelineItem): string {
  if (it.placeId) {
    const place = db.places?.find((p) => p.id === it.placeId);
    const lane = place ? laneOfStint(place, it.role) : it.laneId;
    // A lane removed for good (an old backup): the entry stays on Locations.
    return db.lanes.some((l) => l.id === lane) ? lane : 'lane-locations';
  }
  if (!it.tagId) return it.laneId;
  const cat = db.tags.find((t) => t.id === it.tagId)?.categoryId;
  return cat && db.lanes.some((l) => l.id === cat) ? cat : 'lane-tags';
}

/**
 * Lanes drawn on one contact's timeline: Life events, Locations and Relationships always; Education,
 * Employment and Groups once they have something there; then each tag category they have a dated tag
 * in, then "Tags" (when they have tags with no category, or no tags yet). "+ Add to timeline"
 * offers every lane, shown or not.
 */
export function timelineLanes(db: { lanes: Lane[]; tags: Tag[]; places?: Place[]; timeline: TimelineItem[] }, personId: string): Lane[] {
  // A category gets a lane only once one of its tags has a date (undated tags live in the Tags list only).
  const used = new Set(db.timeline.filter((t) => t.personId === personId && t.start && (t.tagId || laneOfItem(db, t) === 'lane-tags')).map((t) => laneOfItem(db, t)));
  const circles = new Set(db.timeline.filter((t) => t.personId === personId && t.start && t.placeId).map((t) => laneOfItem(db, t)));
  const optional = ['lane-education', 'lane-employment', 'lane-groups'];
  return lanesFor(db, personId).filter((l) => (optional.includes(l.id) ? circles.has(l.id)
    : l.kind !== 'tags' || used.has(l.id) || (l.id === 'lane-tags' && used.size === 0)));
}

/** Tag categories in their lane order. */
export const tagCategories = (db: { lanes: Lane[] }): Lane[] => db.lanes.filter((l) => l.kind === 'tags' && !l.builtIn);

/** Name shown for the general Tags lane: "Other tags" once there are categories. */
export const tagsLaneName = (db: { lanes: Lane[] }, lane: Lane): string =>
  lane.id === 'lane-tags' && tagCategories(db).length ? 'Other tags' : lane.name;

// ---- smart "when" text: one date, an estimate, or a range ---------------

export interface LooseRange {
  start: LooseDate;
  /** null = a single date; 'present' = still ongoing */
  end: LooseDate | 'present' | null;
}

const PRESENT_WORDS = /^(now|present|today|current|currently|ongoing|still)$/i;

/**
 * Read what someone typed in a "when" box, the way a calendar app does:
 * "1/1/2002", "~5/2004", "May 2021 - 9/1/2025", "~1996-May 2007", "2019 – now",
 * "since 2019", "2005 to 2011". Null when it can't be read.
 */
export function parseLooseRange(text: string): LooseRange | null {
  let s = text.trim().replace(/\s+/g, ' ');
  if (!s) return null;
  // "since 2019", "from 2019 on", "2019 -", "2019 onward"
  let since = false;
  const lead = s.match(/^(since|from|starting|started)\s+/i);
  if (lead) { s = s.slice(lead[0].length); since = /^since|starting|started/i.test(lead[1]); }
  const trail = s.match(/\s*(?:[-–—]|\bon(?:ward)?s?\b|\bonwards?\b)\s*$/i);
  if (trail && parseLooseDate(s.slice(0, trail.index))) { s = s.slice(0, trail.index); since = true; }
  const whole = parseLooseDate(s);
  if (whole) return { start: whole, end: since ? 'present' : null };
  // Try every separator; the first split where both sides read as dates wins.
  const sep = /\s*(?:–|—|\bto\b|\bthrough\b|\bthru\b|\buntil\b|\btill?\b|-)\s*/gi;
  let m: RegExpExecArray | null;
  while ((m = sep.exec(s))) {
    const a = s.slice(0, m.index), b = s.slice(m.index + m[0].length);
    const start = parseLooseDate(a, 'start');
    if (!start) continue;
    if (PRESENT_WORDS.test(b.trim())) return { start, end: 'present' };
    const end = parseLooseDate(b, 'end');
    if (end && end.date >= start.date) return { start, end };
  }
  return null;
}

/** The editable text for a stored range (inverse of parseLooseRange). */
export function formatLooseRange(start: ISODate, startPrecision: DatePrecision = 'day', end: ISODate | 'present' | '' = '', endPrecision: DatePrecision = 'day', approx = false): string {
  if (!start) return '';
  const a = formatLooseDate(start, startPrecision, approx);
  if (!end) return a;
  return `${a} – ${end === 'present' ? 'now' : formatLooseDate(end, endPrecision, approx)}`;
}

// ---- city / state from an address ----------------------------------------

const US_STATES: Record<string, string> = {
  alabama: 'AL', alaska: 'AK', arizona: 'AZ', arkansas: 'AR', california: 'CA', colorado: 'CO', connecticut: 'CT', delaware: 'DE',
  florida: 'FL', georgia: 'GA', hawaii: 'HI', idaho: 'ID', illinois: 'IL', indiana: 'IN', iowa: 'IA', kansas: 'KS', kentucky: 'KY',
  louisiana: 'LA', maine: 'ME', maryland: 'MD', massachusetts: 'MA', michigan: 'MI', minnesota: 'MN', mississippi: 'MS', missouri: 'MO',
  montana: 'MT', nebraska: 'NE', nevada: 'NV', 'new hampshire': 'NH', 'new jersey': 'NJ', 'new mexico': 'NM', 'new york': 'NY',
  'north carolina': 'NC', 'north dakota': 'ND', ohio: 'OH', oklahoma: 'OK', oregon: 'OR', pennsylvania: 'PA', 'rhode island': 'RI',
  'south carolina': 'SC', 'south dakota': 'SD', tennessee: 'TN', texas: 'TX', utah: 'UT', vermont: 'VT', virginia: 'VA', washington: 'WA',
  'west virginia': 'WV', wisconsin: 'WI', wyoming: 'WY', 'district of columbia': 'DC',
};

/**
 * The "City, ST" part of an address, for the timeline's Location lane (nobody wants a street
 * address there): "123 Main St\nDuluth, MN 55802" → "Duluth, MN". Null when it can't be told.
 */
export function cityStateOf(address: string): string | null {
  const parts = address.split(/\s*[\n,]\s*/).map((x) => x.trim()).filter(Boolean)
    .filter((x) => !/^(usa|us|united states( of america)?)$/i.test(x));
  for (let i = parts.length - 1; i >= 1; i--) {
    const m = parts[i].match(/^([A-Za-z][A-Za-z .]*?)\.?(?:\s+\d{5}(?:-\d{4})?)?$/);
    if (!m) continue;
    const st = m[1].trim();
    const abbr = /^[A-Z]{2}$/.test(st) ? st : US_STATES[st.toLowerCase()];
    if (!abbr) continue;
    // "Duluth MN 55802" in one part: the city is in front of the state
    let city = parts[i - 1];
    if (/\d/.test(city) && !/^[A-Za-z .'-]+$/.test(city)) return null; // the previous part is a street, no city given
    city = city.replace(/\s+/g, ' ');
    return `${city}, ${abbr}`;
  }
  // "Duluth MN 55802" with no commas before the state
  const one = parts[parts.length - 1]?.match(/^([A-Za-z .'-]+?)\s+([A-Z]{2})(?:\s+\d{5}(?:-\d{4})?)?$/);
  return one ? `${one[1].trim()}, ${one[2]}` : null;
}

/** A–Z, ignoring case and accents, numbers in number order — for lists whose order doesn't matter. */
export const alpha = (a: string, b: string) => a.localeCompare(b, undefined, { sensitivity: 'base', numeric: true });
export const byName = <T extends { name: string }>(xs: readonly T[]): T[] => [...xs].sort((a, b) => alpha(a.name, b.name));
export const sortedNames = (xs: readonly string[]): string[] => [...xs].sort(alpha);

/**
 * A phone number as +1 (000) 000-0000. Ten digits (or 1 + ten) are taken as North American;
 * anything else (other countries, short codes) stays as typed. An extension ("x12") is kept.
 */
export function formatPhone(value: string): string {
  const v = value.trim();
  const m = v.match(/^(.*?)\s*(?:(?:x|ext\.?|extension)\s*(\d+))?$/i);
  const main = m?.[1] || v, ext = m?.[2];
  let d = main.replace(/\D/g, '');
  if (main.trim().startsWith('+') && !d.startsWith('1')) return v; // another country: leave it
  if (d.length === 11 && d.startsWith('1')) d = d.slice(1);
  if (d.length !== 10 || /[a-z]/i.test(main)) return v;
  return `+1 (${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}${ext ? ` x${ext}` : ''}`;
}

/** What makes two contact details the same: phone digits, an email in any case, an address or link in any spacing. */
export function detailKey(kind: 'phones' | 'emails' | 'addresses' | 'links', value: string): string {
  const v = value.trim().toLowerCase();
  if (kind === 'phones') { const d = v.replace(/\D/g, ''); return d.length === 11 && d.startsWith('1') ? d.slice(1) : d || v; }
  if (kind === 'links') return v.replace(/^https?:\/\/(www\.)?/, '').replace(/\/+$/, '');
  return v.replace(/[\s,.]+/g, ' ').trim();
}

/** A list without repeats: the first of each stays (taking a label from a repeat if it had none). */
export function dedupeDetails<T extends { label: string; value: string }>(list: T[], kind: 'phones' | 'emails' | 'addresses' | 'links'): T[] {
  const out: T[] = [];
  const at = new Map<string, number>();
  for (const x of list) {
    if (!x.value.trim()) { out.push(x); continue; }
    const k = detailKey(kind, x.value);
    const i = at.get(k);
    if (i === undefined) { at.set(k, out.length); out.push(x); }
    else if (!out[i].label && x.label) out[i] = { ...out[i], label: x.label };
  }
  return out;
}

/** Phones in one format and no repeated phones, emails, addresses or links. Same object back when nothing changes. */
export function tidyDetails(p: Person): Person {
  const phones = dedupeDetails(p.phones.map((x) => { const f = formatPhone(x.value); return f === x.value ? x : { ...x, value: f }; }), 'phones');
  const emails = dedupeDetails(p.emails, 'emails');
  const addresses = dedupeDetails(p.addresses, 'addresses');
  const links = p.links ? dedupeDetails(p.links, 'links') : p.links;
  const same = <T,>(a: T[] | undefined, b: T[] | undefined) => a === b || (!!a && !!b && a.length === b.length && a.every((x, i) => x === b[i]));
  if (same(phones, p.phones) && same(emails, p.emails) && same(addresses, p.addresses) && same(links, p.links)) return p;
  return { ...p, phones, emails, addresses, ...(links ? { links } : {}) };
}

/**
 * A birthday after the date someone passed away (or a passing before their birth): the message
 * to show, or ''. Dates known only to the year or month count as that whole year / month.
 */
export function birthOrderProblem(
  born: { date: ISODate; precision?: DatePrecision },
  died: { date: ISODate; precision?: DatePrecision } | undefined,
): string {
  if (!born.date || born.date.startsWith('--') || !died?.date) return '';
  const earliestBirth = snapDate(born.date, born.precision || 'day', 'start');
  const latestDeath = snapDate(died.date, died.precision || 'day', 'end');
  if (earliestBirth <= latestDeath) return '';
  return `The birthday (${fmtFuzzy(born.date, born.precision || 'day')}) can’t be after the date of passing (${fmtFuzzy(died.date, died.precision || 'day')}).`;
}

/**
 * The surname someone was born with: their birth / maiden name wherever it sits in their earlier
 * names, else their oldest earlier last name, else their last name now.
 */
export function birthSurname(p: Pick<Person, 'lastName' | 'previousNames'>): string {
  const names = sortedPreviousNames(p).filter((n) => n.lastName.trim());
  return (names[0]?.lastName || p.lastName || '').trim();
}

/**
 * Suggestions in the order of what's typed: names that start with it first ("son" → Son,
 * Son-in-law), then a later word starting with it (Step son), then anything containing it
 * (Godson); A–Z within each. Nothing typed: plain A–Z.
 */
export function byTyped(names: readonly string[], typed: string): string[] {
  const t = typed.trim().toLowerCase();
  const rank = (n: string) => {
    const s = n.toLowerCase();
    if (!t) return 0;
    if (s === t) return -1;
    if (s.startsWith(t)) return 0;
    if (s.split(/[\s\-/()]+/).some((w) => w.startsWith(t))) return 1;
    return s.includes(t) ? 2 : 3;
  };
  return [...names].sort((a, b) => rank(a) - rank(b) || alpha(a, b));
}

/**
 * A picture from a web link, as a Blob to keep (so it still shows offline and if the page goes
 * away). Many sites don't let other apps read their pictures; then this throws and the person is
 * told to copy the image itself instead.
 */
export async function imageFromUrl(url: string): Promise<Blob> {
  const u = url.trim();
  if (!/^https?:\/\/\S+$/i.test(u) && !/^data:image\//i.test(u)) throw new Error('not a link');
  try {
    const r = await fetch(u, { mode: 'cors' });
    const b = await r.blob();
    if (r.ok && b.type.startsWith('image/')) return b;
  } catch { /* try as an image below */ }
  return await new Promise<Blob>((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      try {
        const c = document.createElement('canvas');
        c.width = img.naturalWidth; c.height = img.naturalHeight;
        c.getContext('2d')!.drawImage(img, 0, 0);
        c.toBlob((b) => (b ? resolve(b) : reject(new Error('blocked'))), 'image/jpeg', 0.92);
      } catch { reject(new Error('blocked')); }
    };
    img.onerror = () => reject(new Error('blocked'));
    img.src = u;
  });
}
/** A pasted bit of text that's a link to a picture (or any link: it may serve one). */
export const looksLikeImageLink = (s: string) => /^https?:\/\/\S+$/i.test(s.trim());
