import { useMemo, useState } from 'react';
import { useDB } from '../store';
import type { Database, Person } from '../types';
import { dayNum, displayName, download, fromDayNum, todayISO } from '../util';
import { Avatar } from './ui';
import { CakeIcon } from './Timeline';

/** Life events that come back every year as anniversaries. */
const ANNIVERSARY_EVENTS = ['Wedding', 'Engagement'];
const MEMORIAL_EVENTS = ['Passed away'];

type Kind = 'birthday' | 'anniversary' | 'memorial' | 'other';

export interface Occasion {
  kind: Kind;
  month: number; // 1-12
  day: number;
  /** year it first happened, when known (for "turns 49" / "19th anniversary") */
  year: number | null;
  label: string; // "Wedding", "Birthday"
  people: Person[];
}

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

function ordinal(n: number) {
  const s = ['th', 'st', 'nd', 'rd'];
  const v = n % 100;
  return n + (s[(v - 20) % 10] || s[v] || s[0]);
}

/** Every recurring date in the database: birthdays and yearly life-event anniversaries. */
export function occasions(db: Database, includeOtherEvents: boolean): Occasion[] {
  const out: Occasion[] = [];
  const byId = new Map(db.people.map((p) => [p.id, p]));
  for (const p of db.people) {
    if (!p.birthday) continue;
    const parts = p.birthday.split('-');
    const known = !p.birthday.startsWith('--');
    out.push({
      kind: 'birthday', month: Number(parts[parts.length - 2]), day: Number(parts[parts.length - 1]),
      year: known ? Number(parts[0]) : null, label: 'Birthday', people: [p],
    });
  }
  // Group the same event on the same date (e.g. both spouses' "Wedding") into one occasion.
  const groups = new Map<string, Occasion>();
  for (const t of db.timeline) {
    if (t.laneId !== 'lane-events' || !t.eventType || !t.start || (t.startPrecision && t.startPrecision !== 'day')) continue;
    if (t.eventType === 'Last contacted') continue;
    const kind: Kind = ANNIVERSARY_EVENTS.includes(t.eventType) ? 'anniversary' : MEMORIAL_EVENTS.includes(t.eventType) ? 'memorial' : 'other';
    if (kind === 'other' && !includeOtherEvents) continue;
    const person = byId.get(t.personId);
    if (!person) continue;
    const key = `${t.eventType}|${t.start}`;
    const [y, m, d] = t.start.split('-').map(Number);
    const g = groups.get(key);
    if (g) { if (!g.people.includes(person)) g.people.push(person); }
    else groups.set(key, { kind, month: m, day: d, year: y, label: t.eventType, people: [person] });
  }
  return [...out, ...groups.values()];
}

/** Where an occasion falls in a given year (Feb 29 → Feb 28 in other years). */
function inYear(o: Occasion, year: number): string {
  let d = o.day;
  if (o.month === 2 && d === 29 && !(year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0))) d = 28;
  return `${year}-${String(o.month).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

const names = (ps: Person[]) => ps.length <= 2 ? ps.map((p) => p.firstName || displayName(p)).join(' & ') : `${ps[0].firstName} & ${ps.length - 1} others`;

export function describe(o: Occasion, year: number): string {
  const n = o.year !== null ? year - o.year : null;
  if (o.kind === 'birthday') return n !== null && n > 0 ? `${names(o.people)} turns ${n}` : `${names(o.people)}’s birthday`;
  if (o.kind === 'memorial') return `${names(o.people)} — ${n ? `${n} year${n === 1 ? '' : 's'} since passing` : 'remembered'}`;
  return `${names(o.people)} — ${n && n > 0 ? `${ordinal(n)} ` : ''}${o.label.toLowerCase()} anniversary`;
}

const ICON: Record<Kind, string> = { birthday: '', anniversary: '💍', memorial: '🕯️', other: '⭐' };

function OccasionChip({ o, year }: { o: Occasion; year: number }) {
  return (
    <a className={`occasion ${o.kind}`} href={`#/person/${o.people[0].id}`} title={describe(o, year)}>
      {o.kind === 'birthday' ? <CakeIcon size={13} /> : <span aria-hidden="true">{ICON[o.kind]}</span>}
      <span className="occ-text">{describe(o, year)}</span>
    </a>
  );
}

/** Yearly-repeating events for phone / desktop calendars (.ics). */
function toIcs(list: Occasion[]): string {
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '');
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//People app//EN', 'CALSCALE:GREGORIAN'];
  for (const o of list) {
    const y = o.year ?? 2000;
    const start = inYear(o, y).replace(/-/g, '');
    const next = fromDayNum(dayNum(inYear(o, y)) + 1).replace(/-/g, '');
    const title = o.kind === 'birthday' ? `${names(o.people)}’s birthday${o.year ? ` (born ${o.year})` : ''}`
      : `${names(o.people)} — ${o.label}${o.year ? ` (${o.year})` : ''}`;
    lines.push('BEGIN:VEVENT', `UID:${o.kind}-${o.people.map((p) => p.id).join('-')}-${start}@people-app`, `DTSTAMP:${stamp}`,
      `DTSTART;VALUE=DATE:${start}`, `DTEND;VALUE=DATE:${next}`, 'RRULE:FREQ=YEARLY',
      `SUMMARY:${title.replace(/[,;]/g, '\\$&')}`, 'TRANSP:TRANSPARENT', 'END:VEVENT');
  }
  lines.push('END:VCALENDAR');
  return lines.join('\r\n');
}

export function CalendarView() {
  const db = useDB();
  const today = todayISO();
  const [ty, tm] = today.split('-').map(Number);
  const [ym, setYm] = useState({ y: ty, m: tm });
  const [show, setShow] = useState({ birthday: true, anniversary: true, memorial: true, other: false });
  const all = useMemo(() => occasions(db, show.other), [db, show.other]);
  const list = all.filter((o) => show[o.kind]);

  // Month grid
  const first = dayNum(`${ym.y}-${String(ym.m).padStart(2, '0')}-01`);
  const startWeekday = new Date(first * 86400000).getUTCDay();
  const daysInMonth = new Date(Date.UTC(ym.y, ym.m, 0)).getUTCDate();
  const cells: (number | null)[] = [...Array(startWeekday).fill(null), ...Array.from({ length: daysInMonth }, (_, i) => i + 1)];
  while (cells.length % 7) cells.push(null);
  const onDay = (d: number) => list.filter((o) => inYear(o, ym.y) === `${ym.y}-${String(ym.m).padStart(2, '0')}-${String(d).padStart(2, '0')}`);

  // Coming up: next 60 days
  const t0 = dayNum(today);
  const upcoming = list
    .map((o) => {
      let date = inYear(o, ty);
      if (dayNum(date) < t0) date = inYear(o, ty + 1);
      return { o, date, days: dayNum(date) - t0 };
    })
    .filter((x) => x.days <= 60)
    .sort((a, b) => a.days - b.days);

  const move = (delta: number) => {
    const m = ym.m + delta;
    setYm({ y: ym.y + Math.floor((m - 1) / 12), m: ((m - 1) % 12 + 12) % 12 + 1 });
  };

  return (
    <div className="calendar-view">
      <div className="card cal-main">
        <div className="cal-head">
          <button onClick={() => move(-1)} aria-label="Previous month">‹</button>
          <h2>{MONTHS[ym.m - 1]} {ym.y}</h2>
          <button onClick={() => move(1)} aria-label="Next month">›</button>
          <button onClick={() => setYm({ y: ty, m: tm })} disabled={ym.y === ty && ym.m === tm}>Today</button>
          <span className="spacer" />
          <div className="row wrap small">
            {(['birthday', 'anniversary', 'memorial', 'other'] as Kind[]).map((k) => (
              <label key={k} className="check">
                <input type="checkbox" checked={show[k]} onChange={(e) => setShow({ ...show, [k]: e.target.checked })} />
                {{ birthday: 'Birthdays', anniversary: 'Anniversaries', memorial: 'Memorials', other: 'Other life events' }[k]}
              </label>
            ))}
          </div>
        </div>
        <div className="cal-grid">
          {WEEKDAYS.map((w) => <div key={w} className="cal-wd">{w}</div>)}
          {cells.map((d, i) => {
            const iso = d ? `${ym.y}-${String(ym.m).padStart(2, '0')}-${String(d).padStart(2, '0')}` : '';
            return (
              <div key={i} className={`cal-cell ${!d ? 'empty' : ''} ${iso === today ? 'today' : ''}`}>
                {d && <span className="cal-day">{d}</span>}
                {d && onDay(d).map((o, j) => <OccasionChip key={j} o={o} year={ym.y} />)}
              </div>
            );
          })}
        </div>
      </div>
      <aside className="card cal-side">
        <h3>Coming up</h3>
        {upcoming.length === 0 && <p className="muted">Nothing in the next 60 days. Add birthdays and life events (Wedding, Engagement…) to contacts to see them here.</p>}
        <ul className="mini-list">
          {upcoming.map(({ o, date, days }, i) => (
            <li key={i}>
              <a href={`#/person/${o.people[0].id}`}>
                <Avatar person={o.people[0]} size={26} />
                <span>
                  {describe(o, Number(date.slice(0, 4)))}
                  <span className="muted small block">{days === 0 ? 'Today' : days === 1 ? 'Tomorrow' : `${MONTHS[Number(date.slice(5, 7)) - 1].slice(0, 3)} ${Number(date.slice(8))} · in ${days} days`}</span>
                </span>
              </a>
            </li>
          ))}
        </ul>
        <hr />
        <p className="muted small">Put these on your phone’s calendar as yearly events (one-time copy; re-export after changes).</p>
        <button onClick={() => download('people-birthdays-anniversaries.ics', toIcs(list), 'text/calendar')} disabled={!list.length}>
          Export to calendar (.ics)
        </button>
      </aside>
    </div>
  );
}
