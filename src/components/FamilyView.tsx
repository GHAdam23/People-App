import { FamilyEditor } from './FamilyEditor';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { useDB } from '../store';
import type { Database, Person } from '../types';
import { divorcedPair, genderOf, inferKinWord, kinLinks, kinOf, type Kin } from '../kinship';
import { ageText, birthPosition, birthSurname, displayName, fullNameIn, shortNameIn, isOlder, lifeYears, siblingGroup } from '../util';
import { BirthOrderDialog } from './BirthOrder';
import { linksFor, SuggestedLinks } from './Relationships';
import { Avatar } from './ui';
import { PawIcon } from './icons';
import { FamilyMap, familyHouseholds, type FamilyMapData } from './FamilyMap';

interface FamilyGraph {
  members: Map<string, number>; // personId → generation (0 = focus)
  edges: { a: string; b: string; kind: 'parent' | 'partner' | 'sibling' | 'other' | 'pet' | 'chosen'; label: string }[];
  /** family by choice (godchild, mentee…): placed in their generation, off to the side, no line */
  chosen: Set<string>;
}
const petCache = new WeakMap<Database, Set<string>>();
function petIds(db: Database): Set<string> {
  let s = petCache.get(db);
  if (!s) { s = new Set(db.people.filter((p) => p.kind === 'pet').map((p) => p.id)); petCache.set(db, s); }
  return s;
}

const isFamily = (db: Database, type: string) =>
  db.relationshipTypes.find((t) => t.name.toLowerCase() === type.toLowerCase());

/**
 * Walk family-type links outward from one person, assigning generations. Chosen family
 * (godchild, mentee…) of anyone in the family is included but not walked through, so their
 * own relatives stay out; `withChosen: false` leaves them out altogether.
 */
export function buildFamily(db: Database, focusId: string, withChosen = true): FamilyGraph {
  const members = new Map<string, number>([[focusId, 0]]);
  const queue = [focusId];
  const edges: FamilyGraph['edges'] = [];
  const seen = new Set<string>();
  const chosen = new Set<string>();
  while (queue.length) {
    const id = queue.shift()!;
    const g = members.get(id)!;
    if (chosen.has(id)) continue;
    for (const r of db.relationships) {
      if (r.fromId !== id && r.toId !== id) continue;
      const t = isFamily(db, r.type);
      if (!t?.family) continue;
      if (t.chosen && !withChosen) continue;
      // generation of `to` relative to `from` is t.generation
      const otherId = r.fromId === id ? r.toId : r.fromId;
      const otherGen = r.fromId === id ? g + t.generation : g - t.generation;
      if (!members.has(otherId)) {
        members.set(otherId, otherGen);
        if (t.chosen) chosen.add(otherId);
        queue.push(otherId);
      }
      if (t.chosen) {
        const key = r.pairId || r.id;
        if (!seen.has(key)) { seen.add(key); edges.push({ a: r.fromId, b: r.toId, kind: 'chosen', label: t.name }); }
        continue;
      }
      const key = [r.fromId, r.toId].sort().join('|') + (r.pairId || r.id);
      if (seen.has(key) || (r.pairId && seen.has(r.pairId))) continue;
      seen.add(key);
      if (r.pairId) seen.add(r.pairId);
      const kin = kinOf(db, t.name);
      const isPetLink = kin === 'pet' || kin === 'owner' || petIds(db).has(r.fromId) || petIds(db).has(r.toId);
      if (isPetLink) {
        edges.push({ a: r.fromId, b: r.toId, kind: 'pet', label: t.name });
      } else if (t.generation === 0) {
        const kind = kin === 'spouse' || kin === 'partner' ? 'partner' : kin === 'sibling' ? 'sibling' : 'other';
        edges.push({ a: r.fromId, b: r.toId, kind, label: t.name });
      } else {
        const [older, younger] = t.generation < 0 ? [r.toId, r.fromId] : [r.fromId, r.toId];
        edges.push({ a: older, b: younger, kind: kin === 'parent' || kin === 'child' ? 'parent' : 'other', label: t.name });
      }
    }
  }
  // Someone linked by blood or marriage too isn't "off to the side".
  for (const e of edges) if (e.kind !== 'chosen') { chosen.delete(e.a); chosen.delete(e.b); }
  return { members, edges, chosen };
}

/** Everyone in your own family (people only), and what each is to you when linked directly. */
const selfFamilyCache = new WeakMap<Database, Map<string, string>>();
export function yourFamily(db: Database): Map<string, string> {
  let m = selfFamilyCache.get(db);
  if (m) return m;
  m = new Map();
  if (db.selfId) {
    const direct = new Map(linksFor(db, db.selfId).map((l) => [l.other.id, l.label]));
    for (const id of buildFamily(db, db.selfId).members.keys()) {
      if (id === db.selfId || petIds(db).has(id)) continue;
      // Linked directly, or worked out through the family ("your Grandmother" via your mother).
      m.set(id, direct.get(id) || inferKinWord(db, db.selfId, id) || '');
    }
  }
  selfFamilyCache.set(db, m);
  return m;
}

/** All family groups (connected through family links), largest first. */
export type FamilyBranch = { name: string; people: Person[]; focus: Person; size: number; pets: number; married: boolean; linked: boolean };
export type FamilyGroup = { focus: Person; size: number; pets: number; name: string; people: Person[]; branches: FamilyBranch[]; map: FamilyMapData };


export function familyGroups(db: Database): FamilyGroup[] {
  const done = new Set<string>();
  const out: FamilyGroup[] = [];
  for (const p of db.people) {
    if (done.has(p.id)) continue;
    const { members, edges } = buildFamily(db, p.id, false);
    members.forEach((_, id) => done.add(id));
    if (members.size < 2) continue;
    // Only exes linked to each other (a divorced couple, no children or pets): not a family.
    if (edges.every((e) => kinOf(db, e.label) === 'exspouse')) continue;
    const people = [...members.keys()].map((id) => db.people.find((x) => x.id === id)!).filter(Boolean);
    const humans = people.filter((x) => x.kind !== 'pet');
    // Just the two of them, and they're divorced (a Divorce event, or a marriage that ended): not a family either.
    if (humans.length === 2 && divorcedPair(db, humans[0].id, humans[1].id)) continue;
    // Oldest generation first, so a tree opened from here reads top-down.
    const oldest = (xs: Person[]) => {
      const hs = xs.filter((x) => x.kind !== 'pet');
      const minGen = Math.min(...hs.map((x) => members.get(x.id)!));
      return hs.find((x) => members.get(x.id) === minGen) || xs[0];
    };
    // Branches by birth surname: someone who married in belongs to the family they were born
    // into (when their maiden name is recorded). Pets and people with no surname go with the
    // person they're linked to.
    const branchOf = new Map<string, string>();
    humans.forEach((x) => birthSurname(x) && branchOf.set(x.id, birthSurname(x)));
    for (let pass = 0; pass < 3; pass++) {
      for (const e of edges) {
        const [a, b2] = [e.a, e.b];
        if (branchOf.has(a) && !branchOf.has(b2) && members.has(b2)) branchOf.set(b2, branchOf.get(a)!);
        else if (branchOf.has(b2) && !branchOf.has(a) && members.has(a)) branchOf.set(a, branchOf.get(b2)!);
      }
    }
    const byName = new Map<string, Person[]>();
    for (const x of people) { const n = branchOf.get(x.id) || ''; byName.set(n, [...(byName.get(n) || []), x]); }
    // Branches joined by a marriage (or a child across them) sit next to each other.
    const adj = new Map<string, Set<string>>();
    const marriedTo = new Set<string>();
    for (const e of edges) {
      const na = branchOf.get(e.a) || '', nb = branchOf.get(e.b) || '';
      if (na === nb || e.kind === 'pet') continue;
      adj.set(na, (adj.get(na) || new Set()).add(nb));
      adj.set(nb, (adj.get(nb) || new Set()).add(na));
      if (e.kind === 'partner') marriedTo.add([na, nb].sort().join('|'));
    }
    const sizeOf = (n: string) => byName.get(n)!.filter((x) => x.kind !== 'pet').length;
    const names = [...byName.keys()].sort((x, y) => sizeOf(y) - sizeOf(x));
    const order: string[] = [];
    for (const start of names) {
      if (order.includes(start)) continue;
      const q = [start];
      while (q.length) {
        const n = q.shift()!;
        if (order.includes(n)) continue;
        order.push(n);
        [...(adj.get(n) || [])].sort((x, y) => sizeOf(y) - sizeOf(x)).forEach((m) => q.push(m));
      }
    }
    const branches: FamilyBranch[] = order.map((n, i) => {
      const ps = byName.get(n)!;
      const prev = order[i - 1];
      return {
        name: n, people: ps, focus: oldest(ps), size: ps.filter((x) => x.kind !== 'pet').length, pets: ps.filter((x) => x.kind === 'pet').length,
        married: !!prev && marriedTo.has([prev, n].sort().join('|')),
        linked: !!prev && !!adj.get(prev)?.has(n),
      };
    }).filter((b2) => b2.size > 0 || b2.pets > 0);
    const named = branches.filter((b2) => b2.name);
    const title = named.length > 1 ? named.slice(0, 3).map((b2) => b2.name).join(' · ') + (named.length > 3 ? ` + ${named.length - 3}` : '') : named[0]?.name || displayName(oldest(people));
    const map = familyHouseholds(db, people, members);
    // Name the family after its households' surnames, the most common first.
    const count = new Map<string, number>();
    humans.forEach((x) => { const n = birthSurname(x); if (n) count.set(n, (count.get(n) || 0) + 1); });
    const hn = [...new Set(map.households.flatMap((h) => h.name.split(' · ')))].sort((x, y) => (count.get(y) || 0) - (count.get(x) || 0));
    const name = hn.length ? hn.slice(0, 3).join(' · ') + (hn.length > 3 ? ` + ${hn.length - 3}` : '') : title;
    out.push({ focus: oldest(people), size: humans.length, pets: people.length - humans.length, name, people, branches, map });
  }
  // Your family first, then A–Z by name.
  const yours = (g: FamilyGroup) => Number(!!db.selfId && g.people.some((x) => x.id === db.selfId));
  return out.sort((a, b) => yours(b) - yours(a) || a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));
}

const PETS_ROW = 99;

/** Bubbles have room for two family names: "Rollin · Courtier + 3". */
function bubbleName(name: string): string {
  const m = name.match(/^(.*?)(?: \+ (\d+))?$/)!;
  const parts = m[1].split(' · ');
  const more = parts.length - 2 + Number(m[2] || 0);
  return parts.length > 2 || m[2] ? `${parts.slice(0, 2).join(' · ')}${more > 0 ? ` + ${more}` : ''}` : name;
}

/**
 * A bubble's name, one family name per line ("Rollin" / "· Courtier" / "+ 3"), never broken in
 * the middle; long names get a smaller size so they fit across the bubble.
 */
function BubbleName({ name }: { name: string }) {
  const m = bubbleName(name).match(/^(.*?)(?: \+ (\d+))?$/)!;
  const parts = m[1].split(' · ');
  // Sized by the longest piece that can't wrap (a double-barrelled name can break at its hyphen).
  const longest = Math.max(...parts.flatMap((x) => x.split(/(?<=-)|\s+/)).map((w) => w.length));
  return (
    <span className="fb-name" style={{ ['--len' as string]: Math.max(6, longest) }} title={name}>
      {parts.map((x, i) => <span key={i} className="fb-line">{i ? `·\u00a0${x}` : x}</span>)}
      {m[2] && <span className="fb-more">+ {m[2]} more</span>}
    </span>
  );
}

/** What scrolls the page up and down around an element (the app's main area, or the window). */
function pageScroller(el: HTMLElement): HTMLElement {
  for (let p = el.parentElement; p; p = p.parentElement) {
    if (/(auto|scroll)/.test(getComputedStyle(p).overflowY) && p.scrollHeight > p.clientHeight) return p;
  }
  return (document.scrollingElement as HTMLElement) || document.documentElement;
}

/** Which side of the family someone is on, seen from the person in focus. */
export type Side = 'father' | 'mother' | 'self' | 'partner' | 'inlaw' | 'unknown';
const SIDE_RANK: Record<Side, number> = { father: 0, self: 1, mother: 2, partner: 3, inlaw: 4, unknown: 5 };
/** How far a link carries a side: blood ties are nearer than step-family, which is nearer than marriage. */
const tieCost = (k: Kin) =>
  ['spouse', 'partner', 'exspouse', 'inlaw', 'parentinlaw', 'childinlaw', 'siblinginlaw'].includes(k) ? 3
  : ['stepparent', 'stepchild', 'stepsibling'].includes(k) ? 2 : 1;
/** Links that stay in your own line: your siblings, children and their families. */
const MARRIAGE: Kin[] = ['spouse', 'partner', 'exspouse', 'childinlaw'];
const OWN_LINE: Kin[] = ['child', 'grandchild', 'greatgrandchild', 'sibling', 'stepchild', 'stepsibling', 'niecenephew', 'childinlaw', 'spouse', 'partner', 'exspouse'];

/**
 * Split the family into sides, like a printed family tree: everyone reached through your
 * father is on his side (left, blue), through your mother on hers (right, red); you, your
 * siblings and children are your own line in the middle; a partner's family is theirs.
 */
export function familySides(db: Database, members: Map<string, number>, focusId: string) {
  const pets = petIds(db);
  const nb = (id: string) => kinLinks(db, id).filter((l) => members.has(l.otherId) && !pets.has(l.otherId));
  const side = new Map<string, Side>([[focusId, 'self']]);
  const own = nb(focusId);
  // Birth / adoptive parents first, then step-parents; fathers left, mothers right.
  const parents = [...own.filter((l) => l.kin === 'parent'), ...own.filter((l) => l.kin === 'stepparent')].map((l) => l.otherId);
  let father: string | undefined, mother: string | undefined;
  for (const p of parents) {
    const g = genderOf(db, p);
    if (g === 'm' && !father) father = p;
    else if (g === 'f' && !mother) mother = p;
  }
  for (const p of parents) {
    if (p === father || p === mother) continue;
    if (!father && genderOf(db, p) !== 'f') father = p;
    else if (!mother && genderOf(db, p) !== 'm') mother = p;
  }
  const partners = own.filter((l) => l.kin === 'spouse' || l.kin === 'partner' || l.kin === 'exspouse').map((l) => l.otherId);
  partners.forEach((p) => side.set(p, 'partner'));
  // Your own line: siblings (your parents' children too), children, and their families.
  const q: string[] = [focusId];
  for (const par of [father, mother]) if (par) for (const l of nb(par)) {
    if ((l.kin === 'child' || l.kin === 'stepchild') && !side.has(l.otherId)) { side.set(l.otherId, 'self'); q.push(l.otherId); }
  }
  // Someone who married into your line (a son-in-law) is on it, but their own brothers and
  // sisters aren't — from them only their children follow.
  const married = new Set<string>();
  while (q.length) {
    const id = q.shift()!;
    for (const l of nb(id)) {
      if (side.has(l.otherId) || !OWN_LINE.includes(l.kin) || (members.get(l.otherId) ?? 0) < (members.get(focusId) ?? 0)) continue;
      if (married.has(id) && l.kin !== 'child' && l.kin !== 'stepchild') continue;
      if (MARRIAGE.includes(l.kin)) married.add(l.otherId);
      side.set(l.otherId, 'self');
      q.push(l.otherId);
    }
  }
  // Then each parent's and partner's relatives, by the closest tie. Blood ties count as
  // nearer than marriage, so an aunt stays on her sister's side even when she's also linked
  // to her brother-in-law.
  const dist = new Map<string, number>();
  const heap: [number, string, Side][] = [];
  const grow = (onlyNew = false) => {
    const placed = new Set(side.keys());
    while (heap.length) {
      heap.sort((x, y) => x[0] - y[0]);
      const [d, id, s] = heap.shift()!;
      if (d > (dist.get(id) ?? Infinity)) continue;
      for (const l of nb(id)) {
        if (l.otherId === focusId || (side.has(l.otherId) && !dist.has(l.otherId))) continue;
        // Second pass: only people no side has reached yet (never re-colour someone placed —
        // e.g. an uncle-by-marriage linked straight to you as "Uncle" stays on his side).
        if (onlyNew && placed.has(l.otherId)) continue;
        const nd = d + tieCost(l.kin);
        // Second pass from your own line: your children's in-laws aren't your blood line.
        const s2: Side = onlyNew && s === 'self' ? 'inlaw' : s;
        if (nd < (dist.get(l.otherId) ?? Infinity)) { dist.set(l.otherId, nd); side.set(l.otherId, s2); heap.push([nd, l.otherId, s2]); }
      }
    }
  };
  const seed = (id: string | undefined, s: Side) => { if (id) { side.set(id, s); dist.set(id, 0); heap.push([0, id, s]); } };
  seed(father, 'father');
  seed(mother, 'mother');
  for (const p of parents) if (p !== father && p !== mother) seed(p, genderOf(db, p) === 'f' ? 'mother' : 'father');
  partners.forEach((p) => seed(p, 'partner'));
  grow();
  // People reached only through someone already placed (your child's in-laws…) join that side.
  for (const [id, s] of side) if (id !== focusId && !dist.has(id)) { dist.set(id, 0); heap.push([0, id, s]); }
  grow(true);
  // Anyone left is linked only to the person in focus ("Janet is Adam's Grandmother", with no
  // link to Adam's mother): a group of them goes to the side whose surnames they share
  // (maiden names count), or stays "side not known" — grey — until they're linked to a parent.
  const left = [...members.keys()].filter((id) => !side.has(id) && !pets.has(id));
  if (left.length) {
    const surnames = (id: string) => {
      const p = db.people.find((x) => x.id === id);
      return p ? [p.lastName, ...(p.previousNames || []).map((n) => n.lastName)].map((n) => n.trim().toLowerCase()).filter(Boolean) : [];
    };
    const onSide = (s: Side) => new Set([...side].filter(([, x]) => x === s).flatMap(([id]) => surnames(id)));
    const fNames = onSide('father'), mNames = onSide('mother');
    const done = new Set<string>();
    for (const start of left) {
      if (done.has(start)) continue;
      const group: string[] = [];
      const stack = [start];
      while (stack.length) {
        const id = stack.pop()!;
        if (done.has(id)) continue;
        done.add(id);
        group.push(id);
        for (const l of nb(id)) if (l.otherId !== focusId && !side.has(l.otherId)) stack.push(l.otherId);
      }
      const names = new Set(group.flatMap(surnames));
      const f = [...names].filter((n) => fNames.has(n) && !mNames.has(n)).length;
      const m = [...names].filter((n) => mNames.has(n) && !fNames.has(n)).length;
      const s: Side = f > m ? 'father' : m > f ? 'mother' : 'unknown';
      group.forEach((id) => side.set(id, s));
    }
  }
  for (const id of members.keys()) if (!side.has(id)) side.set(id, 'self');
  return { side, father, mother, partners };
}

function orderRows(db: Database, members: Map<string, number>, edges: FamilyGraph['edges'], focusId: string, chosen: Set<string>, sideOfId: Map<string, Side>, father?: string) {
  const byGen = new Map<number, string[]>();
  const pets: string[] = [];
  const side = new Map<number, string[]>(); // chosen family, per generation
  for (const [id, g] of members) {
    if (petIds(db).has(id)) pets.push(id);
    else if (chosen.has(id) && id !== focusId) side.set(g, [...(side.get(g) || []), id]);
    else byGen.set(g, [...(byGen.get(g) || []), id]);
  }
  for (const g of side.keys()) if (!byGen.has(g)) byGen.set(g, []);
  const name = (id: string) => displayName(db.people.find((p) => p.id === id)!);
  // Brothers and sisters under the same parents stand oldest-first (birth order or birthdays).
  const olderFirst = (a: string, b: string) => {
    const o = isOlder(db.people.find((p) => p.id === a)!, db.people.find((p) => p.id === b)!);
    return o === null ? 0 : o ? -1 : 1;
  };
  const gens = [...byGen.keys()].sort((a, b) => a - b);
  const partnerOf = new Map<string, string>();
  edges.filter((e) => e.kind === 'partner').forEach((e) => {
    if (!partnerOf.has(e.a) && !partnerOf.has(e.b)) { partnerOf.set(e.a, e.b); partnerOf.set(e.b, e.a); }
  });
  // Neighbours above / below (any family link across generations; parent links count double).
  const up = new Map<string, string[]>(), down = new Map<string, string[]>(), same = new Map<string, string[]>();
  const push = (m: Map<string, string[]>, k: string, v: string) => m.set(k, [...(m.get(k) || []), v]);
  for (const e of edges) {
    if (e.kind === 'pet' || e.kind === 'partner') continue;
    const ga = members.get(e.a), gb = members.get(e.b);
    if (ga === undefined || gb === undefined) continue;
    if (ga === gb) { push(same, e.a, e.b); push(same, e.b, e.a); continue; }
    const [older, younger] = ga < gb ? [e.a, e.b] : [e.b, e.a];
    const w = e.kind === 'parent' ? 2 : 1;
    for (let i = 0; i < w; i++) { push(up, younger, older); push(down, older, younger); }
  }
  // x position of everyone, centred per row.
  const x = new Map<string, number>();
  const place = (ids: string[]) => ids.forEach((id, i) => x.set(id, i - (ids.length - 1) / 2));
  const rows = new Map<number, string[]>();
  for (const g of gens) {
    const ids = byGen.get(g)!.sort((a, b) => olderFirst(a, b) || (a === focusId ? -1 : b === focusId ? 1 : name(a).localeCompare(name(b))));
    rows.set(g, ids);
    place(ids);
  }
  const sweep = (g: number, ref: Map<string, string[]>) => {
    const ids = rows.get(g)!;
    const key = new Map<string, number>();
    for (const id of ids) {
      const ns = (ref.get(id) || []).filter((n) => x.has(n));
      if (ns.length) key.set(id, ns.reduce((s, n) => s + x.get(n)!, 0) / ns.length);
    }
    // Siblings / cousins without their own anchor follow the one they're linked to.
    for (let pass = 0; pass < 2; pass++) {
      for (const id of ids) {
        if (key.has(id)) continue;
        const sib = (same.get(id) || []).find((n) => key.has(n));
        if (sib) key.set(id, key.get(sib)! + 0.01);
      }
    }
    for (const id of ids) if (!key.has(id)) key.set(id, x.get(id)!);
    // Couples move as one unit.
    const units: string[][] = [];
    const done = new Set<string>();
    for (const id of ids) {
      if (done.has(id)) continue;
      const p = partnerOf.get(id);
      const unit = p && ids.includes(p) && !done.has(p) ? [id, p] : [id];
      unit.forEach((u) => done.add(u));
      // Within a couple, whoever has siblings / parents to their left goes left.
      unit.sort((a, b) => key.get(a)! - key.get(b)!);
      units.push(unit);
    }
    const uk = (u: string[]) => u.reduce((s, id) => s + key.get(id)!, 0) / u.length;
    units.sort((a, b) => uk(a) - uk(b) || olderFirst(a[0], b[0]));
    // A couple's sibling sits on the outside: put the one with a sibling on that side.
    const ordered = units.flat();
    rows.set(g, ordered);
    place(ordered);
  };
  for (let it = 0; it < 4; it++) {
    for (const g of gens.slice(1)) sweep(g, up);
    for (const g of gens.slice(0, -1).reverse()) sweep(g, down);
  }
  for (const g of gens.slice(1)) sweep(g, up);
  for (const g of gens) {
    // Sides of the family: father's side on the left, your line in the middle, mother's on
    // the right, a partner's family beyond. Order within a side stays as the sweeps left it.
    const ids = rows.get(g)!;
    const units: string[][] = [];
    for (let i = 0; i < ids.length; i++) {
      if (i + 1 < ids.length && partnerOf.get(ids[i]) === ids[i + 1]) { units.push([ids[i], ids[i + 1]]); i++; }
      else units.push([ids[i]]);
    }
    const rank = (u: string[]) => {
      const rs = u.map((id) => SIDE_RANK[sideOfId.get(id) || 'self']);
      // Your father and mother as a couple stand together in the middle, he on the left;
      // you and your partner sit between your siblings and your mother's side.
      const has = (s: Side) => rs.includes(SIDE_RANK[s]);
      if (has('father') && has('mother')) return SIDE_RANK.self;
      if (has('self') && has('partner')) return 1.5;
      return rs.reduce((a, b) => a + b, 0) / rs.length;
    };
    const sorted = units.map((u, i) => ({ u, i, r: rank(u) })).sort((a, b) => a.r - b.r || a.i - b.i).map((x) => {
      if (x.u.length === 2 && (x.u[1] === father || SIDE_RANK[sideOfId.get(x.u[0]) || 'self'] > SIDE_RANK[sideOfId.get(x.u[1]) || 'self'])) return [x.u[1], x.u[0]];
      return x.u;
    });
    rows.set(g, sorted.flat());
  }
  // Within a couple, put the partner whose sibling is in the row next to that sibling.
  for (const g of gens) {
    const ids = [...rows.get(g)!];
    for (let i = 0; i + 1 < ids.length; i++) {
      const a = ids[i], b = ids[i + 1];
      if (partnerOf.get(a) !== b) continue;
      const sibsRight = (id: string) => (same.get(id) || []).filter((n) => ids.indexOf(n) > i + 1).length;
      const sibsLeft = (id: string) => (same.get(id) || []).filter((n) => { const j = ids.indexOf(n); return j >= 0 && j < i; }).length;
      const sideFixed = sideOfId.get(a) !== sideOfId.get(b); // father|mother, you|partner: keep
      if (!sideFixed && (sibsRight(a) > sibsRight(b) || sibsLeft(b) > sibsLeft(a))) { ids[i] = b; ids[i + 1] = a; }
      i++;
    }
    rows.set(g, ids);
  }
  const nm = (id: string) => displayName(db.people.find((p) => p.id === id)!);
  return gens.map((g) => ({ g, ids: rows.get(g)!, side: (side.get(g) || []).sort((a, b) => nm(a).localeCompare(nm(b))) }))
    .concat(pets.length ? [{ g: PETS_ROW, ids: pets.sort((a, b) => (a === focusId ? -1 : b === focusId ? 1 : 0)), side: [] as string[] }] : []);
}

/** Card positions just before a click switched the point of view (for keeping your place). */
let lastClick: { id: string; rects: Map<string, DOMRect> } | null = null;

/** Note where every card is, then show the family from `id`'s point of view. */
function switchTo(id: string) {
  const rects = new Map<string, DOMRect>();
  document.querySelectorAll<HTMLElement>('.family-tree [data-pid]').forEach((c) => rects.set(c.dataset.pid!, c.getBoundingClientRect()));
  lastClick = rects.has(id) ? { id, rects } : null;
  location.hash = `#/families/${id}`;
}

function FamilyTree({ focusId }: { focusId: string }) {
  const db = useDB();
  const { members, edges, chosen } = useMemo(() => buildFamily(db, focusId), [db, focusId]);
  const focus = db.people.find((p) => p.id === focusId)!;
  // Short names on cards (first name unless someone in the family shares it); the heading uses the full name.
  const short = (p: Person) => shortNameIn(db.people.filter((x) => members.has(x.id)), p);
  const focusName = short(focus);
  const box = useRef<HTMLDivElement>(null); // the zoomed tree (cards + lines)
  const view = useRef<HTMLDivElement>(null); // the scrolling window onto it
  // Zoom: phones start zoomed out to fit the width; − / + / Fit, pinch, or Ctrl + scroll.
  const [zoom, setZoomRaw] = useState(1);
  const zoomRef = useRef(1);
  const [fitted, setFitted] = useState(false);
  const setZoom = (z: number) => { const v = Math.min(1.6, Math.max(0.25, z)); zoomRef.current = v; setZoomRaw(v); };
  const fitZoom = () => {
    const el = box.current, v = view.current;
    if (!el || !v) return 1;
    // the widest row, plus the room kept on the left for generation labels
    const pad = parseFloat(getComputedStyle(el).paddingLeft) + parseFloat(getComputedStyle(el).paddingRight);
    const natural = Math.max(...[...el.querySelectorAll<HTMLElement>('.family-cards')].map((c) => c.scrollWidth), 1) + pad + 8;
    return Math.min(1, v.clientWidth / natural);
  };
  const [lines, setLines] = useState<{ x1: number; y1: number; x2: number; y2: number; kind: string; side: Side; ym?: number }[]>([]);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [labelX, setLabelX] = useState<number[]>([]);

  // Group by generation, then order each row so children sit under their parents,
  // partners side by side and siblings together (a few up-and-down sweeps).
  const sides = useMemo(() => familySides(db, members, focusId), [db, members, focusId]);
  const sideOf = (id: string): Side => sides.side.get(id) || 'self';
  const rows = useMemo(() => orderRows(db, members, edges, focusId, chosen, sides.side, sides.father), [members, edges, db, focusId, chosen, sides]);

  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    let later = 0;
    const measure = () => {
      // Cards still gliding to their new places: measure once they've arrived.
      const wait = gliding.current - performance.now();
      if (wait > 0) { clearTimeout(later); later = window.setTimeout(measure, wait + 20); return; }
      // Positions in the tree's own (unzoomed) pixels, so the lines scale with the cards.
      const z = zoomRef.current;
      const base = el.getBoundingClientRect();
      const pos = (id: string) => {
        const n = el.querySelector<HTMLElement>(`[data-pid="${id}"]`);
        if (!n) return null;
        const r = n.getBoundingClientRect();
        const l = (r.left - base.left) / z, t = (r.top - base.top) / z, w = r.width / z, h = r.height / z;
        return { cx: l + w / 2, top: t, bottom: t + h, left: l, right: l + w, cy: t + h / 2 };
      };
      const ls: typeof lines = [];
      const partners = new Set(edges.filter((e) => e.kind === 'partner').map((e) => [e.a, e.b].sort().join('|')));
      // A child of a couple hangs from the middle of the couple's line, not from each parent.
      const parentsOf = new Map<string, string[]>();
      edges.filter((e) => e.kind === 'parent').forEach((e) => parentsOf.set(e.b, [...(parentsOf.get(e.b) || []), e.a]));
      for (const [child, ps] of parentsOf) {
        const c = pos(child);
        if (!c) continue;
        const uniq = [...new Set(ps)];
        if (uniq.length === 2 && partners.has([...uniq].sort().join('|'))) {
          const a = pos(uniq[0]), b = pos(uniq[1]);
          if (a && b) {
            const mx = (a.cx < b.cx ? (a.right + b.left) / 2 : (b.right + a.left) / 2);
            const s0 = sideOf(uniq[0]), s1 = sideOf(uniq[1]);
            ls.push({ x1: mx, y1: a.cy, x2: c.cx, y2: c.top, kind: 'parent', side: s0 === s1 ? s0 : 'self' });
            continue;
          }
        }
        for (const pid of uniq) {
          const a = pos(pid);
          if (a) ls.push({ x1: a.cx, y1: a.bottom, x2: c.cx, y2: c.top, kind: 'parent', side: sideOf(pid) });
        }
      }
      for (const e of edges) {
        const a = pos(e.a), b = pos(e.b);
        if (!a || !b) continue;
        if (e.kind === 'partner') {
          const [l, r] = a.cx < b.cx ? [a, b] : [b, a];
          const sa = sideOf(e.a), sb = sideOf(e.b);
          ls.push({ x1: l.right, y1: l.cy, x2: r.left, y2: r.cy, kind: e.kind, side: sa === sb ? sa : sa === 'self' ? sb : sb === 'self' ? sa : 'self' });
        } else if (e.kind === 'sibling' && Math.abs(a.top - b.top) < 4) {
          // Siblings: a bracket over the pair, unless they already share a parent line.
          const shared = (parentsOf.get(e.a) || []).some((p) => (parentsOf.get(e.b) || []).includes(p));
          if (!shared) ls.push({ x1: a.cx, y1: a.top, x2: b.cx, y2: b.top, kind: 'sibling', side: sideOf(e.a) });
        }
      }
      // Each set of parents gets its own track in the gap above the children's row, so lines
      // from different families don't run along the same stretch.
      const byRow = new Map<number, typeof ls>();
      for (const l of ls) if (l.kind === 'parent') byRow.set(Math.round(l.y2), [...(byRow.get(Math.round(l.y2)) || []), l]);
      for (const [y2, group] of byRow) {
        const sources = [...new Set(group.map((l) => `${Math.round(l.x1)}|${Math.round(l.y1)}`))]
          .sort((a, b) => Number(a.split('|')[0]) - Number(b.split('|')[0]));
        const step = sources.length > 1 ? Math.min(14, 44 / (sources.length - 1)) : 0;
        for (const l of group) l.ym = y2 - 16 - step * sources.indexOf(`${Math.round(l.x1)}|${Math.round(l.y1)}`);
      }
      setLines(ls);
      // Each generation's label sits just above that row's first card.
      setLabelX([...el.querySelectorAll<HTMLElement>('.family-row')].map((row) => {
        const c = row.querySelector<HTMLElement>('.family-card');
        return c ? (c.getBoundingClientRect().left - row.getBoundingClientRect().left) / z : 0;
      }));
      setSize({ w: el.offsetWidth, h: el.offsetHeight });
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => { ro.disconnect(); clearTimeout(later); };
  }, [rows, edges, zoom, sides]);

  // Start fitted to the width on small screens (a phone can't show a wide family at full size).
  useLayoutEffect(() => {
    if (fitted || !box.current) return;
    setFitted(true);
    if (window.innerWidth < 900) setZoom(fitZoom());
  });

  // Open centred: a tree wider than the page scrolls so its middle (the person in focus, when
  // there's room) is in the middle of the view, instead of starting at the left edge.
  const centredFor = useRef('');
  const gliding = useRef(0); // until when cards are animating to new places
  useLayoutEffect(() => {
    const v = view.current, el = box.current;
    if (!v || !el || !size.w || centredFor.current === focusId) return;
    centredFor.current = focusId;
    const card = el.querySelector<HTMLElement>(`[data-pid="${focusId}"]`);
    const snap = lastClick;
    lastClick = null;
    if (snap && snap.id === focusId && card) {
      // Switched point of view by clicking someone: keep them where they were clicked, as far
      // as scrolling allows, and let everyone else glide from their old place to their new one.
      const r = card.getBoundingClientRect();
      v.scrollLeft += r.left - snap.rects.get(focusId)!.left;
      pageScroller(v).scrollTop += r.top - snap.rects.get(focusId)!.top;
      gliding.current = performance.now() + 520;
      for (const c of el.querySelectorAll<HTMLElement>('[data-pid]')) {
        const was = snap.rects.get(c.dataset.pid!);
        if (!was) { c.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 450, easing: 'ease-out' }); continue; }
        const now = c.getBoundingClientRect();
        const z = zoomRef.current;
        const dx = (was.left - now.left) / z, dy = (was.top - now.top) / z;
        if (Math.abs(dx) > 1 || Math.abs(dy) > 1) c.animate([{ transform: `translate(${dx}px, ${dy}px)` }, { transform: 'none' }], { duration: 500, easing: 'cubic-bezier(.2,.7,.2,1)' });
      }
      el.querySelector('.family-lines')?.animate([{ opacity: 0 }, { opacity: 0 }, { opacity: 1 }], { duration: 650 });
      card.animate([{ boxShadow: '0 0 0 10px color-mix(in srgb, var(--c) 35%, transparent)' }, { boxShadow: '0 0 0 0 transparent' }], { duration: 1200, delay: 300, easing: 'ease-out' });
      return;
    }
    if (v.scrollWidth <= v.clientWidth + 2) return;
    const vr = v.getBoundingClientRect();
    const mid = card ? card.getBoundingClientRect().left - vr.left + v.scrollLeft + card.getBoundingClientRect().width / 2 : v.scrollWidth / 2;
    v.scrollLeft = Math.max(0, mid - v.clientWidth / 2);
  }, [size, focusId]);



  // Two-finger pinch (phones) and Ctrl + scroll (computers) zoom the tree around the spot
  // between the fingers (or under the mouse), which stays put — and follows the fingers as they move.
  useEffect(() => {
    const v = view.current;
    if (!v) return;
    /** the point of the tree (unzoomed pixels) under the screen point (x, y) */
    const pointAt = (x: number, y: number) => {
      const r = box.current!.getBoundingClientRect();
      return { px: (x - r.left) / zoomRef.current, py: (y - r.top) / zoomRef.current };
    };
    /** zoom to z, then scroll so tree point (px, py) is at screen point (x, y) */
    const zoomAt = (z: number, x: number, y: number, at: { px: number; py: number }) => {
      flushSync(() => setZoom(z));
      const r = box.current!.getBoundingClientRect();
      v.scrollLeft += r.left + at.px * zoomRef.current - x;
      pageScroller(v).scrollTop += r.top + at.py * zoomRef.current - y;
    };
    let pinch: { d: number; z: number; at: { px: number; py: number } } | null = null;
    const dist = (t: TouchList) => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);
    const mid = (t: TouchList) => ({ x: (t[0].clientX + t[1].clientX) / 2, y: (t[0].clientY + t[1].clientY) / 2 });
    const start = (e: TouchEvent) => {
      if (e.touches.length !== 2 || !box.current) return;
      const m = mid(e.touches);
      pinch = { d: dist(e.touches), z: zoomRef.current, at: pointAt(m.x, m.y) };
    };
    const move = (e: TouchEvent) => {
      if (!pinch || e.touches.length !== 2 || !box.current) return;
      e.preventDefault();
      const m = mid(e.touches);
      zoomAt(pinch.z * dist(e.touches) / pinch.d, m.x, m.y, pinch.at);
    };
    const end = (e: TouchEvent) => { if (e.touches.length < 2) pinch = null; };
    const wheel = (e: WheelEvent) => {
      if (!e.ctrlKey || !box.current) return;
      e.preventDefault();
      zoomAt(zoomRef.current * (e.deltaY < 0 ? 1.1 : 1 / 1.1), e.clientX, e.clientY, pointAt(e.clientX, e.clientY));
    };
    v.addEventListener('touchstart', start, { passive: true });
    v.addEventListener('touchmove', move, { passive: false });
    v.addEventListener('touchend', end);
    v.addEventListener('touchcancel', end);
    v.addEventListener('wheel', wheel, { passive: false });
    return () => { v.removeEventListener('touchstart', start); v.removeEventListener('touchmove', move); v.removeEventListener('touchend', end); v.removeEventListener('touchcancel', end); v.removeEventListener('wheel', wheel); };
  }, []);

  const genName = (g: number) => g === PETS_ROW ? 'Pets' :
    ({ [-3]: 'Great-grandparents’ generation', [-2]: 'Grandparents’ generation', [-1]: 'Parents’ generation', 0: `${focusName}’s generation`, 1: 'Children’s generation', 2: 'Grandchildren’s generation', 3: 'Great-grandchildren’s generation' } as Record<number, string>)[g]
    ?? (g < 0 ? `${-g} generations up` : `${g} generations down`);

  const linkLabels = new Map(linksFor(db, focusId).map((l) => [l.other.id, l.label]));
  const partnerPairs = new Set(edges.filter((e) => e.kind === 'partner').map((e) => [e.a, e.b].sort().join('|')));
  // On your own tree the card just says "Grandmother"; on someone else's, "Julie’s Mother".
  const relTo = (word: string) => (focusId === db.selfId ? word : `${focusName}’s ${word}`);
  // "Kim's Godchild" for chosen family linked to someone other than the focus.
  const chosenLabel = (id: string) => {
    const e = edges.find((x) => x.kind === 'chosen' && (x.a === id || x.b === id));
    if (!e) return '';
    const otherId = e.a === id ? e.b : e.a;
    const other = db.people.find((p) => p.id === otherId);
    const l = linksFor(db, otherId).find((x) => x.other.id === id);
    return other && l ? `${short(other)}’s ${l.label}` : '';
  };
  const ownersOf = (petId: string) => edges.filter((e) => e.kind === 'pet' && (e.a === petId || e.b === petId))
    .map((e) => (e.a === petId ? e.b : e.a)).filter((id) => !petIds(db).has(id))
    .map((id) => db.people.find((p) => p.id === id)).filter((p): p is Person => !!p).map(short);

  return (
    <>
    <div className="tree-zoom row">
      <button className="icon" onClick={() => setZoom(zoom / 1.25)} title="Zoom out" aria-label="Zoom out" disabled={zoom <= 0.25}>−</button>
      <span className="muted small zoom-pct">{Math.round(zoom * 100)}%</span>
      <button className="icon" onClick={() => setZoom(zoom * 1.25)} title="Zoom in" aria-label="Zoom in" disabled={zoom >= 1.6}>+</button>
      <button className="small" onClick={() => setZoom(fitZoom())} title="Fit the whole family in view">Fit</button>
      <button className="small" onClick={() => setZoom(1)} disabled={zoom === 1}>100%</button>
      <span className="muted small hide-narrow">Ctrl + scroll to zoom</span>
      <span className="muted small show-touch">Pinch to zoom</span>
    </div>
    <SideLegend db={db} focusId={focusId} sides={sides} />
    <div className="family-viewport" ref={view}>
    <div className="family-sizer" style={{ width: size.w * zoom || undefined, height: size.h * zoom || undefined }}>
    <div className="family-tree" ref={box} style={{ transform: `scale(${zoom})`, minWidth: view.current ? view.current.clientWidth / zoom : undefined }}>
      <svg className="family-lines" width={size.w} height={size.h}>
        {lines.map((l, i) =>
          l.kind === 'parent' ? (
            // Square "bus" lines: down from the parents, across, down to the child.
            <path key={i} className={`side-${l.side}`} d={elbow(l.x1, l.y1, l.x2, l.y2, l.ym)} />
          ) : l.kind === 'sibling' ? (
            <path key={i} className={`sibling side-${l.side}`} d={`M${l.x1},${l.y1} L${l.x1},${l.y1 - 7} L${l.x2},${l.y2 - 7} L${l.x2},${l.y2}`} />
          ) : (
            <line key={i} x1={l.x1} y1={l.y1} x2={l.x2} y2={l.y2} className={`partner side-${l.side}`} />
          ),
        )}
      </svg>
      {rows.map(({ g, ids, side }, ri) => (
        <div className="family-row" key={g}>
          <div className="gen-label muted small" style={{ left: labelX[ri] ?? 0 }}>{genName(g)}</div>
          <div className="family-cards">
            {[...ids, ...(side.length && ids.length ? ['|'] : []), ...side].map((id) => {
              if (id === '|') return <span key="sep" className="chosen-sep" aria-hidden="true" />;
              const isChosen = side.includes(id);
              const p = db.people.find((x) => x.id === id);
              if (!p) return null;
              const pos = isChosen || p.kind === 'pet' ? null : birthPosition(siblingGroup(db, id), p);
              // Couples stand close; there's more room between one couple (or single) and the next.
              const all = [...ids, ...side];
              const prev = all[all.indexOf(id) - 1];
              const newUnit = prev !== undefined && !partnerPairs.has([prev, id].sort().join('|'));
              return (
                <button key={id} data-pid={id} className={`${newUnit ? 'unit-start ' : ''}family-card side-${isChosen || p.kind === 'pet' ? 'none' : sideOf(id)} ${id === focusId ? 'focus' : ''} ${p.kind === 'pet' ? 'pet' : ''} ${isChosen ? 'chosen' : ''}`} onClick={() => id !== focusId && switchTo(id)}
                  onDoubleClick={() => (location.hash = `#/person/${id}`)} title={id === focusId ? 'Double-click to open their page' : `Click to see the family from ${fullNameIn(db.people, p)}’s point of view · double-click to open their page`}>
                  <Avatar person={p} size={46} />
                  <strong className="fc-name">{displayName(p)}</strong>
                  <span className="fc-rel">
                    {id === focusId ? (id === db.selfId ? 'You' : 'Selected') : p.kind === 'pet' ? `${p.breed || p.species || 'Pet'}${ownersOf(id).length ? ` of ${ownersOf(id).join(' & ')}` : ''}`
                      : linkLabels.get(id) ? relTo(linkLabels.get(id)!) : isChosen ? chosenLabel(id)
                      : inferKinWord(db, focusId, id) ? relTo(inferKinWord(db, focusId, id)!) : '\u00a0'}
                  </span>
                  <span className="muted small fc-meta">{[lifeYears(db, p) || ageText(db, p), pos].filter(Boolean).join(' · ') || '\u00a0'}</span>
                </button>
              );
            })}
          </div>
        </div>
      ))}
    </div>
    </div>
    </div>
      {members.size < 2 && (
        <p className="muted">No family links yet. On the person’s page, use “Link to another person or pet” and pick a family relationship (Husband, Daughter, Parent, Pet…).</p>
      )}
      <SuggestedLinks personIds={[...members.keys()]} />
      {edges.some((e) => e.kind === 'other' || e.kind === 'sibling') && (
        <div className="other-links small">
          <strong>Other family links: </strong>
          {edges.filter((e) => e.kind === 'other' || e.kind === 'sibling').map((e, i) => {
            const a = db.people.find((p) => p.id === e.a), b = db.people.find((p) => p.id === e.b);
            // "Wendy Eklund is Adam Rollin’s Aunt"
            if (!a || !b) return null;
            const [from, to] = db.relationships.some((r) => r.fromId === e.a && r.toId === e.b && r.type === e.label) ? [a, b] : [b, a];
            return <span key={i}>{displayName(to)} is {displayName(from)}’s {e.label}</span>;
          })}
        </div>
      )}
    </>
  );
}

/** Path for a parent → child line: straight down, across at the gap between rows, down. */
function elbow(x1: number, y1: number, x2: number, y2: number, ym = y2 - 20): string {
  if (Math.abs(x1 - x2) < 1) return `M${x1},${y1} V${y2}`;
  const r = Math.min(8, Math.abs(x2 - x1) / 2, Math.max(0, ym - y1));
  const dir = x2 > x1 ? 1 : -1;
  return `M${x1},${y1} V${ym - r} Q${x1},${ym} ${x1 + dir * r},${ym} H${x2 - dir * r} Q${x2},${ym} ${x2},${ym + r} V${y2}`;
}

/** Colour key: "Tom's side (father)", "Julie's side (mother)"… only for sides that are there. */
function SideLegend({ db, focusId, sides }: { db: Database; focusId: string; sides: ReturnType<typeof familySides> }) {
  const first = (id?: string) => { const p = id && db.people.find((x) => x.id === id); return p ? shortNameIn(db.people.filter((x) => sides.side.has(x.id)), p) : ''; };
  const has = (s: Side) => [...sides.side.values()].filter((x) => x === s).length > 0;
  const focusName = first(focusId);
  const items: [Side, string][] = [];
  if (sides.father) items.push(['father', `${first(sides.father)}’s side${focusId === db.selfId ? ' — your father’s' : ''}`]);
  items.push(['self', focusId === db.selfId ? 'You, your siblings and children' : `${focusName}, siblings and children`]);
  if (sides.mother) items.push(['mother', `${first(sides.mother)}’s side${focusId === db.selfId ? ' — your mother’s' : ''}`]);
  if (sides.partners.length && has('partner')) items.push(['partner', `${sides.partners.map(first).join(' & ')}’s family`]);
  if (has('inlaw')) items.push(['inlaw', focusId === db.selfId ? 'Your family’s in-laws' : `${focusName}’s family’s in-laws`]);
  if (has('unknown')) items.push(['unknown', 'Side not known yet — link them to a parent']);
  return (
    <div className="tree-legend small">
      {items.length > 1 && (
        <div className="side-legend" aria-label="Sides of the family">
          {items.map(([s, label]) => <span key={s} className={`side-chip side-${s}`}><i />{label}</span>)}
        </div>
      )}
      <div className="line-legend muted" aria-label="What the lines mean">
        <span><svg width="34" height="14"><path d="M4 2 V7 H30 V12" /></svg>parent to child</span>
        <span><svg width="34" height="14"><line className="thick" x1="2" y1="7" x2="32" y2="7" /></svg>married / partners</span>
        <span><svg width="34" height="14"><path className="dash" d="M4 12 V5 H30 V12" /></svg>brothers &amp; sisters (no parents linked)</span>
        <span><i className="dash-card" />pet or chosen family</span>
      </div>
    </div>
  );
}

export function FamilyView({ focusId }: { focusId?: string }) {
  const db = useDB();
  const groups = useMemo(() => familyGroups(db), [db]);
  const focus = focusId ? db.people.find((p) => p.id === focusId) : undefined;
  const [ordering, setOrdering] = useState(false);
  const [editing, setEditing] = useState<{ name: string; ids: string[] } | null>(null);
  const [find, setFind] = useState('');
  // Find a family by its name or by anyone in it (previous names count: a maiden name finds her family).
  const q = find.trim().toLowerCase();
  const shown = groups.map((g, gi) => ({ g, gi, who: q && !g.name.toLowerCase().includes(q)
    ? g.people.filter((x) => `${displayName(x)} ${x.nickname || ''} ${(x.previousNames || []).map((n) => n.lastName).join(' ')}`.toLowerCase().includes(q)) : [] }))
    .filter(({ g, who }) => !q || g.name.toLowerCase().includes(q) || who.length);
  // One family at a time opens from its bubble into its households; remembered for this tab,
  // so coming back from a tree finds it still open.
  const [openGroup, setOpenGroup] = useState<string | null>(() => sessionStorage.getItem('people.familyOpen'));
  const toggle = (id: string) => {
    const next = openGroup === id ? null : id;
    setOpenGroup(next);
    if (next) sessionStorage.setItem('people.familyOpen', next); else sessionStorage.removeItem('people.familyOpen');
    if (next) requestAnimationFrame(() => document.getElementById(`fam-${next}`)?.scrollIntoView({ behavior: 'smooth', block: 'nearest' }));
  };
  return (
    <div className={`family-view ${focus ? 'has-focus' : 'bubbles-only'}`}>
      {!focus && (
        <div className="family-intro">
          <h1 className="page-title">Families</h1>
          <p className="muted small">Tap a family to open it into its households — each couple (or single parent) with their children, named by both partners’ family names, with lines to where each partner grew up. Tap a household to open its tree. Edit relationship words in <a href="#/lists">Tags &amp; types</a>.</p>
          {groups.length === 0 && <p className="muted">No families yet — link family members on a person’s page.</p>}
          {groups.length > 3 && (
            <div className="family-find">
              <input type="search" value={find} placeholder={`Search ${groups.length} families — a family name or anyone in it`} aria-label="Search families"
                onChange={(e) => setFind(e.target.value)} />
              {q && <span className="muted small">{shown.length} of {groups.length}</span>}
            </div>
          )}
          {q && !shown.length && <p className="muted">No family with “{find.trim()}”.</p>}
        </div>
      )}
      {!focus && <div className="family-bubbles">
        {shown.map(({ g, gi, who }) => {
          const count = <>{g.size} {g.size === 1 ? 'person' : 'people'}{g.pets ? <> · {g.pets} <PawIcon size={13} /></> : ''}</>;
          const hh = g.map.households.length;
          if (hh && openGroup === g.focus.id) return (
            <section key={g.focus.id} className="family-group card" id={`fam-${g.focus.id}`}>
              <header className="fg-head">
                <h2>{g.name}</h2>
                <span className="muted small">{count} · {hh} {hh === 1 ? 'household' : 'households'} — tap a household to open its tree</span>
                <span className="spacer" />
                <button className="primary small" onClick={() => setEditing({ name: g.name, ids: g.people.map((x) => x.id) })} title="Add someone to this family, or change how they’re related">✎ Add / edit</button>
                <button className="small" onClick={() => toggle(g.focus.id)} title="Shrink back to a bubble">Shrink ↙</button>
              </header>
              <FamilyMap data={g.map} colorBase={gi * 2} />
            </section>
          );
          // Faces: the oldest households' couples first.
          const faces = [...new Map([...g.map.households].sort((a, b) => a.gen - b.gen).flatMap((h) => h.partners).concat(g.people.filter((x) => x.kind !== 'pet')).map((x) => [x.id, x])).values()].slice(0, 4);
          const size = Math.round(140 + Math.min(40, g.size * 2.5));
          const inner = <>
            <span className="fb-faces">{faces.map((x) => <Avatar key={x.id} person={x} size={30} />)}</span>
            <BubbleName name={g.name} />
            {who.length > 0 && <span className="fb-who">{who.slice(0, 2).map((x) => displayName(x)).join(', ')}{who.length > 2 ? ` +${who.length - 2}` : ''}</span>}
            <span className="fb-count">{count}</span>
            {hh > 1 && <span className="fb-count">{hh} households</span>}
          </>;
          return hh ? (
            <button key={g.focus.id} type="button" className={`family-bubble fb-${(gi * 2) % 6}`} style={{ ['--i' as string]: gi, width: size, height: size }}
              onClick={() => toggle(g.focus.id)} title={`${g.name} · ${g.size} people — tap to see its households`} aria-expanded={false}>{inner}</button>
          ) : (
            <a key={g.focus.id} href={`#/families/${g.focus.id}`} className={`family-bubble fb-${(gi * 2) % 6}`}
              style={{ ['--i' as string]: gi, width: size, height: size }} title={`${g.name} · ${g.size} people — open the tree`}>{inner}</a>
          );
        })}
      </div>}
      {editing && <FamilyEditor name={editing.name} ids={editing.ids} onClose={() => setEditing(null)} />}
      {focus && <div className="family-main card">
        {focus ? (
          <>
            <a className="button family-back" href="#/families">← Back to all families</a>
            <div className="row">
              <h2>{focus.id === db.selfId ? 'Your family' : `Family from ${fullNameIn(db.people, focus)}’s point of view`}</h2>
              {focus.id !== db.selfId && db.selfId && yourFamily(db).has(focus.id) && (
                <button className="small" onClick={() => switchTo(db.selfId!)} title="Show the family from your own point of view again">← Back to your view</button>
              )}
              <span className="spacer" />
              <button className="primary" onClick={() => setEditing({ name: focus.id === db.selfId ? 'Your family' : `${displayName(focus)}’s family`, ids: [...buildFamily(db, focus.id).members.keys()] })}
                title="Add someone to this family, or change how they’re related">✎ Add / edit</button>
              {siblingGroup(db, focus.id).length > 1 && <button onClick={() => setOrdering(true)}>Birth order…</button>}
              <a className="button" href={`#/person/${focus.id}`}>Open {focus.firstName || 'person'}</a>
            </div>
            {ordering && <BirthOrderDialog personId={focus.id} onClose={() => setOrdering(false)} />}
            <p className="muted small">Click anyone to see the family from their point of view — labels, generations and sides change to theirs · double-click to open their page.</p>
            <FamilyTree focusId={focus.id} />
          </>
        ) : null}
      </div>}
    </div>
  );
}

