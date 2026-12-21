import { useMemo, useState } from 'react';
import { addTag, tagPeople } from '../actions';
import { getDB, useDB } from '../store';
import { isEmptyQuery, runQuery, type Hit, type Query } from '../search';
import { resetQuery, setQuery, useQuery } from '../peopleQuery';
import type { Database, Person } from '../types';
import { displayName, download, fmtDate, passedAway, previousNamesText, sortKey } from '../util';
import { fmtRange, itemColor, itemLabel } from './Timeline';
import { Avatar, ChipPicker } from './ui';
import { openPeopleGrid } from './PeopleGrid';
import { openShareExport } from './ShareDialogs';

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

type GroupBy = 'none' | 'tag' | 'location' | 'lastName';

function csvCell(s: string) {
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** The people export as a table (header + rows of text) — for CSV and Excel. */
export function peopleTable(db: Database, people: Person[]): { head: string[]; rows: string[][] } {
  const head = ['Type', 'Title', 'First', 'Middle', 'Last', 'Suffix', 'Nickname', 'Former name', 'Met', 'Birthday', 'Place met', 'Phones', 'Emails', 'Addresses', 'Tags', 'Locations', 'Flagged', 'Added', 'Edited'];
  const rows = people.map((p) => {
    const items = db.timeline.filter((t) => t.personId === p.id);
    const tags = [...new Set(items.filter((t) => t.tagId).map((t) => itemLabel(db, t)))];
    const places = [...new Set(items.filter((t) => t.placeId).map((t) => itemLabel(db, t)))];
    const lv = (xs: { label: string; value: string }[]) => xs.map((x) => `${x.label}: ${x.value}`).join('; ');
    return [
      p.kind === 'pet' ? `Pet${p.species || p.breed ? ` (${[p.species, p.breed].filter(Boolean).join(', ')})` : ''}` : 'Person', p.title, p.firstName, p.middleName, p.lastName, p.suffix,
      p.nickname, previousNamesText(p), p.met ? 'Yes' : 'No', p.birthday, p.placeMet,
      lv(p.phones), lv(p.emails), lv(p.addresses), tags.join('; '), places.join('; '),
      p.listIds.includes('list-flagged') ? 'Yes' : '',
      p.createdAt, p.updatedAt,
    ].map((v) => String(v ?? ''));
  });
  return { head, rows };
}

export function peopleToCsv(db: Database, people: Person[]): string {
  const { head, rows } = peopleTable(db, people);
  return [head.join(','), ...rows.map((r) => r.map(csvCell).join(','))].join('\n');
}

/** Everyone matching the people list's search box and filters (you included when you match). */
export function usePeopleResults(): Hit[] {
  const db = useDB();
  const q = useQuery();
  return useMemo(() => runQuery(db, q).sort((a, b) => sortKey(a.person).localeCompare(sortKey(b.person))), [db, q]);
}

/**
 * Filters for the people list, and what to do with the people who match (counts, met tally,
 * tag them all, export, share). Shown in the People page's main area when no one is open;
 * the matching people are the list on the left.
 */
export function PeopleFilters({ onOpen }: { onOpen: (id: string) => void }) {
  const db = useDB();
  const q = useQuery();
  const [groupBy, setGroupBy] = useState<GroupBy>('none');
  const [tagName, setTagName] = useState('');
  const [tagged, setTagged] = useState('');
  const set = setQuery;

  const allHits = usePeopleResults();
  // You are part of the results when you match a filter ("everyone from Duluth" includes you).
  const active = !isEmptyQuery(q);
  const hits = useMemo(() => active ? allHits : allHits.filter((h) => h.person.id !== db.selfId), [allHits, db.selfId, active]);

  const groups = useMemo(() => {
    if (groupBy === 'none') return [];
    const counts = new Map<string, number>();
    const bump = (k: string) => counts.set(k, (counts.get(k) || 0) + 1);
    for (const { person } of hits) {
      const items = db.timeline.filter((t) => t.personId === person.id);
      let keys: string[] = [];
      if (groupBy === 'tag') keys = [...new Set(items.filter((t) => t.tagId).map((t) => itemLabel(db, t)))];
      if (groupBy === 'location') keys = [...new Set(items.filter((t) => t.placeId).map((t) => itemLabel(db, t)))];
      if (groupBy === 'lastName') keys = [person.lastName || '(no last name)'];
      if (!keys.length) keys = ['(none)'];
      keys.forEach(bump);
    }
    return [...counts.entries()].sort((a, b) => b[1] - a[1]);
  }, [hits, groupBy, db]);

  const tagAll = () => {
    const n = tagName.trim();
    if (!n || !hits.length) return;
    const tag = getDB().tags.find((t) => t.name.toLowerCase() === n.toLowerCase()) || addTag(n);
    tagPeople(hits.map((h) => h.person.id), tag.id);
    setTagged(`Tagged ${hits.length} “${tag.name}”`);
    setTagName('');
  };

  const yearOptions = (() => {
    const ys = new Set<number>();
    for (const t of db.timeline) ys.add(Number(t.start.slice(0, 4)));
    return [...ys].sort((a, b) => b - a);
  })();

  return (
    <div className="search-view">
      <div className="search-filters card">
        <div className="row"><h2>Filters</h2><span className="spacer" />
          <button className="small clear-search" onClick={() => resetQuery()} disabled={!active}>✕ Clear search</button>
        </div>
        <p className="muted small hide-narrow">The people list on the left shows everyone who matches. Type names or any text in its search box.</p>
        <label className="field narrow-only">
          <span>Name or any text</span>
          <input type="search" value={q.text} onChange={(e) => set({ text: e.target.value })}
            placeholder="Name, place met, notes, favorites, phone…" />
        </label>
        <label className="field"><span>Tags</span>
          <ChipPicker options={db.tags} selected={q.tagIds} onChange={(tagIds) => set({ tagIds })} placeholder="Any tag" />
        </label>
        <label className="field"><span>Locations</span>
          <ChipPicker options={db.places} selected={q.placeIds} onChange={(placeIds) => set({ placeIds })} placeholder="Any location" />
        </label>
        <label className="field"><span>Life events</span>
          <ChipPicker options={db.eventTypes.map((e) => ({ id: e, name: e }))} selected={q.eventTypes}
            onChange={(eventTypes) => set({ eventTypes })} placeholder="Any event" />
        </label>
        <label className="field"><span>Relationship</span>
          <ChipPicker options={db.relationshipTypes.map((e) => ({ id: e.name, name: e.name }))} selected={q.relTypes}
            onChange={(relTypes) => set({ relTypes })} placeholder="Any relationship" />
        </label>
        <label className="check">
          <input type="checkbox" checked={q.flagged} onChange={(e) => set({ flagged: e.target.checked })} /> Flagged only ⚑
        </label>

        <fieldset className="field">
          <span>Dates</span>
          <select value={q.dateField} onChange={(e) => set({ dateField: e.target.value as Query['dateField'] })}>
            <option value="timeline">On their timeline during…</option>
            <option value="created">Added to the app during…</option>
            <option value="edited">Last edited during…</option>
            <option value="birthday">Born during…</option>
          </select>
          <div className="row">
            <input value={q.from} onChange={(e) => set({ from: e.target.value })} placeholder="From, e.g. 2007" list="years" />
            <input value={q.to} onChange={(e) => set({ to: e.target.value })} placeholder="To, e.g. 2008" list="years" />
          </div>
          <datalist id="years">{yearOptions.map((y) => <option key={y} value={y} />)}</datalist>
          <span className="muted small">Type a year, a year-month, or a full date. One year alone (From 2007, To 2007) covers the whole year.</span>
        </fieldset>

        <div className="row">
          <label className="field"><span>Birthday month</span>
            <select value={q.birthdayMonth} onChange={(e) => set({ birthdayMonth: Number(e.target.value) })}>
              <option value={0}>Any</option>
              {MONTHS.map((m, i) => <option key={m} value={i + 1}>{m}</option>)}
            </select>
          </label>
          <label className="field"><span>Photo</span>
            <select value={q.hasPhoto} onChange={(e) => set({ hasPhoto: e.target.value as Query['hasPhoto'] })}>
              <option value="any">Any</option><option value="yes">Has photo</option><option value="no">No photo</option>
            </select>
          </label>
        </div>
        <div className="row">
          <label className="field"><span>Met</span>
            <select value={q.met} onChange={(e) => set({ met: e.target.value as Query['met'] })}>
              <option value="any">Any</option><option value="yes">Met</option><option value="no">Not met yet</option>
            </select>
          </label>
          <label className="field"><span>Type</span>
            <select value={q.kind} onChange={(e) => set({ kind: e.target.value as Query['kind'] })}>
              <option value="any">People & pets</option><option value="person">People</option><option value="pet">Pets</option>
            </select>
          </label>
          <label className="field"><span>Living</span>
            <select value={q.living || 'any'} onChange={(e) => set({ living: e.target.value as Query['living'] })}>
              <option value="any">Any</option><option value="living">Living</option><option value="remembered">Remembered (passed away)</option>
            </select>
          </label>
        </div>
        <a className="button narrow-only" href="#/people">Show {hits.length} {hits.length === 1 ? 'person' : 'people'}</a>
      </div>

      <div className="search-results">
        <div className="results-head card">
          <div className="total">
            <strong>{hits.length}</strong> {active ? (hits.length === 1 ? 'person matches' : 'people match') : (hits.length === 1 ? 'person' : 'people')}
            {active && <span className="muted"> of {db.people.length}</span>}
            {active && <button className="small clear-search" onClick={() => resetQuery()}>✕ Clear search</button>}
            {hits.length > 0 && (() => {
              const others = hits.filter((h) => h.person.id !== db.selfId);
              const met = others.filter((h) => h.person.met).length;
              const late = others.filter((h) => !h.person.met && passedAway(db, h.person.id)).length;
              const unmet = others.length - met - late;
              return (
                <div className="met-tally">
                  <span className="tally met" title="Marked “Have met”">● {met} met</span>
                  <span className="tally unmet" title="Not met yet">○ {unmet} not met yet</span>
                  {late > 0 && <span className="tally muted" title="Passed away before you met">{late} passed away before meeting</span>}
                </div>
              );
            })()}
          </div>
          <div className="row wrap">
            <label className="inline">Count by
              <select value={groupBy} onChange={(e) => setGroupBy(e.target.value as GroupBy)}>
                <option value="none">—</option><option value="tag">Tag</option><option value="location">Location</option>
                <option value="lastName">Last name</option>
              </select>
            </label>
            <span className="spacer" />
            <input className="tag-all" value={tagName} list="search-tag-names" placeholder="Tag all results…" aria-label="Tag all results"
              onChange={(e) => { setTagName(e.target.value); setTagged(''); }} onKeyDown={(e) => e.key === 'Enter' && tagAll()} />
            <datalist id="search-tag-names">{db.tags.map((t) => <option key={t.id} value={t.name} />)}</datalist>
            <button disabled={!tagName.trim() || !hits.length} onClick={tagAll}>Tag</button>
            {tagged && <span className="muted small">{tagged}</span>}
            <button className="hide-narrow" disabled={!hits.length} onClick={() => openPeopleGrid(hits.map((h) => h.person.id))} title="Edit these people side by side">▦ Edit in grid</button>
            <button disabled={!hits.length} onClick={() => download(`people-search-${fmtDate(new Date().toISOString().slice(0, 10)).replace(/[ ,]+/g, '-')}.csv`, peopleToCsv(db, hits.map((h) => h.person)), 'text/csv')}>
              Export CSV
            </button>
            <button disabled={!hits.length} onClick={() => openShareExport(hits.map((h) => h.person.id))} title="Send these people to another People App user">
              Share…
            </button>
          </div>
          {groups.length > 0 && (
            <table className="totals">
              <tbody>
                {groups.map(([k, n]) => (
                  <tr key={k}><td>{k}</td><td className="num">{n}</td></tr>
                ))}
              </tbody>
            </table>
          )}
        </div>

        {hits.some((h) => h.items.length) && <h3 className="why-head">Matching timeline entries</h3>}
        <ul className="result-list">
          {hits.filter((h) => h.items.length).map(({ person, items }) => (
            <li key={person.id}>
              <button className="result" onClick={() => onOpen(person.id)}>
                <Avatar person={person} size={36} />
                <span className="result-main">
                  <strong>{displayName(person)}</strong>
                  {person.placeMet && <span className="muted small">Met: {person.placeMet}</span>}
                  {items.length > 0 && (
                    <span className="why">
                      {items.slice(0, 4).map((it) => (
                        <span key={it.id} className="why-item">
                          <span className="dot" style={{ background: itemColor(db, it, db.lanes.find((l) => l.id === it.laneId)) }} />
                          {itemLabel(db, it)} <span className="muted">({fmtRange(it)})</span>
                        </span>
                      ))}
                      {items.length > 4 && <span className="muted small">+{items.length - 4} more</span>}
                    </span>
                  )}
                </span>
              </button>
            </li>
          ))}
        </ul>
        {hits.length === 0 && <p className="muted center">No one matches. Try removing a filter.</p>}
        {!active && <p className="muted small">Pick tags, locations, life events, dates and more on the left to narrow the list — e.g. Tag <b>Neighbor</b>, From <b>2007</b> To <b>2007</b> finds who you tagged as a neighbor in 2007.</p>}
      </div>
    </div>
  );
}
