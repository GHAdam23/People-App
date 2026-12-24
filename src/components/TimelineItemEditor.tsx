import { sortedNames } from '../util';
import { useId, useState } from 'react';
import { addPlaceOfType, addTag, applyEventPartner, deleteTimelineItem, eventPartner, saveTimelineItem, setEventTypes } from '../actions';
import { kinLinks } from '../kinship';
import { guessPlaceType, isStudent, placeKind, rolesFor } from '../places';
import { displayName } from '../util';
import { PersonPicker } from './Relationships';
import { Avatar } from './ui';
import { NameChangeDialog } from './Names';
import { getDB, useDB } from '../store';
import type { DatePrecision, TimelineItem } from '../types';
import { birthOrderProblem, fmtBirthday, fmtFuzzy, formatLooseRange, laneOfItem, lanesFor, parseLooseRange, tagsLaneName, uid, type LooseRange } from '../util';
import { Modal } from './ui';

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
  // One smart box for the dates: a single date, an estimate ("~2004") or a range ("~1996 – May 2007").
  const [whenText, setWhenText] = useState(formatLooseRange(item.start, item.startPrecision, item.end, item.endPrecision, item.approx));
  // A single date in a tag / location lane: still true today? (new entries: yes, as before)
  const [ongoing, setOngoing] = useState(!item.id && !item.end);
  const when = parseLooseRange(whenText);
  const [note, setNote] = useState(item.note);
  const [error, setError] = useState('');
  const [withId, setWithId] = useState(item.withId || '');
  const [role, setRole] = useState(item.role || '');
  const [cohort, setCohort] = useState(item.cohort || '');
  const [nameStep, setNameStep] = useState<{ ids: [string, string]; date: string; precision?: DatePrecision; event: string } | null>(null);
  const partner = isEvent ? eventPartner(name.trim()) : undefined;
  const person = db.people.find((p) => p.id === item.personId);
  const withPerson = db.people.find((p) => p.id === withId);
  // Quick picks: the people this event is most likely about (spouses for a wedding, children for a birth).
  const likely = partner ? kinLinks(db, item.personId)
    .filter((l) => (partner.kin === 'child' ? l.kin === 'child' : ['spouse', 'partner', 'exspouse'].includes(l.kin)))
    .map((l) => db.people.find((p) => p.id === l.otherId)!).filter(Boolean) : [];

  const suggestions = sortedNames(
    lane.kind === 'tags' ? db.tags.filter((t) => (lane.builtIn ? !t.categoryId : t.categoryId === lane.id)).map((t) => t.name)
    : lane.kind === 'locations' ? db.places.map((p) => p.name)
    : isEvent ? db.eventTypes
    : []);

  const placeNow = lane.kind === 'locations' ? db.places.find((p) => p.name.toLowerCase() === name.trim().toLowerCase()) : undefined;
  const placeKindNow = placeKind(placeNow?.type || guessPlaceType(name, db.placeTypes || []));
  const roleOptions = lane.kind === 'locations' ? rolesFor(db, placeNow?.id, placeKindNow) : [];
  const nameLabel = lane.kind === 'tags' ? (lane.builtIn ? 'Tag' : lane.name) : lane.kind === 'locations' ? 'Place' : isEvent ? 'Event' : '';
  const existingTag = lane.kind === 'tags' ? db.tags.find((t) => t.name.toLowerCase() === name.trim().toLowerCase()) : undefined;
  const otherCat = existingTag && (existingTag.categoryId || 'lane-tags') !== lane.id ? db.lanes.find((l) => l.id === (existingTag.categoryId || 'lane-tags')) : undefined;
  const endOf = (w: LooseRange): LooseRange['end'] => (w.end ? w.end : !isEvent && ongoing ? 'present' : null);
  const whenPreview = !whenText.trim() ? '' : !when ? 'Can’t read that yet — try 2007, ~5/2004, 6/15/2007 or 1996 – 2007'
    : (() => {
      const e = endOf(when);
      const a = fmtFuzzy(when.start.date, when.start.precision, when.start.approx);
      const kind = when.end ? 'Range' : when.start.approx ? 'Estimated date' : 'Date';
      if (isEvent && when.end) return 'Life events are a single day — type one date';
      if (!e) return `${kind}: ${a}`;
      if (e === 'present') return `${when.end ? 'Range' : kind}: ${a} → present`;
      return `${kind}: ${a} → ${fmtFuzzy(e.date, e.precision, e.approx)}`;
    })();

  // "Passed away" can be saved with no date: they're remembered, just not when.
  const undatedPassing = isEvent && /^passed away$/i.test(name.trim()) && !whenText.trim();
  const save = () => {
    if (undatedPassing) {
      saveTimelineItem({ id: item.id || uid(), personId: item.personId, laneId: lane.id, start: '', end: '', eventType: 'Passed away', note: note.trim(), text: text.trim() || undefined });
      return onClose();
    }
    if (!whenText.trim()) return setError('A date is required — a year is enough (2007, ~2007, 06/2007 or 06/15/2007).');
    if (!when) return setError('That date couldn’t be read. Try 2007, ~5/2004, 6/15/2007, or a range like 1996 – May 2007.');
    if (isEvent && when.end) return setError('Life events are a single day. Type one date (e.g. 6/15/2007).');
    const e = endOf(when);
    const start = when.start.date;
    const startPrecision = when.start.precision;
    const approx = when.start.approx || (!!e && e !== 'present' && e.approx);
    const n = name.trim();
    if (!n) return setError(`Choose or type a ${lane.kind === 'tags' ? 'tag' : nameLabel.toLowerCase()}.`);
    if (isEvent && /^passed away$/i.test(n)) {
      // Not before they were born.
      const who = getDB().people.find((p) => p.id === item.personId);
      if (who?.birthday && birthOrderProblem({ date: who.birthday, precision: who.birthdayPrecision }, { date: start, precision: startPrecision }))
        return setError(`The date of passing can’t be before ${who.firstName || 'their'}’s birthday (${fmtBirthday(who)}).`);
    }

    const out: TimelineItem = {
      id: item.id || uid(),
      personId: item.personId,
      laneId: lane.kind === 'tags' ? 'lane-tags' : lane.id,
      start,
      end: !e ? '' : e === 'present' ? 'present' : e.date,
      note: note.trim(),
      text: text.trim() || undefined,
      startPrecision: startPrecision === 'day' ? undefined : startPrecision,
      endPrecision: e && e !== 'present' && e.precision !== 'day' ? e.precision : undefined,
      approx: approx || undefined,
      withId: partner && withId ? withId : undefined,
      ...(lane.kind === 'locations' ? { role: role.trim() || undefined, cohort: placeKindNow === 'school' && /^\d{4}$/.test(cohort.trim()) ? cohort.trim() : undefined } : {}),
    };
    const current = getDB();
    if (lane.kind === 'tags') {
      out.tagId = (current.tags.find((t) => t.name.toLowerCase() === n.toLowerCase()) || addTag(n, lane.builtIn ? undefined : lane.id)).id;
    } else if (lane.kind === 'locations') {
      out.placeId = (current.places.find((p) => p.name.toLowerCase() === n.toLowerCase()) || addPlaceOfType(n, guessPlaceType(n, current.placeTypes || []) || undefined)).id;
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
        {lane.kind === 'locations' && (
          <div className="field full stint-fields">
            <span>Role there{placeKindNow === 'area' || placeKindNow === 'neighborhood' ? ' (optional)' : ''} {placeNow && <a className="small" href={`#/place/${placeNow.id}`} onClick={onClose}>· open {placeNow.name} →</a>}</span>
            <div className="row wrap">
              <input value={role} list={`${listId}-roles`} placeholder={`e.g. ${roleOptions.slice(0, 2).join(', ')}`} onChange={(e) => setRole(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && save()} />
              <datalist id={`${listId}-roles`}>{roleOptions.map((r) => <option key={r} value={r} />)}</datalist>
              {placeKindNow === 'school' && (isStudent(role) || cohort) && (
                <input className="cohort-input" value={cohort} placeholder="Class of" inputMode="numeric" aria-label="Class of"
                  title="The class they belonged to (graduating year): classmates share it, even if one left early"
                  onChange={(e) => setCohort(e.target.value.replace(/[^\d]/g, '').slice(0, 4))} onKeyDown={(e) => e.key === 'Enter' && save()} />
              )}
            </div>
          </div>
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
          <span>When</span>
          <input className="when-input" value={whenText} autoFocus={!item.start && !!initialName}
            placeholder={aroundYear ? `e.g. ${aroundYear}, ~${aroundYear}, or ${aroundYear} – ${Number(aroundYear) + 3}` : 'e.g. 6/15/2007, ~2004, or May 2021 – 9/1/2025'}
            aria-invalid={!!whenText.trim() && !when}
            onChange={(e) => { setWhenText(e.target.value); setError(''); }} onKeyDown={(e) => e.key === 'Enter' && save()} />
          <span className={`when-preview small ${whenText.trim() && !when ? 'bad' : ''}`}>{undatedPassing ? 'No date — saved as “passed away, date unknown”' : whenPreview}</span>
          {when && !when.end && !isEvent && (
            <label className="check small"><input type="checkbox" checked={ongoing} onChange={(e) => setOngoing(e.target.checked)} /> …and still true today</label>
          )}
          <span className="muted small">One date (<b>1/1/2002</b>), an estimate (<b>~5/2004</b>, <b>~1996</b>) or a range (<b>~1996 – May 2007</b>, <b>2019 – now</b>).</span>
        </div>
        <label className="field full">
          <span>Note</span>
          <textarea rows={3} value={note} onChange={(e) => setNote(e.target.value)} />
        </label>
      </div>
      {error && <p className="error">{error}</p>}
    </Modal>
  );
}
