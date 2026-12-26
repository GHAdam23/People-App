import { circlesMatching, CIRCLE_ICON, laneOfPlace, metAtName } from '../places';
import { openCompareTimelines } from './CompareTimelines';
import { byName } from '../util';
import { useMemo, useState } from 'react';
import { addTag, tagPeople } from '../actions';
import { getDB, useDB } from '../store';
import { isEmptyQuery, runQuery, understoodAs, type Hit, type Query } from '../search';
import { filterCount, resetQuery, setQuery, useQuery } from '../peopleQuery';
import { yourFamily } from './FamilyView';
import type { Database, Person } from '../types';
import { displayName, download, fmtDate, passedAway, previousNamesText, sortKey } from '../util';
import { CIRCLE_COLORS, fmtRange, itemColor, itemLabel } from './Timeline';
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
  const head = ['Type', 'Title', 'First', 'Middle', 'Last', 'Suffix', 'Nickname', 'Former name', 'Met', 'Birthday', 'Phones', 'Emails', 'Addresses', 'Tags', 'Circles', 'Flagged', 'Added', 'Edited'];
  const rows = people.map((p) => {
    const items = db.timeline.filter((t) => t.personId === p.id);
    const tags = [...new Set(items.filter((t) => t.tagId).map((t) => itemLabel(db, t)))];
    const places = [...new Set(items.filter((t) => t.placeId).map((t) => itemLabel(db, t)))];
    const lv = (xs: { label: string; value: string }[]) => xs.map((x) => `${x.label}: ${x.value}`).join('; ');
    return [
      p.kind === 'pet' ? `Pet${p.species || p.breed ? ` (${[p.species, p.breed].filter(Boolean).join(', ')})` : ''}` : 'Person', p.title, p.firstName, p.middleName, p.lastName, p.suffix,
      p.nickname, previousNamesText(p), p.met ? 'Yes' : 'No', p.birthday,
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
  return useMemo(() => runQuery(db, q).sort((a, b) => (a.order ?? 0) - (b.order ?? 0) || sortKey(a.person).localeCompare(sortKey(b.person))), [db, q]);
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

  const family = yourFamily(db);
  const tagsOf = (id: string) => [...new Set(db.timeline.filter((t) => t.personId === id && t.tagId).map((t) => t.tagId!))]
    .map((tid) => db.tags.find((t) => t.id === tid)).filter(Boolean).slice(0, 3) as Database['tags'];
  const filterTotal = filterCount(q);
  const roleOptions = useMemo(() => [...new Set(db.timeline.filter((t) => t.placeId && t.role?.trim()).map((t) => t.role!.trim()))]
    .sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' })).map((r) => ({ id: r, name: r })), [db.timeline]);
  const understood = understoodAs(db, q.text);
  // Circles whose name, notes or address match the words typed (v3.16), as links above the people.
  const circleHits = useMemo(() => (q.text.trim().length >= 3 && !understood ? circlesMatching(db, q.text) : []), [db, q.text, understood]);

  return (
    <div className="search-view sv2">
      {/* Filters across the top, compact; results get the room below. */}
      <section className="sv-filters card">
        <div className="row">
          <h2>Find people</h2>
          {filterTotal > 0 && <span className="badge">{filterTotal} filter{filterTotal === 1 ? '' : 's'}</span>}
          <span className="spacer" />
          <button className="small clear-search" onClick={() => resetQuery()} disabled={!active}>✕ Clear search</button>
        </div>
        <label className="field narrow-only">
          <span>Name or any text</span>
          <input type="search" value={q.text} onChange={(e) => set({ text: e.target.value })}
            placeholder="Name, notes, “Sarah’s pets”, “birthdays in June”…" />
        </label>
        <div className="sv-grid">
          <label className="field"><span>Tags</span>
            <ChipPicker options={db.tags} selected={q.tagIds} onChange={(tagIds) => set({ tagIds })} placeholder="Any tag" />
          </label>
          <label className="field"><span>Circles</span>
            <ChipPicker options={db.places} selected={q.placeIds} onChange={(placeIds) => set({ placeIds })} placeholder="Any school, workplace, group or location" />
          </label>
          <label className="field"><span>Roles</span>
            <ChipPicker options={roleOptions} selected={q.roles || []} onChange={(roles) => set({ roles })} placeholder="Any role (Student, Employee…)" />
          </label>
          <label className="field"><span>Life events</span>
            <ChipPicker options={db.eventTypes.map((e) => ({ id: e, name: e }))} selected={q.eventTypes}
              onChange={(eventTypes) => set({ eventTypes })} placeholder="Any event" />
          </label>
          <label className="field"><span>Relationship</span>
            <ChipPicker options={db.relationshipTypes.map((e) => ({ id: e.name, name: e.name }))} selected={q.relTypes}
              onChange={(relTypes) => set({ relTypes })} placeholder="Any relationship" />
          </label>
        </div>
        <div className="sv-grid sv-dates">
          <fieldset className="field sv-when">
            <span title="Type a year, a year-month, or a full date. One year alone (From 2007, To 2007) covers the whole year.">Dates</span>
            <div className="row">
              <select value={q.dateField} onChange={(e) => set({ dateField: e.target.value as Query['dateField'] })} aria-label="Which date">
                <option value="timeline">On their timeline</option>
                <option value="created">Added to the app</option>
                <option value="edited">Last edited</option>
                <option value="birthday">Born</option>
              </select>
              <input value={q.from} onChange={(e) => set({ from: e.target.value })} placeholder="From, e.g. 2007" list="years" aria-label="From" />
              <input value={q.to} onChange={(e) => set({ to: e.target.value })} placeholder="To, e.g. 2008" list="years" aria-label="To" />
            </div>
            <datalist id="years">{yearOptions.map((y) => <option key={y} value={y} />)}</datalist>
          </fieldset>
          <label className="field"><span>Birthday month</span>
            <select value={q.birthdayMonth} onChange={(e) => set({ birthdayMonth: Number(e.target.value) })}>
              <option value={0}>Any</option>
              {MONTHS.map((m, i) => <option key={m} value={i + 1}>{m}</option>)}
            </select>
          </label>
        </div>
        <div className="sv-toggles">
          <Seg label="Met" value={q.met} onChange={(met) => set({ met })} options={[['any', 'Any'], ['yes', 'Met'], ['no', 'Not met yet']]} />
          <Seg label="Show" value={q.kind} onChange={(kind) => set({ kind })} options={[['any', 'People & pets'], ['person', 'People'], ['pet', 'Pets']]} />
          <Seg label="Living" value={q.living || 'any'} onChange={(living) => set({ living })} options={[['any', 'Any'], ['living', 'Living'], ['remembered', 'Remembered']]} />
          <Seg label="Photo" value={q.hasPhoto} onChange={(hasPhoto) => set({ hasPhoto })} options={[['any', 'Any'], ['yes', 'Has photo'], ['no', 'No photo']]} />
          <button className={`small flag-toggle ${q.flagged ? 'on' : ''}`} aria-pressed={q.flagged} onClick={() => set({ flagged: !q.flagged })}>⚑ Flagged only</button>
          <button className={`small flag-toggle ${q.unconnected ? 'on' : ''}`} aria-pressed={!!q.unconnected} onClick={() => set({ unconnected: !q.unconnected })}
            title="People with no link to anyone and no circle or tag (including ones you marked Fine as is)">⊘ Not connected</button>
        </div>
        <a className="button narrow-only" href="#/people">Show {hits.length} {hits.length === 1 ? 'person' : 'people'}</a>
      </section>

      <section className="search-results">
        {circleHits.length > 0 && (
          <div className="circle-hits card">
            <span className="muted small">Circles:</span>
            {circleHits.slice(0, 12).map((c) => (
              <a key={c.id} className="circle-hit" href={`#/place/${c.id}`} style={{ ['--lane' as string]: CIRCLE_COLORS[laneOfPlace(c)] }}
                title={[c.type, c.address, c.note].filter(Boolean).join(' · ')}>{CIRCLE_ICON[laneOfPlace(c)]} {c.name}</a>
            ))}
            {circleHits.length > 12 && <span className="muted small">+{circleHits.length - 12} more</span>}
          </div>
        )}
        <div className="results-head card">
          <div className="total">
            <strong>{hits.length}</strong> {active ? (hits.length === 1 ? 'person matches' : 'people match') : (hits.length === 1 ? 'person' : 'people')}
            {active && <span className="muted"> of {db.people.length}</span>}
            {understood && <span className="understood" title="How your search was read">“{understood}”</span>}
            {hits.length > 0 && (() => {
              const others = hits.filter((h) => h.person.id !== db.selfId);
              const met = others.filter((h) => h.person.met).length;
              const late = others.filter((h) => !h.person.met && passedAway(db, h.person.id)).length;
              const unmet = others.length - met - late;
              return (
                <span className="met-tally">
                  <span className="tally met" title="Marked “Have met”">● {met} met</span>
                  <span className="tally unmet" title="Not met yet">○ {unmet} not met yet</span>
                  {late > 0 && <span className="tally muted" title="Passed away before you met">{late} passed away before meeting</span>}
                </span>
              );
            })()}
          </div>
          <div className="row wrap">
            <button className="hide-narrow primary" disabled={!hits.length} onClick={() => openPeopleGrid(hits.map((h) => h.person.id))} title="Edit these people side by side">▦ Edit in grid</button>
            <button disabled={hits.length < 2} onClick={() => openCompareTimelines(hits.slice(0, 12).map((h) => h.person.id))}
              title={hits.length > 12 ? 'The first 12 results’ timelines overlaid in one window' : 'Their timelines overlaid in one window, a colour each'}>☰ Timelines together</button>
            <button disabled={!hits.length} onClick={() => download(`people-search-${fmtDate(new Date().toISOString().slice(0, 10)).replace(/[ ,]+/g, '-')}.csv`, peopleToCsv(db, hits.map((h) => h.person)), 'text/csv')}>
              Export CSV
            </button>
            <button disabled={!hits.length} onClick={() => openShareExport(hits.map((h) => h.person.id))} title="Send these people to another People App user">
              Share…
            </button>
            <span className="spacer" />
            <input className="tag-all" value={tagName} list="search-tag-names" placeholder="Tag all results…" aria-label="Tag all results"
              onChange={(e) => { setTagName(e.target.value); setTagged(''); }} onKeyDown={(e) => e.key === 'Enter' && tagAll()} />
            <datalist id="search-tag-names">{byName(db.tags).map((t) => <option key={t.id} value={t.name} />)}</datalist>
            <button disabled={!tagName.trim() || !hits.length} onClick={tagAll}>Tag</button>
            {tagged && <span className="muted small">{tagged}</span>}
            <label className="inline">Count by
              <select value={groupBy} onChange={(e) => setGroupBy(e.target.value as GroupBy)}>
                <option value="none">—</option><option value="tag">Tag</option><option value="location">Circle</option>
                <option value="lastName">Last name</option>
              </select>
            </label>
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

        {/* Everyone who matches, with enough to tell them apart — and why they matched. */}
        <ul className="result-grid">
          {hits.map(({ person, items, note }) => {
            const rel = person.id === db.selfId ? 'You' : family.has(person.id) ? `Family${family.get(person.id) ? ` · your ${family.get(person.id)}` : ''}` : '';
            const sub = person.kind === 'pet' ? [person.breed, person.species || 'Pet'].filter(Boolean).join(' ') : rel || ((m) => (m ? `Met: ${m}` : ''))(metAtName(db, person.id));
            const tags = tagsOf(person.id);
            return (
              <li key={person.id}>
                <button className="result" onClick={() => onOpen(person.id)}>
                  <Avatar person={person} size={40} />
                  <span className="result-main">
                    <strong>{displayName(person)}{passedAway(db, person.id) && <span className="remembered-mark" title="Remembered — passed away"> ✿</span>}
                      {!person.met && person.id !== db.selfId && !passedAway(db, person.id) && <span className="unmet-mark" title="Not met yet"> ○</span>}</strong>
                    {sub && <span className="muted small">{sub}</span>}
                    {note && <span className="why"><span className="why-item">🎂 {note}</span></span>}
                    {tags.length > 0 && <span className="result-tags">{tags.map((t) => <span key={t.id} className="mini-tag" style={{ ['--c' as string]: t.color }}>{t.name}</span>)}</span>}
                    {items.length > 0 && (
                      <span className="why">
                        {items.slice(0, 3).map((it) => (
                          <span key={it.id} className="why-item">
                            <span className="dot" style={{ background: itemColor(db, it, db.lanes.find((l) => l.id === it.laneId)) }} />
                            {itemLabel(db, it)} <span className="muted">({fmtRange(it)})</span>
                          </span>
                        ))}
                        {items.length > 3 && <span className="muted small">+{items.length - 3} more</span>}
                      </span>
                    )}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
        {hits.length === 0 && <p className="muted center">No one matches. Try removing a filter.</p>}
      </section>
    </div>
  );
}

/** A labelled row of choices (Any / Met / Not met yet) — quicker than a dropdown. */
function Seg<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: [T, string][]; onChange: (v: T) => void }) {
  return (
    <span className="sv-seg">
      <span className="muted small">{label}</span>
      <span className="seg" role="radiogroup" aria-label={label}>
        {options.map(([v, text]) => (
          <button key={v} role="radio" aria-checked={value === v} className={value === v ? 'on' : ''} onClick={() => onChange(v)}>{text}</button>
        ))}
      </span>
    </span>
  );
}
