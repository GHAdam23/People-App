import { metAtName } from '../places';
import { byTyped } from '../util';
import { useId, useMemo, useState } from 'react';
import { acceptSuggestions, setGender, setLinkWords, unsureSuggestion, addPerson, addRelationship, dismissSuggestion, deleteRelationship, setRelationshipDates, setRelationshipTypes } from '../actions';
import { getDB, useDB } from '../store';
import type { Database, Person, PersonKind, Relationship, TimelineItem } from '../types';
import { birthStart, genderedWord, genderOf, guessType, kinGendered, kinLinks, kinOf, type Kin, kinWord, neutralWord, suggestLinks, type SuggestedLink } from '../kinship';
import { displayName, findDuplicates, fmtFuzzy, formatLooseDate, isOlder, type LooseDate, matchPeople, passedAway, siblingGroup } from '../util';
import { BirthOrderDialog } from './BirthOrder';
import { confetti } from '../confetti';
import { Avatar, LooseDateInput, Modal, showToast } from './ui';
import { HouseholdHints } from './PlaceHints';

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
    out.push({ rel: r, other, label: genderedWord(r.type, genderOf(db, other.id)) });
  }
  for (const r of db.relationships) {
    if (r.toId !== personId || (r.pairId && seenPairs.has(r.pairId))) continue;
    const other = byId.get(r.fromId);
    if (!other) continue;
    const inv = inverseOf(db, r.type);
    out.push({ rel: r, other, label: inv ? genderedWord(inv, genderOf(db, other.id)) : `(${displayName(other)}’s ${r.type})` });
  }
  const rank = (l: LinkView) => {
    const kin = kinOf(db, l.label);
    return kin ? CLOSENESS.indexOf(kin) : CLOSENESS.length + (db.relationshipTypes.find((t) => t.name.toLowerCase() === l.label.toLowerCase())?.chosen ? 0 : 1);
  };
  return out.sort((a, b) => rank(a) - rank(b) || a.label.localeCompare(b.label) || displayName(a.other).localeCompare(displayName(b.other)));
}
/** Closest first: partner, parents, children, siblings, pets, then wider and in-law family. */
const CLOSENESS: Kin[] = [
  'owner', 'spouse', 'partner', 'parent', 'child', 'sibling', 'pet',
  'grandparent', 'grandchild', 'greatgrandparent', 'greatgrandchild',
  'stepparent', 'stepchild', 'stepsibling', 'auntuncle', 'niecenephew', 'cousin',
  'parentinlaw', 'childinlaw', 'siblinginlaw', 'inlaw', 'exspouse', 'godparent', 'godchild',
];
/** Typeahead to pick an existing person or create one by name. */
export function PersonPicker(props: {
  excludeId?: string;
  onPick: (p: Person) => void;
  placeholder?: string;
  allowCreate?: boolean;
  /** last name to suggest for a new entry typed as a first name only (e.g. a spouse) */
  familyName?: string;
  autoFocus?: boolean;
}) {
  const db = useDB();
  const [text, setText] = useState('');
  const [active, setActive] = useState(0);
  const [newKind, setNewKind] = useState<PersonKind>('person');
  const matches = useMemo(() => matchPeople(db.people, text, props.excludeId), [db.people, text, props.excludeId]);

  const [first, ...rest] = text.trim().split(/\s+/);
  const typedLast = rest.join(' ');
  // "Mark" on Linda Duba's page → offer "Mark Duba" as well as plain "Mark".
  const options: { first: string; last: string }[] = [];
  if (first && props.allowCreate) {
    if (!typedLast && props.familyName && newKind === 'person') options.push({ first, last: props.familyName });
    options.push({ first, last: typedLast });
  }
  const dupes = first ? findDuplicates(db.people, first, typedLast || props.familyName || '', props.excludeId) : [];
  const shownIds = new Set(matches.map((m) => m.id));
  // Order (v3.21): someone whose whole name you typed; then "+ New …" (so a new Jake isn't below 30 Jakes); then the rest.
  const typedName = text.trim().toLowerCase().replace(/\s+/g, ' ');
  const exact = matches.filter((m) => displayName(m).toLowerCase() === typedName || `${m.firstName} ${m.lastName}`.trim().toLowerCase() === typedName);
  const others = matches.filter((m) => !exact.includes(m));
  const items: ({ person: Person } | { create: { first: string; last: string } })[] = [
    ...exact.map((person) => ({ person })),
    ...(props.allowCreate ? options.map((create) => ({ create })) : []),
    ...others.map((person) => ({ person })),
  ];
  const total = items.length;
  const cur = Math.min(active, Math.max(total - 1, 0));

  const pick = (p: Person) => { props.onPick(p); setText(''); setActive(0); };
  const create = (o: { first: string; last: string }) => {
    // Someone added from another person's page usually hasn't been met yet.
    const p = addPerson({ firstName: o.first, lastName: o.last, kind: newKind, met: false });
    pick(p);
    confetti(undefined, 50);
  };
  const choose = (i: number) => {
    const it = items[i];
    if (!it) return;
    if ('person' in it) pick(it.person); else create(it.create);
  };
  const family = useMemo(() => new Set(db.relationships.filter((r) => r.fromId === db.selfId || r.toId === db.selfId).map((r) => (r.fromId === db.selfId ? r.toId : r.fromId))), [db]);
  const sub = (p: Person) => p.kind === 'pet' ? `🐾 ${p.species || 'pet'}`
    : p.id === db.selfId ? 'you' : metAtName(db, p.id) || (family.has(p.id) ? 'linked to you' : '') || (p.met ? '' : 'not met yet');
  return (
    <div className="person-picker">
      <input value={text} placeholder={props.placeholder || 'Type a name…'} autoFocus={props.autoFocus}
        role="combobox" aria-expanded={!!text.trim()} aria-autocomplete="list"
        onChange={(e) => { setText(e.target.value); setActive(0); }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown' && total) { e.preventDefault(); setActive((cur + 1) % total); }
          else if (e.key === 'ArrowUp' && total) { e.preventDefault(); setActive((cur - 1 + total) % total); }
          else if (e.key === 'Escape' && text) { e.stopPropagation(); setText(''); }
          else if (e.key === 'Enter' && total) { e.preventDefault(); choose(cur); }
        }} />
      {text.trim() && (
        <div className="picker-menu" role="listbox">
          {matches.length === 0 && <div className="picker-note muted small">No one called “{text.trim()}” yet.</div>}
          {items.map((it, i) => 'person' in it ? (
            <button key={it.person.id} role="option" aria-selected={i === cur} className={i === cur ? 'active' : ''}
              onMouseEnter={() => setActive(i)} onClick={() => pick(it.person)}>
              <Avatar person={it.person} size={22} /> <span className="pm-name">{displayName(it.person)}</span>
              {sub(it.person) && <span className="muted small pm-sub">{sub(it.person)}</span>}
            </button>
          ) : (
            <button key={`new|${it.create.first}|${it.create.last}`} role="option" aria-selected={i === cur} className={i === cur ? 'create active' : 'create'}
              onMouseEnter={() => setActive(i)} onClick={() => create(it.create)}>
              + New {newKind === 'pet' ? 'pet' : 'entry'} “{[it.create.first, it.create.last].filter(Boolean).join(' ')}”
            </button>
          ))}
          {props.allowCreate && (
            <>
              <label className="picker-kind small">
                <input type="checkbox" checked={newKind === 'pet'} onChange={(e) => setNewKind(e.target.checked ? 'pet' : 'person')} /> It’s a pet
              </label>
              {dupes.filter((d) => !shownIds.has(d.person.id)).length > 0 && (
                <div className="picker-note small">
                  <strong>Possible duplicates:</strong>{' '}
                  {dupes.filter((d) => !shownIds.has(d.person.id)).map((d) => (
                    <button key={d.person.id} className="link" onClick={() => pick(d.person)}>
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

type RelDates = Pick<Relationship, 'start' | 'end' | 'startPrecision' | 'endPrecision' | 'approx'>;

const toDates = (s: LooseDate | null, e: LooseDate | null): RelDates => ({
  start: s?.date || undefined,
  startPrecision: s && s.precision !== 'day' ? s.precision : undefined,
  end: s ? (e ? e.date : 'present') : undefined,
  endPrecision: e && e.precision !== 'day' ? e.precision : undefined,
  approx: s?.approx || e?.approx || undefined,
});

/** "since 2005", "2005 – 2011" */
export function relDatesText(r: RelDates): string {
  if (!r.start) return '';
  const a = fmtFuzzy(r.start, r.startPrecision, r.approx);
  if (!r.end || r.end === 'present') return `since ${a}`;
  return `${a} – ${fmtFuzzy(r.end, r.endPrecision, r.approx)}`;
}

// ---- the Relationships lane on the timeline ------------------------------

export interface RelBar {
  item: TimelineItem; // synthetic item, so the timeline can lay it out like any other
  link: LinkView;
  /** the start date comes from a birthday, not from the link itself */
  auto: boolean;
  /** where an automatic start comes from: "Kim’s birth", "the wedding date" */
  autoFrom?: string;
}

const deathDate = (db: Database, personId: string) =>
  db.timeline.find((t) => t.personId === personId && t.laneId === 'lane-events' && t.eventType === 'Passed away' && t.start);

/**
 * Links drawn on a person's timeline. A link shows when it has a "since" date; children and
 * pets also show from their birthday. A link ends at its "until" date, or when the other
 * person / pet passed away.
 */
export function relationshipBars(db: Database, person: Person): RelBar[] {
  const out: RelBar[] = [];
  for (const link of linksFor(db, person.id)) {
    const { rel, other, label } = link;
    let start = rel.start || '';
    let startPrecision = rel.startPrecision;
    let auto = false;
    let autoFrom = '';
    if (!start) {
      const born = other.kind === 'pet' && other.birthday && !other.birthday.startsWith('--')
        ? { date: other.birthday, person: other } : birthStart(db, person.id, other.id, label);
      if (born) {
        start = born.date; startPrecision = undefined; auto = true;
        autoFrom = `${born.person.id === db.selfId ? 'your' : `${born.person.firstName || displayName(born.person)}’s`} birth`;
      } else {
        // Spouses: a Wedding on both timelines with the same date.
        const isWed = (e?: string) => e === 'Wedding' || e === 'Marriage';
        const wed = db.timeline.find((t) => t.personId === person.id && isWed(t.eventType) && t.start &&
          db.timeline.some((o) => o.personId === other.id && isWed(o.eventType) && o.start === t.start));
        if (wed) { start = wed.start; startPrecision = wed.startPrecision; auto = true; autoFrom = 'the wedding date'; }
      }
    }
    if (!start) continue;
    let end = rel.end || 'present';
    let endPrecision = rel.endPrecision;
    if (end === 'present') {
      // Ends when either of them passed away (whichever came first).
      const died = [deathDate(db, other.id), deathDate(db, person.id)].filter(Boolean).sort((a, b) => a!.start.localeCompare(b!.start))[0];
      if (died) { end = died.start; endPrecision = died.startPrecision; }
    }
    // Passed away, but when isn't known: the bar can't run on to today. It stops at the last
    // date we know them by (else where it starts), faded like an estimate, with a note.
    let unknownEnd = false;
    if (end === 'present') {
      const gone = [other.id, person.id].find((id) => passedAway(db, id) && !deathDate(db, id));
      if (gone) {
        const known = db.timeline.filter((t) => t.personId === gone && t.start && !t.start.startsWith('--'))
          .flatMap((t) => [t.start, t.end && t.end !== 'present' ? t.end : '']).filter((d) => d && d >= start).sort();
        end = known[known.length - 1] || start;
        endPrecision = undefined;
        unknownEnd = true;
      }
    }
    // No time together (a grandparent who passed before this person was born): nothing to draw.
    if (end !== 'present' && end < start) continue;
    out.push({
      link, auto, autoFrom,
      item: {
        id: `rel-${rel.id}`, personId: person.id, laneId: 'lane-people', start, end, startPrecision, endPrecision,
        approx: rel.approx || unknownEnd, note: '', text: `${other.kind === 'pet' ? '🐾 ' : ''}${other.id === db.selfId ? 'You' : displayName(other)} · ${label}${unknownEnd ? ' · until ? (passed away, date not known)' : ''}`,
      },
    });
  }
  return out;
}

export function relColor(db: Database, link: LinkView): string {
  if (link.other.kind === 'pet') return '#b8732e';
  const fam = db.relationshipTypes.find((t) => t.name.toLowerCase() === link.label.toLowerCase())?.family;
  return fam ? '#8a63d2' : '#6b7a8f';
}

/** Change the dates of a link, open the other person, or remove the link. */
export function LinkDialog(props: { person: Person; link: LinkView; onClose: () => void; onOpen: (id: string) => void }) {
  const db = useDB();
  const rel = db.relationships.find((r) => r.id === props.link.rel.id);
  return rel ? <LinkDialogBody {...props} rel={rel} /> : null;
}
function LinkDialogBody({ person, link, rel, onClose, onOpen }: { person: Person; link: LinkView; rel: Relationship; onClose: () => void; onOpen: (id: string) => void }) {
  const db = useDB();
  const otherName = link.other.id === db.selfId ? 'You' : displayName(link.other);
  const bar = relationshipBars(db, person).find((b) => b.link.rel.id === rel.id);
  // The two words of the link, editable (picked Granddaughter instead of Great-granddaughter?).
  const pair = rel.pairId || rel.id;
  const fwd = db.relationships.find((r) => (r.pairId || r.id) === pair && r.fromId === person.id && r.toId === link.other.id);
  const back = db.relationships.find((r) => (r.pairId || r.id) === pair && r.fromId === link.other.id && r.toId === person.id);
  const [otherIs, setOtherIs] = useState(fwd?.type ?? (back ? inverseOf(db, back.type) || '' : ''));
  const [personIs, setPersonIs] = useState(back?.type ?? (fwd ? inverseOf(db, fwd.type) || '' : ''));
  const [personTouched, setPersonTouched] = useState(false);
  const wordsChanged = otherIs.trim() !== (fwd?.type ?? '') || personIs.trim() !== (back?.type ?? '');
  const wordList = useId();
  const saveWords = () => { if (wordsChanged && (otherIs.trim() || personIs.trim())) setLinkWords(person.id, link.other.id, pair, otherIs, personIs); };
  const close = () => { saveWords(); onClose(); };
  const save = (s: LooseDate | null | 'keep', e: LooseDate | null | 'keep') => {
    const cur: RelDates = rel;
    const sd = s === 'keep' ? (cur.start ? { date: cur.start, precision: cur.startPrecision || 'day', approx: !!cur.approx } : null) : s;
    const ed = e === 'keep' ? (cur.end && cur.end !== 'present' ? { date: cur.end, precision: cur.endPrecision || 'day', approx: false } : null) : e;
    setRelationshipDates(rel.id, toDates(sd, ed));
  };
  return (
    <Modal title={`${otherName} · ${link.label}`} onClose={close} footer={
      <>
        <button className="danger" onClick={() => { if (confirm(`Remove the link between ${displayName(person)} and ${otherName}?`)) { deleteRelationship(rel.id); onClose(); } }}>Remove link</button>
        <span className="spacer" />
        <button onClick={() => { close(); onOpen(link.other.id); }}>Open {link.other.id === db.selfId ? 'your page' : link.other.firstName || otherName}</button>
        <button className="primary" onClick={close}>{wordsChanged ? 'Save' : 'Done'}</button>
      </>
    }>
      <div className="link-dialog">
        <Avatar person={link.other} size={44} />
        <div>
          <div className="link-words">
            <label className="field">
              <span>{otherName === 'You' ? 'You are' : `${otherName} is`} {person.id === db.selfId ? 'your' : `${displayName(person)}’s`}…</span>
              <input value={otherIs} list={`${wordList}-a`} placeholder="e.g. Great-granddaughter" onChange={(e) => {
                setOtherIs(e.target.value);
                if (!personTouched) setPersonIs(genderedWord(inverseOf(db, e.target.value) || guessType(e.target.value).inverse || personIs, genderOf(db, person.id)));
              }} />
            </label>
            <label className="field">
              <span>…and {person.id === db.selfId ? 'you are' : `${displayName(person)} is`} {link.other.id === db.selfId ? 'your' : `${otherName}’s`}</span>
              <input value={personIs} list={`${wordList}-b`} placeholder="blank for one-way" onChange={(e) => { setPersonIs(e.target.value); setPersonTouched(true); }} />
            </label>
            <datalist id={`${wordList}-a`}>{byTyped(db.relationshipTypes.map((r) => r.name), otherIs).map((n) => <option key={n} value={n} />)}</datalist>
            <datalist id={`${wordList}-b`}>{byTyped(db.relationshipTypes.map((r) => r.name), personIs).map((n) => <option key={n} value={n} />)}</datalist>
          </div>
          <p>When did this start? Dates put the link on {person.id === db.selfId ? 'your' : `${person.firstName || 'this'}’s`} timeline, in the Relationships lane.</p>
          <div className="tag-period-row">
            <span className="muted small">Since</span>
            <LooseDateInput value={rel.start || ''} precision={rel.startPrecision} approx={rel.approx} edge="start" ariaLabel="Since"
              placeholder={bar?.auto ? formatLooseDate(bar.item.start, bar.item.startPrecision) : 'mm/dd/yyyy'} onCommit={(v) => save(v, 'keep')} />
            <span className="muted small">through</span>
            <LooseDateInput value={rel.end && rel.end !== 'present' ? rel.end : ''} precision={rel.endPrecision} edge="end" ariaLabel="Until"
              placeholder="now" presentWords onCommit={(v) => save('keep', v)} />
          </div>
          <p className="muted small">
            A year is enough (2005), ~ for approximate. Blank “through” = still true.
            {bar?.auto && ` Without a date, it starts at ${bar.autoFrom}.`}
            {' '}It ends when {link.other.kind === 'pet' ? 'the pet' : 'they'} passed away, if that’s on their timeline.
          </p>
        </div>
      </div>
    </Modal>
  );
}

/** Pick someone, say how they're related, and optionally when it started. */
export function LinkForm({ person, onDone, initialStart }: {
  person: Person;
  onDone: () => void;
  initialStart?: LooseDate;
}) {
  const db = useDB();
  const typeList = useId();
  const [target, setTarget] = useState<Person | null>(null);
  const [type, setType] = useState('');
  const [inverse, setInverse] = useState('');
  const [inverseTouched, setInverseTouched] = useState(false);
  const [familyChoice, setFamily] = useState<boolean | null>(null);
  // Only kinship words (Mother, Cousin, Grandson…) count as family unless you say otherwise.
  const family = familyChoice ?? guessType(type).family;
  const [since, setSinceRaw] = useState<LooseDate | null>(initialStart || null);
  const [sinceTouched, setSinceTouched] = useState(!!initialStart);
  const setSince = (v: LooseDate | null) => { setSinceRaw(v); setSinceTouched(true); };
  const [until, setUntil] = useState<LooseDate | null>(null);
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
    setFamily(null);
    // The other way round, in this person's own word: Jake is "Son", not "Child", once he's known to be a he.
    if (!inverseTouched) setInverse(genderedWord(inverseOf(db, t) || guessType(t).inverse, genderOf(db, person.id)));
  };

  // Family you're born into (sibling, parent, aunt, cousin…): "since" fills in with the younger
  // person's birth until you type something else (e.g. an adoption date) or clear it.
  const born = target && type.trim() && !sinceTouched ? birthStart(db, person.id, target.id, type.trim()) : null;
  const sinceShown: LooseDate | null = sinceTouched ? since : born ? { date: born.date, precision: 'day', approx: false } : null;
  const bornName = born ? (born.person.id === db.selfId ? 'your' : `${born.person.firstName || displayName(born.person)}’s`) : '';

  const save = () => {
    if (!target || !type.trim()) return;
    const cur = getDB();
    // "Sibling" for someone known to be a she is saved as "Sister" (and the other way round).
    const t = genderedWord(type.trim(), genderOf(cur, target.id));
    const inv = genderedWord(inverse.trim(), genderOf(cur, person.id));
    // Remember new relationship words for next time.
    const add = [];
    if (!cur.relationshipTypes.some((r) => r.name.toLowerCase() === t.toLowerCase())) add.push({ name: t, inverse: neutralWord(inv), family, generation: family ? guessType(t).generation : 0 });
    if (inv && !cur.relationshipTypes.some((r) => r.name.toLowerCase() === inv.toLowerCase()) && inv.toLowerCase() !== t.toLowerCase()) {
      add.push({ name: inv, inverse: t, family, generation: family ? guessType(inv).generation || -guessType(t).generation : 0 });
    }
    if (add.length) setRelationshipTypes([...cur.relationshipTypes, ...add]);
    const wasPerson = new Set([person, target].filter((p) => p.kind === 'person').map((p) => p.id));
    addRelationship(person.id, target.id, t, inv, toDates(sinceShown, until));
    // Linked as someone's pet: it's now marked as a pet.
    const nowPet = getDB().people.find((p) => wasPerson.has(p.id) && p.kind === 'pet');
    if (nowPet) showToast({ text: `${displayName(nowPet)} is now marked as a pet (Edit → Person / Pet changes it back).`, ms: 7000 });
    onDone();
  };

  const name = person.id === db.selfId ? 'you' : person.firstName || 'this person';
  const targetName = target ? (target.id === db.selfId ? 'you' : target.firstName || 'they') : 'they';

  return (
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
      {/* Two lists, each ordered by what's typed in its own box ("son" → Son before Godson). */}
      <datalist id={typeList}>{byTyped(db.relationshipTypes.map((r) => r.name), type).map((n) => <option key={n} value={n} />)}</datalist>
      <datalist id={`${typeList}-inv`}>{byTyped(db.relationshipTypes.map((r) => r.name), inverse).map((n) => <option key={n} value={n} />)}</datalist>
      <label className="field">
        <span>{`${cap(isAre(targetName))} ${possessive(name)}…`}</span>
        <input value={type} list={typeList} placeholder="e.g. Husband" onChange={(e) => chooseType(e.target.value)} />
      </label>
      <label className="field">
        <span>{`…and ${isAre(name)} ${possessive(targetName)}`}</span>
        <input value={inverse} list={`${typeList}-inv`} placeholder="e.g. Wife (leave blank for one-way)"
          onChange={(e) => { setInverse(e.target.value); setInverseTouched(true); }} />
      </label>
      {type.trim() && !known && (
        <label className="check small">
          <input type="checkbox" checked={family} onChange={(e) => setFamily(e.target.checked)} />
          “{type.trim()}” is a family relationship (shows in Families)
        </label>
      )}
      <div className="field">
        <span>When (optional — puts it on the timeline)</span>
        <div className="tag-period-row">
          <span className="muted small">Since</span>
          <LooseDateInput value={sinceShown?.date || ''} precision={sinceShown?.precision} approx={sinceShown?.approx} edge="start" ariaLabel="Since"
            placeholder="year or date" onCommit={setSince} />
          <span className="muted small">through</span>
          <LooseDateInput value={until?.date || ''} precision={until?.precision} edge="end" ariaLabel="Until" placeholder="now" presentWords onCommit={setUntil} />
        </div>
        {born && <p className="muted small auto-since">Filled in from {bornName} birth ({fmtFuzzy(born.date)}). Change it if the relationship started later — an adoption, for example — or clear it for no date.</p>}
      </div>
      <div className="row">
        <button onClick={onDone}>Cancel</button>
        <button className="primary" disabled={!target || !type.trim()} onClick={save}>Link</button>
      </div>
    </div>
  );
}

export function Relationships({ person, onOpen }: { person: Person; onOpen: (id: string) => void }) {
  const db = useDB();
  const [adding, setAdding] = useState(false);
  const [open, setOpen] = useState<LinkView | null>(null);
  const [ordering, setOrdering] = useState(false);
  const links = linksFor(db, person.id);
  const siblings = person.kind === 'pet' ? [] : siblingGroup(db, person.id);
  const sibIds = new Set(siblings.map((p) => p.id));

  return (
    <div className="relationships">
      {links.length === 0 && !adding && <p className="muted">No linked people yet.</p>}
      <ul className="link-list">
        {links.map((l) => {
          const { rel, other, label } = l;
          const when = relDatesText(rel);
          const older = sibIds.has(other.id) && other.id !== person.id ? isOlder(other, person) : null;
          return (
            <li key={rel.id}>
              <button className="link-person" onClick={() => onOpen(other.id)}>
                <Avatar person={other} size={28} />
                <span>{other.id === db.selfId ? 'You' : displayName(other)}</span>
                {!other.met && <span className="badge muted">not met</span>}
              </button>
              <button className="rel-label" onClick={() => setOpen(l)} title="Edit the words or dates">
                <span className={/^relative$/i.test(label) ? "placeholder-word-text" : undefined} title={/^relative$/i.test(label) ? "Not set yet: tap to say how they’re related" : undefined}>{label}{older !== null && <span className="rel-age"> · {older ? 'older' : 'younger'}</span>}</span>
                {when && <span className="rel-when">{when}</span>}
              </button>
              <button className="icon" title="Edit this link: the words, dates" aria-label={`Edit link with ${displayName(other)}`} onClick={() => setOpen(l)}>✎</button>
              <button className="icon" title="Remove link (both directions)" onClick={() => deleteRelationship(rel.id)}>×</button>
              {(() => {
                // A neutral word because we don't know if they're a she or a he: one tap picks the
                // word, and every other family word for them follows (Aunt, Mother, Wife…).
                const kin = kinOf(db, label);
                if (!kin || !kinGendered(kin) || genderOf(db, other.id) || other.kind === 'pet') return null;
                return (
                  <span className="gender-pick small" title={`Sets ${other.firstName || displayName(other)} as she or he — their other family words follow`}>
                    {(['f', 'm'] as const).map((g) => (
                      <button key={g} className="small" onClick={() => setGender(other.id, g)}>{kinWord(kin, g)}</button>
                    ))}
                    <button className="small link-btn" title="Keep neutral words for them" onClick={() => setGender(other.id, 'x')}>neither</button>
                  </span>
                );
              })()}
            </li>
          );
        })}
      </ul>
      {adding ? (
        <LinkForm person={person} onDone={() => setAdding(false)} />
      ) : (
        <button className="primary small" onClick={() => setAdding(true)}>+ Link to another person or pet</button>
      )}
      {siblings.length > 1 && (
        <button className="link small birth-order-link" onClick={() => setOrdering(true)}>
          Birth order of {siblings.length} siblings…
        </button>
      )}
      {ordering && <BirthOrderDialog personId={person.id} onClose={() => setOrdering(false)} />}
      <SuggestedLinks personIds={[person.id]} />
      <HouseholdHints ids={[person.id]} title="Who else lives there?" />
      {open && <LinkDialog person={person} link={open} onClose={() => setOpen(null)} onOpen={onOpen} />}
    </div>
  );
}

/** "Wendy is Julie’s sister and Adam’s mother is Julie, so Wendy is Adam’s Aunt" → Add / No. */
export function SuggestedLinks({ personIds, title = 'Suggested family links' }: { personIds: string[]; title?: string }) {
  const db = useDB();
  const list = useMemo(() => suggestLinks(db, personIds), [db, personIds.join(',')]);
  const unsureList = useMemo(() => suggestLinks(db, personIds, true), [db, personIds.join(',')]);
  const [showUnsure, setShowUnsure] = useState(false);
  if (!list.length && !unsureList.length) return null;
  const name = (id: string) => (id === db.selfId ? 'You' : displayName(db.people.find((p) => p.id === id)!));
  const accept = (xs: SuggestedLink[]) => acceptSuggestions(xs);
  const isAre = (id: string) => (id === db.selfId ? 'are' : 'is');
  const whose = (id: string) => (id === db.selfId ? 'your' : `${name(id)}’s`);
  // Not known whether they're a she or a he: offer both words (Sister / Brother) instead of
  // guessing; the choice is remembered on their page.
  const pickGender = (s: SuggestedLink): ('f' | 'm')[] | null =>
    s.kin && kinGendered(s.kin) && !genderOf(db, s.bId) && db.people.find((p) => p.id === s.bId)?.kind !== 'pet' ? ['f', 'm'] : null;
  const sure = list.filter((s) => !s.likely);
  const asks = list.filter((s) => s.likely);
  return (
    <div className="suggested-links">
      <div className="row">
        <strong className="small">{title}</strong>
        <span className="muted small">worked out from the links you have</span>
        <span className="spacer" />
        {sure.length > 1 && <button className="small" onClick={() => accept(sure)}>Add all {sure.length}</button>}
      </div>
      <ul>
        {[...asks, ...(showUnsure ? unsureList : [])].map((s) => (
          <li key={s.key} className="suggest-ask">
            <span className="suggest-text">{s.bId === db.selfId ? 'Are you' : `Is ${name(s.bId)}`} {s.aId === db.selfId ? 'your' : `${name(s.aId)}’s`} <strong>{pickGender(s) ? `${kinWord(s.kin!, 'f')} or ${kinWord(s.kin!, 'm')}` : s.aToB}</strong>?
              <span className="muted small"> ({askWhy(db, s, name, whose)})</span></span>
            <span className="suggest-actions">
              {pickGender(s) ? pickGender(s)!.map((g) => (
                <button key={g} className="small primary" title={`Yes — and remember ${name(s.bId)} is ${g === 'f' ? 'a woman' : 'a man'}`}
                  onClick={() => acceptSuggestions([{ ...s, aToB: kinWord(s.kin!, g) }], { [s.bId]: g })}>Yes, {kinWord(s.kin!, g)}</button>
              )) : <button className="small primary" onClick={() => accept([s])}>Yes</button>}
              {s.alts?.map((a) => (
                <button key={a.label} className="small" onClick={() => accept([{ ...s, aToB: genderedWord(a.aToB, genderOf(db, s.bId)), bToA: genderedWord(a.bToA, genderOf(db, s.aId)) }])}>{genderedWord(a.label, genderOf(db, s.bId))}</button>
              ))}
              <button className="small" title="They aren’t related that way — don’t ask again" onClick={() => { unsureSuggestion(s.key, false); dismissSuggestion(s.key); }}>No</button>
              {unsureList.includes(s) ? <span className="muted small">not sure yet</span>
                : <button className="small" title="You don’t know (yet): stop asking. It waits under “Not sure” to answer later." onClick={() => unsureSuggestion(s.key)}>Don’t know</button>}
            </span>
          </li>
        ))}
        {sure.map((s) => (
          <li key={s.key}>
            <span className="suggest-text">{name(s.bId)} {isAre(s.bId)} {whose(s.aId)} <strong>{pickGender(s) ? `${kinWord(s.kin!, 'f')} or ${kinWord(s.kin!, 'm')}` : s.aToB}</strong>
              <span className="muted small"> (via {s.via === db.selfId ? "you" : name(s.via)})</span></span>
            <span className="suggest-actions">
              {pickGender(s) ? pickGender(s)!.map((g) => (
                <button key={g} className="small primary" title={`Add — and remember ${name(s.bId)} is ${g === 'f' ? 'a woman' : 'a man'}`}
                  onClick={() => acceptSuggestions([{ ...s, aToB: kinWord(s.kin!, g) }], { [s.bId]: g })}>{kinWord(s.kin!, g)}</button>
              )) : <button className="small primary" onClick={() => accept([s])}>Add</button>}
              <button className="small" title="Don’t suggest this again" onClick={() => { unsureSuggestion(s.key, false); dismissSuggestion(s.key); }}>Not right</button>
              {unsureList.includes(s) ? <span className="muted small">not sure yet</span>
                : <button className="small" title="You don’t know (yet): stop asking. It waits under “Not sure” to answer later." onClick={() => unsureSuggestion(s.key)}>Don’t know</button>}
            </span>
          </li>
        ))}
      </ul>
      {unsureList.length > 0 && (
        <button className="link small" onClick={() => setShowUnsure(!showUnsure)}>
          {showUnsure ? 'Hide' : 'Show'} {unsureList.length} you weren’t sure about
        </button>
      )}
    </div>
  );
}

/** Why we're asking: "both are parents of Max", "Janet is your Grandmother". */
function askWhy(db: Database, s: SuggestedLink, name: (id: string) => string, whose: (id: string) => string): string {
  if (/spouse|wife|husband/i.test(s.aToB)) return `both are parents of ${s.via === db.selfId ? 'you' : name(s.via)}`;
  const l = kinLinks(db, s.via).find((x) => x.otherId === s.bId);
  const who = s.bId === db.selfId ? 'you are' : `${name(s.bId)} is`;
  return l ? `${who} ${whose(s.via)} ${kinWord(l.kin, genderOf(db, s.bId))}` : `through ${name(s.via)}`;
}

