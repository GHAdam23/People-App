import { useMemo, useState } from 'react';
import { addRelationship, deleteRelationship, setLinkWords } from '../actions';
import { genderedWord, genderOf, guessType } from '../kinship';
import { getDB, undo, useDB } from '../store';
import type { Person, Relationship } from '../types';
import { displayName } from '../util';
import { openPeopleGrid } from './PeopleGrid';
import { inverseOf, PersonPicker } from './Relationships';
import { Avatar, Modal, showToast } from './ui';

/**
 * Add / edit a family from the Families page (v3.16): every link between its members, each word
 * editable in place (or removed), and a row to add someone new — or someone you already have —
 * as one member's mother, son, cousin…
 */
export function FamilyEditor({ name, ids, onClose }: { name: string; ids: string[]; onClose: () => void }) {
  const db = useDB();
  const [extra, setExtra] = useState<string[]>([]);
  const members = useMemo(() => [...new Set([...ids, ...extra])].map((id) => db.people.find((p) => p.id === id)).filter(Boolean) as Person[], [db.people, ids, extra]);
  const inFamily = new Set(members.map((p) => p.id));
  const familyWords = useMemo(() => db.relationshipTypes.filter((t) => t.family).map((t) => t.name).sort((a, b) => a.localeCompare(b)), [db.relationshipTypes]);
  // One row per pair of linked members (both directions of a link are one pair).
  const pairs = useMemo(() => {
    const out = new Map<string, { a: Person; b: Person; aToB?: Relationship; bToA?: Relationship; k: string }>();
    for (const r of db.relationships) {
      if (!inFamily.has(r.fromId) || !inFamily.has(r.toId)) continue;
      const key = r.pairId || r.id;
      const cur = out.get(key);
      if (cur) { if (r.fromId === cur.a.id) cur.aToB = r; else cur.bToA = r; continue; }
      const a = db.people.find((p) => p.id === r.fromId)!, b = db.people.find((p) => p.id === r.toId)!;
      out.set(key, { a, b, aToB: r, k: key });
    }
    return [...out.values()].sort((x, y) => displayName(x.a).localeCompare(displayName(y.a)) || displayName(x.b).localeCompare(displayName(y.b)));
  }, [db.relationships, db.people, members.length]);

  return (
    <Modal title={`Add / edit · ${name}`} onClose={onClose} wide className="family-editor" footer={<>
      <button onClick={() => { onClose(); openPeopleGrid(members.map((p) => p.id)); }} title="Names, birthdays, contact info side by side">▦ Edit details in a grid</button>
      <span className="spacer" />
      <button className="primary" onClick={onClose}>Done</button>
    </>}>
      <datalist id="fe-words">{familyWords.map((w) => <option key={w} value={w} />)}</datalist>
      <AddToFamily members={members} onAdded={(id) => setExtra((x) => [...x, id])} />
      <h4 className="fe-head">How they’re related <span className="muted small">{pairs.length} link{pairs.length === 1 ? '' : 's'} · change a word and click away to save</span></h4>
      {!pairs.length && <p className="muted small">No links yet.</p>}
      <ul className="fe-links">
        {pairs.map((p) => <PairRow key={p.k + (p.aToB?.type || '') + (p.bToA?.type || '')} a={p.a} b={p.b} aToB={p.aToB} bToA={p.bToA} />)}
      </ul>
    </Modal>
  );
}

/** "Bob is Ann's [Husband] · Ann is Bob's [Wife]  ✕" — r.toId is r.fromId's r.type. */
function PairRow({ a, b, aToB, bToA }: { a: Person; b: Person; aToB?: Relationship; bToA?: Relationship }) {
  const [bIs, setBIs] = useState(aToB?.type || '');
  const [aIs, setAIs] = useState(bToA?.type || '');
  const pairId = (aToB || bToA)!.pairId || (aToB || bToA)!.id;
  const save = (nb = bIs, na = aIs) => {
    if (nb.trim() === (aToB?.type || '') && na.trim() === (bToA?.type || '')) return;
    if (!nb.trim() && !na.trim()) return;
    setLinkWords(a.id, b.id, pairId, nb, na);
  };
  const first = (p: Person) => p.firstName || displayName(p);
  return (
    <li className="fe-pair">
      <span className="fe-side">
        <a href={`#/person/${b.id}`}><Avatar person={b} size={22} /> {first(b)}</a> is {first(a)}’s
        <input value={bIs} list="fe-words" aria-label={`${first(b)} is ${first(a)}’s`}
          onChange={(e) => { setBIs(e.target.value); if (!bToA || aIs === genderedWord(inverseOf(getDB(), bIs) || '', genderOf(getDB(), a.id))) setAIs(genderedWord(inverseOf(getDB(), e.target.value) || guessType(e.target.value).inverse || aIs, genderOf(getDB(), a.id))); }}
          onBlur={() => save()} onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()} />
      </span>
      <span className="fe-side">
        <a href={`#/person/${a.id}`}><Avatar person={a} size={22} /> {first(a)}</a> is {first(b)}’s
        <input value={aIs} list="fe-words" aria-label={`${first(a)} is ${first(b)}’s`}
          onChange={(e) => setAIs(e.target.value)} onBlur={() => save()} onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()} />
      </span>
      <button className="icon danger-text" title="Remove this link" aria-label={`Unlink ${first(a)} and ${first(b)}`} onClick={() => {
        deleteRelationship((aToB || bToA)!.id);
        showToast({ text: `Unlinked ${first(a)} and ${first(b)}.`, action: { label: 'Undo', run: () => undo() }, ms: 7000 });
      }}>✕</button>
    </li>
  );
}

/** "[Someone] is [member]'s [Daughter]" → add. Someone new or already in your contacts. */
function AddToFamily({ members, onAdded }: { members: Person[]; onAdded: (id: string) => void }) {
  const db = useDB();
  const [who, setWho] = useState<Person | null>(null);
  const [of, setOf] = useState(members.find((m) => m.id === db.selfId)?.id || members[0]?.id || '');
  const [word, setWord] = useState('');
  const target = members.find((m) => m.id === of);
  const add = () => {
    if (!who || !target || !word.trim()) return;
    const cur = getDB();
    const w = genderedWord(word.trim(), genderOf(cur, who.id));
    const back = genderedWord(inverseOf(cur, w) || guessType(w).inverse || '', genderOf(cur, target.id));
    addRelationship(target.id, who.id, w, back);
    onAdded(who.id);
    showToast({ text: `${displayName(who)} is now ${target.id === cur.selfId ? 'your' : `${target.firstName || displayName(target)}’s`} ${w}.`, action: { label: 'Undo', run: () => undo() }, ms: 7000 });
    setWho(null); setWord('');
  };
  return (
    <div className="fe-add card">
      <strong>Add someone</strong>
      <div className="row wrap">
        {who ? (
          <span className="picked"><Avatar person={who} size={20} /> {displayName(who)}
            <button className="icon" onClick={() => setWho(null)} aria-label="Change">×</button></span>
        ) : <PersonPicker onPick={setWho} allowCreate placeholder="Name — new or someone you have" familyName={target?.lastName} />}
        <span>is</span>
        <select value={of} onChange={(e) => setOf(e.target.value)} aria-label="Whose">
          {members.filter((m) => m.kind !== 'pet' || m.id === of).map((m) => <option key={m.id} value={m.id}>{m.id === db.selfId ? 'your' : `${displayName(m)}’s`}</option>)}
        </select>
        <input value={word} list="fe-words" placeholder="Mother, Son, Cousin…" aria-label="Relationship" onChange={(e) => setWord(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && add()} />
        <button className="primary" disabled={!who || !word.trim() || !target} onClick={add}>+ Add</button>
      </div>
    </div>
  );
}
