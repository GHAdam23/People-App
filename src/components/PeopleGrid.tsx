import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { applyGrid, gridRowOf, setRelationshipTypes, type GridRow } from '../actions';
import { guessType } from '../kinship';
import { getDB, undo as undoStore, useDB } from '../store';
import type { Person, PersonKind } from '../types';
import { displayName, findDuplicates, fmtFuzzy, parseLooseDate, parseLooseRange, uid } from '../util';
import { inverseOf, PersonPicker } from './Relationships';
import { Avatar, Modal, showToast } from './ui';
import { PawIcon } from './icons';
import { confetti } from '../confetti';

/** Open the grid from anywhere (people list selection, search results, dashboard). */
export function openPeopleGrid(ids: string[] = []) {
  window.dispatchEvent(new CustomEvent('people-grid', { detail: ids }));
}

type TextField = 'firstName' | 'lastName' | 'nickname' | 'birthday' | 'phone' | 'email' | 'placeMet' | 'notes';
type Field = TextField | 'met' | 'kind' | 'tags' | 'places';

/** ISO / --MM-DD → what you'd type: 6/15/1980 or 6/15. */
function bdayText(iso: string): string {
  const md = iso.match(/^--(\d\d)-(\d\d)$/);
  if (md) return `${+md[1]}/${+md[2]}`;
  const m = iso.match(/^(\d{4})-(\d\d)-(\d\d)$/);
  return m ? `${+m[2]}/${+m[3]}/${m[1]}` : iso;
}
/** What was typed → ISO / --MM-DD; null when it can't be read. */
function bdayISO(text: string): string | null {
  const b = text.trim();
  if (!b) return '';
  const md = b.match(/^(\d{1,2})\/(\d{1,2})$/);
  if (md) return `--${md[1].padStart(2, '0')}-${md[2].padStart(2, '0')}`;
  const d = parseLooseDate(b);
  return d && d.precision === 'day' ? d.date : null;
}

const blank = (kind: PersonKind = 'person', met = true): GridRow => ({
  key: uid(), kind, firstName: '', lastName: '', nickname: '', birthday: '', phone: '', email: '', placeMet: '', met, notes: '', tags: [], places: [],
});
const withBlank = (rows: GridRow[]) => (rows.length && !rows[rows.length - 1].personId && !rows[rows.length - 1].firstName.trim() ? rows : [...rows, blank()]);

/** Chips for tag / location names inside a grid cell. */
function ChipCell({ values, options, onAdd, onRemove, place, label }: {
  values: string[]; options: string[]; onAdd: (v: string) => void; onRemove: (v: string) => void; place?: boolean; label: string;
}) {
  const listId = useId();
  const [text, setText] = useState('');
  const add = () => { const t = text.trim(); if (t && !values.some((v) => v.toLowerCase() === t.toLowerCase())) onAdd(t); setText(''); };
  return (
    <div className="grid-chips">
      {values.map((v) => (
        <span key={v} className={`chip ${place ? 'place-chip' : ''}`}>{v}
          <button className="chip-x" onClick={() => onRemove(v)} aria-label={`Remove ${v}`} tabIndex={-1}>×</button>
        </span>
      ))}
      <input value={text} list={listId} placeholder="+" aria-label={label} onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ',') { e.preventDefault(); e.stopPropagation(); add(); } else if (e.key === 'Backspace' && !text && values.length) onRemove(values[values.length - 1]); }}
        onBlur={add} />
      <datalist id={listId}>{options.filter((o) => !values.includes(o)).map((o) => <option key={o} value={o} />)}</datalist>
    </div>
  );
}

/**
 * The people grid ("edit matrix"): people already in the app and new rows side by side.
 * Tick rows to edit them together — a change in any cell of a ticked row goes to every
 * ticked row. Nothing is saved until "Save"; Undo / Redo here step through your edits.
 */
export function PeopleGrid({ ids, onClose }: { ids: string[]; onClose: () => void }) {
  const db = useDB();
  const relList = useId();
  const original = useMemo(() => {
    const m = new Map<string, GridRow>();
    const cur = getDB();
    ids.forEach((id) => { const p = cur.people.find((x) => x.id === id); if (p) m.set(id, gridRowOf(cur, p)); });
    return m;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const [rows, setRowsRaw] = useState<GridRow[]>(() => {
    const start = [...original.values()].map((r) => ({ ...r, birthday: bdayText(r.birthday) }));
    return start.length ? withBlank(start) : [blank(), blank(), blank(), blank(), blank()];
  });
  const [past, setPast] = useState<GridRow[][]>([]);
  const [future, setFuture] = useState<GridRow[][]>([]);
  const lastEdit = useRef('');
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [prevSel, setPrevSel] = useState<Set<string>>(new Set());
  const anchor = useRef<string | null>(null);
  const [when, setWhen] = useState('');
  const [linkOn, setLinkOn] = useState(false);
  const [linkTo, setLinkTo] = useState<Person | null>(db.people.find((p) => p.id === db.selfId) || null);
  const [relType, setRelType] = useState('');
  const [relInverse, setRelInverse] = useState('');
  const table = useRef<HTMLTableElement>(null);

  const range = when.trim() ? parseLooseRange(when) : null;
  const tagNames = db.tags.map((t) => t.name), placeNames = db.places.map((p) => p.name);

  /** Change rows, remembering the step for Undo. Typing in one cell counts as one step. */
  const commit = (next: GridRow[], editKey = '') => {
    if (!editKey || editKey !== lastEdit.current) { setPast((p) => [...p.slice(-199), rows]); setFuture([]); }
    lastEdit.current = editKey;
    setRowsRaw(withBlank(next));
  };
  const undo = () => { if (!past.length) return; setFuture((f) => [rows, ...f]); setRowsRaw(past[past.length - 1]); setPast((p) => p.slice(0, -1)); lastEdit.current = ''; };
  const redo = () => { if (!future.length) return; setPast((p) => [...p, rows]); setRowsRaw(future[0]); setFuture((f) => f.slice(1)); lastEdit.current = ''; };

  /** Which rows an edit in `key` goes to: every ticked row when `key` is ticked, else just that one. */
  const targets = (key: string) => (sel.has(key) && sel.size > 1 ? sel : new Set([key]));
  const setField = (key: string, field: Field, value: string | boolean) => {
    const t = targets(key);
    commit(rows.map((r) => (t.has(r.key) && !(field === 'kind' && r.personId) ? { ...r, [field]: value } : r)), `${key}:${field}`);
  };
  const addChip = (key: string, field: 'tags' | 'places', v: string) => {
    const t = targets(key);
    commit(rows.map((r) => (t.has(r.key) && !r[field].some((x) => x.toLowerCase() === v.toLowerCase()) ? { ...r, [field]: [...r[field], v] } : r)));
  };
  const removeChip = (key: string, field: 'tags' | 'places', v: string) => {
    const t = targets(key);
    commit(rows.map((r) => (t.has(r.key) ? { ...r, [field]: r[field].filter((x) => x.toLowerCase() !== v.toLowerCase()) } : r)));
  };
  const removeRow = (key: string) => {
    commit(rows.filter((r) => r.key !== key));
    setSel((s) => { const n = new Set(s); n.delete(key); return n; });
  };

  // Ticking rows: click, Shift+click for a range, Ctrl/⌘+click is the same as click (toggle).
  const tick = (key: string, shift: boolean) => {
    setSel((s) => {
      const n = new Set(s);
      if (shift && anchor.current) {
        const keys = rows.map((r) => r.key);
        const [a, b] = [keys.indexOf(anchor.current), keys.indexOf(key)].sort((x, y) => x - y);
        if (a >= 0) keys.slice(a, b + 1).forEach((k) => n.add(k));
      } else if (n.has(key)) n.delete(key); else n.add(key);
      return n;
    });
    anchor.current = key;
  };
  const filled = rows.filter((r) => r.personId || r.firstName.trim());
  const clearSel = () => { if (sel.size) setPrevSel(sel); setSel(new Set()); };
  const reselect = () => setSel(new Set([...prevSel].filter((k) => rows.some((r) => r.key === k))));
  const selectAll = () => setSel(new Set(filled.map((r) => r.key)));

  // Paste a list of names (one per line, or cells from a spreadsheet) into a first-name box.
  const onPaste = (key: string, e: React.ClipboardEvent<HTMLInputElement>) => {
    const text = e.clipboardData.getData('text');
    if (!/\n/.test(text.trim())) return;
    e.preventDefault();
    const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    const next = rows.filter((r) => r.personId || r.firstName.trim() || r.key === key);
    let i = next.findIndex((r) => r.key === key);
    for (const line of lines) {
      const cells = line.split('\t');
      let first = cells[0] || '', last = cells[1] || '';
      if (cells.length === 1) {
        const comma = line.match(/^([^,]+),\s*(.+)$/);
        if (comma) { first = comma[2]; last = comma[1]; } else { const parts = line.split(/\s+/); first = parts[0]; last = parts.slice(1).join(' '); }
      }
      const base = next[i] && !next[i].personId && !next[i].firstName.trim() ? next[i] : blank();
      const row = { ...base, firstName: first, lastName: last, phone: cells[2] || base.phone, email: cells[3] || base.email };
      if (next[i] === base) next[i] = row; else next.splice(i, 0, row);
      i++;
    }
    commit(next);
  };

  // Enter moves down the same column, like a spreadsheet.
  const onKey = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    const td = (e.target as HTMLElement).closest('td')!;
    const col = [...td.parentElement!.children].indexOf(td);
    const tr = td.parentElement!.nextElementSibling;
    setTimeout(() => (tr || table.current?.querySelector('tbody tr:last-child'))?.children[col]?.querySelector('input')?.focus(), 0);
  };

  // Ctrl+Z / Ctrl+Y step through the grid's own edits while it's open.
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey)) return;
      const key = e.key.toLowerCase();
      if (key === 'z' || key === 'y') {
        e.preventDefault(); e.stopImmediatePropagation();
        if (key === 'y' || e.shiftKey) redo(); else undo();
      }
    };
    window.addEventListener('keydown', k, true);
    return () => window.removeEventListener('keydown', k, true);
  });

  const changedKeys = new Set(rows.filter((r) => {
    const o = r.personId && original.get(r.key);
    if (!o) return false;
    const a = { ...r, birthday: bdayISO(r.birthday) ?? r.birthday };
    return JSON.stringify([a.firstName.trim(), a.lastName.trim(), a.nickname.trim(), a.birthday, a.phone.trim(), a.email.trim(), a.placeMet.trim(), a.met, a.notes, [...a.tags].sort(), [...a.places].sort()])
      !== JSON.stringify([o.firstName, o.lastName, o.nickname, o.birthday, o.phone, o.email, o.placeMet, o.met, o.notes, [...o.tags].sort(), [...o.places].sort()]);
  }).map((r) => r.key));
  const newRows = rows.filter((r) => !r.personId && r.firstName.trim());
  const bad = rows.filter((r) => (r.personId || r.firstName.trim()) && bdayISO(r.birthday) === null);
  const anyChipAdded = rows.some((r) => {
    const o = r.personId ? original.get(r.key) : undefined;
    return (r.firstName.trim() || r.personId) && (r.tags.some((t) => !o?.tags.includes(t)) || r.places.some((t) => !o?.places.includes(t)));
  });
  const dirty = changedKeys.size > 0 || newRows.length > 0;
  const canSave = dirty && !bad.length && !(when.trim() && !range);

  const save = () => {
    if (!canSave) return;
    let link: { personId: string; type: string; inverse: string } | undefined;
    if (linkOn && linkTo && relType.trim() && newRows.length) {
      const t = relType.trim(), inv = relInverse.trim();
      const cur = getDB();
      const add = [];
      if (!cur.relationshipTypes.some((r) => r.name.toLowerCase() === t.toLowerCase())) add.push({ name: t, ...guessType(t), inverse: inv });
      if (inv && inv.toLowerCase() !== t.toLowerCase() && !cur.relationshipTypes.some((r) => r.name.toLowerCase() === inv.toLowerCase())) add.push({ name: inv, ...guessType(inv), inverse: t });
      if (add.length) setRelationshipTypes([...cur.relationshipTypes, ...add]);
      link = { personId: linkTo.id, type: t, inverse: inv };
    }
    const dates = range ? {
      start: range.start.date, startPrecision: range.start.precision === 'day' ? undefined : range.start.precision,
      end: !range.end ? 'present' as const : range.end === 'present' ? 'present' as const : range.end.date,
      endPrecision: range.end && range.end !== 'present' && range.end.precision !== 'day' ? range.end.precision : undefined,
      approx: range.start.approx || (!!range.end && range.end !== 'present' && range.end.approx) || undefined,
    } : undefined;
    const res = applyGrid(rows.map((r) => ({ ...r, birthday: bdayISO(r.birthday) ?? '' })), original, dates, link);
    onClose();
    const parts = [res.added.length && `added ${res.added.length}`, res.changed && `updated ${res.changed}`].filter(Boolean).join(', ');
    showToast({ text: `Saved: ${parts}.`, action: { label: 'Undo', run: () => undoStore() }, ms: 8000 });
    if (res.added.length) confetti();
  };
  const close = () => { if (!dirty || confirm('Close the grid without saving your changes?')) onClose(); };

  const whenText = !when.trim() ? 'Blank = no dates.' : !range ? 'Can’t read that — try 2019, ~2004, 6/2015 – now'
    : `${fmtFuzzy(range.start.date, range.start.precision, range.start.approx)} → ${!range.end || range.end === 'present' ? 'present' : fmtFuzzy(range.end.date, range.end.precision, range.end.approx)}`;

  const text = (r: GridRow, f: TextField, i: number, extra: Partial<React.InputHTMLAttributes<HTMLInputElement>> = {}) => (
    <input value={r[f]} onChange={(e) => setField(r.key, f, e.target.value)} onKeyDown={onKey} onBlur={() => { lastEdit.current = ''; }}
      aria-label={`Row ${i + 1} ${f}`} {...extra} />
  );

  return (
    <Modal title={original.size ? `Edit ${original.size} in a grid` : 'Add several people'} onClose={close} wide className="grid-modal" footer={
      <>
        <span className="muted small">{changedKeys.size ? `${changedKeys.size} changed` : ''}{changedKeys.size && newRows.length ? ' · ' : ''}{newRows.length ? `${newRows.length} new` : ''}{!dirty && 'Nothing changed yet'}</span>
        {bad.length > 0 && <span className="small tag-warning">Check {bad.length} birthday{bad.length === 1 ? '' : 's'} (6/15/1980 or 6/15)</span>}
        <span className="spacer" />
        <button onClick={close}>Cancel</button>
        <button className="primary" disabled={!canSave} onClick={save}>Save{newRows.length ? ` & add ${newRows.length}` : ''}</button>
      </>
    }>
      <div className="people-grid">
        <div className="grid-cards">
          <div className="grid-card gc-history">
            <h4>Undo &amp; selection</h4>
            <div className="row wrap">
              <button className="grid-undo" onClick={undo} disabled={!past.length} title="Undo your last edit in this grid (Ctrl+Z)">↶ Undo</button>
              <button onClick={redo} disabled={!future.length} title="Redo (Ctrl+Y)">↷ Redo</button>
            </div>
            <div className="row wrap">
              <button className="small" onClick={clearSel} disabled={!sel.size}>Clear selection</button>
              <button className="small" onClick={reselect} disabled={!prevSel.size || sel.size > 0} title="Tick the rows you had ticked before">Re-select previous</button>
              <button className="small link" onClick={selectAll}>Tick all</button>
            </div>
          </div>
          <div className="grid-card gc-dates">
            <h4>Dates for tags &amp; locations you add</h4>
            <input value={when} onChange={(e) => setWhen(e.target.value)} placeholder="e.g. 2019 – now, ~2004" aria-invalid={!!when.trim() && !range} />
            <span className={`small ${when.trim() && !range ? 'tag-warning' : range ? 'when-preview' : 'muted'}`}>{anyChipAdded || when ? whenText : 'Applies to new tags and locations only.'}</span>
          </div>
          <div className="grid-card gc-link">
            <h4><label className="check"><input type="checkbox" checked={linkOn} onChange={(e) => setLinkOn(e.target.checked)} /> Link new rows to someone</label></h4>
            {linkOn ? (
              <div className="row wrap bulk-link">
                <span className="small">Each is</span>
                {linkTo ? (
                  <span className="picked"><Avatar person={linkTo} size={20} /> {linkTo.id === db.selfId ? 'your' : `${displayName(linkTo)}’s`}
                    <button className="icon" onClick={() => setLinkTo(null)} aria-label="Change">×</button></span>
                ) : <PersonPicker onPick={setLinkTo} placeholder="Whose…" />}
                <input className="bulk-rel" value={relType} list={relList} placeholder="Coworker"
                  onChange={(e) => { setRelType(e.target.value); setRelInverse(inverseOf(db, e.target.value) || guessType(e.target.value).inverse || e.target.value); }} />
                <span className="small">↔</span>
                <input className="bulk-rel" value={relInverse} list={relList} placeholder="Coworker" onChange={(e) => setRelInverse(e.target.value)} />
                <datalist id={relList}>{db.relationshipTypes.map((r) => <option key={r.name} value={r.name} />)}</datalist>
              </div>
            ) : <span className="muted small">e.g. everyone is your Coworker.</span>}
          </div>
        </div>

        <div className={`grid-banner ${sel.size > 1 ? 'on' : ''}`} role="status">
          {sel.size > 1
            ? <><b>{sel.size} rows ticked</b> — what you type in any ticked row goes to all of them. <button className="link small" onClick={clearSel}>Clear selection</button></>
            : <>Tick rows (Shift+click for a range) to edit them together. Paste a list of names into a first-name box to add many at once.</>}
        </div>

        <div className="table-wrap grid-wrap">
          <table className="bulk-grid edit-grid" ref={table}>
            <thead>
              <tr className="grid-groups">
                <th colSpan={2} />
                <th colSpan={3} className="gg-name">Name</th>
                <th colSpan={3} className="gg-contact">Birthday &amp; contact</th>
                <th colSpan={2} className="gg-met">How you know them</th>
                <th colSpan={2} className="gg-tags">Tags &amp; locations</th>
                <th colSpan={2} className="gg-notes">Notes</th>
              </tr>
              <tr>
                <th><input type="checkbox" aria-label="Tick all" checked={sel.size > 0 && sel.size === filled.length} onChange={(e) => (e.target.checked ? selectAll() : clearSel())} /></th>
                <th title="Person or pet"></th>
                <th>First *</th><th>Last</th><th>Nickname</th>
                <th>Birthday</th><th>Phone</th><th>Email</th>
                <th>Place met</th><th title="Met in person">Met</th>
                <th>Tags</th><th>Locations</th>
                <th>Note</th><th />
              </tr>
            </thead>
            <tbody>
              {rows.map((r, i) => {
                const isNew = !r.personId;
                const dup = isNew && r.firstName.trim() ? findDuplicates(db.people, r.firstName, r.lastName).find((d) => d.strong) : undefined;
                return (
                  <tr key={r.key} className={`${sel.has(r.key) ? 'ticked' : ''} ${changedKeys.has(r.key) ? 'changed' : ''} ${isNew && r.firstName.trim() ? 'new' : ''} ${dup ? 'dup' : ''}`}>
                    <td className="grid-tick">
                      {(r.personId || r.firstName.trim()) && <input type="checkbox" checked={sel.has(r.key)} onChange={(e) => tick(r.key, !!(e.nativeEvent as MouseEvent).shiftKey)} aria-label={`Tick row ${i + 1}`} />}
                    </td>
                    <td className="grid-kind">
                      {isNew ? (
                        <button className={`icon ${r.kind === 'pet' ? 'on' : ''}`} title={r.kind === 'pet' ? 'Pet — click for person' : 'Person — click for pet'}
                          onClick={() => setField(r.key, 'kind', r.kind === 'pet' ? 'person' : 'pet')}>{r.kind === 'pet' ? <PawIcon size={15} /> : '👤'}</button>
                      ) : <Avatar person={db.people.find((p) => p.id === r.personId) || ({ ...r, id: r.key } as unknown as Person)} size={22} />}
                    </td>
                    <td>{text(r, 'firstName', i, { onPaste: (e) => onPaste(r.key, e), placeholder: isNew && i === rows.length - 1 ? 'New…' : '' })}</td>
                    <td>{r.kind === 'pet' ? <span className="muted small">—</span> : text(r, 'lastName', i)}</td>
                    <td>{text(r, 'nickname', i)}</td>
                    <td>{text(r, 'birthday', i, { placeholder: i === 0 ? '6/15/1980' : '', 'aria-invalid': bdayISO(r.birthday) === null })}</td>
                    <td>{text(r, 'phone', i, { type: 'tel' })}</td>
                    <td>{text(r, 'email', i, { type: 'email' })}</td>
                    <td>{text(r, 'placeMet', i)}</td>
                    <td className="grid-met"><input type="checkbox" checked={r.met} onChange={(e) => setField(r.key, 'met', e.target.checked)} aria-label={`Row ${i + 1} met`} /></td>
                    <td><ChipCell values={r.tags} options={tagNames} label={`Row ${i + 1} tags`} onAdd={(v) => addChip(r.key, 'tags', v)} onRemove={(v) => removeChip(r.key, 'tags', v)} /></td>
                    <td><ChipCell values={r.places} options={placeNames} place label={`Row ${i + 1} locations`} onAdd={(v) => addChip(r.key, 'places', v)} onRemove={(v) => removeChip(r.key, 'places', v)} /></td>
                    <td>{text(r, 'notes', i)}</td>
                    <td className="bulk-flag">
                      {dup ? <a className="small" href={`#/person/${dup.person.id}`} target="_blank" rel="noreferrer" title={`${dup.reason}: ${displayName(dup.person)} is already in your people`}>⚠ already?</a>
                        : (r.personId || r.firstName.trim()) ? <button className="icon" title={isNew ? 'Remove this row' : 'Take out of the grid (doesn’t delete them)'} onClick={() => removeRow(r.key)}>×</button> : null}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <p className="muted small">Phone and email edit each person’s first one. Removing a tag or location here removes it from their timeline. Fine-tune dates on each person’s page.</p>
      </div>
    </Modal>
  );
}
