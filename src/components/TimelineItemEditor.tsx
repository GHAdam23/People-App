import { useId, useState } from 'react';
import { addPlace, addTag, applyEventPartner, deleteTimelineItem, eventPartner, saveTimelineItem, setEventTypes } from '../actions';
import { kinLinks } from '../kinship';
import { displayName } from '../util';
import { PersonPicker } from './Relationships';
import { Avatar } from './ui';
import { NameChangeDialog } from './Names';
import { getDB, useDB } from '../store';
import type { DatePrecision, TimelineItem } from '../types';
import { laneOfItem, lanesFor, tagsLaneName, uid } from '../util';
import { LooseDateInput, Modal } from './ui';

/**
 * Add or edit a timeline entry. A new entry starts with no date (a click on the timeline is
 * rarely an exact day); `aroundYear` — the year that was clicked — is shown as a hint.
 */
export function TimelineItemEditor({ item, onClose, aroundYear }: { item: TimelineItem; onClose: () => void; aroundYear?: string }) {
  const db = useDB();
  const listId = useId();
  // A tag entry is edited under its category's lane (stored on the general Tags lane).
  const [laneId, setLaneId] = useState(item.tagId ? laneOfItem(db, item) : item.laneId);
  const lanes = lanesFor(db, item.personId).filter((l) => l.kind !== 'people' && l.kind !== 'custom');
  const lane = lanes.find((l) => l.id === laneId) || lanes[0];
  const isEvent = lane.kind === 'events';
  const initialName =
    (item.tagId && db.tags.find((t) => t.id === item.tagId)?.name) ||
    (item.placeId && db.places.find((p) => p.id === item.placeId)?.name) ||
    item.eventType ||
    '';
  const [name, setName] = useState(initialName);
  const [text, setText] = useState(item.text || '');
  const [start, setStart] = useState(item.start);
  const [startPrecision, setStartPrecision] = useState<DatePrecision>(item.startPrecision || 'day');
  const [endMode, setEndMode] = useState<'single' | 'present' | 'date'>(
    !item.end ? (isEvent || item.id ? 'single' : 'present') : item.end === 'present' ? 'present' : 'date',
  );
  const [end, setEnd] = useState(item.end && item.end !== 'present' ? item.end : '');
  const [endPrecision, setEndPrecision] = useState<DatePrecision>(item.endPrecision || 'day');
  const [approx, setApprox] = useState(!!item.approx);
  const [note, setNote] = useState(item.note);
  const [error, setError] = useState('');
  const [withId, setWithId] = useState(item.withId || '');
  const [nameStep, setNameStep] = useState<{ ids: [string, string]; date: string; precision?: DatePrecision; event: string } | null>(null);
  const partner = isEvent ? eventPartner(name.trim()) : undefined;
  const person = db.people.find((p) => p.id === item.personId);
  const withPerson = db.people.find((p) => p.id === withId);
  // Quick picks: the people this event is most likely about (spouses for a wedding, children for a birth).
  const likely = partner ? kinLinks(db, item.personId)
    .filter((l) => (partner.kin === 'child' ? l.kin === 'child' : ['spouse', 'partner', 'exspouse'].includes(l.kin)))
    .map((l) => db.people.find((p) => p.id === l.otherId)!).filter(Boolean) : [];

  const suggestions =
    lane.kind === 'tags' ? db.tags.filter((t) => (lane.builtIn ? !t.categoryId : t.categoryId === lane.id)).map((t) => t.name)
    : lane.kind === 'locations' ? db.places.map((p) => p.name)
    : isEvent ? db.eventTypes
    : [];

  const nameLabel = lane.kind === 'tags' ? (lane.builtIn ? 'Tag' : lane.name) : lane.kind === 'locations' ? 'Location' : isEvent ? 'Event' : '';
  const existingTag = lane.kind === 'tags' ? db.tags.find((t) => t.name.toLowerCase() === name.trim().toLowerCase()) : undefined;
  const otherCat = existingTag && (existingTag.categoryId || 'lane-tags') !== lane.id ? db.lanes.find((l) => l.id === (existingTag.categoryId || 'lane-tags')) : undefined;
  const mode = isEvent ? 'single' : endMode; // life events are always a single day

  const save = () => {
    if (!start) return setError('A date is required — a year is enough (2007, 06/2007 or 06/15/2007).');
    if (mode === 'date' && (!end || end < start)) return setError('The end date must be on or after the start date.');
    const n = name.trim();
    if (!n) return setError(`Choose or type a ${lane.kind === 'tags' ? 'tag' : nameLabel.toLowerCase()}.`);

    const out: TimelineItem = {
      id: item.id || uid(),
      personId: item.personId,
      laneId: lane.kind === 'tags' ? 'lane-tags' : lane.id,
      start,
      end: mode === 'single' ? '' : mode === 'present' ? 'present' : end,
      note: note.trim(),
      text: text.trim() || undefined,
      startPrecision: startPrecision === 'day' ? undefined : startPrecision,
      endPrecision: mode === 'date' && endPrecision !== 'day' ? endPrecision : undefined,
      approx: approx || undefined,
      withId: partner && withId ? withId : undefined,
    };
    const current = getDB();
    if (lane.kind === 'tags') {
      out.tagId = (current.tags.find((t) => t.name.toLowerCase() === n.toLowerCase()) || addTag(n, lane.builtIn ? undefined : lane.id)).id;
    } else if (lane.kind === 'locations') {
      out.placeId = (current.places.find((p) => p.name.toLowerCase() === n.toLowerCase()) || addPlace(n)).id;
    } else if (isEvent) {
      const existing = current.eventTypes.find((t) => t.toLowerCase() === n.toLowerCase());
      if (!existing) setEventTypes([...current.eventTypes, n]);
      out.eventType = existing || n;
    }
    saveTimelineItem(out);
    if (out.withId) applyEventPartner(out);
    // A wedding or divorce: ask whether either of them changed their last name.
    if (out.withId && /^(wedding|marriage|divorce)$/i.test(out.eventType || '') && !item.withId) {
      setNameStep({ ids: [out.personId, out.withId], date: out.start, precision: out.startPrecision, event: out.eventType! });
      return;
    }
    onClose();
  };

  if (nameStep) return <NameChangeDialog {...nameStep} onClose={onClose} />;

  return (
    <Modal
      title={item.id ? 'Edit timeline entry' : 'Add to timeline'}
      onClose={onClose}
      footer={
        <>
          {item.id && (
            <button className="danger" onClick={() => { deleteTimelineItem(item.id); onClose(); }}>Delete</button>
          )}
          <span className="spacer" />
          <button onClick={onClose}>Cancel</button>
          <button className="primary" onClick={save}>Save</button>
        </>
      }
    >
      <div className="form-grid">
        <label className="field">
          <span>Lane</span>
          <select value={laneId} onChange={(e) => { setLaneId(e.target.value); setName(''); }}>
            {lanes.map((l) => <option key={l.id} value={l.id}>{l.kind === 'tags' && !l.builtIn ? `${l.name} (tag category)` : tagsLaneName(db, l)}</option>)}
          </select>
        </label>
        {(
          <label className="field">
            <span>{lane.kind === 'tags' && !lane.builtIn ? `${nameLabel} tag` : nameLabel}</span>
            <input autoFocus={!initialName} value={name} list={listId} placeholder={`Pick or type a ${nameLabel.toLowerCase()}`} title={`Pick from the list or type a new ${nameLabel.toLowerCase()}`}
              onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && save()} />
            <datalist id={listId}>{suggestions.map((s) => <option key={s} value={s} />)}</datalist>
            {otherCat && <span className="muted small">“{existingTag!.name}” is in {tagsLaneName(db, otherCat)}, so it’s drawn there.</span>}
          </label>
        )}
        {/* No prompt for details on a passing; a description can still be kept if one was written. */}
        {!(isEvent && /^passed away$/i.test(name.trim()) && !text) && (
          <label className="field full">
            <span>Description (optional)</span>
            <input value={text} onChange={(e) => setText(e.target.value)}
              placeholder="" onKeyDown={(e) => e.key === 'Enter' && save()} />
          </label>
        )}
        {partner && (
          <div className="field full event-with">
            <span>{partner.ask.replace('they', item.personId === db.selfId ? 'you' : person?.firstName || 'they')} <span className="muted">(optional — links them{partner.mirror ? ' and adds it to their timeline too' : ''})</span></span>
            {withPerson ? (
              <div className="picked">
                <Avatar person={withPerson} size={24} /> {withPerson.id === db.selfId ? 'You' : displayName(withPerson)}
                <button className="icon" onClick={() => setWithId('')} aria-label="Clear">×</button>
              </div>
            ) : (
              <div className="row wrap">
                {likely.map((p) => <button key={p.id} className="small" onClick={() => setWithId(p.id)}><Avatar person={p} size={18} /> {p.firstName || displayName(p)}</button>)}
                <PersonPicker excludeId={item.personId} onPick={(p) => setWithId(p.id)} allowCreate
                  familyName={partner.kin === 'child' ? person?.lastName : ''} placeholder="Find or add someone…" />
              </div>
            )}
          </div>
        )}
        <div className="field full">
          <span>{mode === 'single' ? 'Date' : 'Start'}</span>
          <LooseDateInput value={start} precision={startPrecision} approx={approx} edge="start" ariaLabel="Start date"
            placeholder={aroundYear ? `e.g. ${aroundYear}` : "year or date"} autoFocus={!item.start && !!initialName}
            onCommit={(v) => { setStart(v?.date || ''); setStartPrecision(v?.precision || 'day'); if (v?.approx) setApprox(true); }} />
        </div>
        {!isEvent && (
          <fieldset className="field full">
            <span>Ends</span>
            <div className="radio-row">
              <label><input type="radio" checked={endMode === 'present'} onChange={() => setEndMode('present')} /> Through present</label>
              <label><input type="radio" checked={endMode === 'date'} onChange={() => setEndMode('date')} /> On a date</label>
              <label><input type="radio" checked={endMode === 'single'} onChange={() => setEndMode('single')} /> Single day</label>
            </div>
            {endMode === 'date' && (
              <LooseDateInput value={end} precision={endPrecision} approx={approx} edge="end" ariaLabel="End date"
                onCommit={(v) => { setEnd(v?.date || ''); setEndPrecision(v?.precision || 'day'); if (v?.approx) setApprox(true); }} />
            )}
          </fieldset>
        )}
        <label className="check full">
          <input type="checkbox" checked={approx} onChange={(e) => setApprox(e.target.checked)} />
          Dates are approximate (shown as “~” and faded)
        </label>
        <label className="field full">
          <span>Note</span>
          <textarea rows={3} value={note} onChange={(e) => setNote(e.target.value)} />
        </label>
      </div>
      {error && <p className="error">{error}</p>}
    </Modal>
  );
}
