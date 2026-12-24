import { resetQuery, setQuery } from '../peopleQuery';
import { useId, useMemo, useState } from 'react';
import { addPeopleAtPlace, addToHome, dismissTidy, dismissTidyAll, setPlaceWhere } from '../actions';
import { areaPlaces, householdHints, unlinkedPeople, whereHints, type HomeHint, type WhereHint } from '../placeHints';
import { defaultRole, splitCity, stintDates } from '../places';
import { useDB } from '../store';
import { displayName } from '../util';
import { Avatar, showToast } from './ui';


/** "Ann lives on Maple Street. Do Bob (husband) and Cal (son) live there too?" */
export function HouseholdHints({ ids, title }: { ids?: string[]; title?: string }) {
  const db = useDB();
  const hints = useMemo(() => householdHints(db, ids), [db, ids?.join(',')]);
  if (!hints.length) return null;
  return (
    <div className="place-hints">
      {title && <strong className="small">{title}</strong>}
      <ul>{hints.map((h) => <HomeRow key={h.key} h={h} />)}</ul>
    </div>
  );
}

function HomeRow({ h }: { h: HomeHint }) {
  const db = useDB();
  const [picked, setPicked] = useState<Set<string>>(() => new Set(h.add.map((a) => a.person.id)));
  const who = h.from.id === db.selfId ? 'You live' : `${displayName(h.from)} ${h.item.end && h.item.end !== 'present' ? 'lived' : 'lives'}`;
  const when = stintDates(h.item);
  const yes = () => {
    const ids = [...picked];
    if (ids.length) addToHome(h.item, ids);
    const no = h.add.filter((a) => !picked.has(a.person.id)).map((a) => a.key);
    if (no.length) dismissTidyAll(no);
    if (ids.length) showToast({ text: `Added ${ids.length} at ${h.place.name}.`, ms: 4000 });
  };
  return (
    <li className="hint-row">
      <span className="hint-text">
        {who} at <a href={`#/place/${h.place.id}`}>{h.place.name}</a>{when ? ` (${when})` : ''}.
        {' '}{h.add.length === 1 ? 'Does' : 'Do'} {h.from.id === db.selfId ? 'your' : `${h.from.firstName || displayName(h.from)}’s`} family live there too?
      </span>
      <span className="hint-people">
        {h.add.map((a) => (
          <label key={a.person.id} className="check small" title={`${displayName(a.person)} (${a.word})`}>
            <input type="checkbox" checked={picked.has(a.person.id)} onChange={(e) => {
              const n = new Set(picked); if (e.target.checked) n.add(a.person.id); else n.delete(a.person.id); setPicked(n);
            }} />
            <Avatar person={a.person} size={18} /> {a.person.id === db.selfId ? 'You' : a.person.firstName || displayName(a.person)}
          </label>
        ))}
      </span>
      <span className="suggest-actions">
        <button className="small primary" disabled={!picked.size} onClick={yes}>Yes{h.add.length > 1 ? `, ${picked.size}` : ''}</button>
        <button className="small" title="Don’t ask again" onClick={() => dismissTidyAll(h.add.map((a) => a.key))}>No</button>
      </span>
    </li>
  );
}

/** "Where is Maple Street?" — a city (picked or new) for a place; a state / country for a city. */
export function WhereHints({ placeId, title }: { placeId?: string; title?: string }) {
  const db = useDB();
  const hints = useMemo(() => whereHints(db).filter((h) => !placeId || h.place.id === placeId), [db, placeId]);
  const list = useId();
  if (!hints.length) return null;
  return (
    <div className="place-hints">
      {title && <strong className="small">{title}</strong>}
      <datalist id={list}>{areaPlaces(db).map((p) => <option key={p.id} value={p.name} />)}</datalist>
      <ul>{hints.map((h) => <WhereRow key={h.key} h={h} list={list} showName={!placeId} />)}</ul>
    </div>
  );
}

function WhereRow({ h, list, showName }: { h: WhereHint; list: string; showName: boolean }) {
  const [city, setCity] = useState('');
  const [region, setRegion] = useState('');
  const [country, setCountry] = useState('');
  const db = useDB();
  // A city that's already there (typed as "Duluth" or picked as "Duluth, MN") needs no state.
  const lo = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  const known = !!city.trim() && areaPlaces(db).some((p) => lo(p.name) === lo(city) || lo(p.name.split(',')[0]) === lo(city) || lo(splitCity(p.name).city) === lo(city));
  const save = () => {
    setPlaceWhere(h.place.id, city, region, country);
    showToast({ text: h.ask === 'city' ? `${h.place.name} is in ${city.trim()}${region.trim() && !known ? `, ${region.trim()}` : ''}.` : `Saved where ${h.place.name} is.`, ms: 4000 });
  };
  const name = showName ? <a href={`#/place/${h.place.id}`}>{h.place.name}</a> : <b>{h.place.name}</b>;
  return (
    <li className="hint-row where-row">
      <span className="hint-text">{h.ask === 'city' ? <>Which city or town is {name} in?</> : <>Which state or country is {name} in?</>}</span>
      <span className="where-inputs">
        {h.ask === 'city' && <input value={city} list={list} placeholder="City or town" aria-label="City or town" onChange={(e) => setCity(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter' && city.trim()) save(); }} />}
        {(h.ask === 'region' || (city.trim() && !known)) && (
          <input value={region} className="short" placeholder="State / province" aria-label="State or province" onChange={(e) => setRegion(e.target.value)} />
        )}
        {(h.ask === 'region' || (city.trim() && !known)) && (
          <input value={country} className="short" placeholder="Country (optional)" aria-label="Country" onChange={(e) => setCountry(e.target.value)} />
        )}
      </span>
      <span className="suggest-actions">
        <button className="small primary" disabled={h.ask === 'city' ? !city.trim() : !region.trim() && !country.trim()} onClick={save}>Save</button>
        <button className="small" title="Don’t ask again for this place" onClick={() => dismissTidy(h.key)}>Skip</button>
      </span>
    </li>
  );
}

/** People who aren't linked to anyone or anything yet: open them, put them at a place, or leave them be. */
export function UnlinkedCard() {
  const db = useDB();
  const people = useMemo(() => unlinkedPeople(db), [db]);
  const [all, setAll] = useState(false);
  const places = useMemo(() => [...db.places].sort((a, b) => a.name.localeCompare(b.name)), [db.places]);
  if (!people.length) return null;
  const shown = all ? people : people.slice(0, 12);
  return (
    <section className="card tidy-card">
      <h3>Not connected yet ({people.length})</h3>
      <p className="muted small">
        Contacts with no link to anyone and no circle or tag. Connecting them puts them in families, circles and searches
        (“Sarah’s coworkers”). Open one to link them, or put them in a circle here.
      </p>
      <ul className="unlinked-list">
        {shown.map((p) => (
          <li key={p.id} className="hint-row">
            <a className="link-person" href={`#/person/${p.id}`}><Avatar person={p} size={26} /> <span>{displayName(p)}</span></a>
            <span className="spacer" />
            <select className="small" value="" aria-label={`Put ${displayName(p)} at a place`} onChange={(e) => {
              const pl = places.find((x) => x.id === e.target.value);
              if (!pl) return;
              addPeopleAtPlace(pl.id, [{ personId: p.id, start: '', end: '', role: defaultRole(pl.type) }]);
              showToast({ text: `${displayName(p)} added at ${pl.name}.`, ms: 4000 });
            }}>
              <option value="">In a circle…</option>
              {places.map((pl) => <option key={pl.id} value={pl.id}>{pl.name}</option>)}
            </select>
            <a className="button small" href={`#/person/${p.id}`}>Link…</a>
            <button className="small" title="Leave them as a plain contact: don’t list them here" onClick={() => dismissTidy(`float:${p.id}`)}>Fine as is</button>
          </li>
        ))}
      </ul>
      <div className="row">
        {people.length > 12 && <button className="link small" onClick={() => setAll(!all)}>{all ? 'Show fewer' : `Show all ${people.length}`}</button>}
        <a className="small" href="#/people" onClick={() => { resetQuery(); setQuery({ unconnected: true }); }}
          title="Everyone not connected, including the ones you said were fine as is">See them in People →</a>
        <span className="spacer" />
        <button className="small" onClick={() => { if (confirm(`Leave all ${people.length} as plain contacts? They won’t be listed here again.`)) dismissTidyAll(people.map((p) => `float:${p.id}`)); }}>All fine as they are</button>
      </div>
    </section>
  );
}
