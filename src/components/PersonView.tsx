import { useEffect, useId, useRef, useState } from 'react';
import {
  addPersonTag, deletePerson, patchTimelineItems, removePersonTag, saveTimelineItem, toggleList, updatePerson,
} from '../actions';
import { FLAGGED_LIST_ID } from '../defaults';
import { useDB } from '../store';
import type { Attachment, DatePrecision, LabeledValue, Person, TimelineItem } from '../types';
import {
  ageOn, daysUntilAnniversary, displayName, fileToDataUrl, findDuplicates, fmtBytes, fmtDate, fmtStamp, fullName,
  imageToThumb, nowStamp, todayISO, uid,
} from '../util';
import { linksFor, Relationships } from './Relationships';
import { CakeIcon, fmtRange, onTimeline, Timeline } from './Timeline';
import { TimelineItemEditor } from './TimelineItemEditor';
import { Avatar, FuzzyDateInput, LabeledList, Section, TextField } from './ui';

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const TITLES = ['Mr.', 'Mrs.', 'Ms.', 'Miss', 'Mx.', 'Dr.', 'Prof.', 'Professor', 'Rev.', 'Pastor', 'Fr.', 'Sr.', 'Hon.', 'Judge', 'Coach', 'Capt.', 'Sgt.'];
const SUFFIXES = ['Jr.', 'Sr.', 'II', 'III', 'IV', 'PhD', 'MD', 'DDS', 'Esq.', 'RN'];

function BirthdayField({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const noYear = value.startsWith('--');
  const [m, d] = noYear ? value.slice(2).split('-').map(Number) : [0, 0];
  const age = ageOn(value);
  return (
    <div className="field">
      <span>Birthday</span>
      <div className="row">
        {noYear ? (
          <>
            <select value={m || ''} onChange={(e) => onChange(`--${e.target.value.padStart(2, '0')}-${String(d || 1).padStart(2, '0')}`)}>
              <option value="">Month</option>
              {MONTHS.map((n, i) => <option key={n} value={i + 1}>{n}</option>)}
            </select>
            <input type="number" min={1} max={31} value={d || ''} placeholder="Day" style={{ width: 70 }}
              onChange={(e) => onChange(`--${String(m || 1).padStart(2, '0')}-${e.target.value.padStart(2, '0')}`)} />
          </>
        ) : (
          <input type="date" value={value} onChange={(e) => onChange(e.target.value)} />
        )}
        {age !== null && <span className="age-chip">age {age}</span>}
      </div>
      <label className="check small">
        <input type="checkbox" checked={noYear} onChange={(e) => {
          if (e.target.checked) onChange(value ? `--${value.slice(5)}` : '--01-01');
          else onChange('');
        }} /> Year unknown
      </label>
    </div>
  );
}

/** Read-only list of label / value pairs. */
function Pairs({ items, href }: { items: LabeledValue[]; href?: (v: string) => string }) {
  return (
    <dl className="pairs">
      {items.filter((x) => x.value.trim()).map((x) => (
        <div key={x.id}>
          <dt>{x.label}</dt>
          <dd>{href ? <a href={href(x.value)}>{x.value}</a> : x.value}</dd>
        </div>
      ))}
    </dl>
  );
}

const hasValues = (xs: LabeledValue[]) => xs.some((x) => x.value.trim());

/** Inline form: give a tag dates so it appears on the timeline. */
function TagPeriodForm({ personId, tagId, onDone }: { personId: string; tagId: string; onDone: () => void }) {
  const [start, setStart] = useState('');
  const [sp, setSp] = useState<DatePrecision>('year');
  const [endMode, setEndMode] = useState<'present' | 'date'>('present');
  const [end, setEnd] = useState('');
  const [ep, setEp] = useState<DatePrecision>('year');
  const [approx, setApprox] = useState(false);
  const [error, setError] = useState('');
  const save = () => {
    if (!start) return setError('When did it start? A year is enough.');
    if (endMode === 'date' && (!end || end < start)) return setError('The end must be after the start.');
    saveTimelineItem({
      id: uid(), personId, laneId: 'lane-tags', tagId, note: '', start,
      end: endMode === 'present' ? 'present' : end,
      startPrecision: sp === 'day' ? undefined : sp,
      endPrecision: endMode === 'date' && ep !== 'day' ? ep : undefined,
      approx: approx || undefined,
    });
    onDone();
  };
  return (
    <div className="tag-period">
      <div className="row wrap">
        <span className="small">From</span>
        <FuzzyDateInput value={start} precision={sp} edge="start" onChange={(v, p) => { setStart(v); setSp(p); }} />
      </div>
      <div className="row wrap">
        <span className="small">Until</span>
        <select value={endMode} onChange={(e) => setEndMode(e.target.value as 'present' | 'date')}>
          <option value="present">Present</option>
          <option value="date">A date…</option>
        </select>
        {endMode === 'date' && <FuzzyDateInput value={end} precision={ep} edge="end" onChange={(v, p) => { setEnd(v); setEp(p); }} />}
      </div>
      <label className="check small"><input type="checkbox" checked={approx} onChange={(e) => setApprox(e.target.checked)} /> Approximate</label>
      {error && <p className="error small">{error}</p>}
      <div className="row">
        <button onClick={onDone}>Cancel</button>
        <button className="primary" onClick={save}>Show on timeline</button>
      </div>
    </div>
  );
}

function TagsSection({ person }: { person: Person }) {
  const db = useDB();
  const listId = useId();
  const [text, setText] = useState('');
  const [formFor, setFormFor] = useState('');
  const [editing, setEditing] = useState<TimelineItem | null>(null);
  const items = db.timeline.filter((t) => t.personId === person.id && t.tagId);
  const tagIds = [...new Set(items.map((t) => t.tagId!))];
  const tags = tagIds
    .map((id) => ({ tag: db.tags.find((t) => t.id === id), periods: items.filter((t) => t.tagId === id && t.start) }))
    .filter((x) => x.tag)
    .sort((a, b) => a.tag!.name.localeCompare(b.tag!.name));

  const add = () => { addPersonTag(person.id, text); setText(''); };

  return (
    <div className="tags-section">
      {tags.length === 0 && <p className="muted">No tags yet.</p>}
      <ul className="person-tags">
        {tags.map(({ tag, periods }) => {
          const shown = periods.some(onTimeline);
          return (
            <li key={tag!.id}>
              <div className="row">
                <span className="chip" style={{ background: tag!.color }}>{tag!.name}</span>
                <span className="spacer" />
                <label className="check small" title="Draw this tag as a row in the timeline’s Tags lane">
                  <input type="checkbox" checked={shown || formFor === tag!.id} onChange={(e) => {
                    if (e.target.checked) {
                      if (periods.length) patchTimelineItems(periods.map((p) => p.id), { hidden: false });
                      else setFormFor(tag!.id);
                    } else {
                      setFormFor('');
                      patchTimelineItems(periods.map((p) => p.id), { hidden: true });
                    }
                  }} /> Show on timeline
                </label>
                <button className="icon" title={`Remove ${tag!.name} from ${person.firstName || 'this person'}`}
                  onClick={() => confirm(`Remove the tag “${tag!.name}” (and its dates) from ${displayName(person)}?`) && removePersonTag(person.id, tag!.id)}>×</button>
              </div>
              {shown && (
                <div className="periods small">
                  {periods.map((p) => (
                    <button key={p.id} className="link" onClick={() => setEditing(p)}>{fmtRange(p)}</button>
                  ))}
                  <button className="link" onClick={() => setFormFor(tag!.id)}>+ another period</button>
                </div>
              )}
              {formFor === tag!.id && <TagPeriodForm personId={person.id} tagId={tag!.id} onDone={() => setFormFor('')} />}
            </li>
          );
        })}
      </ul>
      <div className="row">
        <input value={text} list={listId} placeholder="Add a tag…" onChange={(e) => setText(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && add()} />
        <datalist id={listId}>{db.tags.filter((t) => !tagIds.includes(t.id)).map((t) => <option key={t.id} value={t.name} />)}</datalist>
        <button onClick={add} disabled={!text.trim()}>Add</button>
      </div>
      {editing && <TimelineItemEditor item={editing} onClose={() => setEditing(null)} />}
    </div>
  );
}

export function PersonView({ person, onOpen, onClosed, startEditing = false }: {
  person: Person;
  onOpen: (id: string) => void;
  onClosed: () => void;
  startEditing?: boolean;
}) {
  const db = useDB();
  const photoInput = useRef<HTMLInputElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const [editing, setEditing] = useState(startEditing);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const set = (patch: Partial<Person>, key = Object.keys(patch).join(',')) => updatePerson(person.id, patch, key);

  useEffect(() => setEditing(startEditing), [startEditing]);
  // E toggles edit mode.
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement;
      if (el.matches('input, textarea, select, [contenteditable]') || e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key === 'e') { e.preventDefault(); setEditing((x) => !x); }
    };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, []);

  const isSelf = person.id === db.selfId;
  const isPet = person.kind === 'pet';
  const flagged = person.listIds.includes(FLAGGED_LIST_ID);
  const age = ageOn(person.birthday);
  const bdayIn = daysUntilAnniversary(person.birthday);
  const toSelf = !isSelf && db.selfId ? linksFor(db, db.selfId).filter((l) => l.other.id === person.id).map((l) => l.label) : [];
  const dupes = editing && !isPet ? findDuplicates(db.people, person.firstName, person.lastName, person.id).filter((d) => d.strong) : [];

  const lastContacted = db.timeline
    .filter((t) => t.personId === person.id && t.eventType === 'Last contacted')
    .sort((a, b) => b.start.localeCompare(a.start))[0];

  const markContacted = () => {
    saveTimelineItem(
      lastContacted
        ? { ...lastContacted, start: todayISO() }
        : { id: uid(), personId: person.id, laneId: 'lane-events', start: todayISO(), end: '', eventType: 'Last contacted', note: '' },
    );
  };

  const addFiles = async (files: FileList | null) => {
    if (!files?.length) return;
    const added: Attachment[] = [];
    for (const f of Array.from(files)) {
      if (f.size > 15 * 1024 * 1024 && !confirm(`${f.name} is ${fmtBytes(f.size)}. Large files make the data file slow to sync. Attach anyway?`)) continue;
      added.push({ id: uid(), name: f.name, type: f.type, size: f.size, dataUrl: await fileToDataUrl(f), addedAt: nowStamp() });
    }
    set({ attachments: [...person.attachments, ...added] }, '');
  };

  const anniversaries = db.timeline
    .filter((t) => t.personId === person.id && t.laneId === 'lane-events' && ['Wedding', 'Engagement'].includes(t.eventType || '') && t.start)
    .map((t) => ({ t, days: daysUntilAnniversary(t.start)!, years: Number(todayISO().slice(0, 4)) - Number(t.start.slice(0, 4)) }))
    .filter((a) => a.days <= 30);

  const contactEmpty = !hasValues(person.phones) && !hasValues(person.emails) && !hasValues(person.addresses);
  const empties = [
    contactEmpty && 'phone, email, address',
    !hasValues(person.favorites) && 'favorites',
    !hasValues(person.customFields) && 'custom fields',
    !person.notes.trim() && 'notes',
  ].filter(Boolean);

  return (
    <div className={`person-view ${editing ? 'editing' : ''}`}>
      <header className="person-header">
        <button className="photo-btn" onClick={() => photoInput.current?.click()} title="Change photo">
          <Avatar person={person} size={96} />
          <span className="photo-hint">{person.photo ? 'Change' : 'Add photo'}</span>
        </button>
        <input ref={photoInput} type="file" accept="image/*" hidden onChange={async (e) => {
          const f = e.target.files?.[0];
          if (f) set({ photo: await imageToThumb(f) }, '');
          e.target.value = '';
        }} />
        <div className="person-title">
          {editing ? (
            <div className="name-edit">
              <datalist id="titles">{TITLES.map((t) => <option key={t} value={t} />)}</datalist>
              <datalist id="suffixes">{SUFFIXES.map((t) => <option key={t} value={t} />)}</datalist>
              {isPet ? (
                <div className="form-grid">
                  <TextField label="Name" value={person.firstName} onChange={(v) => set({ firstName: v })} autoFocus />
                  <TextField label="Kind of animal" value={person.species} onChange={(v) => set({ species: v })} placeholder="Dog, cat, horse…" />
                  <TextField label="Nickname" value={person.nickname} onChange={(v) => set({ nickname: v })} />
                </div>
              ) : (
                <div className="form-grid names">
                  <TextField label="Title" value={person.title} onChange={(v) => set({ title: v })} list="titles" placeholder="Mr., Dr.…" className="narrow" />
                  <TextField label="First" value={person.firstName} onChange={(v) => set({ firstName: v })} autoFocus />
                  <TextField label="Middle" value={person.middleName} onChange={(v) => set({ middleName: v })} />
                  <TextField label="Last" value={person.lastName} onChange={(v) => set({ lastName: v })} />
                  <TextField label="Suffix" value={person.suffix} onChange={(v) => set({ suffix: v })} list="suffixes" placeholder="Jr.…" className="narrow" />
                  <TextField label="Nickname" value={person.nickname} onChange={(v) => set({ nickname: v })} />
                  <TextField label="Maiden / former name" value={person.formerName} onChange={(v) => set({ formerName: v })} />
                </div>
              )}
              {dupes.length > 0 && (
                <p className="dupes small">
                  <strong>Possible duplicate:</strong>{' '}
                  {dupes.map((d) => <a key={d.person.id} href={`#/person/${d.person.id}`}>{displayName(d.person)} ({d.reason.toLowerCase()})</a>)}
                </p>
              )}
            </div>
          ) : (
            <>
              <h1>{fullName(person)}</h1>
              <div className="muted subtitle">
                {[
                  isPet && `🐾 ${person.species || 'Pet'}`,
                  person.nickname && `“${person.nickname}”`,
                  person.formerName && `formerly ${person.formerName}`,
                ].filter(Boolean).join(' · ')}
              </div>
            </>
          )}
          <div className="badges">
            {isSelf && <span className="badge you">This is you</span>}
            {toSelf.map((l) => <span key={l} className="badge">Your {l}</span>)}
            {!person.met && <span className="badge warn">Not met yet</span>}
            {bdayIn !== null && bdayIn <= 30 && (
              <span className="badge"><CakeIcon size={14} /> {bdayIn === 0 ? 'Birthday today!' : `Birthday in ${bdayIn} day${bdayIn === 1 ? '' : 's'}`}</span>
            )}
            {anniversaries.map((a) => (
              <span key={a.t.id} className="badge">💍 {a.t.eventType} anniversary ({a.years}) {a.days === 0 ? 'today' : `in ${a.days} days`}</span>
            ))}
            {!isSelf && <span className="muted small">{lastContacted ? `Last contacted ${fmtDate(lastContacted.start)}` : 'No contact logged'}</span>}
          </div>
          <div className="row wrap">
            <button className={editing ? 'primary' : ''} onClick={() => setEditing(!editing)} title="Edit (E)">
              {editing ? '✓ Done' : '✎ Edit'}
            </button>
            <button className={flagged ? 'flag on' : 'flag'} onClick={() => toggleList(person.id)}>
              {flagged ? '⚑ Flagged' : '⚐ Flag'}
            </button>
            {!isSelf && <button onClick={markContacted}>✓ Contacted today</button>}
            <a className="button" href={`#/families/${person.id}`}>Family</a>
            {editing && person.photo && <button onClick={() => set({ photo: '' }, '')}>Remove photo</button>}
            <span className="spacer" />
            {isSelf ? null : confirmDelete ? (
              <>
                <span className="small">Delete {person.firstName || 'this entry'} and their timeline?</span>
                <button className="danger" onClick={() => { deletePerson(person.id); onClosed(); }}>Delete</button>
                <button onClick={() => setConfirmDelete(false)}>Keep</button>
              </>
            ) : (
              <button className="ghost" onClick={() => setConfirmDelete(true)}>Delete…</button>
            )}
          </div>
        </div>
      </header>

      <Section title="Timeline" id="timeline">
        <Timeline person={person} />
      </Section>

      <div className="person-grid">
        <Section title="Details">
          {editing ? (
            <div className="form-grid">
              <BirthdayField value={person.birthday} onChange={(v) => set({ birthday: v })} />
              <TextField label="Place met" value={person.placeMet} onChange={(v) => set({ placeMet: v })} placeholder="e.g. Hermantown pickleball courts" />
              {!isSelf && (
                <label className="check full">
                  <input type="checkbox" checked={person.met} onChange={(e) => set({ met: e.target.checked }, '')} />
                  I’ve met {isPet ? 'them' : 'this person'} in person
                </label>
              )}
            </div>
          ) : (
            <dl className="pairs">
              <div>
                <dt>Birthday</dt>
                <dd>{person.birthday ? <>{fmtDate(person.birthday)}{age !== null && <span className="age-chip">age {age}</span>}</> : <span className="muted">—</span>}</dd>
              </div>
              {!isSelf && <div><dt>Place met</dt><dd>{person.placeMet || <span className="muted">—</span>}</dd></div>}
              {!isSelf && (
                <div>
                  <dt>Met</dt>
                  <dd>
                    <label className="check">
                      <input type="checkbox" checked={person.met} onChange={(e) => set({ met: e.target.checked }, '')} />
                      {person.met ? 'Yes' : 'Not yet'}
                    </label>
                  </dd>
                </div>
              )}
            </dl>
          )}
        </Section>

        {(editing || !contactEmpty) && (
          <Section title="Contact">
            {editing ? (
              <>
                <h4>Phone</h4>
                <LabeledList items={person.phones} onChange={(phones) => set({ phones }, 'phones')} valueType="tel"
                  labelSuggestions={['Mobile', 'Home', 'Work', 'Other']} valuePlaceholder="Phone number" addText="Add phone" />
                <h4>Email</h4>
                <LabeledList items={person.emails} onChange={(emails) => set({ emails }, 'emails')} valueType="email"
                  labelSuggestions={['Personal', 'Work', 'Other']} valuePlaceholder="name@example.com" addText="Add email" />
                <h4>Address</h4>
                <LabeledList items={person.addresses} onChange={(addresses) => set({ addresses }, 'addresses')} multiline
                  labelSuggestions={['Home', 'Work', 'Cabin', 'Other']} valuePlaceholder="Street, city, state" addText="Add address" />
              </>
            ) : (
              <>
                <Pairs items={person.phones} href={(v) => `tel:${v.replace(/[^\d+]/g, '')}`} />
                <Pairs items={person.emails} href={(v) => `mailto:${v}`} />
                <Pairs items={person.addresses} href={(v) => `https://maps.google.com/?q=${encodeURIComponent(v)}`} />
              </>
            )}
          </Section>
        )}

        <Section title="Tags">
          <TagsSection person={person} />
        </Section>

        <Section title="Linked people & pets" actions={<a className="small" href={`#/families/${person.id}`}>Family view →</a>}>
          <Relationships person={person} onOpen={onOpen} />
        </Section>

        {(editing || hasValues(person.favorites)) && (
          <Section title="Favorites">
            {editing ? (
              <LabeledList items={person.favorites} onChange={(favorites) => set({ favorites }, 'favorites')}
                labelSuggestions={isPet ? ['Treat', 'Toy', 'Food'] : ['Food', 'Color', 'Drink', 'Restaurant', 'Music', 'Movie', 'Book', 'Sports team', 'Hobby', 'Flower', 'Candy']}
                valuePlaceholder="e.g. Walleye" addText="Add favorite" />
            ) : <Pairs items={person.favorites} />}
          </Section>
        )}

        {(editing || hasValues(person.customFields)) && (
          <Section title="More details">
            {editing ? (
              <LabeledList items={person.customFields} onChange={(customFields) => set({ customFields }, 'customFields')}
                labelSuggestions={isPet ? ['Breed', 'Color', 'Vet', 'Microchip'] : ['Employer', 'Job title', 'Kids’ names', 'Allergies', 'Church', 'Website', 'Instagram']}
                valuePlaceholder="Value" addText="Add field" />
            ) : <Pairs items={person.customFields} />}
          </Section>
        )}

        <Section title="Files" actions={<button className="link" onClick={() => fileInput.current?.click()}>+ Attach</button>}>
          <input ref={fileInput} type="file" multiple hidden onChange={(e) => { addFiles(e.target.files); e.target.value = ''; }} />
          {person.attachments.length === 0 && <p className="muted">No files attached.</p>}
          <ul className="files">
            {person.attachments.map((a) => (
              <li key={a.id}>
                {a.type.startsWith('image/') ? <img src={a.dataUrl} alt="" /> : <span className="file-icon">📄</span>}
                <a href={a.dataUrl} download={a.name}>{a.name}</a>
                <span className="muted small">{fmtBytes(a.size)}</span>
                <button className="icon" title="Remove" onClick={() => set({ attachments: person.attachments.filter((x) => x.id !== a.id) }, '')}>×</button>
              </li>
            ))}
          </ul>
        </Section>

        <Section title="Lists">
          <div className="row wrap">
            {db.lists.map((l) => (
              <label key={l.id} className="check">
                <input type="checkbox" checked={person.listIds.includes(l.id)} onChange={() => toggleList(person.id, l.id)} /> {l.name}
              </label>
            ))}
          </div>
        </Section>

        {(editing || person.notes.trim()) && (
          <Section title="Notes">
            {editing
              ? <TextField multiline value={person.notes} onChange={(v) => set({ notes: v })} placeholder="Anything else worth remembering…" />
              : <p className="notes">{person.notes}</p>}
          </Section>
        )}
      </div>

      {!editing && empties.length > 0 && (
        <p className="muted small">
          No {empties.join(', ')} yet — <button className="link" onClick={() => setEditing(true)}>✎ Edit</button> to add them.
        </p>
      )}
      <p className="meta muted small">
        Added {fmtStamp(person.createdAt)} · Last edited {fmtStamp(person.updatedAt)}
      </p>
    </div>
  );
}
