/**
 * Searches typed the way people talk: "Sarah's pets", "Barb's children", "Prow family pets",
 * "Sarah's coworkers", "my cousins", "birthdays in June", "birthdays in the next 45 days".
 * Each is turned into a test on a person; anything not understood falls back to word search.
 */
import type { Database, Person } from './types';
import { daysUntilAnniversary, displayName, passedAway, previousNamesText } from './util';
import { genderOf, inferKinWord, kinOf, parseKin, type Gender, type Kin } from './kinship';
import { matchesConnectionFrom, parseConnectionQuery } from './places';

/** Everyday words for each family tie, so "mom", "grandma" or "auntie" find the right people. */
export const FAMILY_WORDS: Partial<Record<Kin, [string, string, string]>> = {
  parent: ['parent parents', 'mom mum mama mommy mother', 'dad daddy papa father'],
  grandparent: ['grandparent grandparents', 'grandma granny nana grandmother', 'grandpa granddad gramps grandfather'],
  greatgrandparent: ['great-grandparent great grandparent', 'great-grandma great grandma great-grandmother', 'great-grandpa great grandpa great-grandfather'],
  sibling: ['sibling siblings', 'sister sis', 'brother bro'],
  child: ['child children kid kids', 'daughter', 'son'],
  grandchild: ['grandchild grandkid grandkids grandchildren', 'granddaughter', 'grandson'],
  spouse: ['spouse', 'wife', 'husband'],
  partner: ['partner', 'partner', 'partner'],
  auntuncle: ['aunts and uncles', 'aunt auntie', 'uncle'],
  niecenephew: ['nieces and nephews', 'niece', 'nephew'],
  cousin: ['cousin cousins', 'cousin', 'cousin'],
  parentinlaw: ['parent-in-law parents-in-law', 'mother-in-law', 'father-in-law'],
  childinlaw: ['child-in-law children-in-law', 'daughter-in-law', 'son-in-law'],
  siblinginlaw: ['sibling-in-law siblings-in-law', 'sister-in-law', 'brother-in-law'],
  stepparent: ['step-parent stepparent stepparents', 'stepmom stepmother', 'stepdad stepfather'],
  stepchild: ['stepchild stepchildren stepkids', 'stepdaughter', 'stepson'],
  stepsibling: ['stepsibling stepsiblings', 'stepsister', 'stepbrother'],
};

/** "mom" → parent, female; "kids" → child; "sisters" → sibling, female. */
const KIN_WORD = (() => {
  const m = new Map<string, { kin: Kin; gender?: Gender }>();
  for (const [kin, [any, f, mm]] of Object.entries(FAMILY_WORDS) as [Kin, [string, string, string]][]) {
    const add = (words: string, gender?: Gender) => {
      for (const w of words.split(' ').filter((x) => x && !/^(and|great|in|law)$/.test(x))) {
        if (!m.has(w)) m.set(w, { kin, gender });
        if (!w.endsWith('s') && !m.has(`${w}s`)) m.set(`${w}s`, { kin, gender });
      }
    };
    add(any);
    if (f !== mm) { add(f, 'f'); add(mm, 'm'); } else add(f);
  }
  m.set('aunts', { kin: 'auntuncle', gender: 'f' }); m.set('uncles', { kin: 'auntuncle', gender: 'm' });
  m.set('nieces', { kin: 'niecenephew', gender: 'f' }); m.set('nephews', { kin: 'niecenephew', gender: 'm' });
  m.set('in-laws', { kin: 'parentinlaw' }); m.set('inlaws', { kin: 'parentinlaw' });
  return m;
})();
const IN_LAWS: Kin[] = ['parentinlaw', 'childinlaw', 'siblinginlaw'];

const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
const monthOf = (w: string) => MONTHS.findIndex((m) => m === w.toLowerCase() || (w.length >= 3 && m.startsWith(w.toLowerCase().replace(/\.$/, '')))) + 1;
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

export interface Natural {
  /** how it was understood, shown above the results: "Sarah Prow’s pets" */
  label: string;
  test: (p: Person) => boolean;
  /** text left over for ordinary word search */
  rest: string;
  /** for upcoming birthdays: soonest first */
  order?: (p: Person) => number;
  /** a line under each result ("Jan 15 · in 24 days · turns 75") */
  note?: (p: Person) => string;
}

const norm = (s: string) => s.toLowerCase().replace(/[’]/g, "'").replace(/\s+/g, ' ').trim();

/** People a name could mean: full name, first + last, first name, nickname. "my" / "me" = you. */
export function resolveName(db: Database, name: string): Person[] {
  const n = norm(name).replace(/^the /, '');
  if (/^(my|me|i|mine|your|you)$/.test(n)) return db.people.filter((p) => p.id === db.selfId);
  const full = (p: Person) => [p.firstName, p.middleName, p.lastName].filter(Boolean).join(' ').toLowerCase();
  const fl = (p: Person) => [p.firstName, p.lastName].filter(Boolean).join(' ').toLowerCase();
  const tiers: ((p: Person) => boolean)[] = [
    (p) => full(p) === n || fl(p) === n || displayName(p).toLowerCase() === n,
    (p) => (p.nickname || '').toLowerCase() === n || `${(p.nickname || '').toLowerCase()} ${p.lastName.toLowerCase()}` === n,
    (p) => p.firstName.toLowerCase() === n,
  ];
  for (const t of tiers) {
    const hit = db.people.filter(t);
    if (hit.length) return hit;
  }
  return [];
}

/** Who someone is linked to directly, with the word for each. */
function directLinks(db: Database, ownerId: string): { id: string; word: string }[] {
  const out: { id: string; word: string }[] = [];
  const seen = new Set<string>();
  for (const r of db.relationships) {
    if (r.fromId === ownerId) { out.push({ id: r.toId, word: r.type }); seen.add(r.pairId || r.id); }
  }
  for (const r of db.relationships) {
    if (r.toId !== ownerId || seen.has(r.pairId || r.id)) continue;
    const inv = db.relationshipTypes.find((t) => t.name.toLowerCase() === r.type.toLowerCase())?.inverse;
    if (inv) out.push({ id: r.fromId, word: inv });
  }
  return out;
}

/**
 * A test for "<owner>'s <phrase>": pets, family words, coworkers / classmates…, any other link word.
 * Null when the phrase isn't one of these.
 */
function relationTest(db: Database, ownerIds: string[], phrase: string): ((p: Person) => boolean) | null {
  const ph = norm(phrase);
  const linked = new Map<string, string[]>(); // personId → link words (to any owner)
  for (const o of ownerIds) for (const l of directLinks(db, o)) linked.set(l.id, [...(linked.get(l.id) || []), l.word]);

  // pets / dogs / cats
  if (/^(pets?|animals?)$/.test(ph)) return (p) => p.kind === 'pet' && linked.has(p.id);
  const sp = ph.replace(/s$/, '');
  if (db.people.some((p) => p.kind === 'pet' && (p.species || '').toLowerCase() === sp))
    return (p) => p.kind === 'pet' && linked.has(p.id) && (p.species || '').toLowerCase() === sp;

  // everyone they're linked to
  if (/^(people|links|connections|everyone|contacts)$/.test(ph)) return (p) => linked.has(p.id);

  // family / relatives: linked as family, or worked out through the family
  const kinTo = (o: string, p: Person): Kin | null => {
    const direct = directLinks(db, o).find((l) => l.id === p.id && kinOf(db, l.word));
    if (direct) return kinOf(db, direct.word);
    if (p.kind === 'pet') return null;
    const w = inferKinWord(db, o, p.id);
    return w ? parseKin(w)?.kin ?? null : null;
  };
  if (/^(family|relatives|relations|family members|kin)$/.test(ph))
    return (p) => p.kind !== 'pet' && ownerIds.some((o) => o !== p.id && !!kinTo(o, p));
  const kw = KIN_WORD.get(ph) || (ph === 'in-laws' || ph === 'in laws' ? { kin: 'parentinlaw' as Kin } : undefined);
  if (kw) {
    const kins = ph.includes('law') && !ph.match(/mother|father|sister|brother|son|daughter|parent|child|sibling/) ? IN_LAWS : [kw.kin];
    return (p) => p.kind !== 'pet' && ownerIds.some((o) => {
      if (o === p.id) return false;
      const k = kinTo(o, p);
      if (!k || !kins.includes(k)) return false;
      if (!kw.gender) return true;
      return genderOf(db, p.id) === kw.gender;
    });
  }

  // coworkers, classmates, teammates, students… worked out from places
  const { q, rest } = parseConnectionQuery(ph, true);
  if (q && !rest.trim()) return (p) => ownerIds.some((o) => o !== p.id && matchesConnectionFrom(db, o, p.id, q).length > 0);

  // any other link word: friends, neighbors, mentor…
  const want = [ph, ph.replace(/s$/, ''), ph.replace(/ies$/, 'y')];
  const known = [...linked.values()].flat().some((w) => want.includes(w.toLowerCase()));
  if (known) return (p) => (linked.get(p.id) || []).some((w) => want.includes(w.toLowerCase()));
  return null;
}

/** Who carries a family name, now or before. */
function familyOf(db: Database, surname: string): Person[] {
  const s = surname.toLowerCase();
  return db.people.filter((p) => p.kind !== 'pet' && (p.lastName.toLowerCase() === s || previousNamesText(p).toLowerCase().split(/\s+/).includes(s)));
}

export function parseNatural(db: Database, text: string): Natural | null {
  const t = norm(text);
  if (!t) return null;

  // ---- birthdays
  const bd = parseBirthdays(db, t);
  if (bd) return { ...bd, note: birthdayNote };
  return parsePeople(db, t);
}

function parseBirthdays(db: Database, t: string): Natural | null {
  const living = (p: Person) => !passedAway(db, p.id);
  let m = t.match(/^(?:(?:birthdays?|bdays?|born)\s+(?:in|during)\s+([a-z]+\.?)|([a-z]+)\s+(?:birthdays?|bdays?))(.*)$/);
  if (m) {
    const mo = monthOf(m[1] || m[2]);
    if (mo) {
      return {
        label: `Birthdays in ${cap(MONTHS[mo - 1])}`, rest: m[3],
        test: (p) => { const parts = p.birthday.split('-'); return !!p.birthday && Number(parts[parts.length - 2]) === mo; },
        order: (p) => Number(p.birthday.split('-').pop()),
      };
    }
  }
  m = t.match(/^(?:upcoming\s+)?(?:birthdays?|bdays?)\s+(?:(?:in|within|over)\s+(?:the\s+)?(?:next|coming)\s+(\d+)\s*(days?|weeks?|months?)|(this|next)\s+(week|month)|(today|tomorrow)|(coming up|soon))(.*)$/)
    || t.match(/^(upcoming)\s+(birthdays?)(.*)$/);
  if (m) {
    let days = 30, label = 'Birthdays in the next 30 days', rest = '';
    if (m[1] === 'upcoming') rest = m[3];
    else {
      rest = m[7] || '';
      if (m[1]) {
        const n = Number(m[1]);
        days = /week/.test(m[2]) ? n * 7 : /month/.test(m[2]) ? n * 30 : n;
        label = `Birthdays in the next ${n} ${m[2].replace(/s$/, '')}${n === 1 ? '' : 's'}`;
      } else if (m[3]) {
        const now = new Date();
        if (m[4] === 'week') {
          const toSun = 6 - now.getDay();
          days = m[3] === 'this' ? toSun : toSun + 7;
          label = `Birthdays ${m[3]} week`;
          if (m[3] === 'next') return { label, rest, test: (p) => living(p) && inDays(p, toSun + 1, toSun + 7), order: until };
        } else {
          const mo = now.getMonth() + (m[3] === 'next' ? 2 : 1);
          const mm = ((mo - 1) % 12) + 1;
          return { label: `Birthdays in ${cap(MONTHS[mm - 1])}`, rest, test: (p) => { const parts = p.birthday.split('-'); return !!p.birthday && Number(parts[parts.length - 2]) === mm; }, order: until };
        }
      } else if (m[5]) {
        const d = m[5] === 'today' ? 0 : 1;
        return { label: `Birthdays ${m[5]}`, rest, test: (p) => living(p) && inDays(p, d, d), order: until };
      }
    }
    return { label, rest, test: (p) => living(p) && inDays(p, 0, days), order: until };
  }
  return null;
}

function parsePeople(db: Database, t: string): Natural | null {
  let m: RegExpMatchArray | null;
  // ---- "the Prow family", "Prow family pets", "Prow family's kids"
  m = t.match(/^(?:the\s+)?([\p{L}'-]+)\s+family(?:'s)?(?:\s+(.+))?$/u);
  if (m && m[1] !== 'my' && m[1] !== 'your') {
    const seed = familyOf(db, m[1]);
    if (seed.length) {
      const name = `${cap(m[1])} family`;
      const ids = seed.map((p) => p.id);
      if (m[2]) {
        const test = relationTest(db, ids, m[2]);
        if (test) return { label: `${name}’s ${m[2]}`, rest: '', test };
      } else {
        const close = relationTest(db, ids, 'spouse');
        const partner = relationTest(db, ids, 'partner');
        const kids = relationTest(db, ids, 'children');
        const pets = relationTest(db, ids, 'pets');
        const set = new Set(ids);
        return { label: `The ${name}`, rest: '', test: (p) => set.has(p.id) || !!close?.(p) || !!partner?.(p) || !!kids?.(p) || !!pets?.(p) };
      }
    }
  }

  // ---- "Sarah's pets", "my coworkers", "children of Barb"
  const forms: [string, string][] = [];
  m = t.match(/^(.+?)'s?\s+(.+)$/);
  if (m && /'/.test(t)) forms.push([m[1], m[2]]);
  m = t.match(/^(my|your)\s+(.+)$/);
  if (m) forms.push([m[1], m[2]]);
  m = t.match(/^(.+?)\s+of\s+(.+)$/);
  if (m) forms.push([m[2], m[1]]);
  for (const [who, what] of forms) {
    const owners = resolveName(db, who);
    if (!owners.length) continue;
    const test = relationTest(db, owners.map((p) => p.id), what);
    if (!test) continue;
    const label = owners[0].id === db.selfId ? `Your ${what}`
      : owners.length > 1 ? `${cap(what)} of anyone named ${cap(who)} (${owners.length} people)` : `${displayName(owners[0])}’s ${what}`;
    return { label, rest: '', test };
  }
  return null;
}

const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
function birthdayNote(p: Person): string {
  if (!p.birthday) return '';
  const parts = p.birthday.split('-');
  const mo = Number(parts[parts.length - 2]), d = Number(parts[parts.length - 1]);
  const days = daysUntilAnniversary(p.birthday);
  const when = days === 0 ? 'today' : days === 1 ? 'tomorrow' : days !== null && days <= 60 ? `in ${days} days` : '';
  const year = p.birthday.startsWith('--') ? null : Number(parts[0]);
  const turns = year && days !== null ? new Date(Date.now() + days * 86400000).getFullYear() - year : null;
  return [`${MON[mo - 1]} ${d}`, when, turns && p.kind !== 'pet' ? `turns ${turns}` : turns ? `${turns} years old` : ''].filter(Boolean).join(' · ');
}

const until = (p: Person) => daysUntilAnniversary(p.birthday) ?? 999;
const inDays = (p: Person, from: number, to: number) => {
  const d = daysUntilAnniversary(p.birthday);
  return d !== null && d >= from && d <= to;
};
