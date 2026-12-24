import { metAtName } from '../places';
import { useState } from 'react';
import { addPerson } from '../actions';
import { useDB } from '../store';
import type { PersonKind } from '../types';
import { displayName, findDuplicates, matchPeople } from '../util';
import { Avatar, Modal } from './ui';
import { PawIcon } from './icons';
import { confetti } from '../confetti';

/** Just a name — the new contact then opens in edit mode for everything else. */
export function QuickAdd({ onClose, onCreated, onBulk }: { onClose: () => void; onCreated: (id: string) => void; onBulk?: () => void }) {
  const db = useDB();
  const [kind, setKind] = useState<PersonKind>('person');
  const [first, setFirst] = useState('');
  const [last, setLast] = useState('');
  const strong = findDuplicates(db.people, first, last);
  // Also everyone whose name starts with what's typed so far, so you can see who's already here.
  const seen = new Set(strong.map((d) => d.person.id));
  const dupes = [...strong, ...matchPeople(db.people, `${first} ${last}`, '', 8)
    .filter((p) => !seen.has(p.id)).map((p) => ({ person: p, reason: 'Name starts the same', strong: false }))].slice(0, 8);

  const save = () => {
    if (!first.trim()) return;
    const p = addPerson({ kind, firstName: first.trim(), lastName: kind === 'pet' ? '' : last.trim() });
    onClose();
    onCreated(p.id);
    confetti();
  };

  return (
    <Modal className="rainbow"
      title={kind === 'pet' ? 'Add a pet' : 'Add a person'}
      onClose={onClose}
      footer={
        <>
          {onBulk && <button className="link small" onClick={() => { onClose(); onBulk(); }} title="A grid for adding a group who share a workplace, tag, place…">Add several at once…</button>}
          <span className="spacer" />
          <button onClick={onClose}>Cancel</button>
          <button className="primary" disabled={!first.trim()} onClick={save}>Add & open</button>
        </>
      }
    >
      <div className="seg" style={{ marginBottom: 12 }}>
        <button className={kind === 'person' ? 'on' : ''} onClick={() => setKind('person')}>Person</button>
        <button className={kind === 'pet' ? 'on' : ''} onClick={() => setKind('pet')}><PawIcon size={15} /> Pet</button>
      </div>
      <div className="form-grid" onKeyDown={(e) => e.key === 'Enter' && save()}>
        <label className="field"><span>{kind === 'pet' ? 'Name' : 'First name'}</span>
          <input autoFocus value={first} onChange={(e) => setFirst(e.target.value)} />
        </label>
        {kind === 'person' && (
          <label className="field"><span>Last name <span className="muted">(optional)</span></span>
            <input value={last} onChange={(e) => setLast(e.target.value)} />
          </label>
        )}
        {dupes.length > 0 && (
          <div className="dupes full">
            <strong>Already in your people?</strong>
            {dupes.map((d) => (
              <a key={d.person.id} href={`#/person/${d.person.id}`} onClick={onClose} className={d.strong ? 'strong' : ''}>
                <Avatar person={d.person} size={22} /> {displayName(d.person)}
                <span className="muted small">{d.reason}{((m) => (m ? ` · met: ${m}` : ''))(metAtName(db, d.person.id))}</span>
              </a>
            ))}
          </div>
        )}
      </div>
      <p className="muted small">Press Enter — the new contact opens ready for birthday, phone, tags and the rest.</p>
    </Modal>
  );
}
