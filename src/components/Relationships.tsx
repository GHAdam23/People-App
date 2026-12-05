import { useId, useMemo, useState } from 'react';
import { addPerson, addRelationship, deleteRelationship, setRelationshipTypes } from '../actions';
import { getDB, useDB } from '../store';
import type { Database, Person, PersonKind, Relationship } from '../types';
import { displayName, findDuplicates, sortKey } from '../util';
import { Avatar } from './ui';

export interface LinkView {
  rel: Relationship;
  other: Person;
  /** what the other person is to this one */
  label: string;
}

export function inverseOf(db: Database, type: string): string {
  return db.relationshipTypes.find((t) => t.name.toLowerCase() === type.toLowerCase())?.inverse || '';
}

/** All links for a person, from their point of view, one row per pair. */
export function linksFor(db: Database, personId: string): LinkView[] {
  const out: LinkView[] = [];
  const seenPairs = new Set<string>();
  const byId = new Map(db.people.map((p) => [p.id, p]));
  for (const r of db.relationships) {
    if (r.fromId !== personId) continue;
    const other = byId.get(r.toId);
    if (!other) continue;
    if (r.pairId) seenPairs.add(r.pairId);
    out.push({ rel: r, other, label: r.type });
  }
  for (const r of db.relationships) {
    if (r.toId !== personId || (r.pairId && seenPairs.has(r.pairId))) continue;
    const other = byId.get(r.fromId);
    if (!other) continue;
    const inv = inverseOf(db, r.type);
    out.push({ rel: r, other, label: inv || `(${displayName(other)}’s ${r.type})` });
  }
  return out.sort((a, b) => a.label.localeCompare(b.label));
}
/** Typeahead to pick an existing person or create one by name. */
export function PersonPicker(props: {
  excludeId?: string;
  onPick: (p: Person) => void;
  placeholder?: string;
  allowCreate?: boolean;
  /** last name to suggest for a new entry typed as a first name only (e.g. a spouse) */
  familyName?: string;
}) {
  const db = useDB();
  const [text, setText] = useState('');
  const [newKind, setNewKind] = useState<PersonKind>('person');
  const matches = useMemo(() => {
    const words = text.toLowerCase().trim().split(/\s+/).filter(Boolean);
    if (!words.length) return [];
    return db.people
      .filter((p) => p.id !== props.excludeId)
      .filter((p) => {
        const hay = `${p.firstName} ${p.middleName} ${p.lastName} ${p.nickname} ${p.formerName}`.toLowerCase();
        return words.every((w) => hay.includes(w));
      })
      .sort((a, b) => sortKey(a).localeCompare(sortKey(b)))
      .slice(0, 8);
  }, [db.people, text, props.excludeId]);

  const [first, ...rest] = text.trim().split(/\s+/);
  const typedLast = rest.join(' ');
  // "Mark" on Linda Duba's page → offer "Mark Duba" as well as plain "Mark".
  const options: { first: string; last: string }[] = [];
  if (first) {
    if (!typedLast && props.familyName && newKind === 'person') options.push({ first, last: props.familyName });
    options.push({ first, last: typedLast });
  }
  const dupes = first ? findDuplicates(db.people, first, typedLast || props.familyName || '', props.excludeId) : [];
  const shownIds = new Set(matches.map((m) => m.id));

  const create = (o: { first: string; last: string }) => {
    // Someone added from another person's page usually hasn't been met yet.
    const p = addPerson({ firstName: o.first, lastName: o.last, kind: newKind, met: false });
    props.onPick(p);
    setText('');
  };
  return (
    <div className="person-picker">
      <input value={text} placeholder={props.placeholder || 'Type a name…'} onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            if (matches[0]) { props.onPick(matches[0]); setText(''); } else if (props.allowCreate && options[0]) create(options[0]);
          }
        }} />
      {text.trim() && (
        <div className="picker-menu">
          {matches.map((p) => (
            <button key={p.id} onClick={() => { props.onPick(p); setText(''); }}>
              <Avatar person={p} size={22} /> {displayName(p)}
              {p.kind === 'pet' && <span className="muted small">🐾 {p.species || 'pet'}</span>}
            </button>
          ))}
          {props.allowCreate && (
            <>
              {matches.length === 0 && <div className="picker-note muted small">No one called “{text.trim()}” yet.</div>}
              {options.map((o) => (
                <button key={`${o.first}|${o.last}`} className="create" onClick={() => create(o)}>
                  + New {newKind === 'pet' ? 'pet' : 'entry'} “{[o.first, o.last].filter(Boolean).join(' ')}”
                </button>
              ))}
              <label className="picker-kind small">
                <input type="checkbox" checked={newKind === 'pet'} onChange={(e) => setNewKind(e.target.checked ? 'pet' : 'person')} /> It’s a pet
              </label>
              {dupes.filter((d) => !shownIds.has(d.person.id)).length > 0 && (
                <div className="picker-note small">
                  <strong>Possible duplicates:</strong>{' '}
                  {dupes.filter((d) => !shownIds.has(d.person.id)).map((d) => (
                    <button key={d.person.id} className="link" onClick={() => { props.onPick(d.person); setText(''); }}>
                      {displayName(d.person)} ({d.reason.toLowerCase()})
                    </button>
                  ))}
                </div>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}

// Grammar helpers: "you are", "they are", "Linda is"; "your", "their", "Linda’s".
const isAre = (n: string) => (n === 'you' || n === 'they' ? `${n} are` : `${n} is`);
const possessive = (n: string) => (n === 'you' ? 'your' : n === 'they' ? 'their' : `${n}’s`);
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

export function Relationships({ person, onOpen }: { person: Person; onOpen: (id: string) => void }) {
  const db = useDB();
  const typeList = useId();
  const [adding, setAdding] = useState(false);
  const [target, setTarget] = useState<Person | null>(null);
  const [type, setType] = useState('');
  const [inverse, setInverse] = useState('');
  const [inverseTouched, setInverseTouched] = useState(false);
  const [family, setFamily] = useState(true);
  const links = linksFor(db, person.id);
  const self = db.people.find((p) => p.id === db.selfId);
  const known = db.relationshipTypes.find((r) => r.name.toLowerCase() === type.trim().toLowerCase());

  const pick = (p: Person) => {
    setTarget(p);
    // Pets: suggest Pet / Owner straight away.
    if (p.kind === 'pet' && !type) { setType('Pet'); setInverse('Owner'); }
    if (person.kind === 'pet' && !type) { setType('Owner'); setInverse('Pet'); }
  };

  const chooseType = (t: string) => {
    setType(t);
    if (!inverseTouched) setInverse(inverseOf(db, t));
  };

  const reset = () => {
    setTarget(null);
    setType('');
    setInverse('');
    setInverseTouched(false);
    setFamily(true);
    setAdding(false);
  };

  const save = () => {
    if (!target || !type.trim()) return;
    const t = type.trim();
    const inv = inverse.trim();
    const cur = getDB();
    // Remember new relationship words for next time.
    const add = [];
    if (!cur.relationshipTypes.some((r) => r.name.toLowerCase() === t.toLowerCase())) add.push({ name: t, inverse: inv, family, generation: 0 });
    if (inv && !cur.relationshipTypes.some((r) => r.name.toLowerCase() === inv.toLowerCase()) && inv.toLowerCase() !== t.toLowerCase()) {
      add.push({ name: inv, inverse: t, family, generation: 0 });
    }
    if (add.length) setRelationshipTypes([...cur.relationshipTypes, ...add]);
    addRelationship(person.id, target.id, t, inv);
    reset();
  };

  const name = person.id === db.selfId ? 'you' : person.firstName || 'this person';
  const targetName = target ? (target.id === db.selfId ? 'you' : target.firstName || 'they') : 'they';

  return (
    <div className="relationships">
      {links.length === 0 && !adding && <p className="muted">No linked people yet.</p>}
      <ul className="link-list">
        {links.map(({ rel, other, label }) => (
          <li key={rel.id}>
            <button className="link-person" onClick={() => onOpen(other.id)}>
              <Avatar person={other} size={28} />
              <span>{other.id === db.selfId ? 'You' : displayName(other)}</span>
              {!other.met && <span className="badge muted">not met</span>}
            </button>
            <span className="rel-label">{label}</span>
            <button className="icon" title="Remove link (both directions)" onClick={() => deleteRelationship(rel.id)}>×</button>
          </li>
        ))}
      </ul>
      {adding ? (
        <div className="add-link">
          {target ? (
            <div className="picked">
              <Avatar person={target} size={24} /> {target.id === db.selfId ? 'You' : displayName(target)}
              <button className="icon" onClick={() => setTarget(null)}>×</button>
            </div>
          ) : (
            <div className="row">
              <PersonPicker excludeId={person.id} onPick={pick} allowCreate familyName={person.kind === 'person' ? person.lastName : ''}
                placeholder="Find or add someone…" />
              {self && self.id !== person.id && <button onClick={() => pick(self)}>Me</button>}
            </div>
          )}
          <datalist id={typeList}>{db.relationshipTypes.map((r) => <option key={r.name} value={r.name} />)}</datalist>
          <label className="field">
            <span>{`${cap(isAre(targetName))} ${possessive(name)}…`}</span>
            <input value={type} list={typeList} placeholder="e.g. Husband" onChange={(e) => chooseType(e.target.value)} />
          </label>
          <label className="field">
            <span>{`…and ${isAre(name)} ${possessive(targetName)}`}</span>
            <input value={inverse} list={typeList} placeholder="e.g. Wife (leave blank for one-way)"
              onChange={(e) => { setInverse(e.target.value); setInverseTouched(true); }} />
          </label>
          {type.trim() && !known && (
            <label className="check small">
              <input type="checkbox" checked={family} onChange={(e) => setFamily(e.target.checked)} />
              “{type.trim()}” is a family relationship (shows in Families)
            </label>
          )}
          <div className="row">
            <button onClick={reset}>Cancel</button>
            <button className="primary" disabled={!target || !type.trim()} onClick={save}>Link</button>
          </div>
        </div>
      ) : (
        <button className="link" onClick={() => setAdding(true)}>+ Link to another person or pet</button>
      )}
    </div>
  );
}
