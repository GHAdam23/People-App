import { birthOrderProblem, byName, fmtBirthday, formatPhone, yearlyBirthday } from '../util';
import { CIRCLE_ICON, CIRCLE_LANES, connectionsText, hasClassOf, isAreaPlace, isStudent, KIND_OF_LANE, laneOfPlace, laneOfStint, defaultRole, placeKind, roleHeld, yourConnections } from '../places';
import { CohortInput, RoleInput, RoleList } from './PlaceView';
import { useEffect, useId, useRef, useState } from 'react';
import {
  addPersonPlace, addPersonTag, patchStint, addPlaceOfType, addTagCategory, deletePerson, removePersonPlace, setLaneHidden, restoreTimelineItems, deleteTimelineItem, removePersonTag, saveTimelineItem, toggleList, updatePerson,
  setGender, roleForLane,
} from '../actions';
import { FLAGGED_LIST_ID } from '../defaults';
import { getDB, undo, useDB } from '../store';
import type { Attachment, LabeledValue, Person, TimelineItem } from '../types';
import {
  ageText, daysUntilAnniversary, passedAway, lifeAge, lifeDates, previousNamesLine, displayName, fileToDataUrl, findDuplicates, fmtBytes, fmtDate, fmtStamp, fullName,
  dayNum, fromDayNum, birthPosition, dueText, dueToReachOut, KEEP_IN_TOUCH, siblingGroup,
  imageToThumb, imageFromUrl, looksLikeImageLink, nowStamp, tagCategories, parseLooseDate, cityStateOf, parseLooseRange, todayISO, uid, type LooseDate,
} from '../util';
import { yourFamily } from './FamilyView';
import { WebLinks } from './WebLinks';
import { trashToast } from './Trash';
import { ChangeNameDialog, PreviousNamesEditor } from './Names';
import { MergeDialog } from './MergeDialog';
import { AddressInput } from './AddressInput';
import { TimelineItemEditor } from './TimelineItemEditor';
import { linksFor, Relationships } from './Relationships';
import { CakeIcon, CIRCLE_COLORS, Timeline } from './Timeline';
import { BellIcon, FamilyIcon, RingIcon, MailIcon, MeetIcon, PhoneIcon, PinIcon } from './icons';
import { Avatar, LabeledList, LooseDateInput, Modal, Section, showToast, TextField } from './ui';

const TITLES = ['Mr.', 'Mrs.', 'Ms.', 'Miss', 'Mx.', 'Dr.', 'Prof.', 'Professor', 'Rev.', 'Pastor', 'Fr.', 'Sr.', 'Hon.', 'Judge', 'Coach', 'Capt.', 'Sgt.'];
const SUFFIXES = ['Jr.', 'Sr.', 'II', 'III', 'IV', 'PhD', 'MD', 'DDS', 'Esq.', 'RN'];

/** One box for whatever is known: 6/15/1980, 6/15 or June 15 (no year), 6/1980, 1980, ~1980. */
function BirthdayField({ person, onChange, ageLabel, error }: { person: Person; onChange: (patch: Partial<Person>) => void; ageLabel: string; error?: string }) {
  return (
    <div className="field">
      <span>Birthday</span>
      <div className="row">
        <LooseDateInput value={person.birthday} precision={person.birthdayPrecision} approx={person.birthdayApprox} edge="start" yearOptional
          placeholder="6/15/1980, 6/15 or 1980" ariaLabel="Birthday"
          onCommit={(v) => onChange(v
            ? { birthday: v.date, birthdayPrecision: v.precision === 'day' ? undefined : v.precision, birthdayApprox: v.approx || undefined }
            : { birthday: '', birthdayPrecision: undefined, birthdayApprox: undefined })} />
        {ageLabel && <span className="age-chip">{ageLabel}</span>}
      </div>
      {error && <p className="small tag-warning">{error}</p>}
    </div>
  );
}

/** Met / Not met yet as two clear options, so it's obvious it can be changed and what it means. */
function MetToggle({ met, onChange }: { met: boolean; onChange: (met: boolean) => void }) {
  return (
    <div className="seg met-toggle" role="radiogroup" aria-label="Have you met in person?" title="Have you met in person? Click to change.">
      <button role="radio" aria-checked={met} className={met ? 'on' : ''} onClick={() => onChange(true)}>{met && '✓ '}Have met</button>
      <button role="radio" aria-checked={!met} className={!met ? 'on' : ''} onClick={() => onChange(false)}>{!met && '✓ '}Have not met</button>
    </div>
  );
}

const LOC = '__location';
const NEW_CAT = '__new';

const filled = (xs: LabeledValue[]) => xs.filter((x) => x.value.trim());

/** One period of a tag: "from ___ to ___" (blank "to" = still true today). */
/** What a row in the Tags list stands for: a tag, or a location (drawn in the Location lane). */
type TagRef = { kind: 'tag' | 'place'; id: string };

function TagPeriodRow({ personId, tagRef, item, undated, newId, role, onRemove, onDone, autoFocus }: {
  personId: string;
  tagRef: TagRef;
  item?: TimelineItem; // undefined = a new, not yet saved period
  undated?: TimelineItem; // the entry without dates that dates typed here go on
  newId?: string; // the id a new period is saved with
  role?: string; // the role a new period starts with
  onRemove?: () => void; // take an undated entry off (when there are others)
  onDone?: () => void;
  autoFocus?: boolean;
}) {
  const [draftStart, setDraftStart] = useState<LooseDate | null>(null);
  const [draftEnd, setDraftEnd] = useState<LooseDate | null>(null);
  const [focused, setFocused] = useState(false);
  const base = item || undated;
  const start = item?.start || draftStart?.date || '';

  const save = (s: LooseDate | null, e: LooseDate | null | 'keep') => {
    const startD = s ?? (item?.start ? { date: item.start, precision: item.startPrecision || 'day', approx: !!item.approx } : null);
    if (!startD) return;
    const endVal = e === 'keep'
      ? { end: item?.end ?? 'present', endPrecision: item?.endPrecision }
      : e ? { end: e.date, endPrecision: e.precision === 'day' ? undefined : e.precision } : { end: 'present' as const, endPrecision: undefined };
    const target = tagRef.kind === 'place' ? { laneId: 'lane-locations', placeId: tagRef.id } : { laneId: 'lane-tags', tagId: tagRef.id };
    // A dated location goes on the Location lane, so bring the lane back if it was removed from this contact.
    const shownIn = tagRef.kind === 'place' ? laneOfStint(getDB().places.find((p) => p.id === tagRef.id), base ? base.role : role) : '';
    if (shownIn && getDB().lanes.find((l) => l.id === shownIn)?.hiddenFor?.includes(personId)) setLaneHidden(shownIn, personId, false);
    saveTimelineItem({
      id: base?.id || newId || uid(), personId, ...target, note: base?.note || '', text: base?.text, role: base ? base.role : role, cohort: base?.cohort,
      start: startD.date, startPrecision: startD.precision === 'day' ? undefined : startD.precision,
      ...endVal,
      approx: startD.approx || (e && e !== 'keep' && e.approx) || undefined,
    });
    if (!item) { setDraftStart(null); setDraftEnd(null); onDone?.(); }
  };

  // Clearing the only period keeps the tag (undated); clearing an extra period removes it.
  const dropDates = (it: TimelineItem) => {
    const same = getDB().timeline.filter((t) => t.personId === personId && (tagRef.kind === 'place' ? t.placeId === tagRef.id && (t.role || '').toLowerCase() === (it.role || '').toLowerCase() : t.tagId === tagRef.id));
    if (same.length > 1) deleteTimelineItem(it.id);
    else saveTimelineItem({ ...it, start: '', end: '', startPrecision: undefined, endPrecision: undefined, approx: undefined });
  };

  return (
    <div className="tag-period-wrap" onFocus={() => setFocused(true)}
      onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setFocused(false); }}>
    <div className="tag-period-row">
      <span className="muted small">From</span>
      <LooseDateInput value={start} precision={item?.startPrecision || draftStart?.precision} approx={item?.approx}
        edge="start" placeholder="year or date" autoFocus={autoFocus} ariaLabel="From"
        onCommit={(v) => {
          if (!v) { if (item) dropDates(item); return; }
          if (item) save(v, 'keep');
          else { setDraftStart(v); save(v, draftEnd); }
        }} />
      <span className="muted small">through</span>
      <LooseDateInput value={item ? (item.end !== 'present' ? item.end : '') : draftEnd?.date || ''} precision={item ? item.endPrecision : draftEnd?.precision} edge="end"
        placeholder="now" presentWords ariaLabel="To"
        onCommit={(v) => { if (item) save(null, v); else setDraftEnd(v); }} />
      {item ? (
        <button className="icon" title="Remove these dates" onClick={() => dropDates(item)}>×</button>
      ) : onRemove ? (
        <button className="icon" title={`Remove this entry${undated?.role ? ` (${undated.role})` : ''}`} onClick={onRemove}>×</button>
      ) : onDone ? (
        <button className="icon" title="Cancel" onClick={onDone}>×</button>
      ) : <span className="icon-space" />}
    </div>
    {tagRef.kind === 'place' && base && <PlaceRoleFields item={base} />}
    {focused && (
      <p className="date-hint muted small">
        When did this tag apply? Type as much as you know: a year (<b>2007</b>), a month (<b>6/2007</b>) or a day (<b>6/15/2007</b>).
        Not sure? Put <b>~</b> in front (<b>~2007</b>). Leave “through” empty if it’s still true. <b>Enter</b> moves on; Enter in an empty box goes to the next tag.
      </p>
    )}
    </div>
  );
}

const byPlace = <T extends { placeId: string }>(xs: T[]) => {
  const m = new Map<string, T[]>();
  for (const x of xs) m.set(x.placeId, [...(m.get(x.placeId) || []), x]);
  return m;
};

/** Role (and class, at a school) for one period at a place. */
function PlaceRoleFields({ item }: { item: TimelineItem }) {
  const db = useDB();
  const place = db.places.find((p) => p.id === item.placeId);
  const kind = placeKind(place?.type);
  if (kind === 'area' || (place && isAreaPlace(place))) return null;
  return (
    <span className="place-role-fields">
      <RoleInput value={item.role || ''} kind={kind} placeId={item.placeId} onCommit={(role) => patchStint(item.id, { role: role || undefined })} />
      {kind === 'school' && ((hasClassOf(place) && isStudent(item.role)) || item.cohort) && <CohortInput value={item.cohort || ''} onCommit={(cohort) => patchStint(item.id, { cohort: cohort || undefined })} />}
    </span>
  );
}

/** "2007", "6/15/2007", "2005-2011", "~2007 – now": text that is a date (range), not a tag name. */
function isDateText(t: string): boolean {
  if (parseLooseDate(t)) return true;
  const parts = t.split(/\s*(?:–|—|-|\bto\b|\bthrough\b)\s*/i).filter(Boolean);
  return parts.length === 2 && !!parseLooseDate(parts[0]) && (!!parseLooseDate(parts[1]) || /^(now|present)$/i.test(parts[1]));
}

function TagsSection({ person }: { person: Person }) {
  const db = useDB();
  const listId = useId();
  const [text, setText] = useState('');
  const [role, setRole] = useState(''); // their role at the circle being added
  const [adding, setAdding] = useState({ key: '', id: '' }); // the row getting an extra period, and that period's id
  const cats = tagCategories(db);
  const [newCat, setNewCat] = useState(''); // category for a brand-new tag
  // The list is alphabetical, so a tag just added may land out of sight: scroll to it,
  // light it up for a moment and put the cursor in its "From" date.
  const [fresh, setFresh] = useState<{ id: string; dup: boolean; entry?: string } | null>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const addRef = useRef<HTMLInputElement>(null);
  // Enter walks forward: tag name → From → through → back to "Add a tag…" for the next one.
  // An empty From box + Enter skips the dates.
  const onDateEnter = (e: React.KeyboardEvent) => {
    const el = e.target as HTMLInputElement;
    if (e.key !== 'Enter' || el.tagName !== 'INPUT' || !el.closest('.tag-period-row')) return;
    const label = el.getAttribute('aria-label');
    if (label === 'From' && el.value.trim()) {
      const to = el.closest('.tag-period-row')!.querySelector<HTMLInputElement>('input[aria-label="To"]');
      setTimeout(() => to?.focus(), 0);
    } else {
      setTimeout(() => addRef.current?.focus(), 0);
    }
  };
  const catIndex = (id?: string) => { const i = cats.findIndex((c) => c.id === id); return i < 0 ? cats.length : i; };
  const items = db.timeline.filter((t) => t.personId === person.id && (t.tagId || t.placeId));
  // Tags (grouped by category, in lane order, alphabetical within), then Locations: everything on
  // the timeline is also in this list, and a dated entry here is on the timeline.
  type Row = { key: string; ref: TagRef; name: string; color: string; group: string; order: number; periods: TimelineItem[]; entries: TimelineItem[] };
  const rows: Row[] = [];
  for (const id of new Set(items.filter((t) => t.tagId).map((t) => t.tagId!))) {
    const tag = db.tags.find((t) => t.id === id);
    if (!tag) continue;
    const mine = items.filter((t) => t.tagId === id), dated = mine.filter((t) => t.start);
    rows.push({ key: `tag:${id}`, ref: { kind: 'tag', id }, name: tag.name, color: tag.color, group: cats.find((c) => c.id === tag.categoryId)?.name || 'Other tags',
      order: catIndex(tag.categoryId), periods: dated, entries: dated.length ? dated : mine.slice(0, 1) });
  }
  // Circles first, under their lane (Locations, Education, Employment, Groups), as on the timeline.
  for (const id of new Set(items.filter((t) => t.placeId).map((t) => t.placeId!))) {
    const place = db.places.find((p) => p.id === id);
    if (!place) continue;
    // One row per lane their time there belongs in: a teacher's school is Employment, a client's firm Groups
    // (v3.18). Someone who was a student and then staff has a row in each (v3.23).
    const mine = items.filter((t) => t.placeId === id);
    CIRCLE_LANES.forEach((l, li) => {
      const entries = mine.filter((t) => laneOfStint(place, t.role) === l.id);
      if (entries.length) rows.push({ key: `place:${id}:${l.id}`, ref: { kind: 'place', id }, name: place.name, color: CIRCLE_COLORS[l.id],
        group: l.name, order: li - CIRCLE_LANES.length, periods: entries.filter((t) => t.start), entries });
    });
  }
  // Within each category: the most recent on top, the earliest at the bottom, undated last (A–Z).
  const recency = (t: TimelineItem) => (t.end === 'present' ? '9999' : t.end || t.start || '');
  for (const r of rows) for (const xs of [r.periods, r.entries]) xs.sort((a, b) => recency(b).localeCompare(recency(a)) || (b.start || '').localeCompare(a.start || ''));
  const latest = (r: Row) => (r.periods.length ? recency(r.periods[0]) : '');
  rows.sort((a, b) => a.order - b.order || latest(b).localeCompare(latest(a)) || a.name.localeCompare(b.name));
  const showGroups = cats.length > 0 || rows.some((r) => r.ref.kind === 'place');

  const typed = text.trim();
  const asPlace = newCat.startsWith(LOC);
  const circleLane = asPlace ? CIRCLE_LANES.find((l) => `${LOC}:${l.id}` === newCat) : undefined;
  const known = typed && !asPlace ? db.tags.find((t) => t.name.toLowerCase() === typed.toLowerCase()) : undefined;
  // Typing an existing circle's name while "Tag" is picked adds them to that circle, not a same-named tag (v3.21).
  const circleNamed = typed && !asPlace && !known ? db.places.find((p) => p.name.trim().toLowerCase() === typed.toLowerCase()) : undefined;
  const intoPlace = asPlace || !!circleNamed;
  // Adding a school, workplace or group: ask their role there too (student or faculty?), as on the circle's page.
  const placeTyped = circleNamed || (asPlace && typed ? db.places.find((p) => p.name.trim().toLowerCase() === typed.toLowerCase()) : undefined);
  const roleKind = placeTyped?.type ? placeKind(placeTyped.type) : circleLane ? KIND_OF_LANE[circleLane.id] : placeTyped ? placeKind() : undefined;
  const asksRole = !!roleKind && roleKind !== 'area' && (!placeTyped || laneOfPlace(placeTyped) !== 'lane-locations');
  // Already in this circle? They can be added again in another role; the same role twice is a second period.
  const held = asksRole && placeTyped ? items.filter((t) => t.placeId === placeTyped.id) : [];
  const usualRole = placeTyped ? roleForLane(placeTyped, circleLane?.id) || (held.length ? defaultRole(placeTyped.type) : '') : '';
  const roleNow = role.trim() || (held.length ? usualRole : '');
  const sameRole = held.find((t) => roleHeld(placeTyped, t).toLowerCase() === roleNow.toLowerCase());
  const heldText = [...new Set(held.map((t) => roleHeld(placeTyped, t)))].join(' and ');
  const existing = !typed ? undefined
    : asksRole && placeTyped ? (sameRole && rows.find((r) => r.entries.includes(sameRole)))
    : rows.find((r) => r.name.toLowerCase() === typed.toLowerCase() && (r.ref.kind === 'place') === intoPlace);
  const looksLikeDate = !!typed && !existing && !held.length && isDateText(typed);

  useEffect(() => {
    if (!fresh) return;
    const li = listRef.current?.querySelector<HTMLElement>(`[data-tag="${fresh.id}"]`);
    if (!li) return;
    li.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    const t = setTimeout(() => setFresh(null), 2600);
    return () => clearTimeout(t);
  }, [fresh]);

  const add = () => {
    if (!typed || looksLikeDate) return;
    if (existing) { setFresh({ id: existing.key, dup: true }); setText(''); setRole(''); return; }
    if (intoPlace) {
      const added = addPersonPlace(person.id, circleNamed?.name || typed, circleLane?.id, asksRole ? roleNow : '');
      const it = added && getDB().timeline.find((t) => t.id === added.entryId);
      if (it) setFresh({ id: `place:${added.placeId}:${laneOfStint(getDB().places.find((p) => p.id === added.placeId), it.role)}`, dup: false, entry: it.id });
    } else {
      const id = addPersonTag(person.id, typed, newCat || undefined);
      if (id) setFresh({ id: `tag:${id}`, dup: false });
    }
    setText('');
    setRole('');
  };
  const chooseCat = (v: string) => {
    if (v !== NEW_CAT) return setNewCat(v);
    const name = prompt('Name of the new tag category (e.g. Hobbies, Health, Travel).\nTags in it get their own timeline lane once they have a date.\n(Schools, workplaces and groups have their own lanes already: pick them in this list.)');
    const cat = name?.trim() ? addTagCategory(name) : null;
    if (cat) setNewCat(cat.id);
  };

  return (
    <div className="tags-section">
      {rows.length === 0 && <p className="muted">No tags yet. Tags with a date appear on the timeline.</p>}
      <ul className="person-tags" ref={listRef} onKeyDown={onDateEnter}>
        {rows.map((r, ti) => {
          const key = r.key;
          const remove = () => {
            // Remove straight away; a toast offers Undo for a few seconds.
            const removed = r.ref.kind === 'place' ? removePersonPlace(person.id, r.ref.id, r.entries.map((t) => t.id)) : removePersonTag(person.id, r.ref.id);
            const dropped = 'tag' in removed && removed.tag;
            showToast({
              text: `Deleted “${r.name}” from ${person.firstName || displayName(person)}.${dropped ? ` Also removed “${r.name}” from your tags (nobody else had it).` : ''}`,
              action: { label: `Undo delete ${r.name}`, run: () => restoreTimelineItems(removed) },
              ms: 8000,
            });
          };
          return (
            <li key={key} data-tag={key} className={fresh?.id === key ? 'fresh' : ''}>
              {showGroups && (ti === 0 || rows[ti - 1].group !== r.group) && <div className="tag-cat-head">{r.group}</div>}
              <div className="row">
                {r.ref.kind === 'place'
                  ? <a className="chip place-chip" style={{ background: r.color }} href={`#/place/${r.ref.id}`} title="Open this circle: everyone who was there">{CIRCLE_ICON[laneOfPlace(db.places.find((p) => p.id === r.ref.id))]} {r.name}</a>
                  : <span className="chip" style={{ background: r.color }}>{r.name}</span>}
                {fresh?.id === key && <span className="muted small fresh-note">{fresh.dup ? 'already on this contact' : 'added'}</span>}
                <span className="spacer" />
                <button className="icon" title={`Remove ${r.name} from ${person.firstName || 'this contact'}`} onClick={remove}>×</button>
              </div>
              {/* Keyed by entry, so a draft that gets saved stays the same component (keeps focus), wherever it sorts. */}
              {r.entries.map((t) => (
                <TagPeriodRow key={t.id} personId={person.id} tagRef={r.ref} item={t.start ? t : undefined} undated={t.start ? undefined : t}
                  onRemove={!t.start && r.entries.length > 1 ? () => deleteTimelineItem(t.id) : undefined}
                  autoFocus={fresh?.id === key && !fresh.dup && !t.start && (!fresh.entry || fresh.entry === t.id)} />
              ))}
              {adding.key === key && !r.entries.some((t) => t.id === adding.id) && (
                <TagPeriodRow key={adding.id} personId={person.id} tagRef={r.ref} newId={adding.id} role={r.periods[0]?.role} autoFocus onDone={() => setAdding({ key: '', id: '' })} />
              )}
              {r.periods.length > 0 && adding.key !== key && (
                <button className="link small another-period" onClick={() => setAdding({ key, id: uid() })}>+ another period</button>
              )}
            </li>
          );
        })}
      </ul>
      <div className={`row ${asksRole ? 'with-role' : ''}`}>
        <input ref={addRef} value={text} list={listId} placeholder={circleLane ? `Add a ${circleLane.one.toLowerCase()}…` : 'Add a tag…'} aria-invalid={!!existing || looksLikeDate}
          onChange={(e) => setText(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && add()} />
        <datalist id={listId}>{(asPlace ? byName(db.places.filter((p) => laneOfPlace(p) === circleLane?.id || (!!circleLane && !!roleForLane(p, circleLane.id)))).map((p) => p.name) : byName(db.tags.filter((t) => !rows.some((r) => r.ref.id === t.id))).map((t) => t.name))
          .map((n) => <option key={n} value={n} />)}
          {/* While adding a tag, your circles are offered too: picking one adds them to it. */}
          {!asPlace && byName(db.places.filter((p) => (laneOfPlace(p) !== 'lane-locations' || !rows.some((r) => r.ref.id === p.id)) && !db.tags.some((t) => t.name.toLowerCase() === p.name.trim().toLowerCase())))
            .map((p) => <option key={`c-${p.id}`} value={p.name} label={`${CIRCLE_ICON[laneOfPlace(p)]} ${p.type || 'Circle'}`} />)}
        </datalist>
        {circleNamed && !existing
          ? <span className="muted small nowrap" title="An existing circle: they’ll be added to it">{CIRCLE_ICON[laneOfPlace(circleNamed)]} {circleNamed.type || 'circle'}</span>
          : known && !existing
          ? <span className="muted small nowrap">{cats.find((c) => c.id === known.categoryId)?.name || 'no category'}</span>
          : <select className="cat-select" value={newCat} onChange={(e) => chooseCat(e.target.value)} aria-label="What it is" title="A tag (in a category, or none), or a circle: where they lived, went to school, worked, or a group they belonged to">
              <optgroup label="Circles">
                {CIRCLE_LANES.map((l) => <option key={l.id} value={`${LOC}:${l.id}`}>{CIRCLE_ICON[l.id]} {l.one}</option>)}
              </optgroup>
              <optgroup label="Tags">
                <option value="">{cats.length ? 'Tag (no category)' : 'Tag'}</option>
                {cats.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                <option value={NEW_CAT}>+ New tag category…</option>
              </optgroup>
            </select>}
        {asksRole && (
          <>
            <input className="role-input" value={role} list={`${listId}-roles`} aria-label="Role" title="Their role there: pick one or type your own"
              placeholder={(!sameRole || role.trim()) && usualRole ? usualRole : 'Role'}
              onChange={(e) => setRole(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && add()} />
            <RoleList id={`${listId}-roles`} placeId={placeTyped?.id} kind={roleKind!} />
          </>
        )}
        <button onClick={add} disabled={!typed || looksLikeDate}>{existing ? 'Show' : 'Add'}</button>
      </div>
      {existing && held.length > 0 && (
        <p className="small tag-warning">{person.firstName || 'This contact'} is already at “{existing.name}” as {heldText}. For another role, pick it in the Role box. For another time span, use “+ another period” under it.</p>
      )}
      {!existing && held.length > 0 && (
        <p className="muted small">Already there as {heldText}. This adds {roleNow} as another role.</p>
      )}
      {existing && !held.length && (
        <p className="small tag-warning">{person.firstName || 'This contact'} already has “{existing.name}”. To add another time span, use “+ another period” under it.</p>
      )}
      {looksLikeDate && (
        <p className="small tag-warning">That looks like a date. Add the tag by name first (e.g. Roommate), then type the dates in its From / through boxes.</p>
      )}
    </div>
  );
}

/**
 * An address was entered: offer its city / state ("Duluth, MN") as a location on the timeline,
 * once per city. Street addresses stay in the header only.
 */
function AddressPlacePrompt({ person }: { person: Person }) {
  const db = useDB();
  const [when, setWhen] = useState('');
  const have = new Set(db.timeline.filter((t) => t.personId === person.id && t.placeId)
    .map((t) => db.places.find((p) => p.id === t.placeId)?.name.toLowerCase()));
  const asked = new Set((person.askedPlaces || []).map((x) => x.toLowerCase()));
  const city = person.addresses.map((a) => cityStateOf(a.value)).find((c) => c && !have.has(c.toLowerCase()) && !asked.has(c.toLowerCase()));
  if (!city) return null;
  const range = when.trim() ? parseLooseRange(when) : null;
  const done = () => updatePerson(person.id, { askedPlaces: [...(person.askedPlaces || []), city] });
  const add = () => {
    if (when.trim() && !range) return;
    const placeId = addPlaceOfType(city, 'City').id;
    saveTimelineItem({
      id: uid(), personId: person.id, laneId: 'lane-locations', placeId, note: '',
      start: range?.start.date || '', startPrecision: range && range.start.precision !== 'day' ? range.start.precision : undefined,
      end: !range ? '' : !range.end || range.end === 'present' ? 'present' : range.end.date,
      endPrecision: range?.end && range.end !== 'present' && range.end.precision !== 'day' ? range.end.precision : undefined,
      approx: range?.start.approx || undefined,
    });
    done();
    showToast({ text: `Added ${city} to their locations — change its dates under Circles & tags.`, ms: 6000 });
  };
  return (
    <div className="address-prompt">
      <span><PinIcon size={16} /> Add <b>{city}</b> to {person.id === db.selfId ? 'your' : `${person.firstName || 'their'}’s`} locations on the timeline?</span>
      <input value={when} onChange={(e) => setWhen(e.target.value)} placeholder="since when? e.g. 2019 – now (optional)" aria-invalid={!!when.trim() && !range}
        onKeyDown={(e) => e.key === 'Enter' && add()} />
      <button className="primary small" onClick={add}>Add</button>
      <button className="small" onClick={done}>No thanks</button>
    </div>
  );
}

/** One line of contact info in the header (read-only view). */
function InfoItem({ icon, children, title, className }: { icon: React.ReactNode; className?: string; children: React.ReactNode; title?: string }) {
  return <span className={`info-item ${className || ''}`} title={title}><span className="info-icon" aria-hidden="true">{icon}</span>{children}</span>;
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
  const [merging, setMerging] = useState<string | null>(null); // null = closed; '' = pick the other entry
  const [renaming, setRenaming] = useState(false);
  const [firstMetDraft, setFirstMetDraft] = useState<TimelineItem | null>(null);
  const firstMet = db.timeline.some((t) => t.personId === person.id && t.eventType === 'First met');
  // Where you met them: the circle that "Place met" became (v3.15), noted "Where you met".
  const metAt = ((it) => it && db.places.find((p) => p.id === it.placeId))(db.timeline.find((t) => t.personId === person.id && t.placeId && t.note === 'Where you met'));
  const set = (patch: Partial<Person>, key = Object.keys(patch).join(',')) => updatePerson(person.id, patch, key);
  const [dragOver, setDragOver] = useState(false);
  const [viewing, setViewing] = useState<string | null>(null); // the photo shown large
  const photoMode = useRef<'replace' | 'add'>('replace');
  const replacing = useRef(''); // which extra photo "Change" swaps out ('' = the main one)
  const setPhoto = async (blob: Blob) => {
    const had = person.photo;
    set({ photo: await imageToThumb(blob) }, '');
    showToast({ text: `Photo ${had ? 'replaced' : 'added'} for ${person.firstName || displayName(person)}.`, action: { label: 'Undo', run: () => undo() }, ms: 6000 });
  };
  // A photo from a web link: kept in the app (not linked), so it shows offline too.
  const photoFromLink = async (url?: string | null, mode: 'replace' | 'add' = 'replace') => {
    const u = (url ?? prompt('Paste a link to a photo (https://…):') ?? '').trim();
    if (!u) return;
    try {
      const blob = await imageFromUrl(u);
      if (mode === 'add' && person.photo) {
        const pic = await imageToThumb(blob);
        set({ photos: [...(person.photos || []), pic] }, '');
        setViewing((v) => (v ? pic : v));
        showToast({ text: 'Photo added.', action: { label: 'Undo', run: () => undo() }, ms: 6000 });
      } else await setPhoto(blob);
    } catch {
      showToast({ text: 'That site doesn’t let other apps copy its pictures. Open the picture, right-click it → Copy image, then press Ctrl+V here.', ms: 10000 });
    }
  };
  // Paste a copied picture anywhere on the page (Ctrl+V) to make it the photo — or a link to one.
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const f = [...(e.clipboardData?.files || [])].find((x) => x.type.startsWith('image/'));
      if (!f) {
        // A pasted link, when not typing in a box: try it as a photo.
        const t = e.clipboardData?.getData('text') || '';
        const el = e.target as HTMLElement | null;
        if (looksLikeImageLink(t) && !el?.closest?.('input, textarea, [contenteditable]')) { e.preventDefault(); void photoFromLink(t); }
        return;
      }
      e.preventDefault();
      void setPhoto(f);
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  });

  useEffect(() => setEditing(startEditing), [startEditing]);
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
  const { died } = lifeAge(db, person);
  const ageLabel = ageText(db, person);
  const [bdayError, setBdayError] = useState('');
  // A birthday can't come after the date they passed away.
  const setBirthday = (patch: Partial<Person>) => {
    const d = passedAway(db, person.id);
    const problem = 'birthday' in patch ? birthOrderProblem({ date: patch.birthday || '', precision: patch.birthdayPrecision }, d?.start ? { date: d.start, precision: d.startPrecision } : undefined) : '';
    setBdayError(problem);
    if (!problem) set(patch, 'birthday');
  };
  const bdayIn = died ? null : daysUntilAnniversary(yearlyBirthday(person));
  const inYourFamily = !isPet && yourFamily(db).has(person.id);
  const toSelf = !isSelf && db.selfId ? linksFor(db, db.selfId).filter((l) => l.other.id === person.id).map((l) => l.label) : [];
  const dupes = editing && !isPet ? findDuplicates(db.people, person.firstName, person.lastName, person.id).filter((d) => d.strong) : [];

  const lastContacted = db.timeline
    .filter((t) => t.personId === person.id && t.eventType === 'Last contacted')
    .sort((a, b) => b.start.localeCompare(a.start))[0];

  const birthPos = isPet ? null : birthPosition(siblingGroup(db, person.id), person);
  const due = person.keepInTouch ? dueToReachOut({ people: [person], timeline: db.timeline }, 0)[0] : undefined;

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
    .filter((t) => t.personId === person.id && t.laneId === 'lane-events' && ['Wedding', 'Marriage', 'Engagement'].includes(t.eventType || '') && t.start)
    .map((t) => {
      const days = daysUntilAnniversary(t.start)!;
      // the year of the coming anniversary, minus the year it happened
      const years = Number(fromDayNum(dayNum(todayISO()) + days).slice(0, 4)) - Number(t.start.slice(0, 4));
      return { t, days, years };
    })
    .filter((a) => a.days <= 30 && a.years >= 1); // no "0th anniversary"

  const phones = filled(person.phones);
  const emails = filled(person.emails);
  const addresses = filled(person.addresses);

  return (
    <div className={`person-view ${editing ? 'editing' : ''}`}>
      <header className="person-header">
        <button className={`photo-btn ${dragOver ? 'drag-over' : ''}`}
          onClick={() => { if (person.photo) setViewing(person.photo); else { photoMode.current = 'replace'; replacing.current = ''; photoInput.current?.click(); } }}
          title={person.photo ? 'See the photo — or drag a new picture here, or copy one and press Ctrl+V on this page' : 'Add a photo — or drag a picture here, or copy one and press Ctrl+V on this page'}
          onDragOver={(e) => { if ([...e.dataTransfer.items].some((i) => i.type.startsWith('image/')) || e.dataTransfer.types.includes('text/uri-list')) { e.preventDefault(); setDragOver(true); } }}
          onDragLeave={() => setDragOver(false)}
          onDrop={async (e) => {
            e.preventDefault(); setDragOver(false);
            const f = [...e.dataTransfer.files].find((x) => x.type.startsWith('image/'));
            if (f) return setPhoto(f);
            // An image dragged from another web page arrives as a link; most sites don't allow
            // reading it, so say how to do it instead of failing silently.
            const url = e.dataTransfer.getData('text/uri-list') || e.dataTransfer.getData('text/plain');
            if (url) {
              try { const r = await fetch(url); if (!r.ok) throw new Error(); const b = await r.blob(); if (!b.type.startsWith('image/')) throw new Error(); return setPhoto(b); }
              catch { showToast({ text: 'That site doesn’t let other apps read its pictures. Right-click the picture → Copy image, then press Ctrl+V here.', ms: 8000 }); }
            }
          }}>
          <Avatar person={person} size={96} />
          <span className="photo-hint">{person.photo ? 'View' : 'Add photo'}</span>
        </button>
        <input ref={photoInput} type="file" accept="image/*" hidden onChange={async (e) => {
          const f = e.target.files?.[0];
          e.target.value = '';
          if (!f) return;
          const pic = await imageToThumb(f);
          if (photoMode.current === 'add' && person.photo) set({ photos: [...(person.photos || []), pic] }, '');
          else if (replacing.current && (person.photos || []).includes(replacing.current)) set({ photos: person.photos!.map((x) => (x === replacing.current ? pic : x)) }, '');
          else set({ photo: pic }, '');
          replacing.current = '';
          setViewing((v) => (v ? pic : v));
        }} />
        {viewing && (() => {
          const all = [person.photo, ...(person.photos || [])].filter(Boolean);
          const shown = all.includes(viewing) ? viewing : all[0];
          if (!shown) return null;
          const isMain = shown === person.photo;
          const pick = (mode: 'replace' | 'add') => { photoMode.current = mode; replacing.current = mode === 'replace' && !isMain ? shown : ''; photoInput.current?.click(); };
          return (
            <Modal title={`${displayName(person)}${all.length > 1 ? ` — photo ${all.indexOf(shown) + 1} of ${all.length}` : ''}`} onClose={() => setViewing(null)} className="photo-viewer"
              footer={<>
                {!isMain && <button onClick={() => set({ photo: shown, photos: all.filter((x) => x !== shown) }, '')}>Make main photo</button>}
                <button className="danger-text" onClick={() => {
                  const rest = all.filter((x) => x !== shown);
                  set({ photo: rest[0] || '', photos: rest.slice(1) }, '');
                  setViewing(rest[0] || null);
                  showToast({ text: 'Photo removed.', action: { label: 'Undo', run: () => undo() }, ms: 6000 });
                }}>Remove</button>
                <span className="spacer" />
                <button onClick={() => void photoFromLink(null, 'add')} title="Add a photo from a web link">From a link…</button>
                <button onClick={() => pick('add')}>Add photo</button>
                <button className="primary" onClick={() => pick('replace')}>Change{isMain ? '' : ' this one'}</button>
              </>}>
              <img src={shown} alt={`Photo of ${displayName(person)}`} className="pv-big" />
              {all.length > 1 && (
                <div className="pv-strip">
                  {all.map((src, i) => (
                    <button key={i} className={src === shown ? 'on' : ''} onClick={() => setViewing(src)} title={i === 0 ? 'Main photo' : `Photo ${i + 1}`}>
                      <img src={src} alt="" />{i === 0 && <span className="pv-main">Main</span>}
                    </button>
                  ))}
                </div>
              )}
            </Modal>
          );
        })()}
        <div className="person-title">
          {editing ? (
            <div className="header-edit">
              {/* Delete lives in edit mode only (and the sidebar's right-click menu), at the top so it's never a long scroll away. */}
              <div className="row wrap delete-row">
                {isSelf ? null : confirmDelete ? (
                  <>
                    <span className="small">Move {person.firstName || 'this entry'} to the trash? (Restorable for {db.trashDays || 30} days.)</span>
                    <button className="danger" onClick={() => { deletePerson(person.id); trashToast(displayName(person)); onClosed(); }}>Delete</button>
                    <button onClick={() => setConfirmDelete(false)}>Keep</button>
                  </>
                ) : (
                  <button className="link danger-text small" onClick={() => setConfirmDelete(true)}>🗑 Delete this {isPet ? 'pet' : 'contact'}…</button>
                )}
                <button className="link small" onClick={() => void photoFromLink(null, person.photo ? 'add' : 'replace')} title="Paste a link to a picture on the web (you can also paste the link anywhere on this page)">🔗 Photo from a link…</button>
                <button className="link small" onClick={() => setMerging('')} title="Two entries for the same person (e.g. under a maiden and a married name)? Combine them.">
                  Merge with another entry…
                </button>
              </div>
              {!isSelf && (
                <div className="kind-switch row">
                  <span className="muted small">This is a</span>
                  <div className="seg" role="radiogroup" aria-label="Person or pet">
                    {(['person', 'pet'] as const).map((k) => (
                      <button key={k} role="radio" aria-checked={person.kind === k} className={person.kind === k ? 'on' : ''}
                        onClick={() => { if (person.kind !== k) { set({ kind: k, kindSetByHand: true }, 'kind'); showToast({ text: `${displayName(person)} is now a ${k}.`, action: { label: 'Undo', run: () => undo() }, ms: 6000 }); } }}>
                        {k === 'person' ? 'Person' : '🐾 Pet'}
                      </button>
                    ))}
                  </div>
                </div>
              )}
              <datalist id="titles">{TITLES.map((t) => <option key={t} value={t} />)}</datalist>
              <datalist id="suffixes">{SUFFIXES.map((t) => <option key={t} value={t} />)}</datalist>
              {isPet ? (
                <div className="form-grid">
                  <TextField label="Name" value={person.firstName} onChange={(v) => set({ firstName: v })} autoFocus />
                  <TextField label="Kind of animal" value={person.species} onChange={(v) => set({ species: v })} placeholder="Dog, cat, horse…" />
                  <TextField label="Breed" value={person.breed || ''} onChange={(v) => set({ breed: v })} placeholder="e.g. Yorkshire terrier" />
                  <TextField label="Nickname" value={person.nickname} onChange={(v) => set({ nickname: v })} />
                </div>
              ) : (
                <div className="form-grid names">
                  <TextField label="Title" value={person.title} onChange={(v) => set({ title: v })} list="titles" placeholder="Mr., Dr.…" />
                  <TextField label="First" value={person.firstName} onChange={(v) => set({ firstName: v })} autoFocus />
                  <TextField label="Middle" value={person.middleName} onChange={(v) => set({ middleName: v })} />
                  <TextField label="Last" value={person.lastName} onChange={(v) => set({ lastName: v })} />
                  <TextField label="Suffix" value={person.suffix} onChange={(v) => set({ suffix: v })} list="suffixes" placeholder="Jr.…" />
                  <TextField label="Nickname" value={person.nickname} onChange={(v) => set({ nickname: v })} />
                  <div className="field gender-field">
                    <span>Refer to them as</span>
                    <div className="seg" role="radiogroup" aria-label="She, he or other" title="Picks the family words for them — Sister or Brother, Mother or Father; Other keeps neutral words (Sibling, Parent)">
                      {([['f', 'She'], ['m', 'He'], ['x', 'Other'], [undefined, 'Not set']] as const).map(([g, label]) => (
                        <button key={label} role="radio" aria-checked={person.gender === g} className={person.gender === g ? 'on' : ''}
                          onClick={() => setGender(person.id, g)}>{label}</button>
                      ))}
                    </div>
                  </div>
                </div>
              )}
              {!isPet && <PreviousNamesEditor person={person} onChange={(previousNames) => set({ previousNames }, 'previousNames')} onChangeName={() => setRenaming(true)} />}
              {dupes.length > 0 && (
                <p className="dupes small">
                  <strong>Possible duplicate:</strong>{' '}
                  {dupes.map((d) => (
                    <span key={d.person.id}>
                      <a href={`#/person/${d.person.id}`}>{displayName(d.person)} ({d.reason.toLowerCase()})</a>{' '}
                      <button className="link small" onClick={() => setMerging(d.person.id)}>merge</button>
                    </span>
                  ))}
                </p>
              )}
              <div className="form-grid details">
                <BirthdayField person={person} onChange={(patch) => setBirthday(patch)} ageLabel={ageLabel} error={bdayError} />
                {!isSelf && <div className="field"><span>Met in person?</span><MetToggle met={person.met} onChange={(met) => set({ met }, '')} /></div>}
              </div>
              {!isPet && (
                <div className="contact-edit">
                  <div>
                    <h4>Phone</h4>
                    <LabeledList items={person.phones} onChange={(phones) => set({ phones }, 'phones')} valueType="tel"
                      labelSuggestions={['Mobile', 'Home', 'Work', 'Other']} valuePlaceholder="Phone number" addText="Add phone" />
                  </div>
                  <div>
                    <h4>Email</h4>
                    <LabeledList items={person.emails} onChange={(emails) => set({ emails }, 'emails')} valueType="email"
                      labelSuggestions={['Personal', 'Work', 'Other']} valuePlaceholder="name@example.com" addText="Add email" />
                  </div>
                  <div>
                    <h4>Address</h4>
                    <LabeledList items={person.addresses} onChange={(addresses) => set({ addresses }, 'addresses')} multiline
                      labelSuggestions={['Home', 'Work', 'Cabin', 'Other']} valuePlaceholder="Street, city, state" addText="Add address"
                      valueInput={(value, onChange) => <AddressInput value={value} onChange={onChange} placeholder="Start typing an address…" />} />
                  </div>
                </div>
              )}
            </div>
          ) : (
            <>
              {died ? (
                <h1 className="remembering"><span className="remembering-word">Remembering</span> {fullName(person)}<span className="life-dates">, {lifeDates(db, person)}</span></h1>
              ) : <h1>{fullName(person)}</h1>}
              {(isPet || person.nickname || previousNamesLine(person)) && (
                <div className="muted subtitle">
                  {[
                    isPet && `🐾 ${[person.species || 'Pet', person.breed].filter(Boolean).join(' · ')}`,
                    person.nickname && `“${person.nickname}”`,
                    previousNamesLine(person),
                  ].filter(Boolean).join(' · ')}
                </div>
              )}
              <div className="info-line">
                {phones.map((x) => (
                  <InfoItem key={x.id} icon={<PhoneIcon size={17} />} title={x.label}><a href={`tel:${x.value.replace(/[^\d+]/g, '')}`}>{formatPhone(x.value)}</a>{phones.length > 1 && <span className="muted small"> {x.label}</span>}</InfoItem>
                ))}
                {emails.map((x) => (
                  <InfoItem key={x.id} icon={<MailIcon size={17} />} title={x.label}><a href={`mailto:${x.value}`}>{x.value}</a></InfoItem>
                ))}
                {addresses.map((x) => (
                  <InfoItem key={x.id} icon={<PinIcon size={17} />} title={x.label}>
                    <a href={`https://maps.google.com/?q=${encodeURIComponent(x.value)}`} target="_blank" rel="noreferrer">{x.value.replace(/\s*\n\s*/g, ', ')}</a>
                  </InfoItem>
                ))}
              </div>
              <div className="info-line">
                <InfoItem icon={<CakeIcon size={17} />} title="Birthday">
                  {person.birthday ? <>{fmtBirthday(person)}{!died && ageLabel && <span className="age-chip">{ageLabel}</span>}</> : <span className="muted">Birthday unknown</span>}
                </InfoItem>
                {died && ageLabel && <span className="info-item passed">{ageLabel.charAt(0).toUpperCase() + ageLabel.slice(1)}</span>}
                {!isSelf && inYourFamily && <InfoItem icon={<FamilyIcon size={18} />} title="Family" className="family-glow"><span className="glow-word">Family</span></InfoItem>}
                {!isSelf && metAt && (
                  <InfoItem icon={<MeetIcon size={17} />} title="Where you met (one of their circles)">Met at <a href={`#/place/${metAt.id}`} title="Open this circle">{metAt.name}</a>
                    {!firstMet && (
                      <button className="link small add-first-met" title="Add a “First met” life event here to the timeline"
                        onClick={() => setFirstMetDraft({ id: '', personId: person.id, laneId: 'lane-events', start: '', end: '', eventType: 'First met', text: metAt.name, note: '' })}>
                        + put on timeline
                      </button>
                    )}
                  </InfoItem>
                )}
                {!isSelf && <MetToggle met={person.met} onChange={(met) => set({ met }, '')} />}
              </div>
            </>
          )}
          <div className="badges">
            {isSelf && <span className="badge you">This is you</span>}
            {toSelf.map((l) => <span key={l} className="badge">Your {l}</span>)}
            {!isSelf && [...byPlace(yourConnections(db).get(person.id) || [])].map(([placeId, cs]) => (
              <a key={placeId} className="badge place-badge" href={`#/place/${placeId}`} title="Worked out from when you were both there — open the place">
                {connectionsText(db, cs)}
              </a>
            ))}
            {birthPos && <span className="badge">{birthPos.charAt(0).toUpperCase() + birthPos.slice(1)} siblings</span>}
            {bdayIn !== null && bdayIn <= 30 && (
              <span className="badge"><CakeIcon size={14} /> {bdayIn === 0 ? 'Birthday today!' : `Birthday in ${bdayIn} day${bdayIn === 1 ? '' : 's'}`}</span>
            )}
            {anniversaries.map((a) => (
              <span key={a.t.id} className="badge"><RingIcon size={14} /> {a.t.eventType === 'Marriage' ? 'Wedding' : a.t.eventType} anniversary ({a.years}) {a.days === 0 ? 'today' : `in ${a.days} days`}</span>
            ))}
            {due && !died && <span className="badge due"><BellIcon size={14} /> Reach out · {dueText(due.dueIn)}</span>}
            {!isSelf && lastContacted && <span className="muted small">Last contacted {fmtDate(lastContacted.start)}</span>}
          </div>
          <div className="row wrap">
            <button className={editing ? 'primary edit-done' : ''} onClick={() => setEditing(!editing)} title={editing ? 'Finish editing (E)' : 'Edit name, contact info and details (E)'}>
              {editing ? '✓ Done editing' : '✎ Edit'}
            </button>
            <button className={flagged ? 'flag on' : 'flag'} onClick={() => toggleList(person.id)}>
              {flagged ? '⚑ Flagged' : '⚐ Flag'}
            </button>
            {!isSelf && !died && <button onClick={markContacted}>✓ Contacted today</button>}
            {!isSelf && !died && (
              <label className="keep-touch" title="Get a reminder on the home screen when it’s been this long since you were in touch">
                <BellIcon size={17} />
                <select aria-label="Keep in touch" value={person.keepInTouch || 0}
                  onChange={(e) => set({ keepInTouch: Number(e.target.value) || undefined, keepInTouchSince: Number(e.target.value) ? todayISO() : undefined }, '')}>
                  <option value={0}>No reminders</option>
                  {KEEP_IN_TOUCH.map((k) => <option key={k.days} value={k.days}>Reach out {k.label.toLowerCase()}</option>)}
                </select>
              </label>
            )}
            {editing && person.photo && <button onClick={() => set({ photo: '' }, '')}>Remove photo</button>}
          </div>
        </div>
      </header>

      {!editing && <AddressPlacePrompt person={person} />}
      {renaming && <ChangeNameDialog person={person} onClose={() => setRenaming(false)} />}
      {merging !== null && <MergeDialog person={person} otherId={merging} onClose={() => setMerging(null)} onMerged={(id) => { setEditing(false); onOpen(id); }} />}
      {firstMetDraft && <TimelineItemEditor item={firstMetDraft} onClose={() => setFirstMetDraft(null)} />}
      <Section title="Timeline" id="timeline">
        <Timeline person={person} />
      </Section>

      <div className="person-grid">
        <Section title="Circles & tags">
          <TagsSection person={person} />
        </Section>

        <Section title="Linked people & pets" actions={<a className="small" href={`#/families/${person.id}`}>Family view →</a>}>
          <Relationships person={person} onOpen={onOpen} />
        </Section>

        <Section title="Social & web links">
          <WebLinks items={person.links} onChange={(links) => set({ links }, 'links')} />
        </Section>

        <Section title="Favorites">
          <LabeledList items={person.favorites} onChange={(favorites) => set({ favorites }, 'favorites')}
            labelSuggestions={isPet ? ['Treat', 'Toy', 'Food', 'Activity', 'Place'] : db.favoriteTypes}
            valuePlaceholder="e.g. Walleye" addText="Add favorite" sorted prefillLabel={false} labelPlaceholder="Favorite… (food, movie)" />
        </Section>

        <Section title="More details">
          <LabeledList items={person.customFields} onChange={(customFields) => set({ customFields }, 'customFields')}
            labelSuggestions={isPet ? ['Color', 'Vet', 'Microchip'] : ['Employer', 'Job title', 'Kids’ names', 'Allergies', 'Church', 'Website', 'Instagram']}
            valuePlaceholder="Value" addText="Add field" />
        </Section>

        <Section title="Notes">
          <TextField multiline value={person.notes} onChange={(v) => set({ notes: v })} placeholder="Anything else worth remembering…" />
        </Section>

        <Section title="Files" actions={<button className="primary small" onClick={() => fileInput.current?.click()}>+ Attach</button>}>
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
      </div>

      <p className="meta muted small">
        Added {fmtStamp(person.createdAt)} · Last edited {fmtStamp(person.updatedAt)}
      </p>
    </div>
  );
}
