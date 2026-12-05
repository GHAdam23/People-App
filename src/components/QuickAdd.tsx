import { useId, useState } from 'react';
import { quickAdd } from '../actions';
import { useDB } from '../store';
import type { PersonKind } from '../types';
import { displayName, findDuplicates, todayISO } from '../util';
import { Avatar, Modal } from './ui';

export function QuickAdd({ onClose, onCreated }: { onClose: () => void; onCreated: (id: string) => void }) {
  const db = useDB();
  const tagList = useId();
  const placeList = useId();
  const [kind, setKind] = useState<PersonKind>('person');
  const [met, setMet] = useState(true);
  const [f, setF] = useState({ firstName: '', lastName: '', species: '', placeMet: '', date: todayISO(), tagName: '', placeName: '', note: '' });
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: e.target.value });
  const dupes = findDuplicates(db.people, f.firstName, f.lastName);

  const save = (open: boolean) => {
    if (!f.firstName.trim()) return;
    const p = quickAdd({ ...f, kind, met });
    if (open) {
      onCreated(p.id);
      onClose();
    } else setF({ ...f, firstName: '', lastName: '', species: '', note: '' });
  };

  return (
    <Modal
      title={kind === 'pet' ? 'Quick add pet' : 'Quick add person'}
      onClose={onClose}
      footer={
        <>
          <span className="muted small hide-narrow">Enter: save & open · Shift+Enter: save & add another</span>
          <span className="spacer" />
          <button disabled={!f.firstName.trim()} onClick={() => save(false)}>Save & add another</button>
          <button className="primary" disabled={!f.firstName.trim()} onClick={() => save(true)}>Save</button>
        </>
      }
    >
      <div className="row wrap" style={{ marginBottom: 10 }}>
        <div className="seg">
          <button className={kind === 'person' ? 'on' : ''} onClick={() => setKind('person')}>Person</button>
          <button className={kind === 'pet' ? 'on' : ''} onClick={() => setKind('pet')}>🐾 Pet</button>
        </div>
        <label className="check"><input type="checkbox" checked={met} onChange={(e) => setMet(e.target.checked)} /> I’ve met {kind === 'pet' ? 'them' : 'this person'}</label>
      </div>
      <div className="form-grid" onKeyDown={(e) => e.key === 'Enter' && save(!e.shiftKey)}>
        <label className="field"><span>{kind === 'pet' ? 'Name *' : 'First name *'}</span><input autoFocus value={f.firstName} onChange={set('firstName')} /></label>
        {kind === 'pet' ? (
          <label className="field"><span>Kind of animal</span><input value={f.species} onChange={set('species')} placeholder="Dog, cat…" /></label>
        ) : (
          <label className="field"><span>Last name</span><input value={f.lastName} onChange={set('lastName')} /></label>
        )}
        {dupes.length > 0 && (
          <div className="dupes full">
            <strong>Already in your people?</strong>
            {dupes.map((d) => (
              <a key={d.person.id} href={`#/person/${d.person.id}`} onClick={onClose} className={d.strong ? 'strong' : ''}>
                <Avatar person={d.person} size={22} /> {displayName(d.person)}
                <span className="muted small">{d.reason}{d.person.placeMet ? ` · met: ${d.person.placeMet}` : ''}</span>
              </a>
            ))}
          </div>
        )}
        {met && (
          <>
            <label className="field"><span>Where you met</span><input value={f.placeMet} onChange={set('placeMet')} placeholder="e.g. Sarah’s wedding" /></label>
            <label className="field"><span>Date met</span><input type="date" value={f.date} onChange={set('date')} /></label>
          </>
        )}
        <label className="field"><span>Tag</span>
          <input value={f.tagName} list={tagList} onChange={set('tagName')} placeholder="e.g. Pickleball Team" />
          <datalist id={tagList}>{db.tags.map((t) => <option key={t.id} value={t.name} />)}</datalist>
        </label>
        <label className="field"><span>Location</span>
          <input value={f.placeName} list={placeList} onChange={set('placeName')} placeholder="e.g. Duluth, MN" />
          <datalist id={placeList}>{db.places.map((t) => <option key={t.id} value={t.name} />)}</datalist>
        </label>
        <label className="field full"><span>Note</span><input value={f.note} onChange={set('note')} placeholder="Anything to jog your memory" /></label>
      </div>
      <p className="muted small">
        {met ? 'Adds a “First met” life event on that date. ' : ''}A location is added to the timeline through present; a tag is added to the contact (tick “show on timeline” there to give it dates).
      </p>
    </Modal>
  );
}
