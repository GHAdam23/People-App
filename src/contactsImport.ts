import { newPerson, TAG_COLORS } from './defaults';
import { update } from './store';
import { withBatch } from './actions';
import type { Database, LabeledValue, Person, Place, TimelineItem } from './types';
import { detailKey, displayName, formatPhone, nowStamp, parseLooseDate, tidyDetails, uid } from './util';

/**
 * Importing contacts (vCard, CSV or the phone's contact picker) with a review step:
 * each incoming contact is matched to someone already here by name, and every piece of
 * information is compared so you can tick what to bring in.
 */

// ---- CSV ---------------------------------------------------------------------------

/** Split CSV text into rows of cells (quotes, doubled quotes, newlines inside quotes). */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [], cell = '', q = false;
  const s = text.replace(/^\uFEFF/, '');
  const firstLine = s.slice(0, s.indexOf('\n') >>> 0);
  const delim = !firstLine.includes(',') && firstLine.includes('\t') ? '\t' : ',';
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (q) {
      if (c === '"') { if (s[i + 1] === '"') { cell += '"'; i++; } else q = false; }
      else cell += c;
    } else if (c === '"') q = true;
    else if (c === delim) { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && s[i + 1] === '\n') i++;
      row.push(cell); cell = '';
      if (row.some((x) => x.trim())) rows.push(row);
      row = [];
    } else cell += c;
  }
  row.push(cell);
  if (row.some((x) => x.trim())) rows.push(row);
  return rows;
}

const norm = (h: string) => h.toLowerCase().replace(/[^a-z0-9]/g, '');

/** A loose birthday from a CSV cell: 1980-06-15, 6/15/1980, --06-15, June 15. */
function csvBirthday(v: string): string {
  const s = v.trim();
  if (!s) return '';
  let m = s.match(/^--(\d{2})-?(\d{2})$/);
  if (m) return `--${m[1]}-${m[2]}`;
  m = s.match(/^(\d{1,2})\/(\d{1,2})$/);
  if (m) return `--${m[1].padStart(2, '0')}-${m[2].padStart(2, '0')}`;
  m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return m[1] === '1604' || m[1] === '0000' ? `--${m[2]}-${m[3]}` : `${m[1]}-${m[2]}-${m[3]}`;
  const d = parseLooseDate(s);
  return d && d.precision === 'day' ? d.date : '';
}

/**
 * Contacts from a CSV export: Google Contacts, Outlook, Apple (via third-party), or any
 * sheet with headers like Name / First name / Last name / Phone / Email / Address / Birthday.
 */
export function csvToPeople(text: string): Person[] {
  const rows = parseCsv(text);
  if (rows.length < 2) return [];
  const head = rows[0].map(norm);
  const col = (...names: string[]) => { for (const n of names) { const i = head.indexOf(n); if (i >= 0) return i; } return -1; };
  const cols = (re: RegExp) => head.map((h, i) => (re.test(h) ? i : -1)).filter((i) => i >= 0);
  const iFirst = col('firstname', 'givenname', 'first'), iLast = col('lastname', 'familyname', 'surname', 'last');
  const iMiddle = col('middlename', 'additionalname'), iFull = col('name', 'fullname', 'displayname', 'contactname');
  const iNick = col('nickname'), iBday = col('birthday', 'birthdate', 'dateofbirth', 'dob');
  const iNotes = col('notes', 'note'), iOrg = col('organizationname', 'organization1name', 'company', 'organization');
  const iTitle = col('organizationtitle', 'organization1title', 'jobtitle', 'title');
  const iPrefix = col('nameprefix', 'prefix'), iSuffix = col('namesuffix', 'suffix');
  // Google: "Phone 1 - Value" + "Phone 1 - Label"; Outlook: "Mobile Phone", "Home Phone"…; generic "Phone".
  const phoneCols = cols(/^phone\d+value$|phone$|^mobile|^cell|^telephone|^tel$/).filter((i) => !/label|type/.test(head[i]));
  const emailCols = cols(/^e?mail(\d+)?(value|address)?$|^email\d+value$|^emailaddress$|^e?mail\d*address$/);
  const addrCols = cols(/^address\d+formatted$|^address$|^homeaddress$|^businessaddress$|^mailingaddress$/);
  const outlookAddr = (kind: string) => {
    const g = (k: string) => col(`${kind}${k}`);
    return [g('street'), g('city'), g('state'), g('postalcode'), g('country')];
  };
  const label = (i: number, fallback: string) => {
    const h = head[i];
    const google = h.match(/^(phone|email|address)(\d+)(value|formatted)$/);
    if (google) {
      const li = col(`${google[1]}${google[2]}label`, `${google[1]}${google[2]}type`);
      return li >= 0 ? (rowRef[li] || '').replace(/^\*\s*/, '').split(':::')[0].trim() || fallback : fallback;
    }
    if (/^mobile|^cell/.test(h)) return 'Mobile';
    if (/^home/.test(h)) return 'Home';
    if (/^business|^work/.test(h)) return 'Work';
    return fallback;
  };
  let rowRef: string[] = [];
  const out: Person[] = [];
  for (const r of rows.slice(1)) {
    rowRef = r;
    const v = (i: number) => (i >= 0 ? (r[i] || '').trim() : '');
    let first = v(iFirst), last = v(iLast);
    if (!first && !last && v(iFull)) {
      const full = v(iFull);
      const comma = full.match(/^([^,]+),\s*(.+)$/);
      if (comma) { first = comma[2]; last = comma[1]; } else { const w = full.split(/\s+/); first = w.shift() || ''; last = w.join(' '); }
    }
    if (!first && !last) { if (v(iOrg)) first = v(iOrg); else continue; }
    const lv = (labelText: string, value: string): LabeledValue => ({ id: uid(), label: labelText, value });
    const multi = (list: string) => list.split(/\s*:::\s*/).filter(Boolean);
    const phones = phoneCols.flatMap((i) => multi(v(i)).map((x) => lv(label(i, 'Mobile'), x)));
    const emails = emailCols.flatMap((i) => multi(v(i)).map((x) => lv(label(i, 'Personal'), x)));
    const addresses = addrCols.flatMap((i) => multi(v(i)).map((x) => lv(label(i, 'Home'), x)));
    for (const kind of ['home', 'business', 'other']) {
      const [st, city, state, zip, country] = outlookAddr(kind).map(v);
      if (st || city) addresses.push(lv(kind === 'business' ? 'Work' : kind === 'home' ? 'Home' : 'Other',
        [st, [city, [state, zip].filter(Boolean).join(' ')].filter(Boolean).join(', '), /^(us|usa|united states)$/i.test(country) ? '' : country].filter(Boolean).join('\n')));
    }
    const custom: LabeledValue[] = [];
    if (v(iTitle) && iTitle !== iPrefix) custom.push(lv('Job title', v(iTitle)));
    if (v(iOrg) && first !== v(iOrg)) custom.push(lv('Company', v(iOrg)));
    out.push(newPerson({
      id: uid(), firstName: first, lastName: last, middleName: v(iMiddle), nickname: v(iNick),
      title: iPrefix >= 0 ? v(iPrefix) : '', suffix: v(iSuffix),
      birthday: csvBirthday(v(iBday)), notes: v(iNotes), phones, emails, addresses, customFields: custom, met: true,
    }));
  }
  return out;
}

// ---- Android contact picker -----------------------------------------------------------

interface PickedAddress { addressLine?: string[]; city?: string; region?: string; postalCode?: string; country?: string }
interface PickedContact { name?: string[]; email?: string[]; tel?: string[]; address?: PickedAddress[] }

/** The Contact Picker API: Chrome on Android only (not iPhone, not desktop). */
export const canPickContacts = () =>
  typeof navigator !== 'undefined' && 'contacts' in navigator && typeof window !== 'undefined' && 'ContactsManager' in window;

export async function pickPhoneContacts(): Promise<Person[]> {
  const mgr = (navigator as unknown as { contacts: { select: (p: string[], o: { multiple: boolean }) => Promise<PickedContact[]>; getProperties?: () => Promise<string[]> } }).contacts;
  const supported = mgr.getProperties ? await mgr.getProperties() : ['name', 'email', 'tel'];
  const want = ['name', 'email', 'tel', 'address'].filter((p) => supported.includes(p));
  const picked = await mgr.select(want, { multiple: true });
  return picked.map((c) => {
    const full = (c.name?.[0] || '').trim();
    const w = full.split(/\s+/);
    const lv = (label: string, value: string): LabeledValue => ({ id: uid(), label, value });
    return newPerson({
      id: uid(), firstName: w.shift() || '', lastName: w.join(' '), met: true,
      phones: (c.tel || []).filter(Boolean).map((t) => lv('Mobile', t)),
      emails: (c.email || []).filter(Boolean).map((e) => lv('Personal', e)),
      addresses: (c.address || []).map((a) => lv('Home', [(a.addressLine || []).join(' '), [a.city, [a.region, a.postalCode].filter(Boolean).join(' ')].filter(Boolean).join(', ')].filter(Boolean).join('\n'))).filter((x) => x.value),
    });
  }).filter((p) => p.firstName);
}

// ---- review ----------------------------------------------------------------------------

export type FieldStatus = 'new' | 'same' | 'conflict';
export interface ReviewField {
  id: string;
  /** what it is: "Phone · Mobile", "Birthday"… */
  label: string;
  key: 'firstName' | 'lastName' | 'middleName' | 'nickname' | 'birthday' | 'notes' | 'photo' | 'phones' | 'emails' | 'addresses' | 'links' | 'customFields';
  incoming: string;
  /** for a single-value field: what's already here */
  current?: string;
  /** for a list field, the incoming entry */
  item?: LabeledValue;
  status: FieldStatus;
  /** ticked = bring it in (for a conflict: use the incoming value instead of the current one) */
  checked: boolean;
  /** a photo conflict: keep the current photo too (with the new one ticked: the new one is added as an extra photo) */
  keepCurrent?: boolean;
}
export type ContactStatus = 'new' | 'merge' | 'conflict' | 'duplicate';
export interface ReviewContact {
  key: string;
  incoming: Person;
  /** id of the person it's matched to ('' = add as new) */
  matchId: string;
  include: boolean;
  fields: ReviewField[];
  /** filed as they're brought in (v3.18): tag names — or a circle's name, which puts them in that circle */
  file?: string[];
  /** a note of your own, added to their notes */
  myNote?: string;
  /** have you met them in person? Set on the card (v3.21); unset = new people met, matched ones unchanged */
  met?: boolean;
}

/** Tags, circles or a note given on the card: something to save even if no detail was ticked. */
export const hasFiling = (c: ReviewContact) => !!(c.file?.length || c.myNote?.trim() || c.met !== undefined);

const nameKey = (p: Pick<Person, 'firstName' | 'lastName'>) => `${p.firstName} ${p.lastName}`.toLowerCase().replace(/[^a-z0-9 ]/g, '').replace(/\s+/g, ' ').trim();
const digits = (s: string) => s.replace(/\D/g, '').replace(/^1(?=\d{10}$)/, '');
const sameValue = (key: ReviewField['key'], a: string, b: string) =>
  key === 'phones' ? digits(a) === digits(b) && !!digits(a)
  : key === 'addresses' ? a.toLowerCase().replace(/[^a-z0-9]/g, '') === b.toLowerCase().replace(/[^a-z0-9]/g, '')
  : a.trim().toLowerCase() === b.trim().toLowerCase();

/**
 * Who an incoming contact most likely is: same first + last name (or nickname + last name), or else
 * someone who shares a phone number or email address with it (a renamed or misspelled contact).
 */
export function findMatch(db: Database, p: Person): Person | undefined {
  const k = nameKey(p);
  return db.people.find((x) => nameKey(x) === k)
    || db.people.find((x) => !!x.nickname && nameKey({ firstName: x.nickname, lastName: x.lastName }) === k)
    || db.people.find((x) => !!sharedDetail(p, x));
}

/** A phone or email two contacts share ("phone +1 (555) 111-2222"), or ''. */
export function sharedDetail(a: Person, b: Person): string {
  for (const kind of ['phones', 'emails'] as const) {
    const keys = new Set(a[kind].filter((x) => x.value.trim()).map((x) => detailKey(kind, x.value)).filter((x) => kind === 'emails' || x.length >= 7));
    const hit = b[kind].find((x) => x.value.trim() && keys.has(detailKey(kind, x.value)));
    if (hit) return `${kind === 'phones' ? 'phone' : 'email'} ${kind === 'phones' ? formatPhone(hit.value) : hit.value}`;
  }
  return '';
}

/** Why an incoming contact was matched: "same name", or the shared phone / email. */
export function matchReason(p: Person, m: Person): string {
  const k = nameKey(p);
  if (nameKey(m) === k || (m.nickname && nameKey({ firstName: m.nickname, lastName: m.lastName }) === k)) return 'same name';
  const d = sharedDetail(p, m);
  return d ? `same ${d}` : '';
}

/** Compare an incoming contact field by field with the person it's matched to (or none). */
export function reviewFields(incoming: Person, current?: Person): ReviewField[] {
  const out: ReviewField[] = [];
  const single = (key: 'firstName' | 'lastName' | 'middleName' | 'nickname' | 'birthday' | 'notes' | 'photo', label: string, show = (v: string) => v) => {
    const inc = (incoming[key] || '').trim();
    if (!inc) return;
    const cur = current ? (current[key] || '').trim() : '';
    const status: FieldStatus = !current || !cur ? 'new' : sameValue(key, inc, cur) || (key === 'notes' && cur.includes(inc)) ? 'same' : 'conflict';
    out.push({ id: uid(), key, label, incoming: show(inc), current: cur ? show(cur) : '', status, checked: status === 'new' });
  };
  if (!current) { single('firstName', 'First name'); single('lastName', 'Last name'); }
  single('middleName', 'Middle name');
  single('nickname', 'Nickname');
  single('birthday', 'Birthday', (v) => {
    const md = v.match(/^--(\d\d)-(\d\d)$/);
    if (md) return `${+md[1]}/${+md[2]}`;
    const m = v.match(/^(\d{4})-(\d\d)-(\d\d)$/);
    return m ? `${+m[2]}/${+m[3]}/${m[1]}` : v;
  });
  const list = (key: 'phones' | 'emails' | 'addresses' | 'links' | 'customFields', label: string) => {
    for (const item of incoming[key] || []) {
      if (!item.value.trim()) continue;
      const dup = current?.[key]?.some((x) => sameValue(key, x.value, item.value));
      out.push({ id: uid(), key, label: `${label}${item.label ? ` · ${item.label}` : ''}`, incoming: item.value, item, status: dup ? 'same' : 'new', checked: !dup });
    }
  };
  list('phones', 'Phone');
  list('emails', 'Email');
  list('addresses', 'Address');
  list('customFields', 'Detail');
  list('links', 'Link');
  single('notes', 'Notes');
  if (incoming.photo) {
    const status: FieldStatus = !current || !current.photo ? 'new'
      : current.photo === incoming.photo || (current.photos || []).includes(incoming.photo) ? 'same' : 'conflict';
    out.push({ id: uid(), key: 'photo', label: 'Photo', incoming: incoming.photo, current: current?.photo || '', status, checked: status === 'new', ...(status === 'conflict' ? { keepCurrent: true } : {}) });
  }
  return out;
}

export function contactStatus(c: ReviewContact): ContactStatus {
  if (!c.matchId) return 'new';
  if (c.fields.every((f) => f.status === 'same')) return 'duplicate';
  return c.fields.some((f) => f.status === 'conflict') ? 'conflict' : 'merge';
}

/**
 * Contacts apps often list the same number or email twice (e.g. "+1 (218) 555-1234" and
 * "218-555-1234", or the same address under Home and Other). Keep the first of each.
 */
export function dedupeContact(p: Person): Person {
  const uniq = (key: 'phones' | 'emails' | 'addresses' | 'links' | 'customFields') => {
    const seen = new Set<string>();
    return (p[key] || []).filter((x) => {
      const k = key === 'phones' ? digits(x.value) : key === 'addresses' ? x.value.toLowerCase().replace(/[^a-z0-9]/g, '')
        : key === 'customFields' ? `${x.label.toLowerCase()}|${x.value.trim().toLowerCase()}` : x.value.trim().toLowerCase().replace(/\/$/, '');
      if (!k || seen.has(k)) return false;
      seen.add(k);
      return true;
    });
  };
  return { ...p, phones: uniq('phones'), emails: uniq('emails'), addresses: uniq('addresses'), links: uniq('links'), customFields: uniq('customFields') };
}

export function buildReview(db: Database, raw: Person[]): ReviewContact[] {
  const seen = new Set<string>();
  const out: ReviewContact[] = [];
  for (const p of raw.map(dedupeContact)) {
    const k = nameKey(p) + '|' + p.phones.map((x) => digits(x.value)).join(',') + '|' + p.emails.map((x) => x.value.toLowerCase()).join(',');
    if (seen.has(k)) continue; // the same card twice in one file
    seen.add(k);
    const m = findMatch(db, p);
    const c: ReviewContact = { key: p.id, incoming: p, matchId: m?.id || '', include: true, fields: reviewFields(p, m) };
    c.include = contactStatus(c) !== 'duplicate';
    out.push(c);
  }
  return out;
}

/** Bring in what's ticked, in one undo step. Returns the number added and updated. */
/**
 * Bring the reviewed contacts in. `newCircles`: names typed on the cards that aren't a tag or
 * circle yet and were made circles (lower-case name → circle type); every other new name is a tag.
 */
export function applyReview(contacts: ReviewContact[], source = '', newCircles: Record<string, string> = {}): { added: string[]; updated: number } {
  const res = { added: [] as string[], updated: 0 };
  update((db) => {
    let people = db.people;
    const add: Person[] = [];
    for (const c of contacts) {
      if (!c.include) continue;
      const ticked = c.fields.filter((f) => f.checked && f.status !== 'same');
      if (!c.matchId) {
        const f = (k: ReviewField['key']) => ticked.some((x) => x.key === k);
        const p = c.incoming;
        const fresh = newPerson({
          ...p, id: uid(),
          middleName: f('middleName') ? p.middleName : '', nickname: f('nickname') ? p.nickname : '',
          birthday: f('birthday') ? p.birthday : '', notes: f('notes') ? p.notes : '', photo: f('photo') ? p.photo : '',
          phones: ticked.filter((x) => x.key === 'phones').map((x) => x.item!),
          emails: ticked.filter((x) => x.key === 'emails').map((x) => x.item!),
          addresses: ticked.filter((x) => x.key === 'addresses').map((x) => x.item!),
          links: ticked.filter((x) => x.key === 'links').map((x) => x.item!),
          customFields: ticked.filter((x) => x.key === 'customFields').map((x) => x.item!),
          createdAt: nowStamp(), updatedAt: nowStamp(), met: c.met ?? true,
        });
        add.push(tidyDetails(fresh));
        res.added.push(fresh.id);
        continue;
      }
      if (!ticked.length && !hasFiling(c)) continue;
      people = people.map((x) => {
        if (x.id !== c.matchId) return x;
        const next: Person = { ...x, updatedAt: nowStamp() };
        for (const t of ticked) {
          if (t.item) {
            const k = t.key as 'phones' | 'emails' | 'addresses' | 'links' | 'customFields';
            next[k] = [...(next[k] || []), { ...t.item, id: uid() }];
          } else if (t.key === 'photo' && t.status === 'conflict' && t.keepCurrent) {
            // both: the current photo stays the main one; the new one is kept with it
            next.photos = [...(x.photos || []), c.incoming.photo];
          } else if (t.key === 'notes' && t.status === 'conflict') {
            next.notes = `${x.notes.trim()}\n\n${c.incoming.notes.trim()}`;
          } else {
            (next as unknown as Record<string, string>)[t.key] = (c.incoming as unknown as Record<string, string>)[t.key];
          }
        }
        if (c.met !== undefined) next.met = c.met;
        return tidyDetails(next);
      });
      res.updated++;
    }
    if (!add.length && !res.updated) return db;
    // Tags, circles and notes typed on the cards (v3.18).
    let tags = db.tags;
    let places = db.places;
    const items: TimelineItem[] = [];
    let addedAt = 0;
    for (const c of contacts) {
      if (!c.include) continue;
      const id = c.matchId || (c.matchId === '' ? add[addedAt++]?.id : '');
      if (!id) continue;
      const note = c.myNote?.trim();
      if (note) {
        const put = (p: Person) => (p.id === id ? { ...p, notes: p.notes?.trim() ? `${p.notes.trim()}\n\n${note}` : note } : p);
        people = people.map(put);
        for (let i = 0; i < add.length; i++) add[i] = put(add[i]);
      }
      for (const raw of c.file || []) {
        const n = raw.trim();
        if (!n) continue;
        let place = places.find((p) => p.name.trim().toLowerCase() === n.toLowerCase());
        const asType = newCircles[n.toLowerCase()];
        if (!place && asType && !tags.some((t) => t.name.trim().toLowerCase() === n.toLowerCase())) {
          const made: Place = { id: uid(), name: n, type: asType, updatedAt: nowStamp() };
          places = [...places, made];
          place = made;
        }
        if (place) {
          const pid = place.id;
          if (!db.timeline.some((t) => t.personId === id && t.placeId === pid) && !items.some((t) => t.personId === id && t.placeId === pid))
            items.push({ id: uid(), personId: id, laneId: 'lane-locations', placeId: pid, start: '', end: '', note: '' });
          continue;
        }
        let tag = tags.find((t) => t.name.trim().toLowerCase() === n.toLowerCase());
        if (!tag) { tag = { id: uid(), name: n, color: TAG_COLORS[tags.length % TAG_COLORS.length] }; tags = [...tags, tag]; }
        const tid = tag.id;
        if (!db.timeline.some((t) => t.personId === id && t.tagId === tid) && !items.some((t) => t.personId === id && t.tagId === tid))
          items.push({ id: uid(), personId: id, laneId: 'lane-tags', tagId: tid, start: '', end: '', note: '' });
      }
    }
    // Remember who came in together (new and updated), to find them again later.
    const ids = [...add.map((p) => p.id), ...contacts.filter((c) => c.include && c.matchId && (hasFiling(c) || c.fields.some((f) => f.checked && f.status !== 'same'))).map((c) => c.matchId)];
    return withBatch({ ...db, tags, places, timeline: [...db.timeline, ...items], people: [...people, ...add] }, 'import',
      `${add.length ? `${add.length} added` : ''}${add.length && res.updated ? ', ' : ''}${res.updated ? `${res.updated} updated` : ''}${source ? ` from ${source}` : ''}`, ids.length > 1 ? ids : []);
  });
  return res;
}

export const matchName = (db: Database, id: string) => { const p = db.people.find((x) => x.id === id); return p ? displayName(p) : ''; };
