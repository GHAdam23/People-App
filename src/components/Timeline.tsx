import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { addTagCategory, deleteLane, renameLane, setLaneHidden } from '../actions';
import { useDB } from '../store';
import type { Database, Lane, Person, TimelineItem } from '../types';
import { dayNum, fmtBirthday, fmtDate, fmtFuzzy, fromDayNum, itemRange, laneOfItem, tagsLaneName, timelineLanes, todayISO } from '../util';
import { LinkDialog, LinkForm, relColor, relationshipBars, type LinkView } from './Relationships';
import { TimelineItemEditor } from './TimelineItemEditor';
import { Modal } from './ui';

const LANE_LABEL_W = 150;
const ROW_H = 26;
const LANE_PAD = 6;
const TOP_H = 20; // coarse header row (decade / year / month + year)
const FINE_H = 24; // fine ticks row
const AXIS_H = TOP_H + FINE_H;
const AGE_H = 24;
const SUBHEAD_H = 16; // "Tags" caption above per-tag rows

const ZOOMS: { name: string; ppd: number }[] = [
  { name: 'Decades', ppd: 0.04 },
  { name: 'Years', ppd: 0.35 },
  { name: 'Months', ppd: 3 },
  { name: 'Weeks', ppd: 12 },
  { name: 'Days', ppd: 40 },
];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const MONTHS_LONG = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

export { CakeIcon } from './icons';
import { CakeIcon } from './icons';
import { stintRoleText } from '../places';

export function itemLabel(db: Database, it: TimelineItem): string {
  if (it.tagId) return db.tags.find((t) => t.id === it.tagId)?.name || '(deleted tag)';
  if (it.placeId) {
    const name = db.places.find((t) => t.id === it.placeId)?.name || '(deleted place)';
    const role = stintRoleText(it);
    return role ? `${name} · ${role}` : name;
  }
  if (it.eventType) {
    const w = it.withId && db.people.find((p) => p.id === it.withId);
    const base = w ? `${it.eventType} · ${w.id === db.selfId ? 'you' : [w.firstName, w.lastName].filter(Boolean).join(' ')}` : it.eventType;
    return it.text ? `${base} — ${it.text}` : base;
  }
  return it.text || '(untitled)';
}

/** Locations green, Education amber, Employment teal, Groups purple. */
export const CIRCLE_COLORS: Record<string, string> = { 'lane-locations': '#3a9d5d', 'lane-education': '#c9821b', 'lane-employment': '#2b84a6', 'lane-groups': '#8a5cc2' };

export function itemColor(db: Database, it: TimelineItem, lane?: Lane): string {
  if (it.tagId) return db.tags.find((t) => t.id === it.tagId)?.color || '#888';
  // Time at a circle: a colour per lane.
  if (it.placeId) return CIRCLE_COLORS[laneOfItem(db, it)] || CIRCLE_COLORS['lane-locations'];
  if (lane?.kind === 'events') return '#3b74b8'; // neutral blue (red read as alarming next to “Passed away”)
  return '#6b7a8f';
}

export function fmtRange(it: TimelineItem): string {
  if (!it.start) return 'no dates';
  const a = fmtFuzzy(it.start, it.startPrecision, it.approx);
  if (!it.end) return a;
  const b = it.end === 'present' ? 'present' : fmtFuzzy(it.end, it.endPrecision, it.approx); // every estimated date gets its “~”
  return `${a} – ${b}${it.endLabel && it.end !== 'present' ? ` (${it.endLabel.toLowerCase()})` : ''}`;
}

/** Compact range for bars: years only when zoomed far out. */
function rangeLabel(it: TimelineItem, ppd: number): string {
  if (ppd >= 1) return fmtRange(it);
  const y = (d: string) => d.slice(0, 4);
  const t = it.approx ? '~' : '';
  if (!it.end) return t + y(it.start);
  return `${t}${y(it.start)}–${it.end === 'present' ? 'now' : t + y(it.end)}`;
}

/** Tag bars repeat the tag name: "Neighbor · 2005–2011". */
function tagBarLabel(tagName: string, it: TimelineItem, ppd: number): string {
  return [tagName, it.text || rangeLabel(it, ppd)].filter(Boolean).join(' · ');
}

/** Is the item drawn on the timeline? (Tags can be on a person without dates.) */
export const onTimeline = (it: TimelineItem) => !!it.start;

// Schools, workplaces, homes and groups have their own lanes (circles), so they aren't offered here.
const CATEGORY_IDEAS = ['Hobbies', 'Health', 'Travel', 'Vehicles', 'Volunteering', 'Pets', 'Sports', 'Music'];

/**
 * Add a tag category (Hobbies, Health…) or edit a lane. A category's tags are drawn in
 * its own lane on every contact who has one. Core lanes (Places, Relationships) can be
 * removed from one contact's timeline and brought back.
 */
function LaneDialog({ lane, person, onClose }: { lane?: Lane; person: Person; onClose: () => void }) {
  const db = useDB();
  const [name, setName] = useState(lane ? tagsLaneName(db, lane) : '');
  const who = person.firstName || 'this contact';
  const builtIn = !!lane?.builtIn;
  const removedHere = db.lanes.filter((l) => l.hiddenFor?.includes(person.id));
  const tagCount = lane ? db.tags.filter((t) => t.categoryId === lane.id).length : 0;
  const save = () => {
    if (!name.trim()) return;
    if (lane) { if (name.trim() !== tagsLaneName(db, lane)) renameLane(lane.id, name.trim()); }
    else addTagCategory(name);
    onClose();
  };
  const canHide = lane && (lane.kind === 'locations' || lane.kind === 'people');
  return (
    <Modal title={lane ? (lane.builtIn ? `Lane: ${tagsLaneName(db, lane)}` : `Tag category: ${lane.name}`) : 'New tag category'} onClose={onClose} footer={
      <>
        {canHide && (
          <button onClick={() => { setLaneHidden(lane.id, person.id, true); onClose(); }}
            title={`Other contacts keep this lane. ${who}’s entries on it are kept and come back if you add it again.`}>
            Remove from {who}’s timeline
          </button>
        )}
        {lane && !builtIn && (
          <button className="danger" onClick={() => {
            if (confirm(`Delete the “${lane.name}” category? Its ${tagCount} tag${tagCount === 1 ? '' : 's'} stay, under Other tags.`)) { deleteLane(lane.id); onClose(); }
          }}>Delete category</button>
        )}
        <span className="spacer" />
        <button onClick={onClose}>Cancel</button>
        <button className="primary" disabled={!name.trim()} onClick={save}>{lane ? 'Save' : 'Add category'}</button>
      </>
    }>
      <div className="form-grid" onKeyDown={(e) => e.key === 'Enter' && save()}>
        <label className="field full"><span>{lane?.builtIn ? 'Lane name' : 'Category name'}</span>
          <input autoFocus value={name} list="category-ideas" placeholder="e.g. Hobbies" onChange={(e) => setName(e.target.value)} />
          <datalist id="category-ideas">{CATEGORY_IDEAS.filter((x) => !db.lanes.some((l) => l.name === x)).map((x) => <option key={x} value={x} />)}</datalist>
        </label>
      </div>
      {!builtIn && (
        <p className="muted small">
          A tag category groups tags such as <b>Marathons</b> or <b>Guitar</b> under <b>Hobbies</b>. Give one of those tags dates and
          it’s drawn in the category’s own lane. (Schools, workplaces and groups have lanes already: add them with + Add to timeline.)
          {lane && ` ${tagCount} tag${tagCount === 1 ? '' : 's'} in this category. Choose a tag’s category under Tags on a contact or in Tags & types.`}
        </p>
      )}
      {!lane && removedHere.length > 0 && (
        <div className="lane-back">
          <span className="muted small">Removed from {who}’s timeline:</span>
          {removedHere.map((l) => (
            <button key={l.id} className="small" onClick={() => { setLaneHidden(l.id, person.id, false); onClose(); }}>↩ {l.name}</button>
          ))}
        </div>
      )}
    </Modal>
  );
}

interface Placed {
  item: TimelineItem;
  s: number;
  e: number;
  row: number;
}

const labelWidth = (text: string) => text.length * 6.6 + 22;

/** Greedy row packing so overlapping items in a lane never cover each other. */
function pack(items: TimelineItem[], ppd: number, minDay: number, width: number, label: (it: TimelineItem) => string, rowOffset = 0) {
  const sorted = [...items].sort((a, b) => a.start.localeCompare(b.start));
  const rowEnds: number[] = [];
  const placed: Placed[] = [];
  for (const item of sorted) {
    const [s, e] = itemRange(item);
    const barW = (e - s + 1) * ppd;
    const lw = labelWidth(label(item));
    let x0 = (s - minDay) * ppd;
    let x1 = x0 + Math.max(barW, lw);
    if (!item.end && x0 + lw + 6 > width) {
      x1 = x0 + 8;
      x0 -= lw;
    }
    let row = rowEnds.findIndex((end) => end <= x0 - 4);
    if (row < 0) {
      row = rowEnds.length;
      rowEnds.push(0);
    }
    rowEnds[row] = x1;
    placed.push({ item, s, e, row: row + rowOffset });
  }
  return { placed, rows: Math.max(1, rowEnds.length) };
}

/** span = the period a label stands for (a year or a month), so clicking it can zoom there */
interface Tick { day: number; label: string; major: boolean; span?: [number, number] }
interface Span { start: number; end: number; label: string }

const utcDay = (y: number, m: number, d = 1) => Math.floor(Date.UTC(y, m, d) / 86400000);

/** Fine ticks for the lower header row. */
function fineTicks(from: number, to: number, ppd: number): Tick[] {
  const ticks: Tick[] = [];
  const startYear = new Date(from * 86400000).getUTCFullYear();
  const yearPx = 365 * ppd;
  if (yearPx < 400) {
    const step = yearPx > 60 ? 1 : yearPx > 25 ? 5 : 10;
    for (let y = startYear; ; y++) {
      const d = utcDay(y, 0);
      if (d > to) break;
      if (d >= from) ticks.push({ day: d, label: y % step === 0 ? String(y) : '', major: y % step === 0, span: [d, utcDay(y + 1, 0) - 1] });
    }
  } else if (ppd < 20) {
    const sm = new Date(from * 86400000).getUTCMonth();
    for (let i = 0; ; i++) {
      const d = utcDay(startYear, sm + i);
      if (d > to) break;
      const mm = (sm + i) % 12;
      const show = ppd * 30 > 34 || mm % 3 === 0;
      if (d >= from) ticks.push({ day: d, label: show ? MONTHS[mm] : '', major: mm === 0, span: [d, utcDay(startYear, sm + i + 1) - 1] });
    }
  } else {
    for (let d = from; d <= to; d++) {
      const dom = new Date(d * 86400000).getUTCDate();
      ticks.push({ day: d, label: String(dom), major: dom === 1 });
    }
  }
  return ticks;
}

/** Coarse spans for the upper header row: decades, years, or "Month Year". */
function coarseSpans(from: number, to: number, ppd: number): Span[] {
  const spans: Span[] = [];
  const startDate = new Date(from * 86400000);
  const y0 = startDate.getUTCFullYear();
  if (365 * ppd < 400) {
    for (let y = Math.floor(y0 / 10) * 10; utcDay(y, 0) <= to; y += 10) spans.push({ start: utcDay(y, 0), end: utcDay(y + 10, 0) - 1, label: `${y}s` });
  } else if (ppd < 20) {
    for (let y = y0; utcDay(y, 0) <= to; y++) spans.push({ start: utcDay(y, 0), end: utcDay(y + 1, 0) - 1, label: String(y) });
  } else {
    const m0 = startDate.getUTCMonth();
    for (let i = 0; utcDay(y0, m0 + i) <= to; i++) {
      const d = new Date(utcDay(y0, m0 + i) * 86400000);
      spans.push({ start: utcDay(y0, m0 + i), end: utcDay(y0, m0 + i + 1) - 1, label: `${MONTHS_LONG[d.getUTCMonth()]} ${d.getUTCFullYear()}` });
    }
  }
  return spans;
}

interface LaneLayout {
  lane: Lane;
  placed: Placed[];
  rows: number;
  head: number; // px reserved above the rows
  rowLabels: { label: string; color: string; tagId?: string }[];
}

export function Timeline({ person }: { person: Person }) {
  const db = useDB();
  const [rawPpd, setPpd] = useState(0.35);
  const [editing, setEditing] = useState<TimelineItem | null>(null);
  const [view, setView] = useState<'lanes' | 'list'>('lanes');
  // The scroll element is state (not a ref) so listeners re-attach when it is re-created
  // after switching List → Lanes.
  const [scrollEl, setScrollEl] = useState<HTMLDivElement | null>(null);
  const [viewport, setViewport] = useState({ left: 0, width: 800 });
  const pendingAnchor = useRef<{ day: number; px: number } | null>(null);
  const savedScroll = useRef<number | null>(null);

  const relBars = useMemo(() => relationshipBars(db, person), [db, person]);
  const allItems = useMemo(() => db.timeline.filter((t) => t.personId === person.id), [db.timeline, person.id]);
  const items = useMemo(() => allItems.filter(onTimeline), [allItems]);
  const today = dayNum(todayISO());
  const birthdayDay = person.birthday && !person.birthday.startsWith('--') ? dayNum(person.birthday) : null;

  // The timeline starts at the birthday when it is known (nothing to show before
  // someone is born); otherwise at the earliest entry / when they were added.
  const [minDay, maxDay] = useMemo(() => {
    let earliest = Infinity;
    let hi = today;
    for (const it of [...items, ...relBars.map((b) => b.item)]) {
      const [s, e] = itemRange(it);
      earliest = Math.min(earliest, s);
      hi = Math.max(hi, e);
    }
    // (an entry dated before the birthday is still shown, so a typo can be found and fixed)
    const lo = birthdayDay !== null
      ? Math.min(birthdayDay, earliest)
      : Math.min(dayNum(person.createdAt.slice(0, 10)), earliest) - 60;
    return [lo, hi + 90];
  }, [items, relBars, birthdayDay, person.createdAt, today]);

  // Can't zoom out past the whole life filling the view (further out, ages and labels pile up).
  const minPpd = Math.max(0.0005, (viewport.width - 10) / (maxDay - minDay + 1));
  const ppd = Math.max(rawPpd, minPpd);
  const width = (maxDay - minDay + 1) * ppd;
  const x = (day: number) => (day - minDay) * ppd;

  const myLanes = timelineLanes(db, person.id);
  const relById = new Map(relBars.map((b) => [b.item.id, b.link]));
  // A long Relationships lane is grouped: "Friends · 34 ▸" is one bar until it's opened.
  const [openGroups, setOpenGroups] = useState<Set<string>>(new Set());
  const relGroups = useMemo(() => {
    const groups = new Map<string, { name: string; color: string; items: TimelineItem[] }>();
    for (const b of relBars) {
      const fam = db.relationshipTypes.find((t) => t.name.toLowerCase() === b.link.label.toLowerCase())?.family;
      const key = b.link.other.kind === 'pet' ? 'pets' : fam ? 'family' : b.link.label.toLowerCase();
      const name = key === 'pets' ? 'Pets' : key === 'family' ? 'Family' : /s$/i.test(b.link.label) ? b.link.label : `${b.link.label}s`;
      const g = groups.get(key) || { name, color: relColor(db, b.link), items: [] };
      g.items.push(b.item);
      groups.set(key, g);
    }
    return groups;
  }, [relBars, db]);
  const groupedRels = relBars.length > 8;
  const groupItemId = (key: string) => `grp-${key}`;
  const peopleItems: TimelineItem[] = !groupedRels ? relBars.map((b) => b.item) : [...relGroups.entries()].flatMap(([key, g]) => {
    if (g.items.length < 4) return g.items;
    const starts = g.items.map((i) => i.start).sort();
    const ends = g.items.map((i) => i.end || i.start);
    const end = ends.includes('present') ? 'present' : ends.sort()[ends.length - 1];
    const open = openGroups.has(key);
    const summary: TimelineItem = { id: groupItemId(key), personId: person.id, laneId: 'lane-people', start: starts[0], end, note: '',
      text: `${g.name} · ${g.items.length} ${open ? '▾' : '▸'}` };
    return open ? [summary, ...g.items] : [summary];
  });
  const groupOfItem = (id: string) => (id.startsWith('grp-') ? id.slice(4) : '');
  const toggleGroup = (key: string) => setOpenGroups((s) => { const n = new Set(s); if (n.has(key)) n.delete(key); else n.add(key); return n; });
  const lanes: LaneLayout[] = myLanes.map((lane) => {
    const laneItems = lane.kind === 'people' ? peopleItems : items.filter((i) => laneOfItem(db, i) === lane.id);
    if (lane.kind === 'tags') {
      // One row (or more, if periods overlap) per tag, labelled with the tag. A group (book club,
      // church group…) sits here too, labelled with its name.
      const keyOf = (it: TimelineItem) => it.tagId || (it.placeId ? `place:${it.placeId}` : '');
      const byTag = new Map<string, TimelineItem[]>();
      for (const it of laneItems) byTag.set(keyOf(it), [...(byTag.get(keyOf(it)) || []), it]);
      const nameOf = (k: string) => (k.startsWith('place:') ? db.places.find((p) => p.id === k.slice(6))?.name : db.tags.find((t) => t.id === k)?.name) || '';
      const tagIds = [...byTag.keys()].sort((a, b) => nameOf(a).localeCompare(nameOf(b)));
      const placed: Placed[] = [];
      const rowLabels: LaneLayout['rowLabels'] = [];
      for (const key of tagIds) {
        const isPlace = key.startsWith('place:');
        const tag = isPlace ? undefined : db.tags.find((t) => t.id === key);
        const name = nameOf(key);
        const r = pack(byTag.get(key)!, ppd, minDay, width, (it) => tagBarLabel(name, it, ppd), rowLabels.length);
        placed.push(...r.placed);
        for (let i = 0; i < r.rows; i++) rowLabels.push({ label: i === 0 ? name || '(tag)' : '', color: isPlace ? '#8a5cc2' : tag?.color || '#888', tagId: isPlace ? undefined : key });
      }
      return { lane, placed, rows: Math.max(1, rowLabels.length), head: rowLabels.length ? SUBHEAD_H : 0, rowLabels };
    }
    const { placed, rows } = pack(laneItems, ppd, minDay, width, (it) => itemLabel(db, it) + (lane.kind === 'people' && !groupOfItem(it.id) ? ` · ${rangeLabel(it, ppd)}` : ''));
    return { lane, placed, rows, head: 0, rowLabels: [] };
  });
  // An empty lane with a hint under its name gets room for the hint (two short lines).
  const undatedPassing = allItems.find((t) => t.eventType === 'Passed away' && !t.start);
  const undatedIn = (laneId: string) => allItems.some((t) => t.tagId && !onTimeline(t) && laneOfItem(db, t) === laneId);
  const hasHint = (l: LaneLayout) => !l.head && ((l.lane.kind === 'people' && l.placed.length === 0) || (l.lane.kind === 'tags' && undatedIn(l.lane.id)));
  const laneHeight = (l: LaneLayout) => Math.max(l.head + l.rows * ROW_H + LANE_PAD * 2, hasHint(l) ? 60 : 0);

  // Track the visible window so only on-screen ticks are rendered and labels stay in view.
  useEffect(() => {
    if (!scrollEl) return;
    const onScroll = () => {
      savedScroll.current = scrollEl.scrollLeft;
      setViewport({ left: scrollEl.scrollLeft, width: scrollEl.clientWidth });
    };
    onScroll();
    scrollEl.addEventListener('scroll', onScroll, { passive: true });
    const ro = new ResizeObserver(onScroll);
    ro.observe(scrollEl);
    return () => {
      scrollEl.removeEventListener('scroll', onScroll);
      ro.disconnect();
    };
  }, [scrollEl]);

  function fit() {
    if (!scrollEl) return;
    const next = (scrollEl.clientWidth - 10) / (maxDay - minDay + 1);
    pendingAnchor.current = { day: minDay, px: 0 };
    setPpd(Math.min(40, next));
  }
  const canZoomOut = rawPpd > minPpd * 1.01;

  // First time the lanes appear: fit. Coming back from the list: restore the scroll position.
  useLayoutEffect(() => {
    if (!scrollEl) return;
    if (savedScroll.current === null) fit();
    else scrollEl.scrollLeft = savedScroll.current;
    setViewport({ left: scrollEl.scrollLeft, width: scrollEl.clientWidth });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scrollEl]);

  // Keep the day under the cursor / centre fixed while zooming.
  useLayoutEffect(() => {
    const a = pendingAnchor.current;
    if (scrollEl && a) {
      scrollEl.scrollLeft = (a.day - minDay) * ppd - a.px;
      pendingAnchor.current = null;
      setViewport({ left: scrollEl.scrollLeft, width: scrollEl.clientWidth });
    }
  }, [ppd, minDay, scrollEl]);

  /** Snap the zoom so one decade / year / month fills the view. */
  const zoomToSpan = (from: number, to: number) => {
    if (!scrollEl) return;
    const next = Math.min(80, Math.max(minPpd, (scrollEl.clientWidth - 2) / (to - from + 1)));
    pendingAnchor.current = { day: Math.max(minDay, from), px: 0 };
    setPpd(next);
  };

  const zoomTo = (next: number, anchorPx?: number) => {
    if (!scrollEl) return setPpd(next);
    const px = anchorPx ?? scrollEl.clientWidth / 2;
    pendingAnchor.current = { day: minDay + (scrollEl.scrollLeft + px) / ppd, px };
    setPpd(Math.min(80, Math.max(minPpd, next)));
  };

  // Touch: one finger scrolls (native, with momentum); two fingers pinch-zoom around their midpoint.
  // Mouse: drag the empty canvas to scroll. Both re-attach each render so they see the current zoom.
  const pinch = useRef<{ dist: number; ppd: number; day: number } | null>(null);
  const drag = useRef<{ x: number; left: number; moved: boolean } | null>(null);
  useEffect(() => {
    if (!scrollEl) return;
    const clampPpd = (v: number) => Math.min(80, Math.max(minPpd, v));
    const two = (e: TouchEvent) => {
      const [a, b] = [e.touches[0], e.touches[1]];
      const rect = scrollEl.getBoundingClientRect();
      return { dist: Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY) || 1, mid: (a.clientX + b.clientX) / 2 - rect.left };
    };
    const tStart = (e: TouchEvent) => {
      if (e.touches.length !== 2) return;
      e.preventDefault();
      const { dist, mid } = two(e);
      pinch.current = { dist, ppd, day: minDay + (scrollEl.scrollLeft + mid) / ppd };
    };
    const tMove = (e: TouchEvent) => {
      const g = pinch.current;
      if (!g || e.touches.length !== 2) return;
      e.preventDefault();
      const { dist, mid } = two(e);
      const next = clampPpd(g.ppd * (dist / g.dist));
      if (Math.abs(next - ppd) / ppd < 0.002) {
        scrollEl.scrollLeft = (g.day - minDay) * ppd - mid; // only the fingers moved: pan
      } else {
        pendingAnchor.current = { day: g.day, px: mid };
        setPpd(next);
      }
    };
    const tEnd = (e: TouchEvent) => { if (e.touches.length < 2) pinch.current = null; };
    const noGesture = (e: Event) => e.preventDefault(); // Safari's own page zoom
    const pDown = (e: PointerEvent) => {
      if (e.pointerType !== 'mouse' || e.button !== 0 || (e.target as HTMLElement).closest('.tl-item, button:not(.tl-hit)')) return;
      drag.current = { x: e.clientX, left: scrollEl.scrollLeft, moved: false };
    };
    const pMove = (e: PointerEvent) => {
      const d = drag.current;
      if (!d) return;
      if (Math.abs(e.clientX - d.x) > 4) { d.moved = true; scrollEl.classList.add('dragging'); }
      if (d.moved) scrollEl.scrollLeft = d.left - (e.clientX - d.x);
    };
    const pUp = () => { scrollEl.classList.remove('dragging'); setTimeout(() => { drag.current = null; }, 0); };
    const click = (e: MouseEvent) => { if (drag.current?.moved) { e.stopPropagation(); e.preventDefault(); } };
    scrollEl.addEventListener('touchstart', tStart, { passive: false });
    scrollEl.addEventListener('touchmove', tMove, { passive: false });
    scrollEl.addEventListener('touchend', tEnd);
    scrollEl.addEventListener('touchcancel', tEnd);
    scrollEl.addEventListener('gesturestart', noGesture);
    scrollEl.addEventListener('gesturechange', noGesture);
    scrollEl.addEventListener('pointerdown', pDown);
    window.addEventListener('pointermove', pMove);
    window.addEventListener('pointerup', pUp);
    scrollEl.addEventListener('click', click, true);
    return () => {
      scrollEl.removeEventListener('touchstart', tStart);
      scrollEl.removeEventListener('touchmove', tMove);
      scrollEl.removeEventListener('touchend', tEnd);
      scrollEl.removeEventListener('touchcancel', tEnd);
      scrollEl.removeEventListener('gesturestart', noGesture);
      scrollEl.removeEventListener('gesturechange', noGesture);
      scrollEl.removeEventListener('pointerdown', pDown);
      window.removeEventListener('pointermove', pMove);
      window.removeEventListener('pointerup', pUp);
      scrollEl.removeEventListener('click', click, true);
    };
  });

  useEffect(() => {
    if (!scrollEl) return;
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      const rect = scrollEl.getBoundingClientRect();
      zoomTo(ppd * (e.deltaY < 0 ? 1.25 : 0.8), e.clientX - rect.left);
    };
    scrollEl.addEventListener('wheel', onWheel, { passive: false });
    return () => scrollEl.removeEventListener('wheel', onWheel);
  });

  const visFrom = Math.max(minDay, minDay + Math.floor(viewport.left / ppd) - 2);
  const visTo = Math.min(maxDay, minDay + Math.ceil((viewport.left + viewport.width) / ppd) + 2);
  const ticks = fineTicks(visFrom, visTo, ppd);
  const spans = coarseSpans(visFrom, visTo, ppd);

  // Age bands: one per year of life, from the birthday.
  const ages = useMemo(() => {
    if (birthdayDay === null) return [];
    const [by, bm, bd] = person.birthday.split('-').map(Number);
    const out: { age: number; start: number; end: number }[] = [];
    // Ages stop when someone passed away (they don't keep getting older).
    const died = db.timeline.find((t) => t.personId === person.id && t.eventType === 'Passed away' && t.start);
    const last = died ? dayNum(died.start) : maxDay;
    for (let a = 0; ; a++) {
      const start = utcDay(by + a, bm - 1, bd);
      if (start > last) break;
      out.push({ age: a, start, end: Math.min(last, utcDay(by + a + 1, bm - 1, bd) - 1) });
    }
    return out;
  }, [birthdayDay, person.birthday, person.id, maxDay, db.timeline]);
  // Write an age only every so many years, so the numbers never crowd or get cut off;
  // too far out for even every 25th, the ruler shows only its stripes.
  const ageStep = (() => {
    const yearPx = 365 * ppd;
    const need = 26; // px for a two-digit age and a gap
    return [1, 2, 5, 10, 20, 25].find((st) => st * yearPx >= need) ?? 0;
  })();

  // A click on a lane gives the lane (and tag row), not the date: you're rarely zoomed in far
  // enough to hit the right day. The clicked year is offered as a hint instead.
  const [aroundYear, setAroundYear] = useState('');
  const newItem = (lane: Lane, _day: number, tagId?: string): TimelineItem => ({
    id: '',
    personId: person.id,
    // Tag entries are stored on the Tags lane; the editor gets the category to pick tags from.
    laneId: lane.id,
    start: '',
    end: lane.kind === 'events' ? '' : 'present',
    note: '',
    ...(lane.kind === 'events' ? { eventType: '' } : {}),
    ...(tagId ? { tagId } : {}),
  });

  const showRels = myLanes.some((l) => l.kind === 'people');
  const sortedItems = [...items.filter((it) => myLanes.some((l) => l.id === laneOfItem(db, it))), ...(showRels ? relBars.map((r) => r.item) : [])]
    .sort((a, b) => b.start.localeCompare(a.start));
  const [laneDialog, setLaneDialog] = useState<{ lane?: Lane } | null>(null);
  const [openLink, setOpenLink] = useState<LinkView | null>(null);
  const [newLink, setNewLink] = useState(''); // year clicked in the Relationships lane

  return (
    <div className="timeline">
      <div className="timeline-toolbar">
        <div className="seg">
          <button className={view === 'lanes' ? 'on' : ''} onClick={() => setView('lanes')}>Lanes</button>
          <button className={view === 'list' ? 'on' : ''} onClick={() => setView('list')}>List</button>
        </div>
        {view === 'lanes' && (
          <>
            <div className="seg tl-presets">
              {ZOOMS.map((z) => (
                <button key={z.name} className={Math.abs(Math.log(ppd / z.ppd)) < 0.4 ? 'on' : ''} onClick={() => zoomTo(z.ppd)}
                  disabled={z.ppd < minPpd * 0.9} title={z.ppd < minPpd * 0.9 ? 'The whole timeline already fits' : undefined}>
                  {z.name}
                </button>
              ))}
            </div>
            <button onClick={() => zoomTo(ppd * 0.6)} title="Zoom out" disabled={!canZoomOut}>−</button>
            <button onClick={() => zoomTo(ppd * 1.6)} title="Zoom in">+</button>
            <button onClick={fit}>Fit</button>
            <span className="muted small hide-narrow">Ctrl + scroll to zoom · drag to move · click a lane to add</span>
            <span className="muted small show-touch">Pinch to zoom · tap a lane to add</span>
          </>
        )}
        <span className="spacer" />
        <button className="primary" onClick={() => setLaneDialog({})} title="Add a tag category (e.g. Hobbies): its tags get their own lane">+ Tag category</button>
        <button className="primary" onClick={() => setEditing(newItem(myLanes.find((l) => l.kind !== 'people')!, today))}>+ Add to timeline</button>
      </div>

      {view === 'lanes' ? (
        <div className="tl-frame">
          <div className="tl-labels" style={{ width: LANE_LABEL_W }}>
            <div className="tl-corner" style={{ height: AXIS_H }} />
            {ages.length > 0 && (
              <div className="tl-lane-label age" style={{ height: AGE_H }}>
                Age
              </div>
            )}
            {lanes.map((l) => (
              <div key={l.lane.id} className={`tl-lane-label ${l.head ? 'has-rows' : ''}`} style={{ height: laneHeight(l) }}>
                {l.head ? (
                  <>
                    <button className="tl-subhead lane-name" onClick={() => setLaneDialog({ lane: l.lane })} title="Rename or delete this category">{tagsLaneName(db, l.lane)}</button>
                    {l.rowLabels.map((r, i) => r.label && (
                      <span key={i} className="tl-row-label" style={{ top: l.head + LANE_PAD + i * ROW_H }} title={r.label}>
                        <span className="dot" style={{ background: r.color }} />{r.label}
                      </span>
                    ))}
                  </>
                ) : (
                  <span>
                    {l.lane.kind === 'events' ? <>{l.lane.name}{undatedPassing && (
                      <button className="link small tl-undated-passing" onClick={() => setEditing(undatedPassing)} title="Passed away — date not known. Click to add a date.">✿ passed away, date unknown</button>
                    )}</> : (
                      <button className="lane-name" onClick={() => setLaneDialog({ lane: l.lane })}
                        title={l.lane.builtIn ? 'Click to rename, or remove from this contact' : 'Tag category — click to rename or delete'}>
                        {tagsLaneName(db, l.lane)}
                      </button>
                    )}
                    {l.lane.kind === 'people' && l.placed.length === 0 && (
                      <span className="tl-hint">Click in this lane to link someone with a date</span>
                    )}
                    {l.lane.kind === 'tags' && undatedIn(l.lane.id) && (
                      <span className="tl-hint">Give a tag a date (below) to draw it here</span>
                    )}
                  </span>
                )}
              </div>
            ))}
          </div>
          <div className="tl-scroll" ref={setScrollEl}>
            <div className="tl-canvas" style={{ width }}>
              <div className="tl-axis" style={{ height: AXIS_H }}>
                <div className="tl-coarse" style={{ height: TOP_H }}>
                  {spans.map((sp) => {
                    const left = x(sp.start);
                    const right = x(sp.end + 1);
                    const w = sp.label.length * 7.2 + 10;
                    // Sticky: the label of the span at the left edge stays visible.
                    const lx = Math.max(left, Math.min(viewport.left, right - w)) + 4;
                    return (
                      <div key={sp.start}>
                        {/* The whole band is clickable, not just its label. */}
                        <button className="tl-hit" style={{ left, width: right - left, top: 0, height: TOP_H }}
                          onClick={() => zoomToSpan(sp.start, sp.end)} title={`Zoom to ${sp.label}`} aria-label={`Zoom to ${sp.label}`} />
                        <div className="tl-coarse-line" style={{ left }} />
                        <span className="tl-coarse-label" style={{ left: lx }}>{sp.label}</span>
                      </div>
                    );
                  })}
                </div>
                {ticks.map((t) => {
                  const month = new Date(t.day * 86400000).getUTCMonth();
                  const name = t.span && t.span[1] - t.span[0] < 40 ? `${MONTHS_LONG[month]} ${fromDayNum(t.day).slice(0, 4)}` : fromDayNum(t.day).slice(0, 4);
                  return t.span ? (
                    <button key={`h${t.day}`} className="tl-hit" style={{ left: x(t.span[0]), width: x(t.span[1] + 1) - x(t.span[0]), top: TOP_H, height: FINE_H }}
                      onClick={() => zoomToSpan(t.span![0], t.span![1])} title={`Zoom to ${name}`} aria-label={`Zoom to ${name}`} />
                  ) : null;
                })}
                {ticks.map((t) => (
                  <div key={t.day} className={`tl-tick ${t.major ? 'major' : ''}`} style={{ left: x(t.day) }}>
                    {t.label && <span>{t.label}</span>}
                  </div>
                ))}
                {birthdayDay !== null && (
                  <div className="tl-marker birth" style={{ left: x(birthdayDay), transform: x(birthdayDay) < 10 ? 'none' : undefined }} title={`Born ${fmtBirthday(person)}`}>
                    <CakeIcon size={18} />
                  </div>
                )}
              </div>
              {ticks.filter((t) => t.major).map((t) => (
                <div key={`g${t.day}`} className="tl-grid" style={{ left: x(t.day), top: AXIS_H }} />
              ))}
              <div className="tl-today" style={{ left: x(today) + ppd / 2, top: AXIS_H }} title="Today" />
              {ages.length > 0 && (
                <div className="tl-age" style={{ height: AGE_H }}>
                  {ages.filter((a) => a.end >= visFrom && a.start <= visTo).map((a) => {
                    const left = x(a.start);
                    const w = (a.end - a.start + 1) * ppd;
                    const show = ageStep > 0 && a.age % ageStep === 0;
                    // The number sits on the birthday tick; when one year of life is wider than the
                    // view, it also follows along at the left edge so the age is always readable.
                    const offscreen = viewport.left > left + 4;
                    const pad = offscreen ? Math.min(viewport.left - left, w - 40) : 0;
                    return (
                      <div key={a.age} className={`tl-age-band ${a.age % 2 ? 'odd' : ''} ${show ? 'tick' : ''}`} style={{ left, width: w }}
                        title={`Age ${a.age}: ${fmtDate(fromDayNum(a.start))} – ${fmtDate(fromDayNum(a.end))}`}>
                        {show && (a.age === 0
                          ? <span className="age-num" style={{ marginLeft: pad }}><CakeIcon size={14} /></span>
                          : <span className="age-num" style={{ marginLeft: pad }}>{offscreen && w > 120 ? `age ${a.age}` : a.age}</span>)}
                      </div>
                    );
                  })}
                </div>
              )}
              {lanes.map((l) => (
                <div
                  key={l.lane.id}
                  className="tl-lane"
                  style={{ height: laneHeight(l) }}
                  onClick={(e) => {
                    if (e.target !== e.currentTarget) return;
                    const rect = e.currentTarget.getBoundingClientRect();
                    const row = Math.floor((e.clientY - rect.top - l.head - LANE_PAD) / ROW_H);
                    const tagId = l.rowLabels[row]?.tagId;
                    const day = minDay + Math.floor((e.clientX - rect.left) / ppd);
                    if (l.lane.kind === 'people') setNewLink(fromDayNum(day).slice(0, 4));
                    else { setAroundYear(fromDayNum(day).slice(0, 4)); setEditing(newItem(l.lane, day, tagId)); }
                  }}
                >
                  {l.head > 0 && l.rowLabels.map((_, i) => (
                    <div key={i} className="tl-row-stripe" style={{ top: l.head + LANE_PAD + i * ROW_H, height: ROW_H }} />
                  ))}
                  {l.placed.map(({ item, s, e, row }) => {
                    const point = !item.end;
                    const rel = relById.get(item.id);
                    const grp = groupOfItem(item.id);
                    const label = rel ? `${itemLabel(db, item)} · ${rangeLabel(item, ppd)}` : l.head ? tagBarLabel(itemLabel(db, item), item, ppd) : itemLabel(db, item);
                    const color = grp ? relGroups.get(grp)?.color || '#6b7a8f' : rel ? relColor(db, rel) : itemColor(db, item, l.lane);
                    const w = Math.max((e - s + 1) * ppd, point ? 0 : 3);
                    const lw = label.length * 6.6 + 12;
                    const shift = point ? 0 : Math.max(0, Math.min(viewport.left - x(s), w - lw));
                    const flip = point && x(s) + labelWidth(label) + 6 > width;
                    return (
                      <button
                        key={item.id}
                        className={`tl-item ${point ? 'point' : 'bar'} ${item.end === 'present' ? 'ongoing' : ''} ${flip ? 'flip' : ''} ${item.approx ? 'approx' : ''} ${grp ? 'tl-group' : ''}`}
                        style={{ left: x(s), top: l.head + LANE_PAD + row * ROW_H, ['--c' as string]: color, ['--w' as string]: `${w}px`, ['--shift' as string]: `${shift}px` }}
                        title={grp ? `${item.text} — click to ${openGroups.has(grp) ? 'fold them back into one bar' : 'show each one'}` : `${itemLabel(db, item)}\n${fmtRange(item)}${item.note ? `\n${item.note}` : ''}`}
                        onClick={() => (grp ? toggleGroup(grp) : rel ? setOpenLink(rel) : setEditing(item))}
                      >
                        {point ? <span className="tl-dot" /> : <span className="tl-bar" />}
                        <span className="tl-text">{label}</span>
                        {!point && item.endLabel && item.end !== 'present' && (
                          <span className="tl-endmark" aria-label={`${item.endLabel} ${fmtFuzzy(item.end, item.endPrecision)}`}>{item.endLabel}</span>
                        )}
                      </button>
                    );
                  })}
                </div>
              ))}
            </div>
          </div>
        </div>
      ) : (
        <div className="tl-list">
          {sortedItems.length === 0 && <p className="muted">Nothing on the timeline yet.</p>}
          {sortedItems.map((it) => {
            const lane = myLanes.find((l) => l.id === laneOfItem(db, it));
            return (
              <button key={it.id} className="tl-list-row" onClick={() => { const r = relById.get(it.id); if (r) setOpenLink(r); else setEditing(it); }}>
                <span className="dot" style={{ background: relById.get(it.id) ? relColor(db, relById.get(it.id)!) : itemColor(db, it, lane) }} />
                <span className="tl-list-date">{fmtRange(it)}</span>
                <span className="tl-list-lane muted">{lane && tagsLaneName(db, lane)}</span>
                <span className="tl-list-label">{itemLabel(db, it)}</span>
                {it.note && <span className="muted small">{it.note}</span>}
              </button>
            );
          })}
        </div>
      )}

      {editing && <TimelineItemEditor item={editing} aroundYear={editing.id ? '' : aroundYear} onClose={() => { setEditing(null); setAroundYear(''); }} />}
      {openLink && <LinkDialog person={person} link={openLink} onClose={() => setOpenLink(null)} onOpen={(id) => { location.hash = `#/person/${id}`; }} />}
      {newLink && (
        <Modal title="Link someone" onClose={() => setNewLink('')}>
          <LinkForm person={person} onDone={() => setNewLink('')} />
        </Modal>
      )}
      {laneDialog && <LaneDialog lane={laneDialog.lane} person={person} onClose={() => setLaneDialog(null)} />}
    </div>
  );
}
