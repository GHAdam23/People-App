import { useState } from 'react';
import { suggestLinks } from '../kinship';
import { sharedDetail } from '../contactsImport';
import { detailKey, norm } from '../util';
import { MergeDialog } from './MergeDialog';
import { HouseholdHints, UnlinkedCard, WhereHints } from './PlaceHints';
import { householdHints, unlinkedPeople, whereHints } from '../placeHints';
import { SuggestedLinks } from './Relationships';
import { addPlaceOfType, convertLinksToPlace, convertTagToPlace, dismissTidy, renameNamed, setPlaceInfo } from '../actions';
import { useDB } from '../store';
import type { Database, Person, Place, Relationship, Tag } from '../types';
import { defaultRole, guessPlaceType, placeKind, placeTypesOf, rolesFor } from '../places';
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
  const tags: TidyTag[] = db.tags.flatMap((tag) => {
    const key = `tag:${tag.id}`;
    if (dismissed.has(key)) return [];
    const cat = db.lanes.find((l) => l.id === tag.categoryId)?.name || '';
    const guess = guessPlaceType(tag.name, types) || (PLACEY_CATEGORY.test(cat) ? guessPlaceType(cat, types) || typeFromCategory(cat, types) : '');
    if (!guess) return [];
    return [{ key, tag, type: guess, people: new Set(db.timeline.filter((t) => t.tagId === tag.id).map((t) => t.personId)).size }];
  });
  const untyped: TidyType[] = db.places.flatMap((place) => {
    const key = `type:${place.id}`;
    const type = !place.type && !dismissed.has(key) ? guessPlaceType(place.name, types) : '';
    return type ? [{ key, place, type }] : [];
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
  return { links: [...linkGroups.values()], tags, untyped, dups, family, people, homes, where, unlinked,
    count: linkGroups.size + tags.length + untyped.length + dups.length + family + people.length + homes + where + (unlinked ? 1 : 0) };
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

/** Tidy up: turn older links and tags into places, set types, combine near-duplicates. */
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
          <WhereHints title={`Where are these places? (${s.where})`} />
          <p className="muted small">With a city, a place shows under it on Places, and searches like “people in Duluth” find everyone there.</p>
        </section>
      )}
      {s.unlinked > 0 && <UnlinkedCard />}
      {s.links.map((g) => <LinkGroupCard key={g.key} g={g} />)}
      {s.tags.length > 0 && (
        <section className="card tidy-card">
          <h3>Tags that look like places</h3>
          <p className="muted small">As a place, each person keeps their dates, gets a role, and shows who they were there with.</p>
          {s.tags.map((t) => <TagRow key={t.key} t={t} />)}
        </section>
      )}
      {s.untyped.length > 0 && (
        <section className="card tidy-card">
          <h3>Places without a type</h3>
          <div className="row wrap"><span className="spacer" />
            <button className="small" onClick={() => { for (const u of s.untyped) setPlaceInfo(u.place.id, { type: u.type }); showToast({ text: `Set ${s.untyped.length} types.`, ms: 4000 }); }}>Set all as suggested</button>
          </div>
          {s.untyped.map((u) => <TypeRow key={u.key} u={u} />)}
        </section>
      )}
      {s.dups.length > 0 && (
        <section className="card tidy-card">
          <h3>Places that may be the same</h3>
          {s.dups.map((d) => (
            <div key={d.key} className="tidy-row">
              <span><a href={`#/place/${d.merge.id}`}>{d.merge.name}</a> and <a href={`#/place/${d.keep.id}`}>{d.keep.name}</a></span>
              <span className="spacer" />
              <button className="small primary" onClick={() => renameNamed('place', d.merge.id, d.keep.name)}>Combine as “{d.keep.name}”</button>
              <button className="small" onClick={() => renameNamed('place', d.keep.id, d.merge.name)}>as “{d.merge.name}”</button>
              <button className="small" onClick={() => dismissTidy(d.key)}>Different places</button>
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
    if (!place) return showToast({ text: 'Pick a place, or type the name of a new one.', ms: 4000 });
    if (!place.type && type) setPlaceInfo(place.id, { type });
    convertLinksToPlace(ids, place.id, role, kind === 'school' ? cohort || myStint?.cohort : undefined);
    showToast({ text: `Moved ${ids.length} “${g.word}” ${ids.length === 1 ? 'link' : 'links'} to ${place.name}.`, ms: 5000 });
    location.hash = `#/place/${place.id}`;
  };
  return (
    <section className="card tidy-card">
      <h3>{g.rels.length} “{g.word}” {g.rels.length === 1 ? 'link' : 'links'}</h3>
      <p className="muted small">A {g.word.toLowerCase()} is someone you were at a place with. Put them at that place instead: they keep showing as your {g.word.toLowerCase()}, with the years, and the place page shows everyone together.
        If they were at different places, untick the ones that weren’t and do them in a second pass.</p>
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
          <option value="">New place…</option>
          {fitting.sort((a, b) => a.name.localeCompare(b.name)).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
        {!placeId && <input placeholder="Name, e.g. Hermantown High School" value={newName} onChange={(e) => { setNewName(e.target.value); const t = guessPlaceType(e.target.value, placeTypesOf(db)); if (t) setType(t); }} />}
        {!chosen?.type && <PlaceTypeSelect value={type} onChange={(t) => { setType(t); setRole(defaultRole(t)); }} />}
        <input className="role-input" list={`tidy-roles-${g.key}`} value={role} placeholder="Role" onChange={(e) => setRole(e.target.value)} aria-label="Role" />
        <datalist id={`tidy-roles-${g.key}`}>{rolesFor(db, chosen?.id, kind).map((x) => <option key={x} value={x} />)}</datalist>
        {kind === 'school' && <input className="cohort-input" value={cohort} placeholder={myStint?.cohort ? `Class of ${myStint.cohort}` : 'Class of'} inputMode="numeric"
          onChange={(e) => setCohort(e.target.value.replace(/[^\d]/g, '').slice(0, 4))} aria-label="Class of" />}
        <span className="spacer" />
        <button onClick={() => dismissTidy(g.key)}>Keep as links</button>
        <button className="primary" onClick={go} disabled={!picked.size}>Move {picked.size} to the place</button>
      </div>
      <p className="muted small">Dates come from the link if it had any; you can fix each person’s dates and class on the place page afterwards.</p>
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
      <button className="small primary" onClick={() => { convertTagToPlace(t.tag.id, type, role); showToast({ text: `“${t.tag.name}” is now a place.`, ms: 4000 }); }}>Make it a place</button>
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
      <button className="small primary" onClick={() => setPlaceInfo(u.place.id, { type })}>Set</button>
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

/** Dashboard / places nudge: shows only when there's something to tidy. */
export function TidyNudge() {
  const db = useDB();
  const s = tidySuggestions(db);
  if (!s.count) return null;
  const what = [s.people.length && `${s.people.length} possible duplicate${s.people.length === 1 ? '' : 's'}`,
    s.family && `${s.family} family link${s.family === 1 ? '' : 's'} to review`,
    s.homes && `who else lives where`,
    s.where && `${s.where} place${s.where === 1 ? '' : 's'} without a city`,
    s.unlinked && `${s.unlinked} not connected yet`,
    s.count - s.people.length - s.family - s.homes - s.where - (s.unlinked ? 1 : 0) && 'places, classmates and coworkers'].filter(Boolean).join(' · ');
  return (
    <a className="tidy-nudge" href="#/tidy">🧹 {s.count} {s.count === 1 ? 'thing' : 'things'} to tidy — {what} <span aria-hidden>→</span></a>
  );
}
