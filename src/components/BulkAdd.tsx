import { useId, useRef, useState } from 'react';
import { bulkAddPeople, setRelationshipTypes, type BulkRow } from '../actions';
import { guessType } from '../kinship';
import { getDB, undo, useDB } from '../store';
import type { Person, PersonKind } from '../types';
import { displayName, findDuplicates, fmtFuzzy, parseLooseDate, parseLooseRange } from '../util';
import { inverseOf, PersonPicker } from './Relationships';
import { Avatar, Modal, showToast } from './ui';

const emptyRow = (): BulkRow => ({ firstName: '', lastName: '', birthday: '', phone: '', email: '', notes: '' });

/** Chips for a list of names with a box to add more (tags, locations). */
function NameChips({ values, onChange, options, placeholder, color }: {
  values: string[]; onChange: (v: string[]) => void; options: string[]; placeholder: string; color?: string;
}) {
  const listId = useId();
  const [text, setText] = useState('');
  const add = () => {
    const t = text.trim();
    if (t && !values.some((v) => v.toLowerCase() === t.toLowerCase())) onChange([...values, t]);
    setText('');
  };
  return (
    <div className="name-chips">
      {values.map((v) => (
        <span key={v} className="chip" style={color ? { background: color } : undefined}>
          {v} <button className="chip-x" onClick={() => onChange(values.filter((x) => x !== v))} aria-label={`Remove ${v}`}>×</button>
        </span>
      ))}
      <input value={text} list={listId} placeholder={placeholder} onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ',') { e.preventDefault(); add(); } }} onBlur={add} />
      <datalist id={listId}>{options.filter((o) => !values.includes(o)).map((o) => <option key={o} value={o} />)}</datalist>
    </div>
  );
}

/**
 * Add several people at once who share something (a workplace, a team, a trip, where they live):
 * a grid of names and basic details, plus tags, locations, dates, place met and a link that
 * every one of them gets. One undo step.
 */
export function BulkAdd({ onClose }: { onClose: () => void }) {
  const db = useDB();
  const typeList = useId();
  const [kind, setKind] = useState<PersonKind>('person');
  const [rows, setRows] = useState<BulkRow[]>([emptyRow(), emptyRow(), emptyRow(), emptyRow(), emptyRow()]);
  const [tags, setTags] = useState<string[]>([]);
  const [places, setPlaces] = useState<string[]>([]);
  const [when, setWhen] = useState('');
  const [placeMet, setPlaceMet] = useState('');
  const [met, setMet] = useState(true);
  const [linkTo, setLinkTo] = useState<Person | null>(db.people.find((p) => p.id === db.selfId) || null);
  const [linkOn, setLinkOn] = useState(false);
  const [relType, setRelType] = useState('');
  const [relInverse, setRelInverse] = useState('');
  const grid = useRef<HTMLTableElement>(null);

  const range = when.trim() ? parseLooseRange(when) : null;
  const named = rows.filter((r) => r.firstName.trim());
  const badDates = rows.map((r) => !!r.birthday && !parseLooseDate(r.birthday) && !/^\d{1,2}\/\d{1,2}$/.test(r.birthday.trim()));

  const setRow = (i: number, patch: Partial<BulkRow>) => setRows((rs) => {
    const next = rs.map((r, j) => (j === i ? { ...r, ...patch } : r));
    // Always one empty row at the bottom to type into.
    if (next[next.length - 1].firstName.trim()) next.push(emptyRow());
    return next;
  });

  // Paste a list of names (one per line, from a spreadsheet or an email) into a name box.
  const onPaste = (i: number, e: React.ClipboardEvent<HTMLInputElement>) => {
    const text = e.clipboardData.getData('text');
    if (!/\n/.test(text.trim())) return;
    e.preventDefault();
    const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    setRows((rs) => {
      const next = [...rs];
      lines.forEach((line, k) => {
        const cells = line.split('\t');
        let first = cells[0] || '', last = cells[1] || '';
        if (cells.length === 1) {
          // "Smith, John" or "John Smith"
          const comma = line.match(/^([^,]+),\s*(.+)$/);
          if (comma) { first = comma[2]; last = comma[1]; } else { const parts = line.split(/\s+/); first = parts[0]; last = parts.slice(1).join(' '); }
        }
        const row = { ...emptyRow(), firstName: first, lastName: kind === 'pet' ? '' : last, phone: cells[2] || '', email: cells[3] || '' };
        if (i + k < next.length) next[i + k] = { ...next[i + k], ...row };
        else next.push(row);
      });
      if (next[next.length - 1].firstName.trim()) next.push(emptyRow());
      return next;
    });
  };

  // Enter moves down the same column (like a spreadsheet).
  const onKey = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    const td = (e.target as HTMLElement).closest('td')!;
    const col = [...td.parentElement!.children].indexOf(td);
    const tr = td.parentElement!.nextElementSibling;
    setTimeout(() => {
      const nextRow = tr || grid.current?.querySelector('tbody tr:last-child');
      nextRow?.children[col]?.querySelector('input')?.focus();
    }, 0);
  };

  const save = () => {
    if (!named.length) return;
    if (when.trim() && !range) return;
    let link: { personId: string; type: string; inverse: string } | undefined;
    if (linkOn && linkTo && relType.trim()) {
      const t = relType.trim(), inv = relInverse.trim();
      const cur = getDB();
      const add = [];
      if (!cur.relationshipTypes.some((r) => r.name.toLowerCase() === t.toLowerCase())) add.push({ name: t, ...guessType(t), inverse: inv });
      if (inv && inv.toLowerCase() !== t.toLowerCase() && !cur.relationshipTypes.some((r) => r.name.toLowerCase() === inv.toLowerCase())) add.push({ name: inv, ...guessType(inv), inverse: t });
      if (add.length) setRelationshipTypes([...cur.relationshipTypes, ...add]);
      // "Kim is Adam's Coworker": stored from the person they're linked to.
      link = { personId: linkTo.id, type: t, inverse: inv };
    }
    const dates = range ? {
      start: range.start.date, startPrecision: range.start.precision === 'day' ? undefined : range.start.precision,
      end: !range.end ? 'present' as const : range.end === 'present' ? 'present' as const : range.end.date,
      endPrecision: range.end && range.end !== 'present' && range.end.precision !== 'day' ? range.end.precision : undefined,
      approx: range.start.approx || (!!range.end && range.end !== 'present' && range.end.approx) || undefined,
    } : undefined;
    const ids = bulkAddPeople(named.map((r) => {
      const b = r.birthday.trim();
      const md = b.match(/^(\d{1,2})\/(\d{1,2})$/); // month/day, year unknown
      const d = md ? null : parseLooseDate(b);
      return { ...r, birthday: md ? `--${md[1].padStart(2, '0')}-${md[2].padStart(2, '0')}` : d && d.precision === 'day' ? d.date : '' };
    }), { kind, met, placeMet, tags, places, dates, linkTo: link });
    onClose();
    showToast({ text: `Added ${ids.length} ${kind === 'pet' ? (ids.length === 1 ? 'pet' : 'pets') : ids.length === 1 ? 'person' : 'people'}.`, action: { label: 'Undo', run: () => undo() }, ms: 8000 });
  };

  const whenText = !when.trim() ? 'Optional. Blank = no dates (tags only).' : !range ? 'Can’t read that — try 2019, ~2004, 6/2015 – now or 1996 – May 2007'
    : `${fmtFuzzy(range.start.date, range.start.precision, range.start.approx)} → ${!range.end || range.end === 'present' ? 'present' : fmtFuzzy(range.end.date, range.end.precision, range.end.approx)}`;
  const who = kind === 'pet' ? 'pets' : 'people';

  return (
    <Modal title={`Add several ${who}`} onClose={onClose} wide footer={
      <>
        <span className="muted small">Tip: paste a list of names (one per line, or copied from a spreadsheet) into a name box.</span>
        <span className="spacer" />
        <button onClick={onClose}>Cancel</button>
        <button className="primary" disabled={!named.length || (!!when.trim() && !range)} onClick={save}>
          Add {named.length || ''} {named.length === 1 ? (kind === 'pet' ? 'pet' : 'person') : who}
        </button>
      </>
    }>
      <div className="bulk-add">
        <div className="row wrap">
          <div className="seg">
            <button className={kind === 'person' ? 'on' : ''} onClick={() => setKind('person')}>People</button>
            <button className={kind === 'pet' ? 'on' : ''} onClick={() => setKind('pet')}>🐾 Pets</button>
          </div>
          <div className="seg met-toggle">
            <button className={met ? 'on' : ''} onClick={() => setMet(true)}>{met && '✓ '}Have met</button>
            <button className={!met ? 'on' : ''} onClick={() => setMet(false)}>{!met && '✓ '}Have not met</button>
          </div>
        </div>

        <fieldset className="bulk-common">
          <legend>What they all have in common</legend>
          <div className="bulk-common-grid">
            <label className="field"><span>Tags</span>
              <NameChips values={tags} onChange={setTags} options={db.tags.map((t) => t.name)} placeholder="e.g. Acme Corp, Pickleball Team" />
            </label>
            <label className="field"><span>📍 Locations</span>
              <NameChips values={places} onChange={setPlaces} options={db.places.map((p) => p.name)} placeholder="e.g. St. Francis" color="#3a9d5d" />
            </label>
            <label className="field"><span>When (for the tags and locations)</span>
              <input value={when} onChange={(e) => setWhen(e.target.value)} placeholder="e.g. 2019 – now, ~2004, 1996 – May 2007" aria-invalid={!!when.trim() && !range} />
              <span className={`small ${when.trim() && !range ? 'tag-warning' : range ? 'when-preview' : 'muted'}`}>{whenText}</span>
            </label>
            <label className="field"><span>Place met</span>
              <input value={placeMet} onChange={(e) => setPlaceMet(e.target.value)} list={`${typeList}-p`} placeholder="e.g. Company picnic" />
              <datalist id={`${typeList}-p`}>{db.places.map((p) => <option key={p.id} value={p.name} />)}</datalist>
            </label>
          </div>
          <label className="check small"><input type="checkbox" checked={linkOn} onChange={(e) => setLinkOn(e.target.checked)} /> Link each of them to someone</label>
          {linkOn && (
            <div className="row wrap bulk-link">
              <span className="small">Each is</span>
              {linkTo ? (
                <span className="picked"><Avatar person={linkTo} size={20} /> {linkTo.id === db.selfId ? 'your' : `${displayName(linkTo)}’s`}
                  <button className="icon" onClick={() => setLinkTo(null)} aria-label="Change">×</button></span>
              ) : <PersonPicker onPick={setLinkTo} placeholder="Whose…" />}
              <input className="bulk-rel" value={relType} list={typeList} placeholder="Coworker"
                onChange={(e) => { setRelType(e.target.value); setRelInverse(inverseOf(db, e.target.value) || guessType(e.target.value).inverse || e.target.value); }} />
              <span className="small">and {linkTo?.id === db.selfId ? 'you are' : 'they are'} their</span>
              <input className="bulk-rel" value={relInverse} list={typeList} placeholder="Coworker" onChange={(e) => setRelInverse(e.target.value)} />
              <datalist id={typeList}>{db.relationshipTypes.map((r) => <option key={r.name} value={r.name} />)}</datalist>
            </div>
          )}
        </fieldset>

        <div className="table-wrap">
          <table className="bulk-grid" ref={grid}>
            <thead>
              <tr>
                <th>#</th><th>{kind === 'pet' ? 'Name *' : 'First name *'}</th>{kind === 'person' && <th>Last name</th>}
                <th>Birthday</th>{kind === 'person' && <><th>Phone</th><th>Email</th></>}<th>Note</th><th />
              </tr>
            </thead>
            <tbody>
              {rows.map((r, i) => {
                const dup = r.firstName.trim() ? findDuplicates(db.people, r.firstName, r.lastName).find((d) => d.strong) : undefined;
                const twice = r.firstName.trim() && rows.findIndex((x) => x.firstName.trim().toLowerCase() === r.firstName.trim().toLowerCase() && x.lastName.trim().toLowerCase() === r.lastName.trim().toLowerCase()) < i;
                return (
                  <tr key={i} className={dup || twice ? 'dup' : ''}>
                    <td className="muted small">{i + 1}</td>
                    <td><input value={r.firstName} onChange={(e) => setRow(i, { firstName: e.target.value })} onPaste={(e) => onPaste(i, e)} onKeyDown={onKey} autoFocus={i === 0} aria-label={`Row ${i + 1} first name`} /></td>
                    {kind === 'person' && <td><input value={r.lastName} onChange={(e) => setRow(i, { lastName: e.target.value })} onKeyDown={onKey} aria-label={`Row ${i + 1} last name`} /></td>}
                    <td><input value={r.birthday} onChange={(e) => setRow(i, { birthday: e.target.value })} onKeyDown={onKey} placeholder={i === 0 ? "6/15/1980" : ""} aria-invalid={badDates[i]} aria-label={`Row ${i + 1} birthday`} /></td>
                    {kind === 'person' && <>
                      <td><input type="tel" value={r.phone} onChange={(e) => setRow(i, { phone: e.target.value })} onKeyDown={onKey} aria-label={`Row ${i + 1} phone`} /></td>
                      <td><input type="email" value={r.email} onChange={(e) => setRow(i, { email: e.target.value })} onKeyDown={onKey} aria-label={`Row ${i + 1} email`} /></td>
                    </>}
                    <td><input value={r.notes} onChange={(e) => setRow(i, { notes: e.target.value })} onKeyDown={onKey} aria-label={`Row ${i + 1} note`} /></td>
                    <td className="bulk-flag">
                      {dup ? <a className="small" href={`#/person/${dup.person.id}`} target="_blank" rel="noreferrer" title={`${dup.reason}: ${displayName(dup.person)} is already in your people`}>⚠ already?</a>
                        : twice ? <span className="small tag-warning" title="This name is in the list twice">⚠ twice</span>
                        : rows.length > 1 && (r.firstName || r.lastName) ? <button className="icon" title="Clear this row" onClick={() => setRows((rs) => rs.length > 1 ? rs.filter((_, j) => j !== i) : rs)}>×</button> : null}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <p className="muted small">Birthdays: 6/15/1980, or 6/15 if you don’t know the year. Enter moves down a column. Each new entry can be filled in further later.</p>
      </div>
    </Modal>
  );
}
