import { useState } from 'react';
import { mergePeople } from '../actions';
import { undo, useDB } from '../store';
import type { LabeledValue, Person, PreviousName, PreviousNameKind } from '../types';
import { detailKey, displayName, findDuplicates, fmtBirthday, fmtDate, PREVIOUS_NAME_KINDS, uid } from '../util';
import { linksFor, PersonPicker } from './Relationships';
import { Avatar, Modal, showToast } from './ui';

type Choice = 'this' | 'other';

/** Lists that are combined: each value shows whether the other entry has it too. */
const LISTS: { key: 'phones' | 'emails' | 'addresses' | 'links' | 'favorites' | 'customFields'; label: string }[] = [
  { key: 'phones', label: 'Phones' }, { key: 'emails', label: 'Emails' }, { key: 'addresses', label: 'Addresses' },
  { key: 'links', label: 'Web links' }, { key: 'favorites', label: 'Favorites' }, { key: 'customFields', label: 'Details' },
];

/** Fields where both entries may have a different value: you pick which one stays. */
const FIELDS: { key: keyof Person; label: string; show?: (p: Person) => string }[] = [
  { key: 'firstName', label: 'First name' },
  { key: 'middleName', label: 'Middle name' },
  { key: 'lastName', label: 'Last name' },
  { key: 'nickname', label: 'Nickname' },
  { key: 'title', label: 'Title' },
  { key: 'suffix', label: 'Suffix' },
  { key: 'birthday', label: 'Birthday', show: (p) => fmtBirthday(p) },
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
  /** names of a person's tags and circles, A–Z */
  const circlesOf = (id: string) => [...new Set(db.timeline.filter((t) => t.personId === id).map((t) =>
    (t.tagId ? db.tags.find((x) => x.id === t.tagId)?.name : t.placeId ? db.places.find((x) => x.id === t.placeId)?.name : '') || '').filter(Boolean))]
    .sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }));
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
    <Modal title="Compare & merge" wide className="merge-modal" onClose={onClose} footer={
      <>
        <button onClick={() => setOtherId('')}>← Pick a different entry</button>
        <span className="spacer" />
        <button onClick={onClose}>Cancel</button>
        <button className="primary" onClick={merge}>Merge into one</button>
      </>
    }>
      <p className="muted small merge-intro">
        Everything from both is kept — phones, emails, addresses, links, favorites, notes, files, tags, circles, timeline and links to people.
        Where both have a <span className="lg lg-conflict" /> different value, click the one to keep. <span className="lg lg-new" /> Only on one side: it comes along.
      </p>
      <div className="merge-compare">
        {([['this', person], ['other', other]] as [Choice, Person][]).map(([side, p]) => {
          const o = side === 'this' ? other : person;
          return (
            <div key={side} className="ci-card merge-card">
              <div className="ci-card-head">
                <Avatar person={p} size={40} />
                <div className="ci-name">
                  <b>{nameOf(p)}</b>
                  <span className="muted small">added {fmtDate(p.createdAt.slice(0, 10))}{p.updatedAt ? ` · changed ${fmtDate(p.updatedAt.slice(0, 10))}` : ''}</span>
                </div>
              </div>
              <table className="ci-fields merge-fields">
                <tbody>
                  {FIELDS.filter((f) => p[f.key] || o[f.key]).map((f) => {
                    const mine = p[f.key], theirs = o[f.key];
                    const conflict = !!mine && !!theirs && mine !== theirs;
                    const st = !mine ? 'empty' : conflict ? 'conflict' : !theirs ? 'new' : 'same';
                    const chosen = conflict && pick(f.key) === side;
                    return (
                      <tr key={f.key} className={`f-${st} ${conflict ? (chosen ? 'chosen' : 'not-chosen') : ''}`}
                        onClick={conflict ? () => setChoices({ ...choices, [f.key]: side }) : undefined}>
                        <td className="ci-check">
                          {conflict ? <input type="radio" name={`m-${f.key}`} checked={chosen} onChange={() => setChoices({ ...choices, [f.key]: side })} aria-label={`Keep this ${f.label}`} />
                            : st === 'same' ? <span className="ci-same" title="The same on both">✓</span> : null}
                        </td>
                        <th>{f.label}</th>
                        <td className="ci-val">
                          {!mine ? <span className="muted">—</span>
                            : f.key === 'photo' ? <Avatar person={p} size={32} />
                            : <span className="ci-inc">{f.show ? f.show(p) : String(mine)}</span>}
                        </td>
                      </tr>
                    );
                  })}
                  {LISTS.map(({ key, label }) => {
                    const mine = (p[key] as LabeledValue[] | undefined) || [];
                    const theirs = (o[key] as LabeledValue[] | undefined) || [];
                    if (!mine.length && !theirs.length) return null;
                    const k = (v: LabeledValue) => (key === 'favorites' || key === 'customFields' ? `${v.label}|${v.value}`.toLowerCase().trim() : detailKey(key, v.value));
                    const shared = new Set(theirs.map(k));
                    return (
                      <tr key={key} className="merge-list-row">
                        <td className="ci-check" />
                        <th>{label}</th>
                        <td className="ci-val">
                          {!mine.length ? <span className="muted">—</span> : mine.map((v) => (
                            <div key={v.id} className={`merge-item ${shared.has(k(v)) ? 'is-same' : 'is-new'}`} title={shared.has(k(v)) ? 'On both' : 'Only here — it comes along'}>
                              {shared.has(k(v)) && <span className="ci-same">✓ </span>}
                              {v.label && <span className="muted small">{v.label} · </span>}<span className="ci-inc">{v.value}</span>
                            </div>
                          ))}
                        </td>
                      </tr>
                    );
                  })}
                  {(() => {
                    const mine = circlesOf(p.id), theirs = new Set(circlesOf(o.id));
                    return mine.length || theirs.size ? (
                      <tr className="merge-list-row">
                        <td className="ci-check" />
                        <th>Tags &amp; circles</th>
                        <td className="ci-val">
                          {!mine.length ? <span className="muted">—</span> : <span className="merge-chips">{mine.map((n) => <span key={n} className={`chip ci-chip ${theirs.has(n) ? '' : 'is-new'}`}>{n}</span>)}</span>}
                        </td>
                      </tr>
                    ) : null;
                  })()}
                  {(() => {
                    const mine = linksFor(db, p.id).filter((l) => l.other.id !== o.id);
                    const theirs = new Set(linksFor(db, o.id).map((l) => l.other.id));
                    return mine.length || theirs.size ? (
                      <tr className="merge-list-row">
                        <td className="ci-check" />
                        <th>Linked to</th>
                        <td className="ci-val">
                          {!mine.length ? <span className="muted">—</span> : mine.map((l) => (
                            <div key={l.rel.id} className={`merge-item ${theirs.has(l.other.id) ? 'is-same' : 'is-new'}`}>
                              <span className="muted small">{l.label} · </span><span className="ci-inc">{displayName(l.other)}</span>
                            </div>
                          ))}
                        </td>
                      </tr>
                    ) : null;
                  })()}
                  {(() => {
                    const n = db.timeline.filter((t) => t.personId === p.id && !t.tagId && !t.placeId).length;
                    return n || p.placeMet ? (
                      <tr className="merge-list-row">
                        <td className="ci-check" />
                        <th>Timeline</th>
                        <td className="ci-val">
                          {n ? <span className="ci-inc">{n} entr{n === 1 ? 'y' : 'ies'}</span> : <span className="muted">—</span>}
                          {p.placeMet && <div className="muted small">met at {p.placeMet}</div>}
                        </td>
                      </tr>
                    ) : null;
                  })()}
                  {p.notes.trim() && (
                    <tr className="merge-list-row">
                      <td className="ci-check" />
                      <th>Notes</th>
                      <td className="ci-val"><span className="merge-notes">{p.notes.trim()}</span></td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          );
        })}
      </div>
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
