import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { addLane, deleteLane, renameLane, setLaneHidden, setLaneScope } from '../actions';
import { useDB } from '../store';
import type { Database, Lane, Person, TimelineItem } from '../types';
import { dayNum, fmtDate, fmtFuzzy, fromDayNum, itemRange, lanesFor, todayISO } from '../util';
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

/** Birthday cake with candles. */
export function CakeIcon({ size = 16 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" className="cake-icon">
      <path d="M7 3.5c.6.8.6 1.6 0 2.2-.6-.6-.6-1.4 0-2.2zM12 2.5c.7.9.7 1.8 0 2.5-.7-.7-.7-1.6 0-2.5zM17 3.5c.6.8.6 1.6 0 2.2-.6-.6-.6-1.4 0-2.2z" fill="#f2a20c" />
      <rect x="6.3" y="6.5" width="1.4" height="4" rx=".5" fill="#5aa1e3" />
      <rect x="11.3" y="5.5" width="1.4" height="5" rx=".5" fill="#e25a7a" />
      <rect x="16.3" y="6.5" width="1.4" height="4" rx=".5" fill="#5ac08a" />
      <rect x="4" y="10.5" width="16" height="5" rx="1.5" fill="#f7c6d4" stroke="#c2577a" strokeWidth=".8" />
      <path d="M4 13.2c1.3 1 2.7 1 4 0s2.7-1 4 0 2.7 1 4 0 2.7-1 4 0" fill="none" stroke="#fff" strokeWidth="1" />
      <rect x="3" y="15.5" width="18" height="5" rx="1.5" fill="#c98b5a" stroke="#8a5a34" strokeWidth=".8" />
      <rect x="2" y="20.3" width="20" height="1.4" rx=".7" fill="#8a5a34" />
    </svg>
  );
}

export function itemLabel(db: Database, it: TimelineItem): string {
  if (it.tagId) return db.tags.find((t) => t.id === it.tagId)?.name || '(deleted tag)';
  if (it.placeId) return db.places.find((t) => t.id === it.placeId)?.name || '(deleted place)';
  if (it.eventType) return it.text ? `${it.eventType} — ${it.text}` : it.eventType;
  return it.text || '(untitled)';
}

export function itemColor(db: Database, it: TimelineItem, lane?: Lane): string {
  if (it.tagId) return db.tags.find((t) => t.id === it.tagId)?.color || '#888';
  if (lane?.kind === 'locations') return '#3a9d5d';
  if (lane?.kind === 'events') return '#c2414b';
  return '#6b7a8f';
}

export function fmtRange(it: TimelineItem): string {
  if (!it.start) return 'no dates';
  const a = fmtFuzzy(it.start, it.startPrecision, it.approx);
  if (!it.end) return a;
  const b = it.end === 'present' ? 'present' : fmtFuzzy(it.end, it.endPrecision, false); // one “~” covers the range
  return `${a} – ${b}`;
}

/** Compact range for bars: years only when zoomed far out. */
function rangeLabel(it: TimelineItem, ppd: number): string {
  if (ppd >= 1) return fmtRange(it);
  const y = (d: string) => d.slice(0, 4);
  const t = it.approx ? '~' : '';
  if (!it.end) return t + y(it.start);
  return `${t}${y(it.start)}–${it.end === 'present' ? 'now' : y(it.end)}`;
}

/** Tag bars repeat the tag name: "Neighbor · 2005–2011". */
function tagBarLabel(tagName: string, it: TimelineItem, ppd: number): string {
  return [tagName, it.text || rangeLabel(it, ppd)].filter(Boolean).join(' · ');
}

/** Is the item drawn on the timeline? (Tags can be on a person without dates.) */
export const onTimeline = (it: TimelineItem) => !!it.start;

const LANE_IDEAS = ['Jobs', 'Schools', 'Homes', 'Churches', 'Teams', 'Health', 'Travel', 'Hobbies', 'Vehicles'];

/**
 * Add a lane, or edit one: rename, choose whether it's on this contact only or on everyone,
 * remove a shared lane from just this contact, or delete it.
 */
function LaneDialog({ lane, person, onClose }: { lane?: Lane; person: Person; onClose: () => void }) {
  const db = useDB();
  const [name, setName] = useState(lane?.name || '');
  const [scope, setScope] = useState<'one' | 'all'>(lane && !lane.personId ? 'all' : 'one');
  const who = person.firstName || 'this contact';
  const builtIn = !!lane?.builtIn;
  // Shared lanes removed from this contact, offered back when adding.
  const removedHere = db.lanes.filter((l) => l.hiddenFor?.includes(person.id));
  const save = () => {
    if (!name.trim()) return;
    if (lane) {
      if (name.trim() !== lane.name) renameLane(lane.id, name.trim());
      if (!builtIn && (scope === 'one') !== !!lane.personId) setLaneScope(lane.id, scope === 'one' ? person.id : undefined);
    } else {
      const back = removedHere.find((l) => l.name.toLowerCase() === name.trim().toLowerCase());
      if (back) setLaneHidden(back.id, person.id, false);
      else addLane(name, scope === 'one' ? person.id : undefined);
    }
    onClose();
  };
  const shared = lane && !lane.personId;
  return (
    <Modal title={lane ? `Lane: ${lane.name}` : 'Add a lane'} onClose={onClose} footer={
      <>
        {shared && (
          <button onClick={() => { setLaneHidden(lane.id, person.id, true); onClose(); }}
            title={`Other contacts keep this lane. ${who}’s entries on it are kept and come back if you add the lane again.`}>
            Remove from {who}’s timeline
          </button>
        )}
        {lane && !builtIn && (
          <button className="danger" onClick={() => { if (confirm(`Delete the lane “${lane.name}” and everything on it${lane.personId ? '' : ' for every contact'}?`)) { deleteLane(lane.id); onClose(); } }}>
            {shared ? 'Delete for everyone' : 'Delete lane'}
          </button>
        )}
        <span className="spacer" />
        <button onClick={onClose}>Cancel</button>
        <button className="primary" disabled={!name.trim()} onClick={save}>{lane ? 'Save' : 'Add lane'}</button>
      </>
    }>
      <div className="form-grid" onKeyDown={(e) => e.key === 'Enter' && save()}>
        <label className="field full"><span>Lane name</span>
          <input autoFocus value={name} list="lane-ideas" placeholder="e.g. Jobs" onChange={(e) => setName(e.target.value)} />
          <datalist id="lane-ideas">{[...removedHere.map((l) => l.name), ...LANE_IDEAS].map((x) => <option key={x} value={x} />)}</datalist>
        </label>
        {!builtIn && (
          <fieldset className="field full">
            <span>Show this lane on</span>
            <div className="radio-row">
              <label><input type="radio" checked={scope === 'one'} onChange={() => setScope('one')} /> {who}’s timeline only</label>
              <label><input type="radio" checked={scope === 'all'} onChange={() => setScope('all')} /> Every contact’s timeline</label>
            </div>
          </fieldset>
        )}
      </div>
      {!lane && removedHere.length > 0 && (
        <div className="lane-back">
          <span className="muted small">Removed from {who}’s timeline:</span>
          {removedHere.map((l) => (
            <button key={l.id} className="small" onClick={() => { setLaneHidden(l.id, person.id, false); onClose(); }}>↩ {l.name}</button>
          ))}
        </div>
      )}
      {!builtIn && <p className="muted small">Entries in a custom lane are free text with dates, e.g. “Teacher at Hermantown MS, 2004 – now”.</p>}
      {shared && <p className="muted small">“Remove from {who}’s timeline” leaves the lane on every other contact.</p>}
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

interface Tick { day: number; label: string; major: boolean }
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
      if (d >= from) ticks.push({ day: d, label: y % step === 0 ? String(y) : '', major: y % step === 0 });
    }
  } else if (ppd < 20) {
    const sm = new Date(from * 86400000).getUTCMonth();
    for (let i = 0; ; i++) {
      const d = utcDay(startYear, sm + i);
      if (d > to) break;
      const mm = (sm + i) % 12;
      const show = ppd * 30 > 34 || mm % 3 === 0;
      if (d >= from) ticks.push({ day: d, label: show ? MONTHS[mm] : '', major: mm === 0 });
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

  const myLanes = lanesFor(db, person.id);
  const relById = new Map(relBars.map((b) => [b.item.id, b.link]));
  const lanes: LaneLayout[] = myLanes.map((lane) => {
    const laneItems = lane.kind === 'people' ? relBars.map((b) => b.item) : items.filter((i) => i.laneId === lane.id);
    if (lane.kind === 'tags') {
      // One row (or more, if periods overlap) per tag, labelled with the tag.
      const byTag = new Map<string, TimelineItem[]>();
      for (const it of laneItems) byTag.set(it.tagId || '', [...(byTag.get(it.tagId || '') || []), it]);
      const tagIds = [...byTag.keys()].sort((a, b) =>
        (db.tags.find((t) => t.id === a)?.name || '').localeCompare(db.tags.find((t) => t.id === b)?.name || ''));
      const placed: Placed[] = [];
      const rowLabels: LaneLayout['rowLabels'] = [];
      for (const tagId of tagIds) {
        const tag = db.tags.find((t) => t.id === tagId);
        const r = pack(byTag.get(tagId)!, ppd, minDay, width, (it) => tagBarLabel(tag?.name || '', it, ppd), rowLabels.length);
        placed.push(...r.placed);
        for (let i = 0; i < r.rows; i++) rowLabels.push({ label: i === 0 ? tag?.name || '(tag)' : '', color: tag?.color || '#888', tagId });
      }
      return { lane, placed, rows: Math.max(1, rowLabels.length), head: rowLabels.length ? SUBHEAD_H : 0, rowLabels };
    }
    const { placed, rows } = pack(laneItems, ppd, minDay, width, (it) => itemLabel(db, it) + (lane.kind === 'people' ? ` · ${rangeLabel(it, ppd)}` : ''));
    return { lane, placed, rows, head: 0, rowLabels: [] };
  });
  const laneHeight = (l: LaneLayout) => l.head + l.rows * ROW_H + LANE_PAD * 2;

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
      if (e.pointerType !== 'mouse' || e.button !== 0 || (e.target as HTMLElement).closest('.tl-item, button')) return;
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
    for (let a = 0; ; a++) {
      const start = utcDay(by + a, bm - 1, bd);
      if (start > maxDay) break;
      out.push({ age: a, start, end: utcDay(by + a + 1, bm - 1, bd) - 1 });
    }
    return out;
  }, [birthdayDay, person.birthday, maxDay]);
  const ageStep = (() => {
    const yearPx = 365 * ppd;
    return yearPx >= 22 ? 1 : yearPx >= 9 ? 5 : 10;
  })();

  const newItem = (lane: Lane, day: number, tagId?: string): TimelineItem => ({
    id: '',
    personId: person.id,
    laneId: lane.id,
    start: fromDayNum(day),
    end: lane.kind === 'events' ? '' : 'present',
    note: '',
    ...(lane.kind === 'events' ? { eventType: '' } : {}),
    ...(tagId ? { tagId } : {}),
  });

  const showRels = myLanes.some((l) => l.kind === 'people');
  const sortedItems = [...items.filter((it) => myLanes.some((l) => l.id === it.laneId)), ...(showRels ? relBars.map((r) => r.item) : [])]
    .sort((a, b) => b.start.localeCompare(a.start));
  const undatedTagCount = allItems.filter((t) => t.tagId && !onTimeline(t)).length;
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
        <button onClick={() => setLaneDialog({})} title="Add a lane (e.g. Jobs) to this contact or to everyone">+ Lane</button>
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
                    <span className="tl-subhead">{l.lane.name}</span>
                    {l.rowLabels.map((r, i) => r.label && (
                      <span key={i} className="tl-row-label" style={{ top: l.head + LANE_PAD + i * ROW_H }} title={r.label}>
                        <span className="dot" style={{ background: r.color }} />{r.label}
                      </span>
                    ))}
                  </>
                ) : (
                  <span>
                    {l.lane.kind === 'events' || l.lane.kind === 'tags' ? l.lane.name : (
                      <button className="lane-name" onClick={() => setLaneDialog({ lane: l.lane })}
                        title={l.lane.personId ? 'This contact only — click to rename, share or delete' : 'On every contact — click to rename, or remove from this contact'}>
                        {l.lane.name}{l.lane.personId && <span className="lane-scope" aria-label="this contact only">•</span>}
                      </button>
                    )}
                    {l.lane.kind === 'people' && l.placed.length === 0 && (
                      <span className="tl-hint">Click here to link someone with a date</span>
                    )}
                    {l.lane.kind === 'tags' && undatedTagCount > 0 && (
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
                        <div className="tl-coarse-line" style={{ left }} />
                        <span className="tl-coarse-label" style={{ left: lx }}>{sp.label}</span>
                      </div>
                    );
                  })}
                </div>
                {ticks.map((t) => (
                  <div key={t.day} className={`tl-tick ${t.major ? 'major' : ''}`} style={{ left: x(t.day) }}>
                    {t.label && <span>{t.label}</span>}
                  </div>
                ))}
                {birthdayDay !== null && (
                  <div className="tl-marker birth" style={{ left: x(birthdayDay), transform: x(birthdayDay) < 10 ? 'none' : undefined }} title={`Born ${fmtDate(person.birthday)}`}>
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
                    const show = a.age % ageStep === 0;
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
                    else setEditing(newItem(l.lane, day, tagId));
                  }}
                >
                  {l.head > 0 && l.rowLabels.map((_, i) => (
                    <div key={i} className="tl-row-stripe" style={{ top: l.head + LANE_PAD + i * ROW_H, height: ROW_H }} />
                  ))}
                  {l.placed.map(({ item, s, e, row }) => {
                    const point = !item.end;
                    const rel = relById.get(item.id);
                    const label = rel ? `${itemLabel(db, item)} · ${rangeLabel(item, ppd)}` : l.head ? tagBarLabel(itemLabel(db, item), item, ppd) : itemLabel(db, item);
                    const color = rel ? relColor(db, rel) : itemColor(db, item, l.lane);
                    const w = Math.max((e - s + 1) * ppd, point ? 0 : 3);
                    const lw = label.length * 6.6 + 12;
                    const shift = point ? 0 : Math.max(0, Math.min(viewport.left - x(s), w - lw));
                    const flip = point && x(s) + labelWidth(label) + 6 > width;
                    return (
                      <button
                        key={item.id}
                        className={`tl-item ${point ? 'point' : 'bar'} ${item.end === 'present' ? 'ongoing' : ''} ${flip ? 'flip' : ''} ${item.approx ? 'approx' : ''}`}
                        style={{ left: x(s), top: l.head + LANE_PAD + row * ROW_H, ['--c' as string]: color, ['--w' as string]: `${w}px`, ['--shift' as string]: `${shift}px` }}
                        title={`${itemLabel(db, item)}\n${fmtRange(item)}${item.note ? `\n${item.note}` : ''}`}
                        onClick={() => (rel ? setOpenLink(rel) : setEditing(item))}
                      >
                        {point ? <span className="tl-dot" /> : <span className="tl-bar" />}
                        <span className="tl-text">{label}</span>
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
            const lane = myLanes.find((l) => l.id === it.laneId);
            return (
              <button key={it.id} className="tl-list-row" onClick={() => { const r = relById.get(it.id); if (r) setOpenLink(r); else setEditing(it); }}>
                <span className="dot" style={{ background: relById.get(it.id) ? relColor(db, relById.get(it.id)!) : itemColor(db, it, lane) }} />
                <span className="tl-list-date">{fmtRange(it)}</span>
                <span className="tl-list-lane muted">{lane?.name}</span>
                <span className="tl-list-label">{itemLabel(db, it)}</span>
                {it.note && <span className="muted small">{it.note}</span>}
              </button>
            );
          })}
        </div>
      )}

      {editing && <TimelineItemEditor item={editing} onClose={() => setEditing(null)} />}
      {openLink && <LinkDialog person={person} link={openLink} onClose={() => setOpenLink(null)} onOpen={(id) => { location.hash = `#/person/${id}`; }} />}
      {newLink && (
        <Modal title="Link someone" onClose={() => setNewLink('')}>
          <LinkForm person={person} initialStart={{ date: `${newLink}-01-01`, precision: 'year', approx: false }} onDone={() => setNewLink('')} />
        </Modal>
      )}
      {laneDialog && <LaneDialog lane={laneDialog.lane} person={person} onClose={() => setLaneDialog(null)} />}
    </div>
  );
}
