import { useId, useState } from 'react';
import { foldableEvents, graduationCohort, likelyStint, type Shortcut, stintsIn } from '../lifeEvents';
import { suggestLinks } from '../kinship';
import { sharedDetail } from '../contactsImport';
import { detailKey, norm } from '../util';
import { MergeDialog } from './MergeDialog';
import { HouseholdHints, UnlinkedCard, WhereHints } from './PlaceHints';
import { householdHints, unlinkedPeople, whereHints } from '../placeHints';
import { SuggestedLinks } from './Relationships';
import { addPlaceOfType, askAgain, convertCategoryToCircles, endCircleFromEvent, moveFromEvent, startCircleFromEvent, convertLinksToPlace, convertTagToPlace, dismissTidy, renameNamed, setPlaceInfo } from '../actions';
import { useDB } from '../store';
import type { Database, Lane, Person, Place, Relationship, Tag, TimelineItem } from '../types';
import { CIRCLE_LANES, defaultRole, guessPlaceType, hasClassOf, isAreaPlace, laneOfKind, laneOfPlace, placeKind, placeTypesOf, rolesFor } from '../places';
import { displayName } from '../util';
import { PlaceTypeSelect } from './PlaceView';
import { showToast } from './ui';

/** Link words that really mean "we were at the same place". */
const LINK_KINDS: Record<string, string> = {
  classmate: 'School', schoolmate: 'School', 'school friend': 'School', coworker: 'Workplace', 'co-worker': 'Workplace',
  colleague: 'Workplace', teammate: 'Team', 'church friend': 'Church', 'club member': 'Club',
  neighbor: 'Neighborhood', neighbour: 'Neighborhood', 'next-door neighbor': 'Neighborhood',
};
/** Tag categories whose tags are really places. */
const PLACEY_CATEGORY = /school|educat|college|employ|work|job|career|church|club|team|sport|group|org/i;

export interface TidyLinkGroup { key: string; word: string; type: string; rels: Relationship[] }
export interface TidyTag { key: string; tag: Tag; type: string; people: number }
export interface TidyType { key: string; place: Place; type: string }
export interface TidyDup { key: string; keep: Place; merge: Place }
export interface TidyPeople { key: string; a: Person; b: Person; why: string }
export interface TidyCat { key: string; cat: Lane; type: string; tags: number }

/**
 * People who may be the same person: the same first and last name, or a shared phone number or
 * email address (one entry from an import, another typed by hand…). Pets are left out.
 */
export function possibleDuplicatePeople(db: Database): TidyPeople[] {
  const dismissed = new Set(db.dismissedTidy || []);
  const humans = db.people.filter((p) => p.kind !== 'pet');
  const buckets = new Map<string, Person[]>();
  const put = (k: string, p: Person) => { const b = buckets.get(k) || []; if (!b.includes(p)) b.push(p); buckets.set(k, b); };
  for (const p of humans) {
    if (norm(p.firstName) && norm(p.lastName)) put(`n:${norm(p.firstName)}|${norm(p.lastName)}`, p);
    for (const x of p.phones) { const k = detailKey('phones', x.value); if (k.length >= 7) put(`p:${k}`, p); }
    for (const x of p.emails) if (x.value.trim()) put(`e:${detailKey('emails', x.value)}`, p);
  }
  const out = new Map<string, TidyPeople>();
  for (const [bk, ps] of buckets) {
    if (ps.length < 2 || ps.length > 6) continue; // a shared office number isn't a sign
    for (let i = 0; i < ps.length; i++) for (let j = i + 1; j < ps.length; j++) {
      const [a, b] = [ps[i], ps[j]].sort((x, y) => x.createdAt.localeCompare(y.createdAt));
      const key = `people:${[a.id, b.id].sort().join('+')}`;
      if (dismissed.has(key) || out.has(key)) continue;
      out.set(key, { key, a, b, why: bk.startsWith('n:') ? 'same name' : `same ${sharedDetail(a, b)}` });
    }
  }
  return [...out.values()];
}

const squash = (s: string) => s.toLowerCase().replace(/\b(the|inc|llc|co|corp)\b|[^a-z0-9]/g, '');

export function tidySuggestions(db: Database) {
  const dismissed = new Set(db.dismissedTidy || []);
  const types = placeTypesOf(db);
  const linkGroups = new Map<string, TidyLinkGroup>();
  for (const r of db.relationships) {
    const w = r.type.trim().toLowerCase();
    const kind = LINK_KINDS[w] || LINK_KINDS[w.replace(/s$/, '')];
    if (!kind || (r.pairId && r.fromId > r.toId && db.relationships.some((x) => x.pairId === r.pairId && x.id !== r.id))) continue;
    const key = `links:${w}`;
    if (dismissed.has(key)) continue;
    const g = linkGroups.get(key) || { key, word: r.type, type: types.find((t) => t.toLowerCase() === kind.toLowerCase()) || kind, rels: [] };
    g.rels.push(r);
    linkGroups.set(key, g);
  }
  // Old tag categories that are really circle lanes ("Employment", "Schools", "Churches"…): convert them whole.
  const cats: TidyCat[] = db.lanes.filter((l) => l.kind === 'tags' && !l.builtIn && PLACEY_CATEGORY.test(l.name) && !dismissed.has(`cat:${l.id}`))
    .map((cat) => ({ key: `cat:${cat.id}`, cat, type: typeFromCategory(cat.name, types), tags: db.tags.filter((t) => t.categoryId === cat.id).length }));
  const inCats = new Set(cats.map((c) => c.cat.id));
  const tags: TidyTag[] = db.tags.flatMap((tag) => {
    const key = `tag:${tag.id}`;
    if (dismissed.has(key) || (tag.categoryId && inCats.has(tag.categoryId))) return [];
    const cat = db.lanes.find((l) => l.id === tag.categoryId)?.name || '';
    const guess = guessPlaceType(tag.name, types) || (PLACEY_CATEGORY.test(cat) ? guessPlaceType(cat, types) || typeFromCategory(cat, types) : '');
    if (!guess) return [];
    return [{ key, tag, type: guess, people: new Set(db.timeline.filter((t) => t.tagId === tag.id).map((t) => t.personId)).size }];
  });
  // Every circle without a type (v3.16), with a guess when the name gives one ("Duluth, MN" → City).
  const untyped: TidyType[] = db.places.flatMap((place) => {
    const key = `type:${place.id}`;
    if (place.type || dismissed.has(key)) return [];
    return [{ key, place, type: guessPlaceType(place.name, types) || (isAreaPlace(place) ? types.find((t) => t === 'City') || 'City' : '') }];
  });
  const dups: TidyDup[] = [];
  const byLen = [...db.places].sort((a, b) => b.name.length - a.name.length);
  for (let i = 0; i < byLen.length; i++) for (let j = i + 1; j < byLen.length; j++) {
    const a = squash(byLen[i].name), b = squash(byLen[j].name);
    if (!a || !b || (a !== b && !(b.length >= 4 && a.startsWith(b) && !/,/.test(byLen[i].name.slice(byLen[j].name.length))))) continue;
    const key = `dup:${[byLen[i].id, byLen[j].id].sort().join('+')}`;
    if (!dismissed.has(key)) dups.push({ key, keep: byLen[i], merge: byLen[j] });
  }
  const family = suggestLinks(db).length;
  const people = possibleDuplicatePeople(db);
  const homes = householdHints(db).length;
  const where = whereHints(db).length;
  // Bare contacts count once, however many: a 500-contact import isn't 500 chores.
  const unlinked = unlinkedPeople(db).length;
  const folds = foldableEvents(db);
  return { links: [...linkGroups.values()], cats, tags, untyped, dups, family, people, homes, where, unlinked, folds,
    count: linkGroups.size + cats.length + tags.length + untyped.length + dups.length + family + people.length + homes + where + (unlinked ? 1 : 0) + folds.length };
}

function typeFromCategory(cat: string, types: string[]): string {
  const pick = (w: string) => types.find((t) => t.toLowerCase() === w.toLowerCase()) || w;
  if (/college|univers/i.test(cat)) return pick('College');
  if (/school|educat/i.test(cat)) return pick('School');
  if (/employ|work|job|career/i.test(cat)) return pick('Workplace');
  if (/church/i.test(cat)) return pick('Church');
  if (/team|sport/i.test(cat)) return pick('Team');
  if (/club/i.test(cat)) return pick('Club');
  return pick('Group');
}

/** Tidy up: turn older links and tags into circles, set types, combine near-duplicates. */
export function TidyView() {
  const db = useDB();
  const s = tidySuggestions(db);
  return (
    <div className="tidy-page">
      <a className="button family-back" href="#/" onClick={(e) => { if (history.length > 1) { e.preventDefault(); history.back(); } }}>← Back</a>
      <h1 className="page-title">Tidy up</h1>
      <p className="muted small center">Suggestions for what’s already here. Nothing changes until you press a button, and every change can be undone (↶ at the top).</p>
      {s.count === 0 && <div className="card tidy-done"><b>All tidy ✓</b><p className="muted small">New suggestions show up here (and on the dashboard) when there’s something to tidy.</p></div>}
      {s.people.length > 0 && <PeopleDupsCard dups={s.people} />}
      {s.family > 0 && (
        <section className="card tidy-card">
          <SuggestedLinks personIds={db.people.map((p) => p.id)} title={`Family links to review (${s.family})`} />
        </section>
      )}
      {s.homes > 0 && (
        <section className="card tidy-card">
          <HouseholdHints title={`Who else lives there? (${s.homes})`} />
        </section>
      )}
      {s.where > 0 && (
        <section className="card tidy-card">
          <WhereHints title={`Where are these? (${s.where})`} />
          <p className="muted small">With a city, a circle shows under it, and searches like “people in Duluth” find everyone there.</p>
        </section>
      )}
      {s.unlinked > 0 && <UnlinkedCard />}
      {s.folds.length > 0 && (
        <section className="card tidy-card">
          <h3>Life events that belong in a lane ({s.folds.length})</h3>
          <p className="muted small">A new job, school, graduation or move is now part of a bar in Employment, Education or Locations. Say which one, and the event becomes the bar’s start or end.</p>
          {s.folds.map((f) => <FoldRow key={f.item.id} item={f.item} sc={f.sc} />)}
        </section>
      )}
      {s.links.map((g) => <LinkGroupCard key={g.key} g={g} />)}
      {s.cats.length > 0 && (
        <section className="card tidy-card">
          <h3>Tag categories that are circles now</h3>
          <p className="muted small">Schools, workplaces and groups have their own lanes. Turn the category’s tags into circles: everyone keeps their dates, gets a role, and shows who they were there with.</p>
          {s.cats.map((c) => <CatRow key={c.key} c={c} />)}
        </section>
      )}
      {s.tags.length > 0 && (
        <section className="card tidy-card">
          <h3>Tags that look like circles</h3>
          <p className="muted small">As a school, workplace or group, each person keeps their dates, gets a role, and shows who they were there with.</p>
          {s.tags.map((t) => <TagRow key={t.key} t={t} />)}
        </section>
      )}
      {s.untyped.length > 0 && (
        <section className="card tidy-card">
          <h3>Circles without a type</h3>
          <div className="row wrap"><span className="spacer" />
            {s.untyped.filter((u) => u.type).length > 1 && <button className="small" onClick={() => { const g = s.untyped.filter((u) => u.type); for (const u of g) setPlaceInfo(u.place.id, { type: u.type }); showToast({ text: `Set ${g.length} types.`, ms: 4000 }); }}>Set all guessed types</button>}
          </div>
          {s.untyped.map((u) => <TypeRow key={u.key} u={u} />)}
        </section>
      )}
      {s.dups.length > 0 && (
        <section className="card tidy-card">
          <h3>Circles that may be the same</h3>
          {s.dups.map((d) => (
            <div key={d.key} className="tidy-row">
              <span><a href={`#/place/${d.merge.id}`}>{d.merge.name}</a> and <a href={`#/place/${d.keep.id}`}>{d.keep.name}</a></span>
              <span className="spacer" />
              <button className="small primary" onClick={() => renameNamed('place', d.merge.id, d.keep.name)}>Combine as “{d.keep.name}”</button>
              <button className="small" onClick={() => renameNamed('place', d.keep.id, d.merge.name)}>as “{d.merge.name}”</button>
              <button className="small" onClick={() => dismissTidy(d.key)}>Different</button>
            </div>
          ))}
        </section>
      )}
      <DismissedList />
    </div>
  );
}

function FoldRow({ item, sc }: { item: TimelineItem; sc: Shortcut }) {
  const db = useDB();
  const person = db.people.find((p) => p.id === item.personId);
  const [name, setName] = useState('');
  const stints = sc.kind === 'end' ? stintsIn(db, item.personId, sc.lane) : [];
  const [stintId, setStintId] = useState(() => likelyStint(stints, item.start)?.id || stints[0]?.id || '');
  const list = useId();
  if (!person) return null;
  const day = { personId: item.personId, start: item.start, startPrecision: item.startPrecision, approx: item.approx };
  const year = item.start.slice(0, 4);
  const placeName = (t: TimelineItem) => db.places.find((p) => p.id === t.placeId)?.name || '?';
  const homes = sc.kind === 'move' ? stintsIn(db, item.personId, 'lane-locations').filter((t) => (t.start || '') < item.start && (!t.end || t.end === 'present')) : [];
  const fold = () => {
    if (sc.kind === 'start' && name.trim()) startCircleFromEvent(day, name, sc.lane, sc.role, item.id);
    else if (sc.kind === 'end' && stintId) {
      const st = stints.find((t) => t.id === stintId)!;
      endCircleFromEvent(day, stintId, sc.label, sc.label === 'Graduated' ? graduationCohort(st, item.start) : undefined, item.id);
    } else if (sc.kind === 'move' && name.trim()) moveFromEvent(day, name, homes.map((t) => t.id), item.id);
    else return;
    showToast({ text: `Folded ${person.firstName || displayName(person)}’s ${item.eventType} into the timeline.`, ms: 4000 });
  };
  const what = sc.kind === 'move' ? 'moved to where' : sc.kind === 'start' ? `which ${sc.what}` : `ends which ${sc.what}`;
  return (
    <div className="tidy-row">
      <span><a href={`#/person/${person.id}`}>{person.firstName || displayName(person)}</a> · {item.eventType}, {year}: <span className="muted">{what}?</span></span>
      <span className="spacer" />
      {sc.kind === 'end' ? (
        stints.length
          ? <select value={stintId} onChange={(e) => setStintId(e.target.value)} aria-label={what}>
              {stints.map((t) => <option key={t.id} value={t.id}>{placeName(t)}{t.role ? ` · ${t.role}` : ''}</option>)}
            </select>
          : <span className="muted small">no {sc.what} on their timeline yet</span>
      ) : <>
        <input value={name} list={list} placeholder={sc.kind === 'move' ? 'City or neighborhood' : `Name of the ${sc.what}`} onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && fold()} aria-label={what} />
        <datalist id={list}>{db.places.filter((p) => laneOfPlace(p) === (sc.kind === 'move' ? 'lane-locations' : sc.lane)).map((p) => <option key={p.id} value={p.name} />)}</datalist>
      </>}
      <button className="small primary" disabled={sc.kind === 'end' ? !stintId : !name.trim()} onClick={fold}>Fold in</button>
      <button className="small" onClick={() => dismissTidy(`fold:${item.id}`)}>Keep as a moment</button>
    </div>
  );
}

function CatRow({ c }: { c: TidyCat }) {
  const [type, setType] = useState(c.type);
  const [role, setRole] = useState(defaultRole(c.type));
  const lane = CIRCLE_LANES.find((l) => l.id === laneOfKind(placeKind(type)))!;
  return (
    <div className="tidy-row">
      <b>{c.cat.name}</b>
      <span className="muted small">{c.tags} tag{c.tags === 1 ? '' : 's'} → {lane.name} lane</span>
      <span className="spacer" />
      {c.tags > 0 && <>
        <PlaceTypeSelect value={type} onChange={(x) => { setType(x); setRole(defaultRole(x)); }} />
        <input className="role-input" value={role} placeholder="Role" onChange={(e) => setRole(e.target.value)} aria-label="Role" />
      </>}
      <button className="small primary" onClick={() => {
        convertCategoryToCircles(c.cat.id, type, role);
        showToast({ text: c.tags ? `${c.tags} “${c.cat.name}” tag${c.tags === 1 ? ' is' : 's are'} now in ${lane.name}.` : `Removed the empty “${c.cat.name}” category.`, ms: 5000 });
      }}>{c.tags ? `Make ${c.tags === 1 ? 'it a circle' : `all ${c.tags} circles`}` : 'Remove the empty category'}</button>
      <button className="small" onClick={() => dismissTidy(c.key)}>Keep as tags</button>
    </div>
  );
}

/** Every No / Skip / Fine as is / Don't know answer, with "Ask again". */
function describeDismissed(db: Database, key: string): string | null {
  const person = (id: string) => { const p = db.people.find((x) => x.id === id); return p ? displayName(p) : null; };
  const place = (id: string) => db.places.find((x) => x.id === id)?.name || null;
  const two = (a: string | null, b: string | null, f: (a: string, b: string) => string) => (a && b ? f(a, b) : null);
  const [kind, rest = ''] = key.includes(':') ? [key.slice(0, key.indexOf(':')), key.slice(key.indexOf(':') + 1)] : ['family', key];
  if (kind === 'family') { const [a, b] = rest.split('|'); return two(person(a), person(b), (x, y) => `Family link between ${x} and ${y}`); }
  if (kind === 'people') { const [a, b] = rest.split('+'); return two(person(a), person(b), (x, y) => `Same person? ${x} and ${y}`); }
  if (kind === 'dup') { const [a, b] = rest.split('+'); return two(place(a), place(b), (x, y) => `Same circle? ${x} and ${y}`); }
  if (kind === 'links') return `“${rest}” links as a circle`;
  if (kind === 'tag') { const t = db.tags.find((x) => x.id === rest); return t ? `Tag “${t.name}” as a circle` : null; }
  if (kind === 'cat') { const l = db.lanes.find((x) => x.id === rest); return l ? `Tag category “${l.name}” as circles` : null; }
  if (kind === 'type') return place(rest) && `A type for ${place(rest)}`;
  if (kind === 'where' || kind === 'region') return place(rest) && `Where is ${place(rest)}?`;
  if (kind === 'float') return person(rest) && `${person(rest)} isn’t connected (Fine as is)`;
  if (kind === 'home') {
    const [pl, id] = rest.split(':');
    const it = db.timeline.find((t) => t.id === id);
    const who = person(it ? it.personId : id);
    return place(pl) && who && (it ? `Who else lives at ${place(pl)} with ${who}` : `Does ${who} live at ${place(pl)}?`);
  }
  if (kind === 'fold') { const it = db.timeline.find((t) => t.id === rest); return it && person(it.personId) ? `${it.eventType} (${person(it.personId)}, ${it.start.slice(0, 4)}) into a lane` : null; }
  return null;
}

function DismissedList() {
  const db = useDB();
  const [open, setOpen] = useState(false);
  const keys = [...new Set([...(db.dismissedTidy || []), ...(db.dismissedSuggestions || []), ...(db.unsureSuggestions || [])])];
  const rows = keys.map((k) => ({ k, text: describeDismissed(db, k), unsure: (db.unsureSuggestions || []).includes(k) }))
    .filter((r): r is { k: string; text: string; unsure: boolean } => !!r.text);
  if (!rows.length) return null;
  return (
    <div className="tidy-dismissed">
      <button className="link small" onClick={() => setOpen(!open)} aria-expanded={open}>{open ? 'Hide dismissed' : `Dismissed (${rows.length})`}</button>
      {open && (
        <section className="card tidy-card">
          <h3>Dismissed</h3>
          <p className="muted small">Things you answered No, Skip, Fine as is or Don’t know to. “Ask again” puts one back in its list.</p>
          {rows.map((r) => (
            <div key={r.k} className="tidy-row">
              <span>{r.text}{r.unsure && <span className="muted small"> · not sure</span>}</span>
              <span className="spacer" />
              <button className="small" onClick={() => askAgain(r.k)}>Ask again</button>
            </div>
          ))}
        </section>
      )}
    </div>
  );
}

function LinkGroupCard({ g }: { g: TidyLinkGroup }) {
  const db = useDB();
  // If you were at exactly one place of this kind, that's the likely one.
  const [placeId, setPlaceId] = useState(() => {
    const mine = [...new Set(db.timeline.filter((t) => t.personId === db.selfId && t.placeId).map((t) => t.placeId!))]
      .filter((id) => placeKind(db.places.find((p) => p.id === id)?.type) === placeKind(g.type));
    return mine.length === 1 ? mine[0] : '';
  });
  const [newName, setNewName] = useState('');
  const [type, setType] = useState(g.type);
  const kind = placeKind(type);
  const [role, setRole] = useState(defaultRole(type));
  const [cohort, setCohort] = useState('');
  const [picked, setPicked] = useState<Set<string>>(() => new Set(g.rels.map((r) => r.id)));
  const fitting = db.places.filter((p) => placeKind(p.type) === kind || !p.type);
  const chosen = db.places.find((p) => p.id === placeId);
  const myStint = chosen && db.timeline.find((t) => t.personId === db.selfId && t.placeId === chosen.id);
  const name = (id: string) => { const p = db.people.find((x) => x.id === id); return p ? (p.id === db.selfId ? 'you' : displayName(p)) : '?'; };
  const go = () => {
    const ids = g.rels.filter((r) => picked.has(r.id)).map((r) => r.id);
    if (!ids.length) return;
    const place = chosen || (newName.trim() ? addPlaceOfType(newName.trim(), type || undefined) : undefined);
    if (!place) return showToast({ text: 'Pick one, or type the name of a new one.', ms: 4000 });
    if (!place.type && type) setPlaceInfo(place.id, { type });
    convertLinksToPlace(ids, place.id, role, kind === 'school' && hasClassOf(place) ? cohort || myStint?.cohort : undefined);
    showToast({ text: `Moved ${ids.length} “${g.word}” ${ids.length === 1 ? 'link' : 'links'} to ${place.name}.`, ms: 5000 });
    location.hash = `#/place/${place.id}`;
  };
  return (
    <section className="card tidy-card">
      <h3>{g.rels.length} “{g.word}” {g.rels.length === 1 ? 'link' : 'links'}</h3>
      <p className="muted small">A {g.word.toLowerCase()} is someone you shared a school, workplace or group with. Put them in that circle instead: they keep showing as your {g.word.toLowerCase()}, with the years, and the circle’s page shows everyone together.
        If they were at different ones, untick the ones that weren’t and do them in a second pass.</p>
      <div className="tidy-people">
        {g.rels.map((r) => (
          <label key={r.id} className="tidy-person">
            <input type="checkbox" checked={picked.has(r.id)} onChange={(e) => setPicked((s) => { const n = new Set(s); if (e.target.checked) n.add(r.id); else n.delete(r.id); return n; })} />
            {r.toId === db.selfId ? name(r.fromId) : name(r.toId)}{' '}
            {r.fromId !== db.selfId && r.toId !== db.selfId && <span className="muted">&amp; {name(r.fromId)}</span>}
          </label>
        ))}
      </div>
      <div className="row wrap tidy-form">
        <select value={placeId} onChange={(e) => setPlaceId(e.target.value)} aria-label="Place">
          <option value="">New…</option>
          {fitting.sort((a, b) => a.name.localeCompare(b.name)).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
        {!placeId && <input placeholder="Name, e.g. Hermantown High School" value={newName} onChange={(e) => { setNewName(e.target.value); const t = guessPlaceType(e.target.value, placeTypesOf(db)); if (t) setType(t); }} />}
        {!chosen?.type && <PlaceTypeSelect value={type} onChange={(t) => { setType(t); setRole(defaultRole(t)); }} />}
        <input className="role-input" list={`tidy-roles-${g.key}`} value={role} placeholder="Role" onChange={(e) => setRole(e.target.value)} aria-label="Role" />
        <datalist id={`tidy-roles-${g.key}`}>{rolesFor(db, chosen?.id, kind).map((x) => <option key={x} value={x} />)}</datalist>
        {kind === 'school' && hasClassOf(chosen || { name: newName, type }) && <input className="cohort-input" value={cohort} placeholder={myStint?.cohort ? `Class of ${myStint.cohort}` : 'Class of'} inputMode="numeric"
          onChange={(e) => setCohort(e.target.value.replace(/[^\d]/g, '').slice(0, 4))} aria-label="Class of" />}
        <span className="spacer" />
        <button onClick={() => dismissTidy(g.key)}>Keep as links</button>
        <button className="primary" onClick={go} disabled={!picked.size}>Move {picked.size} to the circle</button>
      </div>
      <p className="muted small">Dates come from the link if it had any; you can fix each person’s dates and class on the circle’s page afterwards.</p>
    </section>
  );
}

function TagRow({ t }: { t: TidyTag }) {
  const [type, setType] = useState(t.type);
  const [role, setRole] = useState(defaultRole(t.type));
  return (
    <div className="tidy-row">
      <span className="chip" style={{ background: t.tag.color }}>{t.tag.name}</span>
      <span className="muted small">{t.people} {t.people === 1 ? 'person' : 'people'}</span>
      <span className="spacer" />
      <PlaceTypeSelect value={type} onChange={(x) => { setType(x); setRole(defaultRole(x)); }} />
      <input className="role-input" value={role} placeholder="Role" onChange={(e) => setRole(e.target.value)} aria-label="Role" />
      <button className="small primary" onClick={() => { convertTagToPlace(t.tag.id, type, role); showToast({ text: `“${t.tag.name}” is now a circle.`, ms: 4000 }); }}>Make it a circle</button>
      <button className="small" onClick={() => dismissTidy(t.key)}>Keep as a tag</button>
    </div>
  );
}

function TypeRow({ u }: { u: TidyType }) {
  const [type, setType] = useState(u.type);
  return (
    <div className="tidy-row">
      <a href={`#/place/${u.place.id}`}>{u.place.name}</a>
      <span className="spacer" />
      <PlaceTypeSelect value={type} onChange={setType} />
      <button className="small primary" disabled={!type} onClick={() => setPlaceInfo(u.place.id, { type })}>Set</button>
      <button className="small" onClick={() => dismissTidy(u.key)}>Skip</button>
    </div>
  );
}

/** Entries that may be the same person: compare and merge, or say they're different. */
function PeopleDupsCard({ dups }: { dups: TidyPeople[] }) {
  const [merging, setMerging] = useState<TidyPeople | null>(null);
  return (
    <section className="card tidy-card">
      <h3>People who may be the same</h3>
      <p className="muted small">Same name, or the same phone number or email. Merging keeps everything from both (no repeated phones or emails).</p>
      {dups.map((d) => (
        <div key={d.key} className="tidy-row">
          <span><a href={`#/person/${d.a.id}`}>{displayName(d.a)}</a> and <a href={`#/person/${d.b.id}`}>{displayName(d.b)}</a> <span className="muted small">· {d.why}</span></span>
          <span className="spacer" />
          <button className="small primary" onClick={() => setMerging(d)}>Compare &amp; merge…</button>
          <button className="small" onClick={() => dismissTidy(d.key)}>Different people</button>
        </div>
      ))}
      {merging && <MergeDialog person={merging.a} otherId={merging.b.id} onClose={() => setMerging(null)} onMerged={() => setMerging(null)} />}
    </section>
  );
}

/** Dashboard / Circles nudge: shows only when there's something to tidy. */
export function TidyNudge() {
  const db = useDB();
  const s = tidySuggestions(db);
  if (!s.count) return null;
  const what = [s.people.length && `${s.people.length} possible duplicate${s.people.length === 1 ? '' : 's'}`,
    s.family && `${s.family} family link${s.family === 1 ? '' : 's'} to review`,
    s.homes && `who else lives where`,
    s.where && `${s.where} without a city`,
    s.unlinked && `${s.unlinked} not connected yet`,
    s.folds.length && `${s.folds.length} life event${s.folds.length === 1 ? '' : 's'} to fold into a lane`,
    s.count - s.people.length - s.family - s.homes - s.where - (s.unlinked ? 1 : 0) - s.folds.length && 'circles, classmates and coworkers'].filter(Boolean).join(' · ');
  return (
    <a className="tidy-nudge" href="#/tidy">🧹 {s.count} {s.count === 1 ? 'thing' : 'things'} to tidy — {what} <span aria-hidden>→</span></a>
  );
}
