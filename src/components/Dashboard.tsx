import { TidyNudge } from './TidyView';
import { useMemo, useState } from 'react';
import { useDB } from '../store';
import type { Database, Person, TimelineItem } from '../types';
import { ageText, dayNum, displayName, fmtDate, fromDayNum, passedAway, todayISO } from '../util';
import { describe, occasions, occursIn } from './CalendarView';
import { familyGroups, yourFamily } from './FamilyView';
import { CakeIcon, itemLabel } from './Timeline';
import { RingIcon } from './icons';
import { Avatar } from './ui';
import { ReachOut } from './Reminders';
import { genderedWord, genderOf } from '../kinship';
import { placeKind } from '../places';
import { setQuery, resetQuery } from '../peopleQuery';
import { openContactsImport } from './ContactsImport';
import { openPeopleGrid } from './PeopleGrid';
import { forgetBatch } from '../actions';
import { FLAGGED_LIST_ID } from '../defaults';

const go = (hash: string) => { location.hash = hash; };

function greeting() {
  const h = new Date().getHours();
  return h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening';
}
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const yearsAgo = (n: number) => (n === 1 ? 'a year ago' : `${n} years ago`);

/** Short local date for "added Mar 3": no year when it's this year. */
function shortDate(iso: string) {
  const d = new Date(iso);
  if (isNaN(d.getTime())) return '';
  const local = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  if (local === todayISO()) return 'today';
  return d.getFullYear() === new Date().getFullYear() ? fmtDate(local).replace(/,? \d{4}$/, '') : fmtDate(local);
}

function PersonLink({ p, children }: { p: Person; children?: React.ReactNode }) {
  return (
    <li>
      <a href={`#/person/${p.id}`}><Avatar person={p} size={26} /> <span className="dash-name">{displayName(p)}</span></a>
      {children && <span className="muted small dash-aside">{children}</span>}
    </li>
  );
}

interface Memory { key: string; years: number; text: string; people: Person[]; day: string }

/**
 * Things that happened on today's date (or this week) in past years: life events, tags and
 * places that started, links that began, people you added.
 */
function memories(db: Database): { today: Memory[]; week: Memory[] } {
  const today = todayISO();
  const t = dayNum(today);
  const thisYear = Number(today.slice(0, 4));
  const byId = new Map(db.people.map((p) => [p.id, p]));
  const out: (Memory & { offset: number })[] = [];
  const mmdd = (d: string) => d.slice(5, 10);
  // Day offset (0..6) of a past date's month-day from today, or -1.
  const offsetOf = (d: string) => {
    for (let i = 0; i < 7; i++) if (mmdd(fromDayNum(t + i)) === mmdd(d)) return i;
    return -1;
  };
  const push = (key: string, d: string, text: string, people: Person[]) => {
    const y = Number(d.slice(0, 4));
    if (!(y < thisYear)) return;
    const offset = offsetOf(d);
    if (offset < 0) return;
    out.push({ key, years: thisYear - y, text, people, day: d, offset });
  };
  const exact = (it: TimelineItem) => it.start && (!it.startPrecision || it.startPrecision === 'day') && !it.approx;
  for (const it of db.timeline) {
    if (!exact(it) || it.eventType === 'Last contacted') continue;
    const p = byId.get(it.personId);
    if (!p) continue;
    const who = p.id === db.selfId ? 'You' : p.firstName || displayName(p);
    const label = itemLabel(db, it);
    if (it.eventType) {
      const other = it.withId ? byId.get(it.withId) : undefined;
      const txt = it.eventType === 'First met' ? `${who === 'You' ? 'You' : `You met ${who}`}${it.text ? ` (${it.text})` : ''}`
        : `${who}: ${label}${other ? ` with ${other.firstName || displayName(other)}` : ''}`;
      push(it.id, it.start, txt, other ? [p, other] : [p]);
    } else if (it.tagId) push(it.id, it.start, `${who} became “${label}”`, [p]);
    else if (it.placeId) {
      const place = db.places.find((x) => x.id === it.placeId);
      const k = placeKind(place?.type);
      push(it.id, it.start, !place?.type || k === 'area' || k === 'neighborhood' ? `${who} moved to ${label}`
        : `${who} started at ${place.name}${it.role ? ` (${it.role.toLowerCase()})` : ''}`, [p]);
    }
  }
  for (const r of db.relationships) {
    if (!r.start || (r.startPrecision && r.startPrecision !== 'day') || (r.pairId && r.fromId > r.toId)) continue;
    const a = byId.get(r.fromId), b = byId.get(r.toId);
    if (!a || !b) continue;
    push(r.id, r.start, `${b.firstName || displayName(b)} became ${a.id === db.selfId ? 'your' : `${a.firstName}’s`} ${genderedWord(r.type, genderOf(db, b.id)).toLowerCase()}`, [a, b]);
  }
  for (const p of db.people) {
    if (p.id === db.selfId || !p.createdAt) continue;
    push(`added-${p.id}`, p.createdAt.slice(0, 10), `You added ${p.firstName || displayName(p)} to People`, [p]);
  }
  out.sort((a, b) => a.offset - b.offset || b.years - a.years);
  return { today: out.filter((m) => m.offset === 0), week: out.filter((m) => m.offset > 0) };
}

export function Dashboard({ onQuickAdd, onBulkAdd }: { onQuickAdd: () => void; onBulkAdd: () => void }) {
  const db = useDB();
  const [search, setSearch] = useState('');
  const self = db.people.find((p) => p.id === db.selfId);
  const others = useMemo(() => db.people.filter((p) => p.id !== db.selfId), [db]);
  const family = yourFamily(db);
  const today = todayISO();
  const t = dayNum(today);
  const thisYear = Number(today.slice(0, 4));

  // ---- at a glance
  const humans = others.filter((p) => p.kind !== 'pet');
  const late = humans.filter((p) => passedAway(db, p.id));
  // Living people are either met or not met yet; those who passed away are "remembered" —
  // so met + not met yet + remembered = people. Pets are counted on their own.
  const living = humans.filter((p) => !passedAway(db, p.id));
  const met = living.filter((p) => p.met).length;
  const unmet = living.length - met;
  const monthStart = today.slice(0, 7);
  const addedThisMonth = humans.filter((p) => p.createdAt.slice(0, 7) === monthStart).length;
  const petsThisMonth = others.filter((p) => p.kind === 'pet' && p.createdAt.slice(0, 7) === monthStart).length;
  const families = familyGroups(db).length;

  // ---- coming up (next 30 days): birthdays, anniversaries, memorials
  const coming = useMemo(() => {
    const list: { key: string; date: string; days: number; text: string; people: Person[]; kind: string }[] = [];
    for (const o of occasions(db)) {
      if (o.kind === 'other') continue;
      if (o.kind === 'birthday' && o.diedYear) continue; // the memorial is shown instead
      for (const y of [thisYear, thisYear + 1]) {
        if (!occursIn(o, y)) continue;
        let d = o.day;
        if (o.month === 2 && d === 29 && !(y % 4 === 0 && (y % 100 !== 0 || y % 400 === 0))) d = 28;
        const date = `${y}-${String(o.month).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
        const days = dayNum(date) - t;
        if (days < 0 || days > 30) continue;
        if (o.year !== null && y === o.year && o.kind !== 'birthday') continue; // the day itself isn't an anniversary
        list.push({ key: `${o.kind}${o.label}${o.people.map((p) => p.id).join()}${date}`, date, days, text: describe(o, y), people: o.people, kind: o.kind });
      }
    }
    return list.sort((a, b) => a.days - b.days).slice(0, 12);
  }, [db, t, thisYear]);

  const mem = useMemo(() => memories(db), [db]);

  // ---- reach out: people with a keep-in-touch reminder that are due (<ReachOut />), and flagged
  const flagged = others.filter((p) => p.listIds.includes(FLAGGED_LIST_ID));

  // ---- recently added / edited
  const recentAdded = [...others].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 10);
  const recentEdited = [...others].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).filter((p) => !recentAdded.slice(0, 2).includes(p) || p.updatedAt !== p.createdAt).slice(0, 10);

  // ---- finish these entries (people only; family doesn't need a place met)
  const alive = humans.filter((p) => !passedAway(db, p.id));
  const missing = [
    { key: 'birthday', label: 'No birthday', people: humans.filter((p) => !p.birthday) },
    { key: 'photo', label: 'No photo', people: others.filter((p) => !p.photo) },
    { key: 'placeMet', label: 'No place met', people: alive.filter((p) => !p.placeMet && !family.has(p.id) && p.met) },
    { key: 'contact', label: 'No phone or email', people: alive.filter((p) => !p.phones.some((x) => x.value) && !p.emails.some((x) => x.value)) },
  ].filter((m) => m.people.length);
  const [missingKey, setMissingKey] = useState('');
  const shownMissing = missing.find((m) => m.key === missingKey) || missing[0];

  const runSearch = () => { resetQuery(); setQuery({ text: search.trim() }); go('#/people'); };

  return (
    <div className="dashboard">
      <div className="dash-top">
        <div className="dash-hello">
          <h1>{greeting()}{self?.firstName ? <>, <span className="hello-name">{self.firstName}</span></> : ''}.</h1>
          <p className="muted">{humans.length} {humans.length === 1 ? 'person' : 'people'} in your circle{coming.length ? ` · ${coming.length} coming up this month` : ''}.</p>
          <TidyNudge />
        </div>
        <div className="dash-search">
          <input type="search" value={search} placeholder="Find someone — a name, a place, anything…" aria-label="Find someone"
            onChange={(e) => setSearch(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && runSearch()} />
          <button onClick={runSearch}>Search</button>
          <button className="primary" onClick={onQuickAdd}>+ Add someone</button>
          <button className="accent-2 hide-narrow" onClick={onBulkAdd} title="A grid for adding a group who share a workplace, tag, place…">+ Add several</button>
          <button onClick={() => openContactsImport()} title="From your phone, iCloud, Gmail or Outlook (vCard or CSV) — review each before saving">⇩ Import contacts</button>
        </div>
      </div>

      <section className="card dash-glance">
        <a className="stat s-blue" href="#/people" onClick={() => { resetQuery(); setQuery({ kind: 'person' }); }} title={`${met} met + ${unmet} not met yet + ${late.length} remembered`}><strong>{humans.length}</strong><span>people</span></a>
        <a className="stat s-green" href="#/people" onClick={() => { resetQuery(); setQuery({ met: 'yes', kind: 'person', living: 'living' }); }}><strong>{met}</strong><span>met</span></a>
        <a className="stat s-orange" href="#/people" onClick={() => { resetQuery(); setQuery({ met: 'no', kind: 'person', living: 'living' }); }}><strong>{unmet}</strong><span>not met yet</span></a>
        {late.length > 0 && <a className="stat s-slate" href="#/people" onClick={() => { resetQuery(); setQuery({ living: 'remembered' }); }}><strong>{late.length}</strong><span>remembered</span></a>}
        {others.length > humans.length && (
          <a className="stat s-orange" href="#/people" onClick={() => { resetQuery(); setQuery({ kind: 'pet' }); }}><strong>{others.length - humans.length}</strong><span>pets</span></a>
        )}
        <a className="stat s-green" href="#/families"><strong>{families}</strong><span>{families === 1 ? 'family' : 'families'}</span></a>
        <a className="stat s-blue" href="#/people" onClick={() => { resetQuery(); setQuery({ dateField: 'created', from: monthStart, to: monthStart, kind: 'person' }); }}
          title={petsThisMonth ? `plus ${petsThisMonth} pet${petsThisMonth === 1 ? '' : 's'}` : undefined}>
          <strong>{addedThisMonth}</strong><span>added this month</span>
        </a>
      </section>

      <div className="dash-grid">
        <section className="card dash-card">
          <h3>Coming up <span className="muted small">next 30 days</span></h3>
          <div className="dash-scroll">
          {coming.length === 0 ? <p className="muted">No birthdays or anniversaries in the next month.</p> : (
            <ul className="mini-list dash-list">
              {coming.map((c) => (
                <li key={c.key}>
                  <a href={`#/person/${c.people[0].id}`}>
                    <Avatar person={c.people[0]} size={26} />
                    <span className="dash-name">{c.kind === 'birthday' && <CakeIcon size={14} />} {c.kind === 'anniversary' && <RingIcon size={14} />} {c.text}</span>
                  </a>
                  <span className={`muted small dash-aside ${c.days <= 1 ? 'soon' : ''}`}>{c.days === 0 ? 'today' : c.days === 1 ? 'tomorrow' : `${fmtDate(c.date).replace(/,? \d{4}$/, '')} · ${c.days} days`}</span>
                </li>
              ))}
            </ul>
          )}
          <a className="small" href="#/calendar">Open the calendar →</a>
          </div>
        </section>

        <section className="card dash-card">
          <h3>On this day</h3>
          <div className="dash-scroll">
          {mem.today.length === 0 && mem.week.length === 0 && (
            <p className="muted">Nothing from past years around today yet. Life events, tags and links with exact dates show up here on their anniversaries.</p>
          )}
          {mem.today.length > 0 && (
            <ul className="mini-list dash-list">
              {mem.today.slice(0, 8).map((m) => (
                <li key={m.key}>
                  <a href={`#/person/${m.people[m.people.length > 1 && m.people[0].id === db.selfId ? 1 : 0].id}`}>
                    <Avatar person={m.people[m.people.length > 1 && m.people[0].id === db.selfId ? 1 : 0]} size={26} /> <span className="dash-name">{m.text}</span>
                  </a>
                  <span className="muted small dash-aside">{yearsAgo(m.years)}</span>
                </li>
              ))}
            </ul>
          )}
          {mem.week.length > 0 && (
            <>
              <h4 className="dash-sub">Later this week, in past years</h4>
              <ul className="mini-list dash-list">
                {mem.week.slice(0, 5).map((m) => (
                  <li key={m.key}>
                    <a href={`#/person/${m.people[m.people.length > 1 && m.people[0].id === db.selfId ? 1 : 0].id}`}>
                      <Avatar person={m.people[m.people.length > 1 && m.people[0].id === db.selfId ? 1 : 0]} size={26} /> <span className="dash-name">{m.text}</span>
                    </a>
                    <span className="muted small dash-aside">{fmtDate(m.day)}</span>
                  </li>
                ))}
              </ul>
            </>
          )}
          </div>
        </section>

        <section className="card dash-card">
          <div className="dash-scroll">
          <ReachOut />
          {flagged.length > 0 && (
            <>
              <h4 className="dash-sub">Flagged ⚑ <a className="small" href="#/people" onClick={() => { resetQuery(); setQuery({ flagged: true }); }}>show all {flagged.length}</a></h4>
              <ul className="mini-list dash-list">{flagged.slice(0, 5).map((p) => <PersonLink key={p.id} p={p} />)}</ul>
            </>
          )}
          </div>
        </section>

        <section className="card dash-card">
          <h3>Finish these entries</h3>
          <div className="dash-scroll">
          {missing.length === 0 ? <p className="muted">Everyone has a birthday, photo, place met and a way to reach them. Nice.</p> : (
            <>
              <div className="dash-pills">
                {missing.map((m) => (
                  <button key={m.key} className={shownMissing?.key === m.key ? 'on' : ''} onClick={() => setMissingKey(m.key)}>
                    {m.label} <span className="count">{m.people.length}</span>
                  </button>
                ))}
              </div>
              <ul className="mini-list dash-list">
                {shownMissing!.people.slice(0, 40).map((p) => <PersonLink key={p.id} p={p}>{ageText(db, p) || (p.placeMet ? `met: ${p.placeMet}` : '')}</PersonLink>)}
              </ul>
              {shownMissing!.people.length > 40 && <p className="muted small">and {plural(shownMissing!.people.length - 40, 'more')}</p>}
            </>
          )}
          </div>
        </section>

        <section className="card dash-card">
          <h3>Recently added</h3>
          <div className="dash-scroll">
          <ul className="mini-list dash-list">
            {recentAdded.map((p) => <PersonLink key={p.id} p={p}>{shortDate(p.createdAt)}</PersonLink>)}
          </ul>
          <h4 className="dash-sub">Recently edited</h4>
          <ul className="mini-list dash-list">
            {recentEdited.map((p) => <PersonLink key={p.id} p={p}>{shortDate(p.updatedAt)}</PersonLink>)}
          </ul>
          </div>
        </section>
        <section className="card dash-card">
          <h3>Added together <span className="muted small">last 60 days</span></h3>
          <div className="dash-scroll">
            <Batches />
          </div>
        </section>
      </div>
    </div>
  );
}

/** Groups of people imported or added in the grid together — open them again to fill in details. */
function Batches() {
  const db = useDB();
  const [open, setOpen] = useState('');
  const batches = (db.batches || []).map((b) => ({ ...b, people: b.personIds.map((id) => db.people.find((p) => p.id === id)).filter(Boolean) as Person[] }))
    .filter((b) => b.people.length);
  if (!batches.length) return <p className="muted">When you import contacts or add several at once, the group shows up here for 60 days so you can come back and fill in details.</p>;
  return (
    <ul className="batch-list">
      {batches.map((b) => (
        <li key={b.id} className={open === b.id ? 'open' : ''}>
          <div className="batch-head">
            <button className="link batch-toggle" onClick={() => setOpen(open === b.id ? '' : b.id)} aria-expanded={open === b.id}>
              <span className="batch-faces">{b.people.slice(0, 4).map((p) => <Avatar key={p.id} person={p} size={22} />)}</span>
              <span className="batch-label">{b.source === 'import' ? '⇩ ' : '▦ '}{b.label}</span>
            </button>
            <span className="muted small">{shortDate(b.at)}</span>
          </div>
          {open === b.id && (
            <>
              <div className="row wrap batch-actions">
                <button className="small primary hide-narrow" onClick={() => openPeopleGrid(b.people.map((p) => p.id))}>▦ Fill in, in the grid</button>
                <button className="small link" onClick={() => confirm('Forget this group? (The people stay.)') && forgetBatch(b.id)}>Forget group</button>
              </div>
              <ul className="mini-list dash-list">{b.people.map((p) => <PersonLink key={p.id} p={p} />)}</ul>
            </>
          )}
        </li>
      ))}
    </ul>
  );
}
