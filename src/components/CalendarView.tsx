import { useEffect, useMemo, useState } from 'react';
import { useDB } from '../store';
import { divorcedPair, kinLinks, kinOf } from '../kinship';
import type { Database, Person } from '../types';
import { dayNum, displayName, download, fromDayNum, passedAway, todayISO } from '../util';
import { Avatar } from './ui';
import { CakeIcon } from './Timeline';

/** Life events that come back every year as anniversaries (Marriage = Wedding). */
const ANNIVERSARY_EVENTS = ['Wedding', 'Marriage', 'Engagement'];
const MEMORIAL_EVENTS = ['Passed away'];
const SPOUSE_KINS = ['spouse', 'partner', 'exspouse'];
/** The event a date is remembered by: a "Marriage" is a wedding day. */
const canonicalEvent = (e: string) => (e === 'Marriage' ? 'Wedding' : e);

type Kind = 'birthday' | 'anniversary' | 'memorial' | 'other';
/** Filters: the four yearly kinds, plus life events on the day they happened. */
type Show = Record<Kind | 'events', boolean>;

export interface Occasion {
  kind: Kind;
  month: number; // 1-12
  day: number;
  /** year it first happened, when known (for "turns 49" / "19th anniversary") */
  year: number | null;
  label: string; // "Wedding", "Birthday"
  /** birthdays: the year they passed away (later birthdays read "would have turned") */
  diedYear?: number;
  /** anniversaries stop on this day: a wedding at the divorce, an engagement at the wedding */
  until?: string;
  people: Person[];
}

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

function ordinal(n: number) {
  const s = ['th', 'st', 'nd', 'rd'];
  const v = n % 100;
  return n + (s[(v - 20) % 10] || s[v] || s[0]);
}

/** Every dated occasion: birthdays, and life events (yearly as anniversaries / memorials). */
export function occasions(db: Database): Occasion[] {
  const out: Occasion[] = [];
  const byId = new Map(db.people.map((p) => [p.id, p]));
  for (const p of db.people) {
    if (!p.birthday || p.birthdayPrecision) continue; // only a year (or month) known: no day to mark
    const parts = p.birthday.split('-');
    const known = !p.birthday.startsWith('--');
    out.push({
      kind: 'birthday', month: Number(parts[parts.length - 2]), day: Number(parts[parts.length - 1]),
      year: known ? Number(parts[0]) : null, label: 'Birthday', people: [p],
      // passed away with no date known: remembered in every year shown
      diedYear: ((d) => (d ? Number(d.start.slice(0, 4)) || 1 : undefined))(passedAway(db, p.id)),
    });
  }
  // One occasion per person, or per couple for a wedding / engagement (both spouses' "Wedding" on the
  // same day is one occasion). Different couples married on the same day stay separate.
  const groups = new Map<string, Occasion>();
  const COUPLE = ['Wedding', 'Engagement'];
  const spouseOf = (person: Person, start: string, withId?: string): Person | undefined => {
    if (withId) return byId.get(withId);
    const spouses = kinLinks(db, person.id).filter((l) => SPOUSE_KINS.includes(l.kin)).map((l) => byId.get(l.otherId)).filter((x): x is Person => !!x && x.kind === 'person');
    // The one with the same date on their timeline or on the link, else the only one.
    const sameDay = spouses.find((o) => db.timeline.some((t) => t.personId === o.id && t.start === start && COUPLE.includes(canonicalEvent(t.eventType || '')))
      || db.relationships.some((r) => r.start === start && ((r.fromId === person.id && r.toId === o.id) || (r.fromId === o.id && r.toId === person.id))));
    return sameDay || (spouses.length === 1 ? spouses[0] : undefined);
  };
  const add = (eventType: string, start: string, person: Person, partner?: Person) => {
    const label = canonicalEvent(eventType);
    const kind: Kind = ANNIVERSARY_EVENTS.includes(label) ? 'anniversary' : MEMORIAL_EVENTS.includes(label) ? 'memorial' : 'other';
    const who = COUPLE.includes(label) && partner ? [person.id, partner.id].sort().join('+') : person.id;
    const key = `${label}|${start}|${who}`;
    const [y, m, d] = start.split('-').map(Number);
    const g = groups.get(key);
    if (g) return g;
    const o: Occasion = { kind, month: m, day: d, year: y, label, people: COUPLE.includes(label) && partner ? [person, partner] : [person] };
    groups.set(key, o);
    return o;
  };
  for (const t of db.timeline) {
    if (t.laneId !== 'lane-events' || !t.eventType || !t.start || (t.startPrecision && t.startPrecision !== 'day')) continue;
    if (t.eventType === 'Last contacted') continue;
    const person = byId.get(t.personId);
    if (!person) continue;
    const label = canonicalEvent(t.eventType);
    add(t.eventType, t.start, person, COUPLE.includes(label) ? spouseOf(person, t.start, t.withId) : undefined);
  }
  // A Husband / Wife / Spouse link with an exact "since" day is a wedding date too.
  for (const r of db.relationships) {
    if (!r.start || (r.startPrecision && r.startPrecision !== 'day') || r.fromId > r.toId) continue;
    const kin = kinLinks(db, r.fromId).find((l) => l.otherId === r.toId)?.kin;
    if (kin !== 'spouse') continue;
    const a = byId.get(r.fromId), b = byId.get(r.toId);
    if (!a || !b) continue;
    add('Wedding', r.start, a, b);
  }
  // A wedding's anniversaries end at the divorce (or when the marriage ended); an engagement's at the wedding.
  const startOf = (o: Occasion) => `${o.year}-${String(o.month).padStart(2, '0')}-${String(o.day).padStart(2, '0')}`;
  for (const o of groups.values()) {
    if (o.kind !== 'anniversary' || o.people.length !== 2) continue;
    const [a, b] = o.people.map((p) => p.id);
    if (o.label === 'Wedding' && divorcedPair(db, a, b)) {
      const ev = db.timeline.find((t) => /divorc|separat/i.test(t.eventType || '') && t.start
        && ((t.personId === a && (!t.withId || t.withId === b)) || (t.personId === b && (!t.withId || t.withId === a))));
      const link = db.relationships.find((r) => ((r.fromId === a && r.toId === b) || (r.fromId === b && r.toId === a))
        && ['spouse', 'partner', 'exspouse'].includes(kinOf(db, r.type) || '') && r.end && r.end !== 'present');
      // No date known: the wedding stays on its own day, with no yearly anniversaries.
      o.until = ev?.start || link?.end || startOf(o);
    }
    if (o.label === 'Engagement') {
      const wed = [...groups.values()].find((w) => w.label === 'Wedding' && w.people.length === 2 && w.people.every((p) => o.people.includes(p)));
      if (wed) o.until = startOf(wed);
    }
  }
  // An anniversary after one of the couple passed away counts as remembering them.
  for (const o of groups.values()) {
    if (o.kind !== 'anniversary') continue;
    const died = o.people.map((p) => ((d) => (d ? Number(d.start.slice(0, 4)) || 1 : 0))(passedAway(db, p.id))).filter(Boolean);
    if (died.length) o.diedYear = Math.min(...died);
  }
  return [...out, ...groups.values()];
}

/** Where an occasion falls in a given year (Feb 29 → Feb 28 in other years). */
function inYear(o: Occasion, year: number): string {
  let d = o.day;
  if (o.month === 2 && d === 29 && !(year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0))) d = 28;
  return `${year}-${String(o.month).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

/** Full names: "John Smith", "John & Mary Smith" (shared last name), "John Smith & Mary Jones". */
const names = (ps: Person[]) => {
  if (ps.length === 1) return displayName(ps[0]);
  if (ps.length === 2) {
    const [a, b] = ps;
    if (a.lastName && a.lastName === b.lastName && a.firstName && b.firstName) return `${a.firstName} & ${b.firstName} ${a.lastName}`;
    return `${displayName(a)} & ${displayName(b)}`;
  }
  return `${displayName(ps[0])} & ${ps.length - 1} others`;
};

/**
 * Is the occasion on the calendar in this year? Life events show on the day they happened
 * ("Wedding"); anniversaries and memorials from one year later; birthdays from birth.
 */
export function occursIn(o: Occasion, year: number, show?: Show): boolean {
  const n = o.year === null ? null : year - o.year;
  if (n !== null && n < 0) return false;
  // "Memorials" off: also hide the birthdays and wedding anniversaries of those who have passed.
  if (show && !show.memorial && o.diedYear && year > o.diedYear && (o.kind === 'birthday' || o.kind === 'anniversary')) return false;
  if (o.kind === 'birthday') return !show || show.birthday;
  if (n === 0) return !show || show.events;
  if (o.until && inYear(o, year) >= o.until) return false;
  return !show || show[o.kind];
}

/** Anniversaries and memorials repeat every year (exported to .ics). */
const repeats = (o: Occasion, show: Show) => show[o.kind] && o.kind !== 'other' || (o.kind === 'other' && show.other);

export function describe(o: Occasion, year: number): string {
  const n = o.year !== null ? year - o.year : null;
  if (o.kind === 'birthday' && o.diedYear && year > o.diedYear) return n !== null ? `${names(o.people)} would have turned ${n}` : `${names(o.people)}’s birthday (remembered)`;
  if (o.kind === 'birthday') return n === 0 ? `${names(o.people)} is born` : n !== null && n > 0 ? `${names(o.people)} turns ${n}` : `${names(o.people)}’s birthday`;
  if (n === 0) return o.kind === 'memorial' ? `${names(o.people)} passed away` : `${names(o.people)} — ${o.label}`;
  if (o.kind === 'memorial') return `${names(o.people)} — ${n ? `${n} year${n === 1 ? '' : 's'} since passing` : 'remembered'}`;
  return `${names(o.people)} — ${n && n > 0 ? `${ordinal(n)} ` : ''}${o.label.toLowerCase()} anniversary`;
}

const ICON: Record<Kind, string> = { birthday: '', anniversary: '💍', memorial: '', other: '⭐' };
const EVENT_ICON: Record<string, string> = { Wedding: '💒', Engagement: '💍', 'Passed away': '', 'Child’s birth': '👶', Graduation: '🎓', Moved: '🏠', 'New job': '💼', Retirement: '🌴', 'First met': '👋', Adoption: '🏡', Divorce: '📄' };

function OccasionChip({ o, year }: { o: Occasion; year: number }) {
  const happened = o.kind !== 'birthday' && o.year === year;
  return (
    <a className={`occasion ${happened ? 'event' : o.kind}`} href={`#/person/${o.people[0].id}`} title={describe(o, year)}>
      {o.kind === 'birthday' ? <CakeIcon size={13} /> : <span aria-hidden="true">{happened ? EVENT_ICON[o.label] ?? '⭐' : ICON[o.kind]}</span>}
      <span className="occ-text">{describe(o, year)}</span>
    </a>
  );
}

/** Yearly-repeating events for phone / desktop calendars (.ics). */
function toIcs(list: Occasion[]): string {
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '');
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//People app//EN', 'CALSCALE:GREGORIAN'];
  for (const o of list) {
    // First repeat: the first anniversary (the birthday itself for birthdays).
    const y = o.year === null ? 2000 : o.kind === 'birthday' ? o.year : o.year + 1;
    const start = inYear(o, y).replace(/-/g, '');
    if (o.until && inYear(o, y) >= o.until) continue; // ended before the first anniversary
    const next = fromDayNum(dayNum(inYear(o, y)) + 1).replace(/-/g, '');
    const title = o.kind === 'birthday' ? `${names(o.people)}’s birthday${o.year ? ` (born ${o.year})` : ''}`
      : `${names(o.people)} — ${o.label}${o.year ? ` (${o.year})` : ''}`;
    lines.push('BEGIN:VEVENT', `UID:${o.kind}-${o.people.map((p) => p.id).join('-')}-${start}@people-app`, `DTSTAMP:${stamp}`,
      `DTSTART;VALUE=DATE:${start}`, `DTEND;VALUE=DATE:${next}`, `RRULE:FREQ=YEARLY${o.until ? `;UNTIL=${fromDayNum(dayNum(o.until) - 1).replace(/-/g, '')}` : ''}`,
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
  const [show, setShow] = useState<Show>({ birthday: true, anniversary: true, memorial: true, events: true, other: false });
  const list = useMemo(() => occasions(db), [db]);
  const yearly = list.filter((o) => repeats(o, show) || (o.kind === 'birthday' && show.birthday));

  // Month grid
  const first = dayNum(`${ym.y}-${String(ym.m).padStart(2, '0')}-01`);
  const startWeekday = new Date(first * 86400000).getUTCDay();
  const daysInMonth = new Date(Date.UTC(ym.y, ym.m, 0)).getUTCDate();
  const cells: (number | null)[] = [...Array(startWeekday).fill(null), ...Array.from({ length: daysInMonth }, (_, i) => i + 1)];
  while (cells.length % 7) cells.push(null);
  const onDay = (d: number) => list.filter((o) => occursIn(o, ym.y, show) && inYear(o, ym.y) === `${ym.y}-${String(ym.m).padStart(2, '0')}-${String(d).padStart(2, '0')}`);

  // Coming up: next 60 days
  const t0 = dayNum(today);
  const upcoming = list
    .map((o) => {
      let date = inYear(o, ty);
      if (dayNum(date) < t0) date = inYear(o, ty + 1);
      return { o, date, days: dayNum(date) - t0 };
    })
    .filter((x) => x.days <= 60 && occursIn(x.o, Number(x.date.slice(0, 4)), show))
    .sort((a, b) => a.days - b.days);

  const [mode, setMode] = useState<'month' | 'year'>('month');
  const move = (delta: number) => {
    const m = ym.m + delta;
    setYm({ y: ym.y + Math.floor((m - 1) / 12), m: ((m - 1) % 12 + 12) % 12 + 1 });
  };
  const step = (dir: 1 | -1, years = false) => (years || mode === 'year' ? setYm({ ...ym, y: ym.y + dir }) : move(dir));

  // ← / → move a month (a year in Year view); Shift + ← / → move a year.
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).matches('input, textarea, select') || e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key === 'ArrowLeft') { e.preventDefault(); step(-1, e.shiftKey); }
      if (e.key === 'ArrowRight') { e.preventDefault(); step(1, e.shiftKey); }
    };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  });

  const years = (() => {
    const ys = list.map((o) => o.year).filter((y): y is number => y !== null);
    const lo = Math.min(ty - 5, ym.y, ...ys);
    const hi = Math.max(ty + 10, ym.y);
    // Oldest at the top, future years further down.
    return Array.from({ length: hi - lo + 1 }, (_, i) => lo + i);
  })();

  const monthOccasions = (m: number) => list
    .filter((o) => o.month === m && occursIn(o, ym.y, show))
    .map((o) => ({ o, day: Number(inYear(o, ym.y).slice(8)) }))
    .sort((a, b) => a.day - b.day);

  return (
    <div className="calendar-view">
      <div className="card cal-main">
        <div className="cal-head">
          <div className="cal-nav">
            <button onClick={() => step(-1, true)} aria-label="Previous year" title="Previous year (Shift + ←)">«</button>
            {mode === 'month' && <button onClick={() => step(-1)} aria-label="Previous month" title="Previous month (←)">‹</button>}
            {mode === 'month' && (
              <select className="cal-month" value={ym.m} onChange={(e) => setYm({ ...ym, m: Number(e.target.value) })} aria-label="Month">
                {MONTHS.map((m, i) => <option key={m} value={i + 1}>{m}</option>)}
              </select>
            )}
            <select className="cal-year" value={ym.y} onChange={(e) => setYm({ ...ym, y: Number(e.target.value) })} aria-label="Year">
              {years.map((y) => <option key={y} value={y}>{y}</option>)}
            </select>
            {mode === 'month' && <button onClick={() => step(1)} aria-label="Next month" title="Next month (→)">›</button>}
            <button onClick={() => step(1, true)} aria-label="Next year" title="Next year (Shift + →)">»</button>
            <button onClick={() => setYm({ y: ty, m: tm })} disabled={ym.y === ty && (mode === 'year' || ym.m === tm)}>Today</button>
            <div className="seg">
              <button className={mode === 'month' ? 'on' : ''} onClick={() => setMode('month')}>Month</button>
              <button className={mode === 'year' ? 'on' : ''} onClick={() => setMode('year')}>Year</button>
            </div>
          </div>
          <span className="spacer" />
          <div className="row wrap small">
            {(['birthday', 'anniversary', 'memorial', 'events', 'other'] as (keyof Show)[]).map((k) => (
              <label key={k} className="check" title={{ birthday: '', anniversary: 'Wedding and engagement anniversaries', memorial: 'Years since someone passed away — unticked, the birthdays and anniversaries of those who have passed are hidden too', events: 'Life events on the day they happened (Wedding, Graduation…)', other: 'Yearly reminders of other life events (moves, graduations…)' }[k]}>
                <input type="checkbox" checked={show[k]} onChange={(e) => setShow({ ...show, [k]: e.target.checked })} />
                {{ birthday: 'Birthdays', anniversary: 'Anniversaries', memorial: 'Memorials', events: 'Life events', other: 'Other yearly events' }[k]}
              </label>
            ))}
          </div>
        </div>
        {mode === 'month' ? (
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
        ) : (
          <div className="cal-year-grid">
            {MONTHS.map((m, i) => {
              const occ = monthOccasions(i + 1);
              return (
                <div key={m} className={`cal-year-month ${ym.y === ty && i + 1 === tm ? 'current' : ''}`}>
                  <button className="link cal-year-title" onClick={() => { setYm({ ...ym, m: i + 1 }); setMode('month'); }}>{m}</button>
                  {occ.length === 0 && <span className="muted small">—</span>}
                  <ul>
                    {occ.map(({ o, day }, j) => (
                      <li key={j}>
                        <span className="cal-year-day">{day}</span>
                        <OccasionChip o={o} year={ym.y} />
                      </li>
                    ))}
                  </ul>
                </div>
              );
            })}
          </div>
        )}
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
        <button onClick={() => download('people-birthdays-anniversaries.ics', toIcs(yearly), 'text/calendar')} disabled={!yearly.length}>
          Export to calendar (.ics)
        </button>
      </aside>
    </div>
  );
}
