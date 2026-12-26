import { byTyped, sortedNames } from '../util';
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

const PersonGlyph = () => (
  <svg width="15" height="15" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="8" r="4.2" fill="#60a5fa" /><path d="M4 21c0-4.4 3.6-7.5 8-7.5s8 3.1 8 7.5z" fill="#60a5fa" /></svg>
);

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

/**
 * Suggestions under a text box: existing names that contain what's typed. ↑/↓ to move,
 * Enter or Tab to pick. Drawn fixed-position so the grid's scrolling doesn't clip it.
 */
function Suggest({ anchor, text, options, active, onPick }: {
  anchor: HTMLElement | null; text: string; options: string[]; active: number; onPick: (v: string) => void;
}) {
  if (!anchor || !text.trim() || !options.length) return null;
  const r = anchor.getBoundingClientRect();
  const below = window.innerHeight - r.bottom > 200;
  return (
    <ul className="grid-suggest" role="listbox" style={{ left: r.left, minWidth: Math.max(180, r.width), ...(below ? { top: r.bottom + 2 } : { bottom: window.innerHeight - r.top + 2 }) }}>
      {options.map((o, i) => (
        <li key={o} role="option" aria-selected={i === active} className={i === active ? 'on' : ''}
          onMouseDown={(e) => { e.preventDefault(); onPick(o); }}>{highlight(o, text)}</li>
      ))}
    </ul>
  );
}
const highlight = (o: string, t: string) => {
  const i = o.toLowerCase().indexOf(t.trim().toLowerCase());
  return i < 0 ? o : <>{o.slice(0, i)}<b>{o.slice(i, i + t.trim().length)}</b>{o.slice(i + t.trim().length)}</>;
};
const matchesFor = (options: string[], text: string, exclude: string[] = []) => {
  const t = text.trim().toLowerCase();
  if (!t) return [];
  const ex = new Set(exclude.map((x) => x.toLowerCase()));
  const hits = options.filter((o) => !ex.has(o.toLowerCase()) && o.toLowerCase().includes(t));
  return hits.sort((a, b) => Number(!a.toLowerCase().startsWith(t)) - Number(!b.toLowerCase().startsWith(t)) || a.localeCompare(b)).slice(0, 8);
};

/** A text box with suggestions from a list (relationship). */
function SuggestInput({ value, options, onChange, onKeyDown, ...rest }: {
  value: string; options: string[]; onChange: (v: string) => void; onKeyDown?: (e: React.KeyboardEvent<HTMLInputElement>) => void;
} & Omit<React.InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange' | 'onKeyDown'>) {
  const ref = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const hits = open ? matchesFor(options, value).filter((o) => o.toLowerCase() !== value.trim().toLowerCase()) : [];
  return (
    <>
      <input ref={ref} value={value} {...rest} autoComplete="off"
        onChange={(e) => { onChange(e.target.value); setOpen(true); setActive(0); }}
        onFocus={() => setOpen(true)} onBlur={(e) => { setOpen(false); rest.onBlur?.(e); }}
        onKeyDown={(e) => {
          if (hits.length && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) { e.preventDefault(); setActive((a) => (a + (e.key === 'ArrowDown' ? 1 : hits.length - 1)) % hits.length); return; }
          if (hits.length && (e.key === 'Enter' || e.key === 'Tab') && hits[active]) { if (e.key === 'Enter') e.preventDefault(); onChange(hits[active]); setOpen(false); return; }
          if (e.key === 'Escape' && hits.length) { e.stopPropagation(); setOpen(false); return; }
          onKeyDown?.(e);
        }} />
      {hits.length > 0 && <Suggest anchor={ref.current} text={value} options={hits} active={active} onPick={(v) => { onChange(v); setOpen(false); }} />}
    </>
  );
}

/** Chips for tag / location names inside a grid cell, with suggestions from the existing ones. */
function ChipCell({ values, options, onAdd, onRemove, place, label }: {
  values: string[]; options: string[]; onAdd: (v: string) => void; onRemove: (v: string) => void; place?: boolean; label: string;
}) {
  const ref = useRef<HTMLInputElement>(null);
  const [text, setText] = useState('');
  const [active, setActive] = useState(0);
  const [focused, setFocused] = useState(false);
  const hits = focused ? matchesFor(options, text, values) : [];
  const exact = options.find((o) => o.toLowerCase() === text.trim().toLowerCase());
  const add = (v = text) => {
    const t = (options.find((o) => o.toLowerCase() === v.trim().toLowerCase()) || v).trim(); // use the existing spelling
    if (t && !values.some((x) => x.toLowerCase() === t.toLowerCase())) onAdd(t);
    setText(''); setActive(0);
  };
  return (
    <div className="grid-chips">
      {values.map((v) => (
        <span key={v} className={`chip ${place ? 'place-chip' : ''}`}>{v}
          <button className="chip-x" onClick={() => onRemove(v)} aria-label={`Remove ${v}`} tabIndex={-1}>×</button>
        </span>
      ))}
      <input ref={ref} value={text} placeholder={values.length ? '+' : place ? '+ circle' : '+ tag'} aria-label={label} autoComplete="off"
        onChange={(e) => { setText(e.target.value); setActive(0); }}
        onFocus={() => setFocused(true)}
        onKeyDown={(e) => {
          if (hits.length && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) { e.preventDefault(); setActive((a) => (a + (e.key === 'ArrowDown' ? 1 : hits.length - 1)) % hits.length); return; }
          if ((e.key === 'Enter' && text.trim()) || e.key === ',' || (e.key === 'Tab' && text.trim())) {
            if (e.key !== 'Tab') e.preventDefault();
            e.stopPropagation();
            add(hits.length && !exact ? hits[active] : text);
          } else if (e.key === 'Backspace' && !text && values.length) onRemove(values[values.length - 1]);
        }}
        onBlur={() => { setFocused(false); if (text.trim()) add(); }} />
      {hits.length > 0 && <Suggest anchor={ref.current} text={text} options={hits} active={exact ? -1 : active} onPick={(v) => add(v)} />}
      {focused && text.trim() && !exact && <span className="grid-new-hint">Enter: new {place ? 'circle' : 'tag'}{hits.length ? ' · or pick ↓' : ''}</span>}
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
  const [oneFamily, setOneFamily] = useState(false);
  const [linkTo, setLinkTo] = useState<Person | null>(db.people.find((p) => p.id === db.selfId) || null);
  const [relType, setRelType] = useState('');
  const [relInverse, setRelInverse] = useState('');
  const table = useRef<HTMLTableElement>(null);

  const range = when.trim() ? parseLooseRange(when) : null;
  const linking = linkOn && !!linkTo;
  const relNames = sortedNames(db.relationshipTypes.map((t) => t.name));
  /** A row's relationship word (and the matching word for the other side), going to ticked rows too. */
  const setRel = (key: string, v: string) => {
    const t = targets(key);
    const inv = v.trim() ? inverseOf(db, v.trim()) || guessType(v.trim()).inverse || v.trim() : '';
    commit(rows.map((r) => (t.has(r.key) && !r.personId ? { ...r, rel: v, relInverse: inv } : r)), `${key}:rel`);
  };
  const tagNames = sortedNames(db.tags.map((t) => t.name)), placeNames = sortedNames(db.places.map((p) => p.name));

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
  /** Click / Ctrl+click toggles a row; Shift+click sets every row from the last one clicked to this one
   *  the way this one is going (tick a range, or untick it). */
  const tick = (key: string, shift: boolean) => {
    const from = anchor.current; // read now: the update below runs later
    setSel((s) => {
      const n = new Set(s);
      const on = !s.has(key);
      if (shift && from) {
        const keys = rows.filter((r) => r.personId || r.firstName.trim()).map((r) => r.key);
        const [a, b] = [keys.indexOf(from), keys.indexOf(key)].sort((x, y) => x - y);
        if (a >= 0 && b >= 0) keys.slice(a, b + 1).forEach((k) => (on ? n.add(k) : n.delete(k)));
        else if (on) n.add(key); else n.delete(key);
      } else if (on) n.add(key); else n.delete(key);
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

  // Keyboard, like a spreadsheet: Enter → first name of the next row; ↑ ↓ move up and down a column;
  // ← → move to the cell beside once the cursor is at the start / end of the text. (A suggestion list
  // that's open keeps ↑ ↓ Enter for itself.)
  const onGridKey = (e: React.KeyboardEvent<HTMLTableElement>) => {
    if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey) return;
    const el = e.target as HTMLElement;
    if (!(el instanceof HTMLInputElement) || el.type === 'checkbox') return;
    const td = el.closest('td'), tr = td?.parentElement as HTMLTableRowElement | null;
    if (!td || !tr) return;
    const cells = [...tr.children] as HTMLElement[];
    const col = cells.indexOf(td);
    const field = (cell?: Element | null) => cell?.querySelector<HTMLInputElement>('input:not([type=checkbox])') || null;
    const focus = (input: HTMLInputElement | null) => {
      if (!input) return false;
      input.focus();
      const n = input.value.length;
      try { input.setSelectionRange(n, n); } catch { /* email/tel boxes don't support it */ }
      return true;
    };
    const rowsEls = () => [...(table.current?.querySelectorAll('tbody tr') || [])] as HTMLTableRowElement[];
    const caret = (() => { try { return [el.selectionStart ?? 0, el.selectionEnd ?? 0]; } catch { return [0, el.value.length]; } })();
    if (e.key === 'Enter') {
      e.preventDefault();
      // after React adds the next blank row
      setTimeout(() => {
        const all = rowsEls();
        const next = all[all.indexOf(tr) + 1] || all[all.length - 1];
        focus(next.querySelector<HTMLInputElement>('input[aria-label$="firstName"]'));
      }, 0);
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      const all = rowsEls();
      const other = all[all.indexOf(tr) + (e.key === 'ArrowDown' ? 1 : -1)];
      if (other && focus(field(other.children[col]))) e.preventDefault();
    } else if (e.key === 'ArrowRight' && (caret[0] === el.value.length && caret[1] === el.value.length)) {
      for (let c = col + 1; c < cells.length; c++) if (focus(field(cells[c]))) { e.preventDefault(); break; }
    } else if (e.key === 'ArrowLeft' && caret[0] === 0 && caret[1] === 0) {
      for (let c = col - 1; c >= 0; c--) if (focus(field(cells[c]))) { e.preventDefault(); break; }
    }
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
  const dirty = changedKeys.size > 0 || newRows.length > 0 || (oneFamily && rows.filter((r) => r.personId || r.firstName.trim()).length > 1);
  const canSave = dirty && !bad.length && !(when.trim() && !range);

  const save = () => {
    if (!canSave) return;
    let link: { personId: string; type: string; inverse: string } | undefined;
    // Relationship words: the list's own spelling for a known word ("mother" → Mother), else capitalised.
    const canon = (w?: string) => {
      const t = (w || '').trim();
      if (!t) return t;
      return relNames.find((n) => n.toLowerCase() === t.toLowerCase()) || t.charAt(0).toUpperCase() + t.slice(1);
    };
    const otherSide = (w: string) => canon(inverseOf(db, w) || guessType(w).inverse || w);
    const finalRows = rows.map((r) => (r.rel?.trim() ? { ...r, rel: canon(r.rel), relInverse: otherSide(canon(r.rel)) } : r));
    const finalNew = finalRows.filter((r) => !r.personId && r.firstName.trim());
    if (linking && linkTo && newRows.length) {
      // New relationship words (the default and each row's) join the list, with their other side.
      const cur = getDB();
      const pairs = [[canon(relType), canon(relInverse)], ...finalNew.filter((r) => r.rel?.trim()).map((r) => [r.rel!.trim(), (r.relInverse || '').trim()])];
      const add: typeof cur.relationshipTypes = [];
      const known = (n: string) => cur.relationshipTypes.some((r) => r.name.toLowerCase() === n.toLowerCase()) || add.some((r) => r.name.toLowerCase() === n.toLowerCase());
      for (const [t, inv] of pairs) {
        if (t && !known(t)) add.push({ name: t, ...guessType(t), inverse: inv });
        if (inv && !known(inv)) add.push({ name: inv, ...guessType(inv), inverse: t });
      }
      if (add.length) setRelationshipTypes([...cur.relationshipTypes, ...add]);
      link = { personId: linkTo.id, type: canon(relType), inverse: canon(relInverse) };
    }
    const dates = range ? {
      start: range.start.date, startPrecision: range.start.precision === 'day' ? undefined : range.start.precision,
      end: !range.end ? 'present' as const : range.end === 'present' ? 'present' as const : range.end.date,
      endPrecision: range.end && range.end !== 'present' && range.end.precision !== 'day' ? range.end.precision : undefined,
      approx: range.start.approx || (!!range.end && range.end !== 'present' && range.end.approx) || undefined,
    } : undefined;
    const res = applyGrid(finalRows.map((r) => ({ ...r, birthday: bdayISO(r.birthday) ?? '' })), original, dates, link, '', oneFamily);
    onClose();
    const parts = [res.added.length && `added ${res.added.length}`, res.changed && `updated ${res.changed}`].filter(Boolean).join(', ');
    showToast({ text: `Saved: ${parts}.`, action: { label: 'Undo', run: () => undoStore() }, ms: 8000 });
    if (res.added.length) confetti();
  };
  const close = () => { if (!dirty || confirm('Close the grid without saving your changes?')) onClose(); };

  const whenText = !when.trim() ? 'Blank = no dates.' : !range ? 'Can’t read that — try 2019, ~2004, 6/2015 – now'
    : `${fmtFuzzy(range.start.date, range.start.precision, range.start.approx)} → ${!range.end || range.end === 'present' ? 'present' : fmtFuzzy(range.end.date, range.end.precision, range.end.approx)}`;

  const text = (r: GridRow, f: TextField, i: number, extra: Partial<React.InputHTMLAttributes<HTMLInputElement>> = {}) => (
    <input value={r[f]} onChange={(e) => setField(r.key, f, e.target.value)} onBlur={() => { lastEdit.current = ''; }}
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
            <h4>Dates for tags &amp; circles you add</h4>
            <input value={when} onChange={(e) => setWhen(e.target.value)} placeholder="e.g. 2019 – now, ~2004" aria-invalid={!!when.trim() && !range} />
            <span className={`small ${when.trim() && !range ? 'tag-warning' : range ? 'when-preview' : 'muted'}`}>{anyChipAdded || when ? whenText : 'Applies to new tags and circles only.'}</span>
          </div>
          <div className="grid-card gc-link">
            <h4><label className="check"><input type="checkbox" checked={linkOn} onChange={(e) => setLinkOn(e.target.checked)} /> Link new rows to someone</label></h4>
            {linkOn ? (
              <div className="row wrap bulk-link">
                <span className="small">To</span>
                {linkTo ? (
                  <span className="picked"><Avatar person={linkTo} size={20} /> {linkTo.id === db.selfId ? 'your' : `${displayName(linkTo)}’s`}
                    <button className="icon" onClick={() => setLinkTo(null)} aria-label="Change">×</button></span>
                ) : <PersonPicker onPick={setLinkTo} placeholder="Whose…" />}
                <span className="small">· default</span>
                <input className="bulk-rel" value={relType} list={relList} placeholder="e.g. Coworker"
                  onChange={(e) => { setRelType(e.target.value); setRelInverse(inverseOf(db, e.target.value) || guessType(e.target.value).inverse || e.target.value); }} />
                <datalist id={relList}>{byTyped(relNames, relType).map((n) => <option key={n} value={n} />)}</datalist>
                <span className="muted small grid-rel-help">Each new row gets an “Is …’s” box: type Mother, Brother, Daughter… (blank = the default; no default = not linked).</span>
              </div>
            ) : <span className="muted small">e.g. add a family: Mother, Father, Brother — each linked to you.</span>}
          </div>
          <div className="grid-card gc-family">
            <h4><label className="check"><input type="checkbox" checked={oneFamily} onChange={(e) => setOneFamily(e.target.checked)} /> These are one family</label></h4>
            <span className="muted small">{oneFamily
              ? 'They’ll share a family bubble, linked as Relatives. Open it in Families to set who’s whose parent, spouse or child.'
              : 'Tick to keep everyone here together in Families, even before you know how they’re related.'}</span>
          </div>
        </div>

        <div className={`grid-banner ${sel.size > 1 ? 'on' : ''}`} role="status">
          {sel.size > 1
            ? <><b>{sel.size} rows ticked</b> — what you type in any ticked row goes to all of them. <button className="link small" onClick={clearSel}>Clear selection</button></>
            : <>Tick rows — or Ctrl+click / Shift+click anywhere on a row — to edit them together. Paste a list of names into a first-name box to add many at once.</>}
        </div>

        <div className="table-wrap grid-wrap">
          <table className="bulk-grid edit-grid" ref={table} onKeyDown={onGridKey}>
            <thead>
              <tr className="grid-groups">
                <th colSpan={2} />
                <th colSpan={3} className="gg-name">Name</th>
                {linking && <th className="gg-rel">Link</th>}
                <th colSpan={3} className="gg-contact">Birthday &amp; contact</th>
                <th colSpan={3} className="gg-tags">How you know them</th>
                <th colSpan={2} className="gg-notes">Notes</th>
              </tr>
              <tr>
                <th><input type="checkbox" aria-label="Tick all" checked={sel.size > 0 && sel.size === filled.length} onChange={(e) => (e.target.checked ? selectAll() : clearSel())} /></th>
                <th title="Person or pet">Kind</th>
                <th>First *</th><th>Last</th><th>Nickname</th>
                {linking && <th title={`What each new person is to ${linkTo ? displayName(linkTo) : 'them'}`}>Is {linkTo!.id === db.selfId ? 'your' : `${linkTo!.firstName || displayName(linkTo!)}’s`}…</th>}
                <th>Birthday</th><th>Phone</th><th>Email</th>
                <th title="Met in person">Met</th>
                <th>Tags</th><th title="Schools, workplaces, groups and locations">Circles</th>
                <th>Note</th><th />
              </tr>
            </thead>
            <tbody>
              {rows.map((r, i) => {
                const isNew = !r.personId;
                const dup = isNew && r.firstName.trim() ? findDuplicates(db.people, r.firstName, r.lastName).find((d) => d.strong) : undefined;
                return (
                  <tr key={r.key} onMouseDown={(e) => {
                    // Ctrl/⌘+click toggles a row, Shift+click ticks a range — anywhere on the row, like the people list.
                    if (!(e.ctrlKey || e.metaKey || e.shiftKey) || !(r.personId || r.firstName.trim())) return;
                    if ((e.target as HTMLElement).closest('.grid-tick')) return;
                    e.preventDefault();
                    tick(r.key, e.shiftKey && !e.ctrlKey && !e.metaKey);
                  }} className={`${sel.has(r.key) ? 'ticked' : ''} ${changedKeys.has(r.key) ? 'changed' : ''} ${isNew && r.firstName.trim() ? 'new' : ''} ${dup ? 'dup' : ''}`}>
                    <td className="grid-tick">
                      {(r.personId || r.firstName.trim()) && <input type="checkbox" checked={sel.has(r.key)} onChange={() => { /* handled on click, which knows about Shift */ }}
                        onClick={(e) => tick(r.key, e.shiftKey)} aria-label={`Tick row ${i + 1}`} />}
                    </td>
                    <td className="grid-kind">
                      {isNew ? (
                        <span className="kind-pick" role="radiogroup" aria-label={`Row ${i + 1}: person or pet`}>
                          <button role="radio" aria-checked={r.kind !== 'pet'} className={r.kind !== 'pet' ? 'on' : ''} title="Person" onClick={() => setField(r.key, 'kind', 'person')}><PersonGlyph /></button>
                          <button role="radio" aria-checked={r.kind === 'pet'} className={r.kind === 'pet' ? 'on' : ''} title="Pet" onClick={() => setField(r.key, 'kind', 'pet')}><PawIcon size={15} /></button>
                        </span>
                      ) : <Avatar person={db.people.find((p) => p.id === r.personId) || ({ ...r, id: r.key } as unknown as Person)} size={22} />}
                    </td>
                    <td>{text(r, 'firstName', i, { onPaste: (e) => onPaste(r.key, e), placeholder: isNew && i === rows.length - 1 ? 'New…' : '' })}</td>
                    <td>{r.kind === 'pet' ? <span className="muted small">—</span> : text(r, 'lastName', i)}</td>
                    <td>{text(r, 'nickname', i)}</td>
                    {linking && (
                      <td className="grid-rel">
                        {isNew ? <SuggestInput value={r.rel ?? ''} options={relNames} placeholder={r.kind === 'pet' ? 'Pet' : relType || 'e.g. Mother'}
                          onChange={(v) => setRel(r.key, v)} onBlur={() => { lastEdit.current = ''; }} aria-label={`Row ${i + 1} relationship`} />
                          : <span className="muted small">—</span>}
                      </td>
                    )}
                    <td>{text(r, 'birthday', i, { placeholder: i === 0 ? '6/15/1980' : '', 'aria-invalid': bdayISO(r.birthday) === null })}</td>
                    <td>{text(r, 'phone', i, { type: 'tel' })}</td>
                    <td>{text(r, 'email', i, { type: 'email' })}</td>
                    <td className="grid-met"><input type="checkbox" checked={r.met} onChange={(e) => setField(r.key, 'met', e.target.checked)} aria-label={`Row ${i + 1} met`} /></td>
                    <td><ChipCell values={r.tags} options={tagNames} label={`Row ${i + 1} tags`} onAdd={(v) => addChip(r.key, 'tags', v)} onRemove={(v) => removeChip(r.key, 'tags', v)} /></td>
                    <td><ChipCell values={r.places} options={placeNames} place label={`Row ${i + 1} circles`} onAdd={(v) => addChip(r.key, 'places', v)} onRemove={(v) => removeChip(r.key, 'places', v)} /></td>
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
        <p className="muted small">Phone and email edit each person’s first one. Removing a tag or circle here removes it from their timeline. Fine-tune dates on each person’s page.</p>
      </div>
    </Modal>
  );
}
