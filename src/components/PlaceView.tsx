import { useMemo, useRef, useState } from 'react';
import { addPeopleAtPlace, addPlaceOfType, deletePlace, deleteTimelineItem, patchStint, renameNamed, saveTimelineItem, setPlaceInfo, setPlaceTypes } from '../actions';
import { useDB } from '../store';
import type { Database, Person, Place, TimelineItem } from '../types';
import {
  type Connection, connectionText, defaultRole, guessPlaceType, membersOf, placeKind, placeTypesOf, ROLES, stintDates, stintRange, stintRoleText, yourConnections,
} from '../places';
import { dayNum, displayName, findDuplicates, parseLooseDate, uid, type LooseDate } from '../util';
import { TidyNudge } from './TidyView';
import { Avatar, LooseDateInput, showToast } from './ui';

const NEW_TYPE = '__new_type__';

/** A type picker with "+ New type…" (custom types join the list for everyone). */
export function PlaceTypeSelect({ value, onChange, className }: { value: string; onChange: (t: string) => void; className?: string }) {
  const db = useDB();
  const types = placeTypesOf(db);
  return (
    <select className={className} value={value} aria-label="Type of place or group" onChange={(e) => {
      if (e.target.value !== NEW_TYPE) return onChange(e.target.value);
      const t = prompt('A new kind of place or group (e.g. Scout troop, Book club, Camp):')?.trim();
      if (!t) return;
      if (!types.some((x) => x.toLowerCase() === t.toLowerCase())) setPlaceTypes([...types, t]);
      onChange(types.find((x) => x.toLowerCase() === t.toLowerCase()) || t);
    }}>
      <option value="">No type yet</option>
      {types.map((t) => <option key={t} value={t}>{t}</option>)}
      {value && !types.includes(value) && <option value={value}>{value}</option>}
      <option value={NEW_TYPE}>+ New type…</option>
    </select>
  );
}

const yearOf = (d: string) => d.slice(0, 4);

/** All places and groups, by type. */
export function PlacesIndex() {
  const db = useDB();
  const [q, setQ] = useState('');
  const [name, setName] = useState('');
  const [type, setType] = useState('');
  const counts = useMemo(() => {
    const m = new Map<string, Set<string>>();
    for (const t of db.timeline) if (t.placeId) m.set(t.placeId, (m.get(t.placeId) || new Set()).add(t.personId));
    return m;
  }, [db.timeline]);
  const mine = new Map(db.timeline.filter((t) => t.personId === db.selfId && t.placeId).map((t) => [t.placeId!, t]));
  const shown = db.places.filter((p) => !q.trim() || `${p.name} ${p.type || ''}`.toLowerCase().includes(q.trim().toLowerCase()));
  const types = [...placeTypesOf(db), ''];
  const groups = types.map((t) => ({ t, places: shown.filter((p) => (p.type || '') === t) }))
    .concat([{ t: '__other', places: shown.filter((p) => p.type && !types.includes(p.type)) }])
    .filter((g) => g.places.length);
  const add = () => {
    const n = name.trim();
    if (!n) return;
    const p = addPlaceOfType(n, type || guessPlaceType(n, placeTypesOf(db)) || undefined);
    setName(''); setType('');
    location.hash = `#/place/${p.id}`;
  };
  return (
    <div className="places-index">
      <h1 className="page-title">Places &amp; groups</h1>
      <p className="muted small center">Schools, workplaces, churches, clubs, teams, cities… Put someone at a place with a role and dates, and classmates, coworkers and teammates are worked out for you. Kinds of places are edited in <a href="#/lists">Tags &amp; types</a>.</p>
      <div className="center"><TidyNudge /></div>
      <div className="row wrap places-tools">
        <input type="search" placeholder="Find a place…" value={q} onChange={(e) => setQ(e.target.value)} />
        <span className="spacer" />
        <input placeholder="New place or group, e.g. Hermantown High School" value={name} onChange={(e) => { setName(e.target.value); }}
          onKeyDown={(e) => e.key === 'Enter' && add()} className="grow" />
        <PlaceTypeSelect value={type || guessPlaceType(name, placeTypesOf(db))} onChange={setType} />
        <button className="primary" onClick={add} disabled={!name.trim()}>Add</button>
      </div>
      {db.places.length === 0 && <p className="muted center">No places yet. Add one above, or add a location to someone’s timeline.</p>}
      {groups.map((g) => (
        <section key={g.t} className="place-group">
          <h2>{g.t === '' ? 'No type yet' : g.t === '__other' ? 'Other types' : g.t} <span className="muted small">{g.places.length}</span></h2>
          <div className="place-cards">
            {[...g.places].sort((a, b) => (counts.get(b.id)?.size || 0) - (counts.get(a.id)?.size || 0) || a.name.localeCompare(b.name)).map((p) => {
              const me = mine.get(p.id);
              const n = counts.get(p.id)?.size || 0;
              return (
                <a key={p.id} className="place-card" href={`#/place/${p.id}`}>
                  <strong>{p.name}</strong>
                  <span className="muted small">{n} {n === 1 ? 'person' : 'people'}{p.parentId ? ` · in ${db.places.find((x) => x.id === p.parentId)?.name || ''}` : ''}</span>
                  {me && <span className="small place-you">You: {[stintRoleText(me), stintDates(me)].filter(Boolean).join(' · ') || 'were here'}</span>}
                </a>
              );
            })}
          </div>
        </section>
      ))}
    </div>
  );
}

type Draft = { key: string; first: string; last: string; role: string; cohort: string; from: string; to: string; touched: Set<string>; personId?: string; asNew?: boolean; again?: boolean };

/** One place or group: who was there, when, in what role — and a grid to add more. */
export function PlacePage({ id }: { id: string }) {
  const db = useDB();
  const place = db.places.find((p) => p.id === id);
  const [filter, setFilter] = useState<'all' | 'overlap' | 'current'>('all');
  const [find, setFind] = useState('');
  const [view, setView] = useState<'list' | 'timeline'>('list');
  if (!place) return (
    <div className="place-page"><a className="button" href="#/places">← All places</a><p className="muted">That place was deleted.</p></div>
  );
  const kind = placeKind(place.type);
  const members = membersOf(db, id);
  const conns = yourConnections(db);
  const myStints = db.timeline.filter((t) => t.personId === db.selfId && t.placeId === id);
  const children = db.places.filter((p) => p.parentId === id);
  const parent = db.places.find((p) => p.id === place.parentId);
  const myRanges = myStints.map((t) => stintRange(t)).filter(Boolean) as [number, number][];
  const overlapsMe = (t: TimelineItem) => {
    const r = stintRange(t);
    if (myStints.some((m) => kind === 'school' && m.cohort && m.cohort === t.cohort)) return true;
    return !!r && myRanges.some(([a, b]) => r[0] <= b && r[1] >= a);
  };
  const rows = members.filter((m) => m.person.id !== db.selfId).flatMap((m) => m.stints.map((s) => ({ person: m.person, stint: s })))
    .filter((r) => filter === 'all' || (filter === 'current' ? r.stint.end === 'present' : overlapsMe(r.stint)))
    .filter((r) => !find.trim() || `${displayName(r.person)} ${r.stint.role || ''} ${r.stint.cohort || ''}`.toLowerCase().includes(find.trim().toLowerCase()));
  // Group: by class at a school, else by role.
  const groupOf = (s: TimelineItem) => (kind === 'school' && s.cohort ? `Class of ${s.cohort}` : s.role || (kind === 'school' ? 'Class not set' : 'Role not set'));
  const groups = [...new Set(rows.map((r) => groupOf(r.stint)))].sort((a, b) => {
    const mine = myStints.map(groupOf);
    return Number(mine.includes(b)) - Number(mine.includes(a)) || a.localeCompare(b);
  });
  const peopleCount = new Set(members.map((m) => m.person.id)).size;
  const rename = () => {
    const n = prompt('Rename this place:', place.name)?.trim();
    if (!n || n === place.name) return;
    if (db.places.some((x) => x.id !== id && x.name.toLowerCase() === n.toLowerCase()) && !confirm(`There's already a place called “${n}”. Combine them into one?`)) return;
    renameNamed('place', id, n);
  };

  return (
    <div className="place-page">
      <a className="button family-back" href="#/places">← All places</a>
      <header className="place-head card">
        <div className="row wrap">
          <h1 className="place-name">{place.name}</h1>
          <button className="link small" onClick={rename}>Rename</button>
          <span className="spacer" />
          <button className="link danger-text small" onClick={() => confirm(`Delete “${place.name}”? It comes off ${peopleCount} ${peopleCount === 1 ? 'person’s' : 'people’s'} timeline.`) && (deletePlace(id), location.hash = '#/places')}>Delete place</button>
        </div>
        <div className="row wrap place-meta">
          <label className="field inline"><span>Type</span><PlaceTypeSelect value={place.type || ''} onChange={(t) => setPlaceInfo(id, { type: t || undefined })} /></label>
          <label className="field inline"><span>Part of</span>
            <select value={place.parentId || ''} onChange={(e) => setPlaceInfo(id, { parentId: e.target.value || undefined })}>
              <option value="">—</option>
              {db.places.filter((p) => p.id !== id && p.parentId !== id).sort((a, b) => a.name.localeCompare(b.name)).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          </label>
          {parent && <a className="small" href={`#/place/${parent.id}`}>Open {parent.name} →</a>}
          <span className="muted small">{peopleCount} {peopleCount === 1 ? 'person' : 'people'}</span>
        </div>
        <textarea className="place-note" rows={1} placeholder="Notes (address, mascot, what it was like…)" defaultValue={place.note || ''}
          onBlur={(e) => e.target.value !== (place.note || '') && setPlaceInfo(id, { note: e.target.value })} />
        {children.length > 0 && <p className="small">Inside: {children.map((c, i) => <span key={c.id}>{i > 0 && ', '}<a href={`#/place/${c.id}`}>{c.name}</a></span>)}</p>}
        <YourTimeHere place={place} stints={myStints} />
      </header>

      <AddHere place={place} mine={myStints[0]} />

      <section className="card place-members">
        <div className="row wrap">
          <h3>People here</h3>
          <div className="seg">
            {(['all', 'overlap', 'current'] as const).map((f) => (
              <button key={f} className={filter === f ? 'on' : ''} onClick={() => setFilter(f)} disabled={f === 'overlap' && !myStints.length}
                title={f === 'overlap' ? (kind === 'school' ? 'In your class, or there at the same time as you' : 'There at the same time as you') : undefined}>
                {f === 'all' ? 'Everyone' : f === 'overlap' ? (kind === 'school' ? 'Your class & overlap' : 'Overlapped with you') : 'Still there'}
              </button>
            ))}
          </div>
          <div className="seg">
            <button className={view === 'list' ? 'on' : ''} onClick={() => setView('list')}>List</button>
            <button className={view === 'timeline' ? 'on' : ''} onClick={() => setView('timeline')}>Timeline</button>
          </div>
          <span className="spacer" />
          <input type="search" placeholder="Filter by name, role, class…" value={find} onChange={(e) => setFind(e.target.value)} />
        </div>
        {rows.length === 0 && <p className="muted">{members.length <= myStints.length ? 'No one else here yet — add people above.' : 'No one matches.'}</p>}
        {view === 'timeline' ? <PlaceTimeline rows={rows} mine={myStints} groupOf={groupOf} /> : rows.length > 0 && (
          <div className="table-scroll">
            <table className="member-grid">
              <thead><tr><th>Name</th><th>To you</th><th>Role</th>{kind === 'school' && <th>Class of</th>}<th>From</th><th>Through</th><th /></tr></thead>
              {groups.map((g) => (
                <tbody key={g}>
                  <tr className="member-group-row"><th colSpan={kind === 'school' ? 7 : 6}>{g} <span className="muted small">{rows.filter((r) => groupOf(r.stint) === g).length}</span></th></tr>
                  {rows.filter((r) => groupOf(r.stint) === g).map(({ person, stint }) => (
                    <MemberRow key={stint.id} person={person} stint={stint} kind={kind} conn={conns.get(person.id)?.find((c) => c.placeId === id)} db={db} />
                  ))}
                </tbody>
              ))}
            </table>
          </div>
        )}
      </section>
    </div>
  );
}

function YourTimeHere({ place, stints }: { place: Place; stints: TimelineItem[] }) {
  const db = useDB();
  if (!db.selfId) return null;
  if (!stints.length) return (
    <p className="small place-you-line">You’re not at {place.name}.{' '}
      <button className="small" onClick={() => saveTimelineItem({ id: uid(), personId: db.selfId, laneId: 'lane-locations', placeId: place.id, start: '', end: '', note: '', role: defaultRole(place.type) })}>
        I was here too
      </button>
    </p>
  );
  return (
    <div className="place-you-line small">
      <strong>You:</strong>
      {stints.map((s) => <StintEditor key={s.id} stint={s} kind={placeKind(place.type)} />)}
    </div>
  );
}

/** Role / class / dates for one entry, edited in place. */
function StintEditor({ stint, kind }: { stint: TimelineItem; kind: ReturnType<typeof placeKind> }) {
  const listId = `roles-${kind}`;
  const setDate = (edge: 'start' | 'end', v: LooseDate | null) => {
    if (edge === 'start') {
      if (!v) return patchStint(stint.id, { start: '', end: '', startPrecision: undefined, endPrecision: undefined, approx: undefined });
      return patchStint(stint.id, { start: v.date, startPrecision: v.precision === 'day' ? undefined : v.precision, approx: v.approx || undefined, end: stint.end || 'present' });
    }
    if (!stint.start) return;
    patchStint(stint.id, v ? { end: v.date, endPrecision: v.precision === 'day' ? undefined : v.precision } : { end: 'present', endPrecision: undefined });
  };
  return (
    <span className="stint-edit">
      <RoleInput value={stint.role || ''} kind={kind} listId={listId} onCommit={(role) => patchStint(stint.id, { role: role || undefined })} />
      {kind === 'school' && <CohortInput value={stint.cohort || ''} onCommit={(cohort) => patchStint(stint.id, { cohort: cohort || undefined })} />}
      <LooseDateInput value={stint.start} precision={stint.startPrecision} approx={stint.approx} edge="start" placeholder="from" ariaLabel="From" onCommit={(v) => setDate('start', v)} />
      <span className="muted">–</span>
      <LooseDateInput value={stint.end && stint.end !== 'present' ? stint.end : ''} precision={stint.endPrecision} edge="end" placeholder={stint.start ? 'now' : 'through'} presentWords ariaLabel="Through" onCommit={(v) => setDate('end', v)} />
    </span>
  );
}

export function RoleInput({ value, kind, listId, onCommit }: { value: string; kind: ReturnType<typeof placeKind>; listId: string; onCommit: (v: string) => void }) {
  const [v, setV] = useState(value);
  const last = useRef(value);
  if (last.current !== value) { last.current = value; if (v !== value) setV(value); }
  return (
    <>
      <input className="role-input" value={v} list={listId} placeholder="Role" aria-label="Role" onChange={(e) => setV(e.target.value)}
        onBlur={() => v.trim() !== value && onCommit(v.trim())} onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()} />
      <datalist id={listId}>{ROLES[kind].map((r) => <option key={r} value={r} />)}</datalist>
    </>
  );
}

export function CohortInput({ value, onCommit }: { value: string; onCommit: (v: string) => void }) {
  const [v, setV] = useState(value);
  const last = useRef(value);
  if (last.current !== value) { last.current = value; if (v !== value) setV(value); }
  const ok = !v.trim() || /^\d{4}$/.test(v.trim());
  return (
    <input className="cohort-input" value={v} placeholder="Class of" aria-label="Class of" inputMode="numeric" aria-invalid={!ok}
      title="The class they belonged to (graduating year) — classmates share it, even if one left early"
      onChange={(e) => setV(e.target.value.replace(/[^\d]/g, '').slice(0, 4))}
      onBlur={() => ok && v.trim() !== value && onCommit(v.trim())} onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()} />
  );
}

function MemberRow({ person, stint, kind, conn, db }: { person: Person; stint: TimelineItem; kind: ReturnType<typeof placeKind>; conn?: Connection; db: Database }) {
  const setDate = (edge: 'start' | 'end', v: LooseDate | null) => {
    if (edge === 'start') {
      if (!v) return patchStint(stint.id, { start: '', end: '', startPrecision: undefined, endPrecision: undefined, approx: undefined });
      return patchStint(stint.id, { start: v.date, startPrecision: v.precision === 'day' ? undefined : v.precision, approx: v.approx || undefined, end: stint.end || 'present' });
    }
    if (!stint.start) return;
    patchStint(stint.id, v ? { end: v.date, endPrecision: v.precision === 'day' ? undefined : v.precision } : { end: 'present', endPrecision: undefined });
  };
  const remove = () => {
    deleteTimelineItem(stint.id);
    showToast({ text: `Took ${person.firstName || displayName(person)} off this place.`, action: { label: 'Undo', run: () => saveTimelineItem(stint) }, ms: 7000 });
  };
  return (
    <tr>
      <td><a className="member-name" href={`#/person/${person.id}`}><Avatar person={person} size={26} /> {displayName(person)}</a></td>
      <td className="muted small">{conn ? connectionText(db, conn, true) : ''}</td>
      <td><RoleInput value={stint.role || ''} kind={kind} listId={`roles-${kind}`} onCommit={(role) => patchStint(stint.id, { role: role || undefined })} /></td>
      {kind === 'school' && <td><CohortInput value={stint.cohort || ''} onCommit={(cohort) => patchStint(stint.id, { cohort: cohort || undefined })} /></td>}
      <td><LooseDateInput value={stint.start} precision={stint.startPrecision} approx={stint.approx} edge="start" placeholder="from" ariaLabel="From" onCommit={(v) => setDate('start', v)} /></td>
      <td><LooseDateInput value={stint.end && stint.end !== 'present' ? stint.end : ''} precision={stint.endPrecision} edge="end" placeholder={stint.start ? 'now' : '—'} presentWords ariaLabel="Through" onCommit={(v) => setDate('end', v)} /></td>
      <td><button className="icon" title="Take them off this place" onClick={remove}>×</button></td>
    </tr>
  );
}

/** Bars by year for everyone here; your own time is shaded behind. */
function PlaceTimeline({ rows, mine, groupOf }: { rows: { person: Person; stint: TimelineItem }[]; mine: TimelineItem[]; groupOf: (s: TimelineItem) => string }) {
  const dated = rows.filter((r) => stintRange(r.stint));
  const undated = rows.length - dated.length;
  const ranges = [...dated.map((r) => stintRange(r.stint)!), ...mine.map((m) => stintRange(m)).filter(Boolean) as [number, number][]];
  if (!ranges.length) return <p className="muted small">No dates yet — add From / Through dates to see everyone on a timeline.</p>;
  const y0 = Math.min(...ranges.map((r) => new Date(r[0] * 86400000).getUTCFullYear()));
  const y1 = Math.max(...ranges.map((r) => new Date(r[1] * 86400000).getUTCFullYear()));
  const lo = dayNum(`${y0}-01-01`), hi = dayNum(`${y1}-12-31`);
  const pct = (d: number) => `${((d - lo) / (hi - lo)) * 100}%`;
  const years = Array.from({ length: y1 - y0 + 1 }, (_, i) => y0 + i);
  const step = Math.max(1, Math.ceil(years.length / 12));
  const sorted = [...dated].sort((a, b) => stintRange(a.stint)![0] - stintRange(b.stint)![0] || displayName(a.person).localeCompare(displayName(b.person)));
  return (
    <div className="place-tl">
      <div className="ptl-axis">
        {years.filter((y) => (y - y0) % step === 0).map((y) => <span key={y} style={{ left: pct(dayNum(`${y}-01-01`)) }}>{y}</span>)}
      </div>
      <div className="ptl-body">
        {mine.map((m) => stintRange(m)).filter(Boolean).map((r, i) => (
          <div key={i} className="ptl-mine" style={{ left: pct(r![0]), width: `calc(${pct(r![1])} - ${pct(r![0])})` }} title="Your time here" />
        ))}
        {sorted.map(({ person, stint }) => {
          const [a, b] = stintRange(stint)!;
          return (
            <a key={stint.id} className={`ptl-row ${stint.end === 'present' ? 'ongoing' : ''}`} href={`#/person/${person.id}`} title={`${displayName(person)} · ${[stintRoleText(stint), stintDates(stint)].filter(Boolean).join(' · ')}`}>
              <span className="ptl-bar" style={{ left: pct(a), width: `max(6px, calc(${pct(b)} - ${pct(a)}))` }}>
                <span className="ptl-label">{displayName(person)} <span className="muted">{groupOf(stint)}</span></span>
              </span>
            </a>
          );
        })}
      </div>
      {undated > 0 && <p className="muted small">{undated} without dates aren’t shown.</p>}
    </div>
  );
}

const toLoose = (t: string, edge: 'start' | 'end') => (t.trim() ? parseLooseDate(t, edge) : null);

/**
 * "Add people here": a grid of new rows. The first row's role, class and dates start as yours
 * (most classmates match); every row can be changed — someone who started later or left early.
 */
function AddHere({ place, mine }: { place: Place; mine?: TimelineItem }) {
  const db = useDB();
  const kind = placeKind(place.type);
  const fmt = (d: string, p?: string) => (!d ? '' : p === 'year' ? yearOf(d) : p === 'month' ? `${Number(d.slice(5, 7))}/${yearOf(d)}` : `${Number(d.slice(5, 7))}/${Number(d.slice(8, 10))}/${yearOf(d)}`);
  const base = () => ({
    role: mine?.role || defaultRole(place.type),
    cohort: mine?.cohort || '',
    from: mine?.start ? fmt(mine.start, mine.startPrecision) : '',
    to: mine?.start ? (mine.end === 'present' || !mine.end ? 'now' : fmt(mine.end, mine.endPrecision)) : '',
  });
  const [defaults, setDefaults] = useState(base);
  const blank = (): Draft => ({ key: uid(), first: '', last: '', ...defaults, touched: new Set() });
  const [open, setOpen] = useState(false);
  const [rows, setRows] = useState<Draft[]>(() => [blank(), blank(), blank()]);
  const grid = useRef<HTMLTableSectionElement>(null);

  const setDefault = (k: 'role' | 'cohort' | 'from' | 'to', v: string) => {
    setDefaults((d) => ({ ...d, [k]: v }));
    // Rows that haven't had this column changed follow the "same for everyone" value.
    setRows((rs) => rs.map((r) => (r.touched.has(k) ? r : { ...r, [k]: v })));
  };
  const setCell = (key: string, k: keyof Draft, v: string) => setRows((rs) => {
    const next = rs.map((r) => (r.key === key ? { ...r, [k]: v, touched: new Set([...r.touched, k]), ...(k === 'first' || k === 'last' ? { personId: undefined, asNew: false } : {}) } : r));
    // Always a spare empty row at the bottom.
    return next[next.length - 1].first || next[next.length - 1].last ? [...next, blank()] : next;
  });
  const already = new Set(db.timeline.filter((t) => t.placeId === place.id).map((t) => t.personId));
  const matchOf = (r: Draft) => {
    if (r.asNew || !r.first.trim()) return undefined;
    return findDuplicates(db.people, r.first.trim(), r.last.trim()).find((d) => d.strong)?.person;
  };
  // Someone already at this place is skipped, unless "add another period" is chosen.
  const skipped = (r: Draft) => { const m = matchOf(r); return !!m && already.has(m.id) && !r.again; };
  const filled = rows.filter((r) => (r.first.trim() || r.last.trim()) && !skipped(r));
  const badDate = (r: Draft) => (!!r.from.trim() && !toLoose(r.from, 'start')) || (!!r.to.trim() && !/^(now|present)$/i.test(r.to.trim()) && !toLoose(r.to, 'end'));
  const save = () => {
    if (filled.some(badDate)) return showToast({ text: 'Some dates can’t be read — try 2009, 9/2009 or 9/1/2009 (or “now”).', ms: 6000 });
    const out = filled.map((r) => {
      const m = matchOf(r);
      const s = toLoose(r.from, 'start');
      const now = !r.to.trim() || /^(now|present)$/i.test(r.to.trim());
      const e = now ? null : toLoose(r.to, 'end');
      return {
        personId: m?.id, firstName: r.first, lastName: r.last, role: r.role.trim(), cohort: r.cohort.trim(),
        start: s?.date || '', startPrecision: s && s.precision !== 'day' ? s.precision : undefined, approx: s?.approx || undefined,
        end: !s ? '' as const : e ? e.date : 'present' as const, endPrecision: e && e.precision !== 'day' ? e.precision : undefined,
      };
    });
    addPeopleAtPlace(place.id, out);
    showToast({ text: `Added ${out.length} ${out.length === 1 ? 'person' : 'people'} at ${place.name}.`, ms: 5000 });
    setRows([blank(), blank(), blank()]);
  };
  const onKey = (e: React.KeyboardEvent, i: number, col: number) => {
    if (e.key !== 'Enter' && e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    const to = e.key === 'ArrowUp' ? i - 1 : i + 1;
    const cell = grid.current?.querySelectorAll('tr')[to]?.querySelectorAll('input')[col] as HTMLInputElement | undefined;
    if (cell) { e.preventDefault(); cell.focus(); cell.select(); }
  };

  if (!open) return (
    <div className="add-here-bar">
      <button className="primary" onClick={() => { setDefaults(base()); setRows([blank(), blank(), blank()]); setOpen(true); }}>+ Add people here</button>
      <span className="muted small">Type a list of names (a yearbook page, a team roster) — each row’s role{kind === 'school' ? ', class' : ''} and dates start as {mine ? 'yours' : 'the same'} and can be changed.</span>
    </div>
  );
  return (
    <section className="card add-here">
      <div className="row wrap">
        <h3>Add people at {place.name}</h3>
        <span className="spacer" />
        <button onClick={() => setOpen(false)}>Close</button>
        <button className="primary" disabled={!filled.length} onClick={save}>Add {filled.length || ''} {filled.length === 1 ? 'person' : 'people'}</button>
      </div>
      <div className="add-here-defaults row wrap">
        <span className="small"><b>Same for everyone</b> (rows you haven’t changed follow these):</span>
        <input list={`roles-${kind}`} value={defaults.role} placeholder="Role" onChange={(e) => setDefault('role', e.target.value)} className="role-input" aria-label="Role for everyone" />
        <datalist id={`roles-${kind}`}>{ROLES[kind].map((r) => <option key={r} value={r} />)}</datalist>
        {kind === 'school' && <input value={defaults.cohort} placeholder="Class of" className="cohort-input" aria-label="Class of, for everyone" inputMode="numeric"
          onChange={(e) => setDefault('cohort', e.target.value.replace(/[^\d]/g, '').slice(0, 4))} />}
        <input value={defaults.from} placeholder="From (2009)" className="date-cell" aria-label="From, for everyone" onChange={(e) => setDefault('from', e.target.value)} />
        <span className="muted">–</span>
        <input value={defaults.to} placeholder="Through (2013 or now)" className="date-cell" aria-label="Through, for everyone" onChange={(e) => setDefault('to', e.target.value)} />
      </div>
      <div className="table-scroll">
        <table className="member-grid add-grid">
          <thead><tr><th>First</th><th>Last</th><th>Role</th>{kind === 'school' && <th>Class of</th>}<th>From</th><th>Through</th><th /></tr></thead>
          <tbody ref={grid}>
            {rows.map((r, i) => {
              const m = matchOf(r);
              const cols: [keyof Draft, string, string][] = [['first', 'First', ''], ['last', 'Last', ''], ['role', 'Role', 'role-input'],
                ...(kind === 'school' ? [['cohort', 'Class of', 'cohort-input'] as [keyof Draft, string, string]] : []), ['from', 'From', 'date-cell'], ['to', 'Through', 'date-cell']];
              return (
                <tr key={r.key} className={r.first || r.last ? '' : 'spare'}>
                  {cols.map(([k, label, cls], ci) => (
                    <td key={k}>
                      <input className={`${cls} ${r.touched.has(k) && k !== 'first' && k !== 'last' ? 'changed' : ''}`} value={String(r[k] ?? '')} aria-label={`Row ${i + 1} ${label}`}
                        list={k === 'role' ? `roles-${kind}` : undefined} placeholder={i === 0 && (k === 'first' || k === 'last') ? label : ''}
                        aria-invalid={(k === 'from' || k === 'to') && badDate(r)}
                        onChange={(e) => setCell(r.key, k, k === 'cohort' ? e.target.value.replace(/[^\d]/g, '').slice(0, 4) : e.target.value)}
                        onKeyDown={(e) => onKey(e, i, ci)} />
                    </td>
                  ))}
                  <td className="small">
                    {m ? (
                      <span className="match-note" title="Already in People App — they’ll be put at this place, not added again">
                        {already.has(m.id) && !r.again ? <>already here — skipped{' '}
                          <button className="link-btn" onClick={() => setRows((rs) => rs.map((x) => (x.key === r.key ? { ...x, again: true } : x)))}>add another period</button></>
                          : already.has(m.id) ? 'adds another period' : 'already in the app — will be put here'}{' '}
                        <button className="link-btn" onClick={() => setRows((rs) => rs.map((x) => (x.key === r.key ? { ...x, asNew: true } : x)))}>new person instead</button>
                      </span>
                    ) : null}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="muted small">Enter or ↓ moves down a column. Dates: a year is enough (2009), or 9/2009, 9/1/2009; “now” if still there. Highlighted cells differ from “same for everyone”.</p>
    </section>
  );
}

