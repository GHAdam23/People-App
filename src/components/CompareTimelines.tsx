import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useDB } from '../store';
import type { Database, Person, TimelineItem } from '../types';
import { dayNum, displayName, fmtFuzzy, itemRange, laneOfItem, passedAway, todayISO } from '../util';
import { itemLabel, fmtRange } from './Timeline';
import { relationshipBars } from './Relationships';
import { Avatar, Modal } from './ui';

/** Open the overlaid timelines of several people (from a search or a picked set). */
export function openCompareTimelines(ids: string[]) {
  window.dispatchEvent(new CustomEvent('people-compare', { detail: ids }));
}

/** One colour per person: distinct on light and dark, and told apart by more than hue alone (labels carry the name). */
const COLORS = ['#2f6fdf', '#e0573b', '#22936a', '#9a5ad6', '#c98a0c', '#1597ad', '#d6458f', '#6f8a1f', '#a0522d', '#4b5bd6', '#d1495b', '#3d8f8f'];

type LaneKey = 'life' | 'events' | 'lane-locations' | 'lane-education' | 'lane-employment' | 'lane-groups' | 'people' | 'tags';
const LANES: { key: LaneKey; name: string }[] = [
  { key: 'life', name: 'Lifetimes' },
  { key: 'events', name: 'Life events' },
  { key: 'lane-locations', name: 'Locations' },
  { key: 'lane-education', name: 'Education' },
  { key: 'lane-employment', name: 'Employment' },
  { key: 'lane-groups', name: 'Groups' },
  { key: 'people', name: 'Relationships' },
  { key: 'tags', name: 'Tags' },
];

interface Bar { key: string; personId: string; lane: LaneKey; s: number; e: number; point: boolean; label: string; detail: string }

const yearOf = (d: number) => new Date(d * 86400000).getUTCFullYear();
const dayOfYear = (y: number) => Math.floor(Date.UTC(y, 0, 1) / 86400000);
const ROW = 24;

function barsFor(db: Database, p: Person, today: number): Bar[] {
  const who = p.id === db.selfId ? 'You' : p.firstName || displayName(p);
  const out: Bar[] = [];
  // A lifetime: birth (a year-only birthday counts from its start) to passing away, or today.
  const died = passedAway(db, p.id);
  if (p.birthday && !p.birthday.startsWith('--')) {
    const b = dayNum(p.birthday.length === 4 ? `${p.birthday}-01-01` : p.birthday.length === 7 ? `${p.birthday}-01` : p.birthday);
    const e = died?.start ? itemRange(died)[0] : today;
    out.push({ key: `life:${p.id}`, personId: p.id, lane: 'life', s: b, e, point: false, label: who,
      detail: `${displayName(p)} · born ${fmtFuzzy(p.birthday, p.birthdayPrecision, p.birthdayApprox)}${died?.start ? ` · passed away ${fmtFuzzy(died.start, died.startPrecision, died.approx)}` : ''}` });
  }
  for (const it of db.timeline) {
    if (it.personId !== p.id || !it.start || it.eventType === 'Passed away' && out.some((x) => x.lane === 'life')) continue;
    const lane = laneOfItem(db, it);
    const key: LaneKey = it.laneId === 'lane-events' ? 'events' : it.placeId ? lane as LaneKey : 'tags';
    out.push(toBar(db, it, key, p, who));
  }
  for (const b of relationshipBars(db, p)) {
    // Family you're born into (parents, aunts…) would run the whole lifetime: only links with dates of their own, or a wedding.
    if (b.auto && b.autoFrom !== 'the wedding date') continue;
    const other = b.link.other.id === db.selfId ? 'you' : b.link.other.firstName || displayName(b.link.other);
    const [s, e] = itemRange(b.item);
    out.push({ key: `rel:${p.id}:${b.link.rel.id}`, personId: p.id, lane: 'people', s, e, point: false,
      label: `${who}: ${b.link.label} ${other}`, detail: `${displayName(p)} · ${b.link.label} — ${displayName(b.link.other)} · ${fmtRange(b.item)}` });
  }
  return out.filter((x) => Number.isFinite(x.s));
}

function toBar(db: Database, it: TimelineItem, lane: LaneKey, p: Person, who: string): Bar {
  const [s, e] = itemRange(it);
  // A year- or month-only start without an end covers that year / month.
  const end = !it.end && it.startPrecision === 'year' ? dayOfYear(Number(it.start.slice(0, 4)) + 1) - 1 : e;
  return { key: it.id, personId: p.id, lane, s, e: end, point: !it.end && it.startPrecision !== 'year', label: `${who}: ${itemLabel(db, it)}`,
    detail: `${displayName(p)} · ${itemLabel(db, it)} · ${fmtRange(it)}` };
}

/** Rows within a lane so no two bars (with their labels) overlap. */
function pack(bars: Bar[], x: (d: number) => number) {
  const ends: number[] = [];
  return [...bars].sort((a, b) => a.s - b.s || a.e - b.e).map((b) => {
    const x0 = x(b.s), x1 = Math.max(x(b.e + 1), x0 + b.label.length * 6.4 + 18);
    let row = ends.findIndex((end) => end <= x0 - 4);
    if (row < 0) { row = ends.length; ends.push(0); }
    ends[row] = x1;
    return { b, row };
  });
}

export function CompareTimelines({ ids, onClose }: { ids: string[]; onClose: () => void }) {
  const db = useDB();
  const people = useMemo(() => ids.map((id) => db.people.find((p) => p.id === id)).filter(Boolean) as Person[], [db.people, ids]);
  const color = useMemo(() => new Map(people.map((p, i) => [p.id, COLORS[i % COLORS.length]])), [people]);
  const [off, setOff] = useState<Set<string>>(new Set());
  const [lanesOff, setLanesOff] = useState<Set<LaneKey>>(new Set());
  const [zoom, setZoom] = useState(1);
  const today = dayNum(todayISO());
  const all = useMemo(() => people.flatMap((p) => barsFor(db, p, today)), [db, people, today]);
  const shown = all.filter((b) => !off.has(b.personId) && !lanesOff.has(b.lane));
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(900);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setWidth(el.clientWidth));
    ro.observe(el);
    setWidth(el.clientWidth);
    return () => ro.disconnect();
  }, []);

  // The span shown: everyone's bars (ticked or not, so ticking someone off doesn't jump the scale), a little either side.
  const lo = all.length ? Math.min(...all.map((b) => b.s)) : today - 3650;
  const hi = all.length ? Math.max(today, ...all.map((b) => b.e)) : today;
  const from = dayOfYear(yearOf(lo)), to = dayOfYear(yearOf(hi) + 1);
  const gutter = width < 520 ? 86 : 120;
  const ppd = Math.max(0.01, ((width - gutter - 16) / Math.max(1, to - from)) * zoom);
  const x = (d: number) => (d - from) * ppd;
  const plotW = Math.ceil((to - from) * ppd) + 8;
  const yearsPx = 365 * ppd;
  const step = yearsPx > 60 ? 1 : yearsPx > 22 ? 5 : yearsPx > 9 ? 10 : 20;
  const years: number[] = [];
  for (let y = yearOf(from); y <= yearOf(to); y++) if (y % step === 0) years.push(y);

  const lanes = LANES.map((l) => {
    const placed = pack(shown.filter((b) => b.lane === l.key), x);
    return { ...l, placed, rows: Math.max(1, ...placed.map((p) => p.row + 1)) };
  }).filter((l) => !lanesOff.has(l.key) && (l.placed.length || l.key === 'life'));
  const toggle = (id: string) => { const n = new Set(off); if (n.has(id)) n.delete(id); else n.add(id); setOff(n); };
  const toggleLane = (k: LaneKey) => { const n = new Set(lanesOff); if (n.has(k)) n.delete(k); else n.add(k); setLanesOff(n); };

  return (
    <Modal title={`Timelines of ${people.length} ${people.length === 1 ? 'person' : 'people'}`} onClose={onClose} wide className="compare-modal"
      footer={<><span className="muted small">Tap a bar to open that person. Ctrl + scroll or the buttons zoom.</span><span className="spacer" /><button className="primary" onClick={onClose}>Done</button></>}>
      <div className="cmp-legend">
        {people.map((p) => (
          <label key={p.id} className={`cmp-person ${off.has(p.id) ? 'off' : ''}`} style={{ ['--c' as string]: color.get(p.id) }}>
            <input type="checkbox" checked={!off.has(p.id)} onChange={() => toggle(p.id)} />
            <span className="cmp-swatch" />
            <Avatar person={p} size={20} /> {p.id === db.selfId ? 'You' : displayName(p)}
          </label>
        ))}
        {people.length > 2 && (
          <span className="cmp-all">
            <button className="link small" onClick={() => setOff(new Set())}>All</button>
            <button className="link small" onClick={() => setOff(new Set(people.map((p) => p.id)))}>None</button>
          </span>
        )}
      </div>
      <div className="row wrap cmp-tools">
        <span className="muted small">Show:</span>
        {LANES.filter((l) => l.key === 'life' || all.some((b) => b.lane === l.key)).map((l) => (
          <label key={l.key} className="check small"><input type="checkbox" checked={!lanesOff.has(l.key)} onChange={() => toggleLane(l.key)} /> {l.name}</label>
        ))}
        <span className="spacer" />
        <button className="small" onClick={() => setZoom((z) => Math.max(1, z / 1.5))} disabled={zoom <= 1} aria-label="Zoom out">−</button>
        <button className="small" onClick={() => setZoom((z) => Math.min(40, z * 1.5))} aria-label="Zoom in">+</button>
        <button className="small" onClick={() => setZoom(1)} disabled={zoom === 1}>Fit</button>
      </div>
      <div className="cmp-wrap" ref={box} onWheel={(e) => {
        if (!e.ctrlKey) return;
        e.preventDefault();
        setZoom((z) => Math.min(40, Math.max(1, z * (e.deltaY < 0 ? 1.2 : 1 / 1.2))));
      }}>
        <div className="cmp-grid" style={{ gridTemplateColumns: `${gutter}px ${plotW}px` }}>
          <div className="cmp-corner" />
          <div className="cmp-scale" style={{ width: plotW }}>
            {years.map((y) => <span key={y} style={{ left: x(dayOfYear(y)) }}>{y}</span>)}
          </div>
          {lanes.map((l) => (
            <div key={l.key} className="cmp-lane-row" style={{ display: 'contents' }}>
              <div className="cmp-lane-name" style={{ height: l.rows * ROW + 10 }}>{l.name}</div>
              <div className="cmp-lane" style={{ width: plotW, height: l.rows * ROW + 10 }}>
                {years.map((y) => <i key={y} className="cmp-tick" style={{ left: x(dayOfYear(y)) }} />)}
                <i className="cmp-today" style={{ left: x(today) }} title="Today" />
                {l.placed.map(({ b, row }) => (
                  <a key={b.key} href={`#/person/${b.personId}`} onClick={onClose} title={b.detail}
                    className={`cmp-bar ${b.point ? 'point' : ''}`}
                    style={{ ['--c' as string]: color.get(b.personId), left: x(b.s), top: 5 + row * ROW, width: b.point ? undefined : Math.max(6, x(b.e + 1) - x(b.s)) }}>
                    <span>{b.label}</span>
                  </a>
                ))}
                {!l.placed.length && <span className="muted small cmp-empty">No birthdays to draw lifetimes from.</span>}
              </div>
            </div>
          ))}
        </div>
      </div>
      {!all.length && <p className="muted">None of them has anything dated yet — add birthdays, schools, workplaces, locations or life events with dates.</p>}
    </Modal>
  );
}
