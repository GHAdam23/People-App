import { byName } from '../util';
import { useMemo, useRef, useState, type CSSProperties } from 'react';
import { addPeopleAtPlace, addPlaceOfType, deletePlace, deleteTimelineItem, patchStint, renameNamed, saveTimelineItem, setPlaceInfo, setPlaceTypes } from '../actions';
import { getDB, useDB } from '../store';

/** "Class of" for this circle: a high school or college — or anywhere a class year was already typed (v3.21). */
const classOfHere = (place?: { id: string; name: string; type?: string }) =>
  !!place && (hasClassOf(place) || getDB().timeline.some((t) => t.placeId === place.id && !!t.cohort));
import type { Database, Person, Place, TimelineItem } from '../types';
import {
  CIRCLE_ICON, CIRCLE_LANES, type CircleLane, laneOfKind, laneOfPlace, type Connection, connectionText, defaultRole, guessPlaceType, isStudent, membersOf, splitCity, COUNTRY_NAMES, placeKind, type PlaceKind, placeTypesOf, rolesFor, stintDates, stintRange, stintRoleText, yourConnections,
  hasClassOf,
} from '../places';
import { dayNum, displayName, findDuplicates, parseLooseDate, uid, type LooseDate } from '../util';
import { TidyNudge } from './TidyView';
import { CIRCLE_COLORS } from './Timeline';
import { HouseholdHints, WhereHints } from './PlaceHints';
import { Avatar, LooseDateInput, Modal, showToast } from './ui';
import { AddressInput } from './AddressInput';

const NEW_TYPE = '__new_type__';

/** A type picker with "+ New type…" (custom types join the list for everyone). */
export function PlaceTypeSelect({ value, onChange, className }: { value: string; onChange: (t: string) => void; className?: string }) {
  const db = useDB();
  const types = placeTypesOf(db);
  return (
    <select className={className} value={value} aria-label="Type" onChange={(e) => {
      if (e.target.value !== NEW_TYPE) return onChange(e.target.value);
      const t = prompt('A new type (e.g. Scout troop, Book club, Hospital). Choose its lane — Education, Employment, Groups or Locations — in Tags & types:')?.trim();
      if (!t) return;
      if (!types.some((x) => x.toLowerCase() === t.toLowerCase())) setPlaceTypes([...types, t]);
      onChange(types.find((x) => x.toLowerCase() === t.toLowerCase()) || t);
    }}>
      <option value="">No type yet</option>
      {CIRCLE_LANES.map((l) => {
        const of = types.filter((t) => laneOfKind(placeKind(t)) === l.id);
        return of.length ? <optgroup key={l.id} label={l.name}>{of.map((t) => <option key={t} value={t}>{t}</option>)}</optgroup> : null;
      })}
      {value && !types.includes(value) && <option value={value}>{value}</option>}
      <option value={NEW_TYPE}>+ New type…</option>
    </select>
  );
}

const PLACEHOLDER: Record<string, string> = {
  'lane-education': 'e.g. Hermantown High School, University of Minnesota', 'lane-employment': 'e.g. Acme Inc, St. Luke’s Hospital',
  'lane-groups': 'e.g. Grace Church, Tuesday Book Club, Duluth FC', 'lane-locations': 'e.g. Duluth, MN or Maple Street',
};

/** "+ Add a school / workplace / group / location": name, type, part of, address. Stays open for the next unless "Add & open". */
export function AddPlaceDialog({ onClose, initialName = '', lane }: { onClose: () => void; initialName?: string; lane?: CircleLane }) {
  const db = useDB();
  const [name, setName] = useState(initialName);
  const [type, setType] = useState<string | null>(null);
  const [parentId, setParentId] = useState('');
  const [address, setAddress] = useState('');
  const [region, setRegion] = useState<string | null>(null);
  const [country, setCountry] = useState<string | null>(null);
  const [added, setAdded] = useState<Place[]>([]);
  const want = CIRCLE_LANES.find((l) => l.id === lane);
  const guessed = guessPlaceType(name, placeTypesOf(db));
  // The name's guess when it fits the kind being added ("Grace Church" as a group → Church), else the kind's own type.
  const guess = want && (!guessed || laneOfKind(placeKind(guessed)) !== want.id) ? want.type : guessed;
  const t = type ?? guess;
  const area = placeKind(t) === 'area';
  const parsed = splitCity(name);
  const dup = db.places.find((p) => p.name.trim().toLowerCase() === name.trim().toLowerCase());
  const save = (open: boolean) => {
    const n = name.trim();
    if (!n) return;
    if (dup) { if (open) location.hash = `#/place/${dup.id}`; onClose(); return; }
    const p = addPlaceOfType(n, t || undefined);
    const extra = {
      ...(parentId ? { parentId } : {}), ...(address.trim() ? { address: address.trim() } : {}),
      ...((region ?? parsed.region) ? { region: (region ?? parsed.region).trim() } : {}),
      ...((country ?? parsed.country) ? { country: (country ?? parsed.country).trim() } : {}),
    };
    if (Object.keys(extra).length) setPlaceInfo(p.id, extra);
    if (open) { location.hash = `#/place/${p.id}`; onClose(); return; }
    // Stay open for the next one.
    setAdded((a) => [...a, p]);
    setName(''); setType(null); setParentId(''); setAddress(''); setRegion(null); setCountry(null);
  };
  return (
    <Modal title={want ? `Add a ${want.one.toLowerCase()}` : 'Add a circle'} onClose={onClose} className="add-place-dialog"
      footer={<>
        <button onClick={onClose}>{added.length ? 'Done' : 'Cancel'}</button>
        <span className="spacer" />
        <button onClick={() => save(true)} disabled={!name.trim()}>{dup ? 'Open it' : 'Add & open'}</button>
        <button className="primary" onClick={() => save(false)} disabled={!name.trim() || !!dup}>Add</button>
      </>}>
      <div className="form-grid">
        <label className="field full"><span>Name</span>
          <input autoFocus value={name} placeholder={PLACEHOLDER[lane || ''] || 'e.g. Hermantown High School, Acme Inc, Grace Church, Duluth MN'}
            onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && save(false)} />
          {dup && <span className="small warn-text">Already a circle — “Open it” goes there.</span>}
        </label>
        <label className="field"><span>Type {type === null && guess && <span className="muted">(guessed)</span>}</span>
          <PlaceTypeSelect value={t} onChange={setType} /></label>
        <label className="field"><span>Part of</span>
          <select value={parentId} onChange={(e) => setParentId(e.target.value)}>
            <option value="">—</option>
            {[...db.places].sort((a, b) => a.name.localeCompare(b.name)).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        </label>
        {area ? <>
          <label className="field"><span>State / province / region</span>
            <input value={region ?? parsed.region} placeholder="e.g. MN" onChange={(e) => setRegion(e.target.value)} /></label>
          <label className="field"><span>Country</span>
            <input value={country ?? parsed.country} placeholder="e.g. USA" list="place-countries" onChange={(e) => setCountry(e.target.value)} /></label>
        </> : (
          <label className="field full"><span>Address (optional)</span>
            <AddressInput value={address} onChange={setAddress} placeholder="Street, city" /></label>
        )}
      </div>
      <CountryList />
      {added.length > 0 && <p className="small muted">Added: {added.map((p, i) => <span key={p.id}>{i ? ', ' : ''}<a href={`#/place/${p.id}`} onClick={onClose}>{p.name}</a></span>)}</p>}
    </Modal>
  );
}

function CountryList() {
  return <datalist id="place-countries">{COUNTRY_NAMES.map((c) => <option key={c} value={c} />)}</datalist>;
}

/** Circles: every location, school, workplace and group, by kind — chips pick one kind. */
const CHIPS: { id: CircleLane | 'all'; label: string }[] = [
  { id: 'all', label: 'All' }, { id: 'lane-education', label: 'Schools' }, { id: 'lane-employment', label: 'Workplaces' },
  { id: 'lane-groups', label: 'Groups' }, { id: 'lane-locations', label: 'Locations' },
];
/** In this order on the page: what people shared first, where they lived last. */
const LANE_ORDER: CircleLane[] = ['lane-education', 'lane-employment', 'lane-groups', 'lane-locations'];

export function PlacesIndex() {
  const db = useDB();
  const [q, setQ] = useState('');
  const [adding, setAdding] = useState<CircleLane | null>(null);
  const [chip, setChipState] = useState<CircleLane | 'all'>(() => (sessionStorage.getItem('people.circlesChip') as CircleLane | null) || 'all');
  const setChip = (c: CircleLane | 'all') => { setChipState(c); sessionStorage.setItem('people.circlesChip', c); };
  const counts = useMemo(() => {
    const m = new Map<string, Set<string>>();
    for (const t of db.timeline) if (t.placeId) m.set(t.placeId, (m.get(t.placeId) || new Set()).add(t.personId));
    return m;
  }, [db.timeline]);
  const mine = new Map(db.timeline.filter((t) => t.personId === db.selfId && t.placeId).map((t) => [t.placeId!, t]));
  const found = db.places.filter((p) => !q.trim() || `${p.name} ${p.type || ''}`.toLowerCase().includes(q.trim().toLowerCase()));
  const laneCount = (l: CircleLane) => found.filter((p) => laneOfPlace(p) === l).length;
  const sections = LANE_ORDER.filter((l) => chip === 'all' || chip === l)
    .map((l) => ({ lane: CIRCLE_LANES.find((x) => x.id === l)!, places: byName(found.filter((p) => laneOfPlace(p) === l)) }))
    .filter((g) => g.places.length);
  return (
    <div className="places-index">
      <h1 className="page-title">Circles</h1>
      <p className="muted small center">
        People who shared a school, workplace, group or neighborhood with you. Classmates, coworkers, teammates and neighbors are worked out
        from each person’s role and dates. Types are edited in <a href="#/lists">Tags &amp; types</a>.
      </p>
      <div className="center"><TidyNudge /></div>
      <div className="circle-chips" role="tablist" aria-label="Show">
        {CHIPS.map((c) => {
          const n = c.id === 'all' ? found.length : laneCount(c.id);
          return (
            <button key={c.id} role="tab" aria-selected={chip === c.id} className={`chip-btn ${chip === c.id ? 'on' : ''}`} onClick={() => setChip(c.id)}>
              {c.id !== 'all' && <span aria-hidden>{CIRCLE_ICON[c.id]} </span>}{c.label} <span className="muted small">{n}</span>
            </button>
          );
        })}
      </div>
      <div className="row wrap places-tools">
        <input type="search" placeholder={`Find ${chip === 'all' ? 'a circle' : `a ${CIRCLE_LANES.find((l) => l.id === chip)!.one.toLowerCase()}`}…`} value={q} onChange={(e) => setQ(e.target.value)} />
        <span className="spacer" />
        {chip === 'all' ? (
          <select className="primary-select add-select" value="" aria-label="Add a circle" onChange={(e) => e.target.value && setAdding(e.target.value as CircleLane)}>
            <option value="">+ Add…</option>
            {LANE_ORDER.map((l) => { const x = CIRCLE_LANES.find((c) => c.id === l)!; return <option key={l} value={l}>{CIRCLE_ICON[l]} A {x.one.toLowerCase()}</option>; })}
          </select>
        ) : (
          <button className="primary" onClick={() => setAdding(chip)}>+ Add a {CIRCLE_LANES.find((l) => l.id === chip)!.one.toLowerCase()}</button>
        )}
      </div>
      {adding && <AddPlaceDialog lane={adding} onClose={() => setAdding(null)} />}
      {db.places.length === 0 && <p className="muted center">No circles yet. Add one above, or add a school, workplace, group or location to someone’s timeline.</p>}
      {db.places.length > 0 && !sections.length && <p className="muted center">Nothing here{q.trim() ? ` matching “${q.trim()}”` : ''}.</p>}
      {sections.map((g) => (
        <section key={g.lane.id} className="place-group">
          <h2><span aria-hidden>{CIRCLE_ICON[g.lane.id]}</span> {g.lane.id === 'lane-education' ? 'Schools' : g.lane.id === 'lane-employment' ? 'Workplaces' : g.lane.name} <span className="muted small">{g.places.length}</span></h2>
          <div className="place-cards">
            {g.places.map((p) => {
              const me = mine.get(p.id);
              const n = counts.get(p.id)?.size || 0;
              return (
                <a key={p.id} className="place-card" href={`#/place/${p.id}`} style={{ ['--lane' as string]: CIRCLE_COLORS[g.lane.id] }}>
                  <strong>{p.name}</strong>
                  <span className="muted small">{p.type || 'no type yet'} · {n} {n === 1 ? 'person' : 'people'}{p.parentId ? ` · in ${db.places.find((x) => x.id === p.parentId)?.name || ''}` : ''}</span>
                  {(p.region || p.country) && <span className="muted small">{[p.region, p.country].filter(Boolean).join(' · ')}</span>}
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
  const [editing, setEditing] = useState(false);
  if (!place) return (
    <div className="place-page"><a className="button" href="#/circles">← All circles</a><p className="muted">That circle was deleted.</p></div>
  );
  const kind = placeKind(place.type);
  const lane = laneOfPlace(place);
  const laneInfo = CIRCLE_LANES.find((l) => l.id === lane)!;
  const parsedCity = splitCity(place.name);
  const whereText = kind === 'area'
    ? [place.region || parsedCity.region, place.country || parsedCity.country].filter(Boolean).length ? [parsedCity.city, place.region || parsedCity.region, place.country || parsedCity.country].filter(Boolean).join(', ') : ''
    : place.address || '';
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
  // You're listed too (v3.16), first in your group.
  const rows = members.flatMap((m) => m.stints.map((s) => ({ person: m.person, stint: s })))
    .filter((r) => filter === 'all' || (filter === 'current' ? r.stint.end === 'present' : overlapsMe(r.stint)))
    .filter((r) => !find.trim() || `${displayName(r.person)} ${r.stint.role || ''} ${r.stint.cohort || ''}`.toLowerCase().includes(find.trim().toLowerCase()));
  // Group: by class at a school, else by role.
  // Students by class; staff (and everyone at other places) by role.
  const groupOf = (s: TimelineItem) => ((kind === 'school' && classOfHere(place)) && isStudent(s.role) ? (s.cohort ? `Class of ${s.cohort}` : `${s.role || 'Students'} · class not set`) : s.role || 'Role not set');
  const groups = [...new Set(rows.map((r) => groupOf(r.stint)))].sort((a, b) => {
    const mine = myStints.map(groupOf);
    return Number(mine.includes(b)) - Number(mine.includes(a)) || a.localeCompare(b);
  });
  const peopleCount = new Set(members.map((m) => m.person.id)).size;
  // Renamed by typing in the name box in edit mode (v3.17); saved when you click away or press Enter.
  const rename = (input: HTMLInputElement) => {
    const n = input.value.trim();
    if (!n) { input.value = place.name; return; }
    if (n === place.name) return;
    if (db.places.some((x) => x.id !== id && x.name.toLowerCase() === n.toLowerCase()) && !confirm(`There's already a circle called “${n}”. Combine them into one?`)) { input.value = place.name; return; }
    renameNamed('place', id, n);
  };

  return (
    <div className="place-page">
      <a className="button family-back" href="#/circles">← All circles</a>
      <header className={`place-head ${editing ? 'card editing' : 'gradient'}`} style={{ '--lane': CIRCLE_COLORS[lane] } as CSSProperties}>
        {editing ? <>
          <div className="row wrap">
            <input className="place-name place-name-input" defaultValue={place.name} aria-label="Circle name" autoFocus
              onBlur={(e) => rename(e.target)} onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); if (e.key === 'Escape') { e.currentTarget.value = place.name; e.currentTarget.blur(); } }} />
            <span className="spacer" />
            <button className="link danger-text small" onClick={() => confirm(`Delete “${place.name}”? It comes off ${peopleCount} ${peopleCount === 1 ? 'person’s' : 'people’s'} timeline.`) && (deletePlace(id), location.hash = '#/circles')}>🗑 Delete {laneInfo.one.toLowerCase()}</button>
            <button className="primary" onClick={() => setEditing(false)}>✓ Done editing</button>
          </div>
          <div className="row wrap place-meta">
            <label className="field inline"><span>Type</span><PlaceTypeSelect value={place.type || ''} onChange={(t) => setPlaceInfo(id, { type: t || undefined })} /></label>
            <label className="field inline"><span>Part of</span>
              <select value={place.parentId || ''} onChange={(e) => setPlaceInfo(id, { parentId: e.target.value || undefined })}>
                <option value="">—</option>
                {db.places.filter((p) => p.id !== id && p.parentId !== id).sort((a, b) => a.name.localeCompare(b.name)).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select>
            </label>
          </div>
          <PlaceWhere place={place} />
          <textarea className="place-note" rows={2} placeholder="Notes (mascot, what it was like…)" defaultValue={place.note || ''}
            onBlur={(e) => e.target.value !== (place.note || '') && setPlaceInfo(id, { note: e.target.value })} />
          <YourTimeHere place={place} stints={myStints} />
        </> : <>
          <div className="place-head-main">
            <span className="place-head-icon" aria-hidden>{CIRCLE_ICON[lane]}</span>
            <div className="place-head-text">
              <h1 className="place-name">{place.name}</h1>
              <div className="row wrap place-head-facts">
                <span className="place-kind-badge">{place.type || `${laneInfo.one} · type not set`}</span>
                {parent && <span>in <a href={`#/place/${parent.id}`}>{parent.name}</a></span>}
                {whereText && <span>📍 {whereText}{' '}<a className="small" href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(whereText)}`} target="_blank" rel="noreferrer">Map ↗</a></span>}
                <span>{peopleCount} {peopleCount === 1 ? 'person' : 'people'}</span>
              </div>
              {place.note && <p className="place-head-note">{place.note}</p>}
              {children.length > 0 && <p className="small">Inside: {children.map((c, i) => <span key={c.id}>{i > 0 && ', '}<a href={`#/place/${c.id}`}>{c.name}</a></span>)}</p>}
              <YourTimeLine place={place} stints={myStints} />
            </div>
            <button className="place-edit-btn" onClick={() => setEditing(true)} title="Rename, type, where it is, notes, your time here">✎ Edit</button>
          </div>
        </>}
        {kind !== 'area' && <WhereHints placeId={id} />}
      </header>

      <AddHere place={place} mine={myStints[0]} />
      {kind === 'neighborhood' && <HouseholdHints ids={[id]} />}


      <section className="card place-members">
        <div className="row wrap">
          <h3>People here</h3>
          <div className="seg">
            {(['all', 'overlap', 'current'] as const).map((f) => (
              <button key={f} className={filter === f ? 'on' : ''} onClick={() => setFilter(f)} disabled={f === 'overlap' && !myStints.length}
                title={f === 'overlap' ? (kind === 'school' ? 'In your class, or there at the same time as you' : 'There at the same time as you') : undefined}>
                {f === 'all' ? 'Everyone' : f === 'overlap' ? (kind === 'school' ? 'Your class & overlap' : kind === 'neighborhood' ? 'Your neighbors' : 'Overlapped with you') : 'Still there'}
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
        {rows.length === 0 && <p className="muted">{members.length === 0 ? 'No one here yet — add people above.' : 'No one matches.'}</p>}
        {view === 'timeline' ? <PlaceTimeline rows={rows.filter((r) => r.person.id !== db.selfId)} mine={myStints} groupOf={groupOf} /> : rows.length > 0 && (
          <div className="table-scroll">
            <table className="member-grid">
              <thead><tr><th>Name</th><th>To you</th><th>Role</th>{(kind === 'school' && classOfHere(place)) && <th>Class of</th>}<th>From</th><th>Through</th><th /></tr></thead>
              {groups.map((g) => (
                <tbody key={g}>
                  <tr className="member-group-row"><th colSpan={(kind === 'school' && classOfHere(place)) ? 7 : 6}>{g} <span className="muted small">{rows.filter((r) => groupOf(r.stint) === g).length}</span></th></tr>
                  {rows.filter((r) => groupOf(r.stint) === g).sort((a, b) => Number(b.person.id === db.selfId) - Number(a.person.id === db.selfId)).map(({ person, stint }) => (
                    <MemberRow key={stint.id} person={person} stint={stint} kind={kind} conns={conns.get(person.id)?.filter((c) => c.placeId === id) || []} db={db} />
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

/** Where it is: state / region and country for a city or area, an address for anything else. */
function PlaceWhere({ place }: { place: Place }) {
  const area = placeKind(place.type) === 'area';
  const parsed = splitCity(place.name);
  const [address, setAddress] = useState(place.address || '');
  const last = useRef(place.address || '');
  if (last.current !== (place.address || '')) { last.current = place.address || ''; setAddress(place.address || ''); }
  const commit = (patch: Partial<Place>) => setPlaceInfo(place.id, patch);
  const q = area ? [parsed.city, place.region || parsed.region, place.country || parsed.country].filter(Boolean).join(', ') : place.address || '';
  return (
    <div className="row wrap place-where">
      {area ? <>
        <label className="field inline"><span>State / region</span>
          <input key={`r-${place.region}`} defaultValue={place.region || ''} placeholder={parsed.region || 'e.g. MN'}
            onBlur={(e) => e.target.value.trim() !== (place.region || '') && commit({ region: e.target.value.trim() || undefined })} /></label>
        <label className="field inline"><span>Country</span>
          <input key={`c-${place.country}`} defaultValue={place.country || ''} placeholder={parsed.country || 'e.g. USA'} list="place-countries"
            onBlur={(e) => e.target.value.trim() !== (place.country || '') && commit({ country: e.target.value.trim() || undefined })} /></label>
        <CountryList />
        {!place.region && !place.country && (parsed.region || parsed.country) && (
          <button className="small" onClick={() => commit({ region: parsed.region || undefined, country: parsed.country || undefined })}>
            Use {[parsed.region, parsed.country].filter(Boolean).join(', ')}
          </button>
        )}
      </> : (
        <label className="field inline grow"><span>Address</span>
          <span className="grow" onBlur={() => address.trim() !== (place.address || '') && commit({ address: address.trim() || undefined })}>
            <AddressInput value={address} onChange={setAddress} placeholder="Street, city (optional)" />
          </span>
        </label>
      )}
      {q && <a className="small" href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(q)}`} target="_blank" rel="noreferrer">Map ↗</a>}
    </div>
  );
}

/** "You: Student · Class of 2012 · 2008–2012" (read-only; ✎ Edit to change it). */
function YourTimeLine({ place, stints }: { place: Place; stints: TimelineItem[] }) {
  const db = useDB();
  if (!db.selfId) return null;
  if (!stints.length) return (
    <p className="small place-you-line">You’re not in {place.name}.{' '}
      <button className="small" onClick={() => saveTimelineItem({ id: uid(), personId: db.selfId, laneId: 'lane-locations', placeId: place.id, start: '', end: '', note: '', role: defaultRole(place.type) })}>I was here too</button>
    </p>
  );
  return (
    <p className="small place-you-line"><strong>You:</strong>{' '}
      {stints.map((s) => [s.role, s.cohort && `Class of ${s.cohort}`, stintDates(s)].filter(Boolean).join(' · ') || 'no role or dates yet').join('; ')}
    </p>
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
      {stints.map((s, i) => <StintEditor key={s.id} stint={s} kind={placeKind(place.type)} first={i === 0} />)}
      <button className="link small" title="Another role here, with its own dates" onClick={() => addRoleLike(stints[stints.length - 1])}>+ another role</button>
    </div>
  );
}

/**
 * A second role at the same place (student and student worker; employee then manager): a copy of
 * the entry with its dates and an empty role, so each role keeps its own dates.
 */
function addRoleLike(stint: TimelineItem) {
  const db = getDB();
  const who = stint.personId === db.selfId ? 'your' : `${db.people.find((p) => p.id === stint.personId)?.firstName || 'their'}’s`;
  const place = db.places.find((p) => p.id === stint.placeId)?.name || 'there';
  const role = prompt(`Another role at ${place} (${who} other role, e.g. Student worker):`)?.trim();
  if (!role) return;
  // A class year belongs with a student role only: "Student worker" doesn't get one.
  saveTimelineItem({ ...stint, id: uid(), role, cohort: isStudent(role) ? stint.cohort : undefined });
  showToast({ text: `Added “${role}” with the same dates — change them in its row if they differ.`, ms: 6000 });
}

/** Role / class / dates for one entry, edited in place. */
function StintEditor({ stint, kind, first = true }: { stint: TimelineItem; kind: ReturnType<typeof placeKind>; first?: boolean }) {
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
      <RoleInput value={stint.role || ''} kind={kind} placeId={stint.placeId} onCommit={(role) => patchStint(stint.id, { role: role || undefined })} />
      {/* Class of: student roles only (a blank role counts as a student only in the first row). */}
      {kind === 'school' && (stint.cohort || (hasClassOf(getDB().places.find((p) => p.id === stint.placeId)) && isStudent(stint.role) && (first || !!stint.role?.trim())))
        && <CohortInput value={stint.cohort || ''} onCommit={(cohort) => patchStint(stint.id, { cohort: cohort || undefined })} />}
      <LooseDateInput value={stint.start} precision={stint.startPrecision} approx={stint.approx} edge="start" placeholder="from" ariaLabel="From" onCommit={(v) => setDate('start', v)} />
      <span className="muted">–</span>
      <LooseDateInput value={stint.end && stint.end !== 'present' ? stint.end : ''} precision={stint.endPrecision} edge="end" placeholder={stint.start ? 'now' : 'through'} presentWords ariaLabel="Through" onCommit={(v) => setDate('end', v)} />
    </span>
  );
}

/** Role suggestions for a place: roles already used there first, so a long title is typed once. */
export function RoleList({ id, placeId, kind, extra = [] }: { id: string; placeId?: string; kind: PlaceKind; extra?: string[] }) {
  const db = useDB();
  const saved = useMemo(() => rolesFor(db, placeId, kind), [db.timeline, db.places, placeId, kind]); // eslint-disable-line react-hooks/exhaustive-deps
  // Roles typed in other rows (not saved yet) come first: type it once, pick it after that.
  const roles = [...new Set([...extra.map((r) => r.trim()).filter(Boolean), ...saved].map((r) => r))]
    .filter((r, i, a) => a.findIndex((x) => x.toLowerCase() === r.toLowerCase()) === i);
  return <datalist id={id}>{roles.map((r) => <option key={r} value={r} />)}</datalist>;
}
const roleListId = (placeId: string | undefined, kind: PlaceKind) => `roles-${placeId || kind}`;

export function RoleInput({ value, kind, placeId, onCommit }: { value: string; kind: PlaceKind; placeId?: string; onCommit: (v: string) => void }) {
  const [v, setV] = useState(value);
  const last = useRef(value);
  if (last.current !== value) { last.current = value; if (v !== value) setV(value); }
  const listId = roleListId(placeId, kind);
  return (
    <>
      <input className="role-input" value={v} list={listId} placeholder="Role" aria-label="Role" onChange={(e) => setV(e.target.value)}
        onBlur={() => v.trim() !== value && onCommit(v.trim())} onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()} />
      <RoleList id={listId} placeId={placeId} kind={kind} />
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

function MemberRow({ person, stint, kind, conns, db }: { person: Person; stint: TimelineItem; kind: ReturnType<typeof placeKind>; conns: Connection[]; db: Database }) {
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
    showToast({ text: `Took ${person.firstName || displayName(person)} off ${db.places.find((p) => p.id === stint.placeId)?.name || "the list"}.`, action: { label: 'Undo', run: () => saveTimelineItem(stint) }, ms: 7000 });
  };
  return (
    <tr>
      <td><a className="member-name" href={`#/person/${person.id}`}><Avatar person={person} size={26} /> {displayName(person)}{person.id === db.selfId && <span className="badge you">You</span>}</a></td>
      <td className="muted small">{person.id === db.selfId ? '' : conns.map((c) => connectionText(db, c, true)).join(' & ')}</td>
      <td><RoleInput value={stint.role || ''} kind={kind} placeId={stint.placeId} onCommit={(role) => patchStint(stint.id, { role: role || undefined })} /></td>
      {kind === 'school' && classOfHere(getDB().places.find((p) => p.id === stint.placeId)) && <td>{((hasClassOf(getDB().places.find((p) => p.id === stint.placeId)) && isStudent(stint.role)) || stint.cohort) && <CohortInput value={stint.cohort || ''} onCommit={(cohort) => patchStint(stint.id, { cohort: cohort || undefined })} />}</td>}
      <td><LooseDateInput value={stint.start} precision={stint.startPrecision} approx={stint.approx} edge="start" placeholder="from" ariaLabel="From" onCommit={(v) => setDate('start', v)} /></td>
      <td><LooseDateInput value={stint.end && stint.end !== 'present' ? stint.end : ''} precision={stint.endPrecision} edge="end" placeholder={stint.start ? 'now' : '—'} presentWords ariaLabel="Through" onCommit={(v) => setDate('end', v)} /></td>
      <td className="nowrap">
        <button className="icon" title="Another role here, with its own dates (e.g. a student who is also a student worker)" onClick={() => addRoleLike(stint)}>+ role</button>
        <button className="icon" title="Take them off this list" onClick={remove}>×</button>
      </td>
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
 * "Add people here": a grid of new rows. Rows start with your role (and class, at a school);
 * dates start blank (v3.16) — a whole neighborhood didn't move in the day you did.
 */
function AddHere({ place, mine }: { place: Place; mine?: TimelineItem }) {
  const db = useDB();
  const kind = placeKind(place.type);
  const base = () => ({
    role: mine?.role || defaultRole(place.type),
    cohort: isStudent(mine?.role) ? mine?.cohort || '' : '',
    // Not your dates (v3.16): the neighborhood didn't all move in the day you did. Your class still helps.
    from: '',
    to: '',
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
      <span className="muted small">Type a list of names (a yearbook page, a team roster) — each row starts with {mine ? 'your' : 'the usual'} role{(kind === 'school' && classOfHere(place)) && mine?.cohort ? ' and class' : ''}; add dates only where you know them.</span>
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
        <input list={roleListId(place.id, kind)} value={defaults.role} placeholder="Role" onChange={(e) => setDefault('role', e.target.value)} className="role-input" aria-label="Role for everyone" />
        <RoleList id={roleListId(place.id, kind)} placeId={place.id} kind={kind} extra={[defaults.role, ...rows.map((r) => r.role)]} />
        {(kind === 'school' && classOfHere(place)) && <input value={defaults.cohort} placeholder="Class of" className="cohort-input" aria-label="Class of, for everyone" inputMode="numeric"
          onChange={(e) => setDefault('cohort', e.target.value.replace(/[^\d]/g, '').slice(0, 4))} />}
        <input value={defaults.from} placeholder="From (2009)" className="date-cell" aria-label="From, for everyone" onChange={(e) => setDefault('from', e.target.value)} />
        <span className="muted">–</span>
        <input value={defaults.to} placeholder="Through (2013 or now)" className="date-cell" aria-label="Through, for everyone" onChange={(e) => setDefault('to', e.target.value)} />
      </div>
      <div className="table-scroll">
        <table className="member-grid add-grid">
          <thead><tr><th>First</th><th>Last</th><th>Role</th>{(kind === 'school' && classOfHere(place)) && <th>Class of</th>}<th>From</th><th>Through</th><th /></tr></thead>
          <tbody ref={grid}>
            {rows.map((r, i) => {
              const m = matchOf(r);
              const cols: [keyof Draft, string, string][] = [['first', 'First', ''], ['last', 'Last', ''], ['role', 'Role', 'role-input'],
                ...((kind === 'school' && classOfHere(place)) ? [['cohort', 'Class of', 'cohort-input'] as [keyof Draft, string, string]] : []), ['from', 'From', 'date-cell'], ['to', 'Through', 'date-cell']];
              return (
                <tr key={r.key} className={r.first || r.last ? '' : 'spare'}>
                  {cols.map(([k, label, cls], ci) => (
                    <td key={k}>
                      <input className={`${cls} ${r.touched.has(k) && k !== 'first' && k !== 'last' ? 'changed' : ''}`} value={String(r[k] ?? '')} aria-label={`Row ${i + 1} ${label}`}
                        list={k === 'role' ? roleListId(place.id, kind) : undefined} placeholder={i === 0 && (k === 'first' || k === 'last') ? label : ''}
                        aria-invalid={(k === 'from' || k === 'to') && badDate(r)}
                        onChange={(e) => setCell(r.key, k, k === 'cohort' ? e.target.value.replace(/[^\d]/g, '').slice(0, 4) : e.target.value)}
                        onKeyDown={(e) => onKey(e, i, ci)} />
                    </td>
                  ))}
                  <td className="small">
                    {m ? (
                      <span className="match-note" title="Already in People App — they’ll be added here, not added again">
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

