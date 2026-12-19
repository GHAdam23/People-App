import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useDB } from '../store';
import type { Database, Person } from '../types';
import { inferKinWord, kinOf } from '../kinship';
import { ageText, birthPosition, displayName, isOlder, lifeYears, siblingGroup } from '../util';
import { BirthOrderDialog } from './BirthOrder';
import { linksFor, SuggestedLinks } from './Relationships';
import { Avatar } from './ui';
import { PawIcon } from './icons';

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
      m.set(id, direct.get(id) || '');
    }
  }
  selfFamilyCache.set(db, m);
  return m;
}

/** All family groups (connected through family links), largest first. */
export type FamilyGroup = { focus: Person; size: number; pets: number; name: string; people: Person[] };
export function familyGroups(db: Database): FamilyGroup[] {
  const done = new Set<string>();
  const out: FamilyGroup[] = [];
  for (const p of db.people) {
    if (done.has(p.id)) continue;
    const { members } = buildFamily(db, p.id, false);
    members.forEach((_, id) => done.add(id));
    if (members.size < 2) continue;
    const people = [...members.keys()].map((id) => db.people.find((x) => x.id === id)!).filter(Boolean);
    const counts = new Map<string, number>();
    people.forEach((x) => x.kind !== 'pet' && x.lastName && counts.set(x.lastName, (counts.get(x.lastName) || 0) + 1));
    const names = [...counts.entries()].sort((a, b) => b[1] - a[1]).map(([n]) => n);
    // focus on the oldest generation member so the tree reads top-down
    const humans = people.filter((x) => x.kind !== 'pet');
    const minGen = Math.min(...humans.map((x) => members.get(x.id)!));
    const focus = humans.find((x) => members.get(x.id) === minGen) || p;
    out.push({ focus, size: humans.length, pets: people.length - humans.length, name: names.slice(0, 2).join(' / ') || displayName(focus), people });
  }
  return out.sort((a, b) => b.size - a.size);
}

const PETS_ROW = 99;

function orderRows(db: Database, members: Map<string, number>, edges: FamilyGraph['edges'], focusId: string, chosen: Set<string>) {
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
  // Within a couple, put the partner whose sibling is in the row next to that sibling.
  for (const g of gens) {
    const ids = [...rows.get(g)!];
    for (let i = 0; i + 1 < ids.length; i++) {
      const a = ids[i], b = ids[i + 1];
      if (partnerOf.get(a) !== b) continue;
      const sibsRight = (id: string) => (same.get(id) || []).filter((n) => ids.indexOf(n) > i + 1).length;
      const sibsLeft = (id: string) => (same.get(id) || []).filter((n) => { const j = ids.indexOf(n); return j >= 0 && j < i; }).length;
      if (sibsRight(a) > sibsRight(b) || sibsLeft(b) > sibsLeft(a)) { ids[i] = b; ids[i + 1] = a; }
      i++;
    }
    rows.set(g, ids);
  }
  const nm = (id: string) => displayName(db.people.find((p) => p.id === id)!);
  return gens.map((g) => ({ g, ids: rows.get(g)!, side: (side.get(g) || []).sort((a, b) => nm(a).localeCompare(nm(b))) }))
    .concat(pets.length ? [{ g: PETS_ROW, ids: pets.sort((a, b) => (a === focusId ? -1 : b === focusId ? 1 : 0)), side: [] as string[] }] : []);
}

function FamilyTree({ focusId }: { focusId: string }) {
  const db = useDB();
  const { members, edges, chosen } = useMemo(() => buildFamily(db, focusId), [db, focusId]);
  const focus = db.people.find((p) => p.id === focusId)!;
  const focusName = focus.firstName || displayName(focus);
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
    const natural = Math.max(...[...el.querySelectorAll<HTMLElement>('.family-cards')].map((c) => c.scrollWidth), 1) + 24;
    return Math.min(1, v.clientWidth / natural);
  };
  const [lines, setLines] = useState<{ x1: number; y1: number; x2: number; y2: number; kind: string }[]>([]);
  const [size, setSize] = useState({ w: 0, h: 0 });

  // Group by generation, then order each row so children sit under their parents,
  // partners side by side and siblings together (a few up-and-down sweeps).
  const rows = useMemo(() => orderRows(db, members, edges, focusId, chosen), [members, edges, db, focusId, chosen]);

  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const measure = () => {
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
            ls.push({ x1: mx, y1: a.cy, x2: c.cx, y2: c.top, kind: 'parent' });
            continue;
          }
        }
        for (const pid of uniq) {
          const a = pos(pid);
          if (a) ls.push({ x1: a.cx, y1: a.bottom, x2: c.cx, y2: c.top, kind: 'parent' });
        }
      }
      for (const e of edges) {
        const a = pos(e.a), b = pos(e.b);
        if (!a || !b) continue;
        if (e.kind === 'partner') {
          const [l, r] = a.cx < b.cx ? [a, b] : [b, a];
          ls.push({ x1: l.right, y1: l.cy, x2: r.left, y2: r.cy, kind: e.kind });
        } else if (e.kind === 'sibling' && Math.abs(a.top - b.top) < 4) {
          // Siblings: a bracket over the pair, unless they already share a parent line.
          const shared = (parentsOf.get(e.a) || []).some((p) => (parentsOf.get(e.b) || []).includes(p));
          if (!shared) ls.push({ x1: a.cx, y1: a.top, x2: b.cx, y2: b.top, kind: 'sibling' });
        }
      }
      setLines(ls);
      setSize({ w: el.offsetWidth, h: el.offsetHeight });
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [rows, edges, zoom]);

  // Start fitted to the width on small screens (a phone can't show a wide family at full size).
  useLayoutEffect(() => {
    if (fitted || !box.current) return;
    setFitted(true);
    if (window.innerWidth < 900) setZoom(fitZoom());
  });

  // Open centred: a tree wider than the page scrolls so its middle (the person in focus, when
  // there's room) is in the middle of the view, instead of starting at the left edge.
  const centredFor = useRef('');
  useLayoutEffect(() => {
    const v = view.current, el = box.current;
    if (!v || !el || !size.w || centredFor.current === focusId) return;
    centredFor.current = focusId;
    if (v.scrollWidth <= v.clientWidth + 2) return;
    const card = el.querySelector<HTMLElement>(`[data-pid="${focusId}"]`);
    const vr = v.getBoundingClientRect();
    const mid = card ? card.getBoundingClientRect().left - vr.left + v.scrollLeft + card.getBoundingClientRect().width / 2 : v.scrollWidth / 2;
    v.scrollLeft = Math.max(0, mid - v.clientWidth / 2);
  }, [size, focusId]);

  // Two-finger pinch (phones) and Ctrl + scroll (computers) zoom the tree.
  useEffect(() => {
    const v = view.current;
    if (!v) return;
    let pinch: { d: number; z: number } | null = null;
    const dist = (t: TouchList) => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);
    const start = (e: TouchEvent) => { if (e.touches.length === 2) pinch = { d: dist(e.touches), z: zoomRef.current }; };
    const move = (e: TouchEvent) => {
      if (!pinch || e.touches.length !== 2) return;
      e.preventDefault();
      setZoom(pinch.z * dist(e.touches) / pinch.d);
    };
    const end = () => { pinch = null; };
    const wheel = (e: WheelEvent) => {
      if (!e.ctrlKey) return;
      e.preventDefault();
      setZoom(zoomRef.current * (e.deltaY < 0 ? 1.1 : 1 / 1.1));
    };
    v.addEventListener('touchstart', start, { passive: true });
    v.addEventListener('touchmove', move, { passive: false });
    v.addEventListener('touchend', end);
    v.addEventListener('wheel', wheel, { passive: false });
    return () => { v.removeEventListener('touchstart', start); v.removeEventListener('touchmove', move); v.removeEventListener('touchend', end); v.removeEventListener('wheel', wheel); };
  }, []);

  const genName = (g: number) => g === PETS_ROW ? 'Pets' :
    ({ [-3]: 'Great-grandparents’ generation', [-2]: 'Grandparents’ generation', [-1]: 'Parents’ generation', 0: `${focusName}’s generation`, 1: 'Children’s generation', 2: 'Grandchildren’s generation', 3: 'Great-grandchildren’s generation' } as Record<number, string>)[g]
    ?? (g < 0 ? `${-g} generations up` : `${g} generations down`);

  const linkLabels = new Map(linksFor(db, focusId).map((l) => [l.other.id, l.label]));
  // "Kim's Godchild" for chosen family linked to someone other than the focus.
  const chosenLabel = (id: string) => {
    const e = edges.find((x) => x.kind === 'chosen' && (x.a === id || x.b === id));
    if (!e) return '';
    const otherId = e.a === id ? e.b : e.a;
    const other = db.people.find((p) => p.id === otherId);
    const l = linksFor(db, otherId).find((x) => x.other.id === id);
    return other && l ? `${other.firstName || displayName(other)}’s ${l.label}` : '';
  };
  const ownersOf = (petId: string) => edges.filter((e) => e.kind === 'pet' && (e.a === petId || e.b === petId))
    .map((e) => (e.a === petId ? e.b : e.a)).filter((id) => !petIds(db).has(id))
    .map((id) => db.people.find((p) => p.id === id)?.firstName).filter(Boolean);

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
    <div className="family-viewport" ref={view}>
    <div className="family-sizer" style={{ width: size.w * zoom || undefined, height: size.h * zoom || undefined }}>
    <div className="family-tree" ref={box} style={{ transform: `scale(${zoom})`, minWidth: view.current ? view.current.clientWidth / zoom : undefined }}>
      <svg className="family-lines" width={size.w} height={size.h}>
        {lines.map((l, i) =>
          l.kind === 'parent' ? (
            <path key={i} d={`M${l.x1},${l.y1} C${l.x1},${(l.y1 + l.y2) / 2} ${l.x2},${(l.y1 + l.y2) / 2} ${l.x2},${l.y2}`} />
          ) : l.kind === 'sibling' ? (
            <path key={i} className="sibling" d={`M${l.x1},${l.y1} L${l.x1},${l.y1 - 10} L${l.x2},${l.y2 - 10} L${l.x2},${l.y2}`} />
          ) : (
            <line key={i} x1={l.x1} y1={l.y1} x2={l.x2} y2={l.y2} className="partner" />
          ),
        )}
      </svg>
      {rows.map(({ g, ids, side }) => (
        <div className="family-row" key={g}>
          <div className="gen-label muted small">{genName(g)}</div>
          <div className="family-cards">
            {[...ids, ...(side.length && ids.length ? ['|'] : []), ...side].map((id) => {
              if (id === '|') return <span key="sep" className="chosen-sep" aria-hidden="true" />;
              const isChosen = side.includes(id);
              const p = db.people.find((x) => x.id === id);
              if (!p) return null;
              const pos = isChosen || p.kind === 'pet' ? null : birthPosition(siblingGroup(db, id), p);
              return (
                <button key={id} data-pid={id} className={`family-card ${id === focusId ? 'focus' : ''} ${p.kind === 'pet' ? 'pet' : ''} ${isChosen ? 'chosen' : ''}`} onClick={() => (location.hash = `#/families/${id}`)}
                  onDoubleClick={() => (location.hash = `#/person/${id}`)} title="Click to centre · double-click to open">
                  <Avatar person={p} size={44} />
                  <span>
                    <strong>{displayName(p)}</strong>
                    <span className="muted small">
                      {[
                        id === focusId ? 'Selected' : p.kind === 'pet' ? `${p.breed || p.species || 'Pet'}${ownersOf(id).length ? ` of ${ownersOf(id).join(' & ')}` : ''}`
                          : linkLabels.get(id) ? `${focusName}’s ${linkLabels.get(id)}` : isChosen ? chosenLabel(id)
                          : inferKinWord(db, focusId, id) ? `${focusName}’s ${inferKinWord(db, focusId, id)}` : '',
                        lifeYears(db, p) || ageText(db, p), pos]
                        .filter(Boolean).join(' · ') || '\u00a0'}
                    </span>
                  </span>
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

export function FamilyView({ focusId }: { focusId?: string }) {
  const db = useDB();
  const groups = useMemo(() => familyGroups(db), [db]);
  const focus = focusId ? db.people.find((p) => p.id === focusId) : undefined;
  const [ordering, setOrdering] = useState(false);
  return (
    <div className={`family-view ${focus ? 'has-focus' : 'bubbles-only'}`}>
      {!focus && (
        <div className="family-intro">
          <h1 className="page-title">Families</h1>
          <p className="muted small">Built from family links (spouse, parent, child, sibling…). Tap a bubble to open its tree. Edit relationship words in <a href="#/lists">Tags &amp; types</a>.</p>
          {groups.length === 0 && <p className="muted">No families yet — link family members on a person’s page.</p>}
        </div>
      )}
      {!focus && <div className="family-bubbles">
        {groups.map((g, i) => {
          const shown = g.people.filter((x) => x.kind !== 'pet').slice(0, 5);
          return (
            <a key={g.focus.id} href={`#/families/${g.focus.id}`} className={`family-bubble fb-${i % 4}`}
              style={{ ['--i' as string]: i }} title={`${g.name} family · ${g.size} ${g.size === 1 ? 'person' : 'people'}`}>
              <span className="fb-faces">{shown.map((x) => <Avatar key={x.id} person={x} size={40} />)}</span>
              <span className="fb-name">{g.name}</span>
              <span className="fb-count">{g.size} {g.size === 1 ? 'person' : 'people'}{g.pets ? <> · {g.pets} <PawIcon size={13} /></> : ''}</span>
            </a>
          );
        })}
      </div>}
      {focus && <div className="family-main card">
        {focus ? (
          <>
            <a className="button family-back" href="#/families">← Back to all families</a>
            <div className="row">
              <h2>{focus.id === db.selfId ? 'Your family' : `Family of ${displayName(focus)}`}</h2>
              <span className="spacer" />
              {siblingGroup(db, focus.id).length > 1 && <button onClick={() => setOrdering(true)}>Birth order…</button>}
              <a className="button" href={`#/person/${focus.id}`}>Open {focus.firstName || 'person'}</a>
            </div>
            {ordering && <BirthOrderDialog personId={focus.id} onClose={() => setOrdering(false)} />}
            <p className="muted small">Click anyone to centre the tree on them · double-click to open their page.</p>
            <FamilyTree focusId={focus.id} />
          </>
        ) : null}
      </div>}
    </div>
  );
}

