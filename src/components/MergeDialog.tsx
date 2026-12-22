import { useState } from 'react';
import { mergePeople } from '../actions';
import { undo, useDB } from '../store';
import type { Person, PreviousName, PreviousNameKind } from '../types';
import { displayName, findDuplicates, fmtBirthday, fmtDate, PREVIOUS_NAME_KINDS, uid } from '../util';
import { PersonPicker } from './Relationships';
import { Avatar, Modal, showToast } from './ui';

type Choice = 'this' | 'other';

/** Fields where both entries may have a different value: you pick which one stays. */
const FIELDS: { key: keyof Person; label: string; show?: (p: Person) => string }[] = [
  { key: 'firstName', label: 'First name' },
  { key: 'middleName', label: 'Middle name' },
  { key: 'lastName', label: 'Last name' },
  { key: 'nickname', label: 'Nickname' },
  { key: 'title', label: 'Title' },
  { key: 'suffix', label: 'Suffix' },
  { key: 'birthday', label: 'Birthday', show: (p) => fmtBirthday(p) },
  { key: 'placeMet', label: 'Place met' },
  { key: 'species', label: 'Kind of animal' },
  { key: 'breed', label: 'Breed' },
  { key: 'photo', label: 'Photo', show: () => '' },
];

/**
 * Merge two entries for the same person, e.g. one under a maiden name and one under a married
 * name. Everything is combined; where both have a different value you choose which to keep,
 * and the other name can be kept as a previous name.
 */
export function MergeDialog({ person, otherId: initialOther = '', onClose, onMerged }: {
  person: Person; otherId?: string; onClose: () => void; onMerged?: (keptId: string) => void;
}) {
  const db = useDB();
  const [otherId, setOtherId] = useState(initialOther);
  const [choices, setChoices] = useState<Record<string, Choice>>({});
  const other = db.people.find((p) => p.id === otherId);
  const [keepName, setKeepName] = useState(true);
  const [nameKind, setNameKind] = useState<PreviousNameKind>('birth');

  // Likely matches: similar names, the same birthday, or a previous-name match.
  const likely = [
    ...findDuplicates(db.people, person.firstName, person.lastName, person.id).map((d) => d.person),
    ...db.people.filter((p) => p.id !== person.id && person.birthday && p.birthday === person.birthday),
    ...db.people.filter((p) => p.id !== person.id && p.firstName && p.firstName.toLowerCase() === person.firstName.toLowerCase()),
  ].filter((p, i, xs) => xs.findIndex((x) => x.id === p.id) === i && p.kind === person.kind).slice(0, 6);

  if (!other) {
    return (
      <Modal title={`Merge ${displayName(person)} with…`} onClose={onClose}>
        <p className="muted small">Two entries for the same person — say one under a maiden name and one under a married name? Pick the other entry; nothing is merged until you confirm.</p>
        {likely.length > 0 && (
          <div className="row wrap merge-likely">
            <span className="muted small">Possible matches:</span>
            {likely.map((p) => <button key={p.id} className="small" onClick={() => setOtherId(p.id)}><Avatar person={p} size={18} /> {displayName(p)}</button>)}
          </div>
        )}
        <PersonPicker excludeId={person.id} onPick={(p) => setOtherId(p.id)} placeholder="Find the other entry…" />
      </Modal>
    );
  }

  const conflicts = FIELDS.filter((f) => person[f.key] && other[f.key] && person[f.key] !== other[f.key]);
  const pick = (k: string): Choice => choices[k] || 'this';
  const chosenValue = <K extends keyof Person>(k: K) => (pick(k) === 'this' ? person[k] : other[k]);
  // The name that won't be current any more: offered as a previous name.
  const finalFirst = String(chosenValue('firstName') || person.firstName || other.firstName);
  const finalLast = String(chosenValue('lastName') || person.lastName || other.lastName);
  const lostName = [person, other].map((p) => ({ first: p.firstName, last: p.lastName }))
    .find((n) => n.last && (n.last !== finalLast || (n.first && n.first !== finalFirst)));
  const counts = {
    items: db.timeline.filter((t) => t.personId === other.id).length,
    links: new Set(db.relationships.filter((r) => r.fromId === other.id || r.toId === other.id).map((r) => r.pairId)).size,
  };
  const keepSelf = other.id === db.selfId; // your own entry keeps its place as "you"
  const merge = () => {
    const keepId = keepSelf ? other.id : person.id;
    const dropId = keepSelf ? person.id : other.id;
    const choose: Partial<Person> = {};
    for (const f of conflicts) (choose as Record<string, unknown>)[f.key] = chosenValue(f.key);
    const extra: PreviousName[] = keepName && lostName
      ? [{ id: uid(), kind: nameKind, firstName: lostName.first && lostName.first !== finalFirst ? lostName.first : '', lastName: lostName.last }] : [];
    mergePeople(keepId, dropId, choose, extra);
    onMerged?.(keepId);
    onClose();
    showToast({ text: `Merged into ${finalFirst} ${finalLast}.`, action: { label: 'Undo merge', run: () => { undo(); location.hash = `#/person/${person.id}`; } }, ms: 10000 });
  };
  const nameOf = (p: Person) => (p.id === db.selfId ? `${displayName(p)} (you)` : displayName(p));

  return (
    <Modal title="Merge two entries" wide onClose={onClose} footer={
      <>
        <button onClick={() => setOtherId('')}>← Pick a different entry</button>
        <span className="spacer" />
        <button onClick={onClose}>Cancel</button>
        <button className="primary" onClick={merge}>Merge into one</button>
      </>
    }>
      <div className="merge-pair">
        <div><Avatar person={person} size={40} /> <strong>{nameOf(person)}</strong><span className="muted small">added {fmtDate(person.createdAt.slice(0, 10))}</span></div>
        <span className="merge-plus">+</span>
        <div><Avatar person={other} size={40} /> <strong>{nameOf(other)}</strong><span className="muted small">added {fmtDate(other.createdAt.slice(0, 10))}</span></div>
      </div>
      <p className="muted small">
        Phones, emails, addresses, links, favorites, details, notes, files, tags and timeline entries from both are kept.
        {` ${other.firstName || 'The other entry'}’s ${counts.items} timeline entr${counts.items === 1 ? 'y' : 'ies'} and ${counts.links} link${counts.links === 1 ? '' : 's'} move over.`}
      </p>
      {conflicts.length > 0 && (
        <>
          <h4>Where they differ, keep…</h4>
          <table className="merge-table">
            <tbody>
              {conflicts.map((f) => (
                <tr key={f.key}>
                  <th>{f.label}</th>
                  {([['this', person], ['other', other]] as [Choice, Person][]).map(([c, p]) => (
                    <td key={c}>
                      <label className="check">
                        <input type="radio" name={`m-${f.key}`} checked={pick(f.key) === c} onChange={() => setChoices({ ...choices, [f.key]: c })} />
                        {f.key === 'photo' ? <Avatar person={p} size={32} /> : (f.show ? f.show(p) : String(p[f.key]))}
                      </label>
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
      {lostName && (
        <div className="merge-name row wrap">
          <label className="check">
            <input type="checkbox" checked={keepName} onChange={(e) => setKeepName(e.target.checked)} />
            Keep “{[lostName.first, lostName.last].filter(Boolean).join(' ')}” as a previous name:
          </label>
          <select value={nameKind} onChange={(e) => setNameKind(e.target.value as PreviousNameKind)} disabled={!keepName}>
            {PREVIOUS_NAME_KINDS.map((k) => <option key={k.kind} value={k.kind}>{k.label}</option>)}
          </select>
        </div>
      )}
    </Modal>
  );
}
