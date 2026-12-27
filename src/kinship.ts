import type { Database, Person, RelationshipType } from './types';

/**
 * Family relationships in a canonical form, so words like "Mom", "Grandson" or
 * "Sister-in-law" can be reasoned about (generations, inferred links).
 */
export type Kin =
  | 'parent' | 'child' | 'sibling' | 'spouse' | 'partner' | 'exspouse'
  | 'grandparent' | 'grandchild' | 'greatgrandparent' | 'greatgrandchild'
  | 'auntuncle' | 'niecenephew' | 'cousin'
  | 'parentinlaw' | 'childinlaw' | 'siblinginlaw' | 'inlaw'
  | 'stepparent' | 'stepchild' | 'stepsibling'
  | 'godparent' | 'godchild'
  | 'pet' | 'owner';

/** She / he / they ('x': neutral words always); undefined = not known. */
export type Gender = 'f' | 'm' | 'x' | undefined;

const GENERATION: Record<Kin, number> = {
  parent: -1, child: 1, sibling: 0, spouse: 0, partner: 0, exspouse: 0,
  grandparent: -2, grandchild: 2, greatgrandparent: -3, greatgrandchild: 3,
  auntuncle: -1, niecenephew: 1, cousin: 0,
  parentinlaw: -1, childinlaw: 1, siblinginlaw: 0, inlaw: 0,
  stepparent: -1, stepchild: 1, stepsibling: 0,
  godparent: -1, godchild: 1,
  pet: 0, owner: 0,
};

const INVERSE: Record<Kin, Kin> = {
  parent: 'child', child: 'parent', sibling: 'sibling', spouse: 'spouse', partner: 'partner', exspouse: 'exspouse',
  grandparent: 'grandchild', grandchild: 'grandparent', greatgrandparent: 'greatgrandchild', greatgrandchild: 'greatgrandparent',
  auntuncle: 'niecenephew', niecenephew: 'auntuncle', cousin: 'cousin',
  parentinlaw: 'childinlaw', childinlaw: 'parentinlaw', siblinginlaw: 'siblinginlaw', inlaw: 'inlaw',
  stepparent: 'stepchild', stepchild: 'stepparent', stepsibling: 'stepsibling',
  godparent: 'godchild', godchild: 'godparent',
  pet: 'owner', owner: 'pet',
};

/** The word for a relationship: [neutral, female, male]. */
const WORDS: Record<Kin, [string, string, string]> = {
  parent: ['Parent', 'Mother', 'Father'],
  child: ['Child', 'Daughter', 'Son'],
  sibling: ['Sibling', 'Sister', 'Brother'],
  spouse: ['Spouse', 'Wife', 'Husband'],
  partner: ['Partner', 'Partner', 'Partner'],
  exspouse: ['Ex-spouse', 'Ex-wife', 'Ex-husband'],
  grandparent: ['Grandparent', 'Grandmother', 'Grandfather'],
  grandchild: ['Grandchild', 'Granddaughter', 'Grandson'],
  greatgrandparent: ['Great-grandparent', 'Great-grandmother', 'Great-grandfather'],
  greatgrandchild: ['Great-grandchild', 'Great-granddaughter', 'Great-grandson'],
  auntuncle: ['Aunt/Uncle', 'Aunt', 'Uncle'],
  niecenephew: ['Niece/Nephew', 'Niece', 'Nephew'],
  cousin: ['Cousin', 'Cousin', 'Cousin'],
  parentinlaw: ['Parent-in-law', 'Mother-in-law', 'Father-in-law'],
  childinlaw: ['Child-in-law', 'Daughter-in-law', 'Son-in-law'],
  siblinginlaw: ['Sibling-in-law', 'Sister-in-law', 'Brother-in-law'],
  inlaw: ['In-law', 'In-law', 'In-law'],
  stepparent: ['Step-parent', 'Stepmother', 'Stepfather'],
  stepchild: ['Step-child', 'Stepdaughter', 'Stepson'],
  stepsibling: ['Step-sibling', 'Stepsister', 'Stepbrother'],
  godparent: ['Godparent', 'Godmother', 'Godfather'],
  godchild: ['Godchild', 'Goddaughter', 'Godson'],
  pet: ['Pet', 'Pet', 'Pet'],
  owner: ['Owner', 'Owner', 'Owner'],
};

/** Does this relationship have different words for women and men (Sister / Brother)? */
export const kinGendered = (k: Kin) => WORDS[k][1] !== WORDS[k][2];

/** A stored relationship word said for someone of gender `g`: "Brother" for a woman → "Sister". */
/** One of the standard words ("Brother", "Sibling") — not "Half-brother" or "Twin sister". */
function canonical(word: string, k: Kin): boolean {
  const w = word.trim().toLowerCase();
  return WORDS[k].some((x) => x.toLowerCase() === w);
}

/**
 * The word to use once someone's gender is set: "Sibling" or "Brother" for a woman → "Sister";
 * for 'x' (they) → "Sibling". Words with more in them ("Half-brother") are left alone.
 */
export function regender(word: string, g: Exclude<Gender, undefined>): string {
  const k = parseKin(word);
  if (!k || !kinGendered(k.kin) || !canonical(word, k.kin)) return word;
  const want = kinWord(k.kin, g);
  return want.toLowerCase() === word.trim().toLowerCase() ? word : want;
}

/** A neutral word made specific when the gender is known: "Sibling" for a woman → "Sister". */
export function genderedWord(word: string, g: Gender): string {
  const k = parseKin(word);
  if (!g || g === 'x' || !k || k.gender || !kinGendered(k.kin) || !canonical(word, k.kin)) return word;
  return kinWord(k.kin, g);
}

export function kinWord(k: Kin, g: Gender): string {
  const w = WORDS[k];
  return g === 'f' ? w[1] : g === 'm' ? w[2] : w[0];
}

const FEMALE = /\b(mother|mom|mum|mama|mommy|daughter|sister|wife|grandmother|grandma|granny|nana|granddaughter|aunt|auntie|niece|girlfriend|fianc[eé]e|stepmother|stepdaughter|stepsister|godmother|goddaughter|ex-wife|mrs|ms|miss)\b/;
const MALE = /\b(father|dad|daddy|papa|son|brother|husband|grandfather|grandpa|gramps|grandson|uncle|nephew|boyfriend|fianc[eé]|stepfather|stepson|stepbrother|godfather|godson|ex-husband|mr)\b/;

/**
 * A relationship type's other word without a gender ("Son" → "Child"): the list keeps "Mom ↔ Child",
 * and the right word for each person (Son, Daughter) is picked when a link is made.
 */
export function neutralWord(word: string): string {
  const k = parseKin(word);
  return k?.gender && kinGendered(k.kin) ? kinWord(k.kin, undefined) : word;
}

/** Read a relationship word: "Grandson" → grandchild, male. Unknown words → null. */
export function parseKin(name: string): { kin: Kin; gender: Gender } | null {
  const s = name.trim().toLowerCase().replace(/[’']/g, '').replace(/\s+/g, ' ');
  if (!s) return null;
  // "Aunt/Uncle", "Niece/Nephew": both forms named = no gender (it was read as female).
  const plain = s.replace(/-in-law|in law/g, ' ').replace(/[^a-z ]/g, ' ');
  const isF = FEMALE.test(plain), isM = MALE.test(plain);
  const gender: Gender = isF && !isM ? 'f' : isM && !isF ? 'm' : undefined;
  const has = (re: RegExp) => re.test(s);
  const inLaw = has(/in[- ]?law/);
  const great = has(/great|gg-?/);
  let kin: Kin | null = null;
  if (has(/^pet$|^pets$/)) kin = 'pet';
  else if (has(/^owner$|^human$|^pet parent$/)) kin = 'owner';
  else if (has(/god ?(mother|father|parent)/)) kin = 'godparent';
  else if (has(/god ?(daughter|son|child)/)) kin = 'godchild';
  else if (has(/^ex|divorced/)) kin = has(/spouse|wife|husband/) ? 'exspouse' : null;
  else if (has(/step ?-?(mother|father|parent|mom|dad)/)) kin = 'stepparent';
  else if (has(/step ?-?(daughter|son|child|kid)/)) kin = 'stepchild';
  else if (has(/step ?-?(sister|brother|sibling)/)) kin = 'stepsibling';
  else if (inLaw) {
    if (has(/mother|father|parent/)) kin = 'parentinlaw';
    else if (has(/daughter|son|child/)) kin = 'childinlaw';
    else if (has(/sister|brother|sibling/)) kin = 'siblinginlaw';
    else kin = 'inlaw';
  } else if (has(/grand ?(mother|father|parent|ma|pa|mom|dad)|granny|nana|gramps|grandma|grandpa/)) kin = great ? 'greatgrandparent' : 'grandparent';
  else if (has(/grand ?(daughter|son|child|kid)/)) kin = great ? 'greatgrandchild' : 'grandchild';
  else if (has(/aunt|uncle/)) kin = 'auntuncle';
  else if (has(/niece|nephew/)) kin = 'niecenephew';
  else if (has(/cousin/)) kin = 'cousin';
  else if (has(/^(mother|father|parent|mom|mum|dad|mama|papa|mommy|daddy)s?$|birth (mother|father|parent)|adoptive (mother|father|parent)/)) kin = 'parent';
  else if (has(/^(daughter|son|child|kid|children)s?$|adopted (daughter|son|child)/)) kin = 'child';
  else if (has(/^(sister|brother|sibling|twin)s?$|half[- ]?(sister|brother|sibling)|twin (sister|brother)/)) kin = 'sibling';
  else if (has(/^(spouse|wife|husband)$/)) kin = 'spouse';
  else if (has(/^(partner|life partner|fianc[eé]e?|fianc[eé]\(e\)|domestic partner)$/)) kin = 'partner';
  return kin ? { kin, gender } : null;
}

export const kinGeneration = (k: Kin) => GENERATION[k];
export const kinInverse = (k: Kin) => INVERSE[k];

/** A sensible definition for a relationship word typed for the first time. */
export function guessType(name: string): Omit<RelationshipType, 'name'> {
  const k = parseKin(name);
  if (!k) return { inverse: '', family: false, generation: 0 };
  const chosen = k.kin === 'godparent' || k.kin === 'godchild' ? { chosen: true } : {};
  return { inverse: kinWord(INVERSE[k.kin], undefined), family: true, generation: GENERATION[k.kin], ...chosen };
}

/** Canonical form of a stored relationship word (default or user-made). */
export function kinOf(db: Database, type: string): Kin | null {
  const t = db.relationshipTypes.find((x) => x.name.toLowerCase() === type.toLowerCase());
  if (t && !t.family) return null;
  return parseKin(type)?.kin ?? null;
}

const TITLE_F = /^(mrs|ms|miss)\.?$/i;
const TITLE_M = /^(mr|fr)\.?$/i;

/** Gender as far as the data says (how others refer to them, or their title). */
export function genderOf(db: Database, personId: string): Gender {
  const p = db.people.find((x) => x.id === personId);
  if (p?.gender) return p.gender;
  if (p?.title && TITLE_F.test(p.title)) return 'f';
  if (p?.title && TITLE_M.test(p.title)) return 'm';
  let f = 0, m = 0;
  for (const r of db.relationships) {
    if (r.toId !== personId) continue;
    const g = parseKin(r.type)?.gender;
    if (g === 'f') f++;
    else if (g === 'm') m++;
  }
  // Only when the words agree: mixed signals (a link saved the wrong way round) say nothing.
  return f && !m ? 'f' : m && !f ? 'm' : undefined;
}

/** What `otherId` is to `personId`, by kin (both stored directions considered). */
export function kinLinks(db: Database, personId: string): { otherId: string; kin: Kin }[] {
  const out: { otherId: string; kin: Kin }[] = [];
  const seenPairs = new Set<string>();
  for (const r of db.relationships) {
    if (r.fromId !== personId) continue;
    seenPairs.add(r.pairId || r.id);
    const k = kinOf(db, r.type);
    if (k) out.push({ otherId: r.toId, kin: k });
  }
  for (const r of db.relationships) {
    if (r.toId !== personId || seenPairs.has(r.pairId || r.id)) continue;
    const k = kinOf(db, r.type);
    if (k) out.push({ otherId: r.fromId, kin: INVERSE[k] });
  }
  return out;
}

/** "Y is X's b, X is P's a" → what Y is to P. Only compositions that are nearly always right. */
const COMPOSE: Partial<Record<Kin, Partial<Record<Kin, Kin>>>> = {
  parent: { parent: 'grandparent', sibling: 'auntuncle', child: 'sibling', grandparent: 'greatgrandparent' },
  child: { child: 'grandchild', spouse: 'childinlaw', sibling: 'child', grandchild: 'greatgrandchild' },
  sibling: { child: 'niecenephew', sibling: 'sibling', parent: 'parent', spouse: 'siblinginlaw', grandparent: 'grandparent' },
  spouse: { parent: 'parentinlaw', sibling: 'siblinginlaw' },
  grandparent: { parent: 'greatgrandparent' },
  grandchild: { sibling: 'grandchild', child: 'greatgrandchild' },
  auntuncle: { child: 'cousin' },
  // (A cousin's parent isn't always your aunt or uncle: "cousin" is often a 2nd or 3rd cousin.)
  cousin: { sibling: 'cousin' },
  niecenephew: { sibling: 'niecenephew' },
};

/**
 * What `bId` is to `aId` when they aren't linked directly, worked out through the family
 * (my mother's mother → Grandmother). Up to three steps; null when it can't be said safely.
 */
export function inferKinWord(db: Database, aId: string, bId: string): string | null {
  const seen = new Map<string, Kin>();
  let frontier: { id: string; kin: Kin }[] = kinLinks(db, aId).map((l) => ({ id: l.otherId, kin: l.kin }));
  for (let depth = 0; depth < 3 && frontier.length; depth++) {
    const next: { id: string; kin: Kin }[] = [];
    for (const f of frontier) {
      if (f.id === aId || seen.has(f.id)) continue;
      seen.set(f.id, f.kin);
      if (f.id === bId) return kinWord(f.kin, genderOf(db, bId));
      for (const l of kinLinks(db, f.id)) {
        const k = COMPOSE[f.kin]?.[l.kin];
        if (k) next.push({ id: l.otherId, kin: k });
      }
    }
    frontier = next;
  }
  return null;
}

export interface SuggestedLink {
  key: string;
  aId: string;
  bId: string;
  /** what b is to a, and what a is to b */
  aToB: string;
  /** the kind of link b is to a (for offering Sister / Brother when b's gender isn't known) */
  kin?: Kin;
  bToA: string;
  via: string; // person id the inference went through
  /** Usually right but worth asking ("is your father's wife also your mother?"), with other answers. */
  likely?: boolean;
  alts?: { label: string; aToB: string; bToA: string }[];
}

/**
 * Links that are usually true in a family but not always (step-parents, adoption, earlier
 * marriages), so they're asked as questions: "Y is X's b, X is P's a" → probably P's k.
 */
const LIKELY: Partial<Record<Kin, Partial<Record<Kin, { kin: Kin; alts: Kin[] }>>>> = {
  // my parent's spouse/partner is probably my other parent
  parent: { spouse: { kin: 'parent', alts: ['stepparent'] }, partner: { kin: 'parent', alts: ['stepparent'] } },
  // the other parent of my child is probably my spouse
  // the other parent of my child is probably my spouse; my child's grandparent is probably my
  // parent (or my spouse's); my child's aunt or uncle is probably my sibling (or my spouse's)
  child: {
    parent: { kin: 'spouse', alts: ['partner', 'exspouse'] },
    grandparent: { kin: 'parent', alts: ['parentinlaw'] },
    auntuncle: { kin: 'sibling', alts: ['siblinginlaw'] },
  },
  // my spouse's child is probably my child too
  spouse: { child: { kin: 'child', alts: ['stepchild'] } },
  partner: { child: { kin: 'child', alts: ['stepchild'] } },
};

export const suggestionKey = (aId: string, bId: string) => [aId, bId].sort().join('|');

/**
 * Family links that follow from the ones already there: "the child of my aunt is my cousin".
 * Only between people with no link yet, and not ones the user dismissed.
 */
export function suggestLinks(db: Database, personIds?: string[], unsure = false): SuggestedLink[] {
  const pets = new Set(db.people.filter((p) => p.kind === 'pet').map((p) => p.id));
  const linked = new Set(db.relationships.map((r) => suggestionKey(r.fromId, r.toId)));
  // Answered "don't know": left out, or (unsure = true) the only ones returned, to answer later.
  const unsureKeys = new Set(db.unsureSuggestions || []);
  const dismissed = new Set([...(db.dismissedSuggestions || []), ...(unsure ? [] : unsureKeys)]);
  const cache = new Map<string, { otherId: string; kin: Kin }[]>();
  const links = (id: string) => { let l = cache.get(id); if (!l) { l = kinLinks(db, id); cache.set(id, l); } return l; };
  const out = new Map<string, SuggestedLink>();
  const people: Person[] = personIds ? db.people.filter((p) => personIds.includes(p.id)) : db.people;
  for (const p of people) {
    if (p.kind === 'pet') continue;
    for (const { otherId: x, kin: a } of links(p.id)) {
      if (pets.has(x)) continue;
      for (const { otherId: y, kin: b } of links(x)) {
        if (y === p.id) continue;
        if (pets.has(y)) {
          // A pet of your spouse or partner is probably yours too: ask.
          if ((a === 'spouse' || a === 'partner') && b === 'pet') {
            const key = suggestionKey(p.id, y);
            if (linked.has(key) || dismissed.has(key) || out.has(key)) continue;
            out.set(key, { key, aId: p.id, bId: y, via: x, aToB: 'Pet', bToA: 'Owner', likely: true, alts: [] });
          }
          continue;
        }
        const k = COMPOSE[a]?.[b];
        const likely = k ? undefined : LIKELY[a]?.[b];
        if (!k && !likely) continue;
        const key = suggestionKey(p.id, y);
        // A sure link replaces a question about the same pair; otherwise the first one found stays.
        if (linked.has(key) || dismissed.has(key) || (out.has(key) && (likely || !out.get(key)!.likely))) continue;
        const gy = genderOf(db, y), gp = genderOf(db, p.id);
        const kk = (k || likely!.kin);
        out.set(key, {
          key, aId: p.id, bId: y, via: x,
          aToB: kinWord(kk, gy),
          kin: kk,
          bToA: kinWord(INVERSE[kk], gp),
          ...(likely ? {
            likely: true,
            alts: likely.alts.map((alt) => ({ label: kinWord(alt, gy), aToB: kinWord(alt, gy), bToA: kinWord(INVERSE[alt], gp) })),
          } : {}),
        });
      }
    }
  }
  return [...out.values()].filter((x) => !unsure || unsureKeys.has(x.key));
}

/** Relationship words to add to Settings for a suggestion that uses new ones. */
export function typesFor(db: Database, words: string[]): RelationshipType[] {
  const have = new Set(db.relationshipTypes.map((t) => t.name.toLowerCase()));
  const add: RelationshipType[] = [];
  for (const w of words) {
    if (have.has(w.toLowerCase())) continue;
    have.add(w.toLowerCase());
    add.push({ name: w, ...guessType(w) });
  }
  return add;
}

/** Family ties you're born into: they start when the younger of the two was born. */
const FROM_BIRTH: Kin[] = ['parent', 'child', 'sibling', 'grandparent', 'grandchild', 'greatgrandparent', 'greatgrandchild', 'auntuncle', 'niecenephew', 'cousin'];
const fullBirthday = (p?: Person) => (p?.birthday && !p.birthday.startsWith('--') ? p.birthday : '');

/**
 * When a family link began, if it began at a birth: "Kim is Adam's Cousin" → the later of
 * the two birthdays (the younger person's birth). Null when that isn't known or doesn't apply
 * (spouses, in-laws, step-family, friends).
 */
export function birthStart(db: Database, aId: string, bId: string, type: string): { date: string; person: Person } | null {
  const k = kinOf(db, type) ?? parseKin(type)?.kin ?? null;
  if (!k || !FROM_BIRTH.includes(k)) return null;
  const a = db.people.find((p) => p.id === aId), b = db.people.find((p) => p.id === bId);
  const ab = fullBirthday(a), bb = fullBirthday(b);
  const gen = GENERATION[k];
  if (gen > 0) return bb ? { date: bb, person: b! } : null; // b is younger
  if (gen < 0) return ab ? { date: ab, person: a! } : null; // a is younger
  if (!ab || !bb) return null; // same generation: need both to know who is younger
  return ab > bb ? { date: ab, person: a! } : { date: bb, person: b! };
}

/**
 * People on the pet side of a Pet / Owner link ("Biscuit is Julie's Pet", "Julie is Biscuit's
 * Owner") who are still marked as a person: they were added before being linked. You never are.
 */
export function petsByLinks(db: Database): Set<string> {
  const out = new Set<string>();
  for (const r of db.relationships) {
    const k = kinOf(db, r.type);
    const pet = k === 'pet' ? r.toId : k === 'owner' ? r.fromId : '';
    const p = pet ? db.people.find((x) => x.id === pet) : undefined;
    if (p && p.id !== db.selfId && p.kind === 'person' && !p.kindSetByHand) out.add(p.id);
  }
  return out;
}

/** Mark them as pets (names and everything else kept). Same database back if none. */
/**
 * What link words say about people, saved on them (run after every link change and on load):
 * someone called Dog / Cat… is a pet; someone called Mother / Wife / Aunt is 'f' and Son / Husband /
 * Uncle 'm' — only when their gender isn't set yet (a choice on the profile wins) and the words
 * agree (mixed words set nothing).
 */
export function withLinkFacts(db0: Database): Database {
  const db = withoutSpareRelatives(db0);
  const ids = petsByLinks(db);
  const gendered = new Map<string, 'f' | 'm'>();
  for (const p of db.people) {
    if (p.gender || p.genderSetByHand) continue;
    const g = genderOf(db, p.id);
    if (g === 'f' || g === 'm') gendered.set(p.id, g);
  }
  if (!ids.size && !gendered.size) return db;
  return { ...db, people: db.people.map((p) => (ids.has(p.id) || gendered.has(p.id)
    ? { ...p, ...(ids.has(p.id) ? { kind: 'pet' as const } : {}), ...(gendered.has(p.id) ? { gender: gendered.get(p.id) } : {}) } : p)) };
}
/**
 * "Relative" is a placeholder (from "These are one family"). Once two people have a real family
 * word between them (Son / Father), their Relative link goes (v3.17) — one link per pair.
 */
export function withoutSpareRelatives(db: Database): Database {
  const isRel = (t: string) => /^relative$/i.test(t.trim());
  const pairOf = (a: string, b: string) => (a < b ? `${a}|${b}` : `${b}|${a}`);
  const real = new Set(db.relationships.filter((r) => !isRel(r.type) && db.relationshipTypes.some((t) => t.family && t.name.toLowerCase() === r.type.toLowerCase()))
    .map((r) => pairOf(r.fromId, r.toId)));
  const drop = db.relationships.filter((r) => isRel(r.type) && real.has(pairOf(r.fromId, r.toId))).map((r) => r.id);
  if (!drop.length) return db;
  const t = new Date().toISOString();
  const deleted = { ...db.deleted };
  for (const id of drop) deleted[id] = t;
  return { ...db, relationships: db.relationships.filter((r) => !drop.includes(r.id)), deleted };
}

/** @deprecated name kept for callers: see withLinkFacts. */
export const withLinkedPets = withLinkFacts;

/**
 * Two people who were a couple and aren't now: linked as exes, or married with a Divorce /
 * Separation on the timeline, or a marriage link that ended while both were still alive.
 */
export function divorcedPair(db: Database, a: string, b: string): boolean {
  const between = db.relationships.filter((r) => (r.fromId === a && r.toId === b) || (r.fromId === b && r.toId === a));
  const kins = between.map((r) => kinOf(db, r.type));
  if (kins.includes('exspouse')) return true;
  if (!kins.some((k) => k === 'spouse' || k === 'partner')) return false;
  if (db.timeline.some((t) => /divorc|separat/i.test(t.eventType || '') && ((t.personId === a && t.withId === b) || (t.personId === b && t.withId === a)))) return true;
  const died = (id: string) => db.timeline.some((t) => t.personId === id && t.eventType === 'Passed away');
  return between.some((r) => (kinOf(db, r.type) === 'spouse' || kinOf(db, r.type) === 'partner') && !!r.end && r.end !== 'present') && !died(a) && !died(b);
}
