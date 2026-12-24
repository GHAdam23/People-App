import { metAtName } from '../places';
import { openCompareTimelines } from './CompareTimelines';
import { understoodAs } from '../search';
import { TrashDialog, trashToast } from './Trash';
import { useEffect, useMemo, useState } from 'react';
import { deletePerson, toggleList } from '../actions';
import { FLAGGED_LIST_ID } from '../defaults';
import { useDB } from '../store';
import type { Person } from '../types';
import { displayName, download, fmtDate, passedAway, sortKey, todayISO } from '../util';
import { peopleTable } from './SearchView';
import { peopleToVCard, tableToXlsx } from '../exporters';
import { Avatar } from './ui';
import { ReachOut } from './Reminders';
import { yourFamily } from './FamilyView';
import { openShareExport } from './ShareDialogs';
import { MergeDialog } from './MergeDialog';
import { usePeopleResults } from './SearchView';
import { filterCount, resetQuery, setQuery, useQuery } from '../peopleQuery';
import { ChangeNameDialog } from './Names';
import { openPeopleGrid } from './PeopleGrid';
import { setPref, usePrefs } from '../prefs';
import { PawIcon } from './icons';

type Sort = 'last' | 'first' | 'added' | 'edited';

function loadSort(): Sort {
  try {
    const s = localStorage.getItem('people.sort');
    if (s === 'last' || s === 'first' || s === 'added' || s === 'edited') return s;
  } catch { /* storage unavailable */ }
  return 'last';
}
function loadDesc(): boolean {
  try { return localStorage.getItem('people.sortDesc') === '1'; } catch { return false; }
}
const isName = (s: Sort) => s === 'last' || s === 'first';

/** Name as shown in the list, with the sort name first in bold-able order. */
function listName(p: Person, sort: Sort) {
  if (p.kind === 'pet' || !p.firstName || !p.lastName || sort !== 'last') return displayName(p);
  return `${p.lastName}, ${p.firstName}${p.nickname ? ` “${p.nickname}”` : ''}`;
}

/** Short date for the list: "Dec 7" this year, "Mar 3, 2024" otherwise; time if today. */
function listDate(iso: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (isNaN(d.getTime())) return '';
  const now = new Date();
  if (d.toDateString() === now.toDateString()) return d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
  const local = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  return d.getFullYear() === now.getFullYear() ? fmtDate(local).replace(/,? \d{4}$/, '') : fmtDate(local);
}

interface Menu { x: number; y: number; person: Person }

export function PeopleList({ selectedId, onSelect, onEdit, multi, setMulti }: {
  selectedId?: string;
  onSelect: (id: string) => void;
  onEdit: (id: string) => void;
  /** Ctrl/Shift-picked people; lives in App so the main pane can show "N selected". */
  multi: Set<string>;
  setMulti: React.Dispatch<React.SetStateAction<Set<string>>>;
}) {
  const db = useDB();
  const family = yourFamily(db);
  const q = useQuery();
  const filter = q.text;
  const nFilters = filterCount(q);
  const results = usePeopleResults();
  const [sort, setSortState] = useState<Sort>(loadSort);
  const [desc, setDescState] = useState(loadDesc);
  const setDesc = (d: boolean) => {
    setDescState(d);
    try { localStorage.setItem('people.sortDesc', d ? '1' : '0'); } catch { /* ignore */ }
  };
  const [menu, setMenu] = useState<Menu | null>(null);
  const [mergeFrom, setMergeFrom] = useState<Person | null>(null);
  const [renaming, setRenaming] = useState<Person | null>(null);
  const [confirmDel, setConfirmDel] = useState<Person | null>(null);

  const setSort = (s: Sort) => {
    setSortState(s);
    try { localStorage.setItem('people.sort', s); } catch { /* ignore */ }
  };

  useEffect(() => {
    if (!menu) return;
    const close = () => setMenu(null);
    const key = (e: KeyboardEvent) => e.key === 'Escape' && close();
    window.addEventListener('click', close);
    window.addEventListener('scroll', close, true);
    window.addEventListener('keydown', key);
    return () => {
      window.removeEventListener('click', close);
      window.removeEventListener('scroll', close, true);
      window.removeEventListener('keydown', key);
    };
  }, [menu]);

  const self = db.people.find((p) => p.id === db.selfId);
  const { hideRemembered } = usePrefs();
  // Settings → "Hide people who passed away": unless you're filtering for them on purpose.
  const hiding = hideRemembered && (q.living || 'any') === 'any';
  const hiddenCount = hiding ? results.filter((h) => h.person.id !== db.selfId && passedAway(db, h.person.id)).length : 0;
  const people = useMemo(() => {
    const ps = results.map((h) => h.person).filter((p) => p.id !== db.selfId && !(hiding && passedAway(db, p.id)));
    // "Ascending" = A→Z for names, oldest→newest for dates; the toggle flips it.
    const sorted = [...ps].sort((a, b) =>
      isName(sort) ? sortKey(a, sort as 'last' | 'first').localeCompare(sortKey(b, sort as 'last' | 'first'))
      : sort === 'added' ? a.createdAt.localeCompare(b.createdAt)
      : a.updatedAt.localeCompare(b.updatedAt));
    return desc ? sorted.reverse() : sorted;
  }, [results, db, sort, desc, hiding]);
  const total = db.people.length - (self && !filter && !nFilters ? 1 : 0);

  const [trashOpen, setTrashOpen] = useState(false);
  // Ctrl/⌘+click and Shift+click pick several people to edit together in the grid.
  const [anchorId, setAnchorId] = useState<string | null>(null);
  const clickRow = (e: React.MouseEvent, p: Person) => {
    const order = [...(self && ((!filter && !nFilters) || results.some((h) => h.person.id === self.id)) ? [self] : []), ...people].map((x) => x.id);
    if (e.shiftKey) {
      e.preventDefault();
      const from = anchorId || selectedId || p.id;
      const [a, b] = [order.indexOf(from), order.indexOf(p.id)].sort((x, y) => x - y);
      if (a >= 0) setMulti((m) => new Set([...m, ...order.slice(a, b + 1)]));
      return;
    }
    if (e.ctrlKey || e.metaKey) {
      e.preventDefault();
      setMulti((m) => {
        const n = new Set(m);
        if (!n.size && selectedId && selectedId !== p.id) n.add(selectedId);
        if (n.has(p.id)) n.delete(p.id); else n.add(p.id);
        return n;
      });
      setAnchorId(p.id);
      return;
    }
    setAnchorId(p.id);
    if (multi.size) setMulti(new Set());
    onSelect(p.id);
  };
  const openMenu = (e: React.MouseEvent, person: Person) => {
    e.preventDefault();
    setMenu({ x: Math.min(e.clientX, window.innerWidth - 200), y: Math.min(e.clientY, window.innerHeight - 210), person });
  };

  const row = (p: Person, header = '') => (
    <li key={p.id}>
      {header && <div className="pl-letter">{header}</div>}
      <button className={`pl-item ${p.id === selectedId ? 'selected' : ''} ${multi.has(p.id) ? 'multi' : ''} ${passedAway(db, p.id) ? 'remembered' : ''}`} onClick={(e) => clickRow(e, p)}
        onContextMenu={(e) => openMenu(e, p)}>
        <Avatar person={p} size={32} />
        <span className="pl-name">
          {p.id === db.selfId ? <span>{displayName(p)} <span className="badge you">You</span></span> : listName(p, sort)}
          {p.kind === 'pet' ? <span className="muted small"><PawIcon size={12} /> {[p.breed, p.species || (p.breed ? '' : 'Pet')].filter(Boolean).join(' ')}</span>
            : family.has(p.id) ? <span className="muted small pl-family">Family{family.get(p.id) ? ` · your ${family.get(p.id)}` : ''}</span>
            : ((m) => m && <span className="muted small">{m}</span>)(metAtName(db, p.id))}
        </span>
        {(sort === 'added' || sort === 'edited') && p.id !== db.selfId && (
          <span className="pl-date muted small" title={sort === 'added' ? 'Date added' : 'Last edited'}>
            {listDate(sort === 'added' ? p.createdAt : p.updatedAt)}
          </span>
        )}
        {!p.met && p.id !== db.selfId && !passedAway(db, p.id) && <span className="unmet-mark" title="Not met yet">○</span>}
        {passedAway(db, p.id) && <span className="remembered-mark" title="Remembered — passed away">✿</span>}
        {p.listIds.includes(FLAGGED_LIST_ID) && <span className="flag-mark" title="Flagged">⚑</span>}
      </button>
    </li>
  );

  let lastLetter = '';
  return (
    <aside className="people-list">
      <div className="pl-controls">
        <label className="pl-search">
          <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true"><circle cx="10.5" cy="10.5" r="6.5" fill="none" stroke="currentColor" strokeWidth="2.2" /><path d="M15.5 15.5 21 21" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" /></svg>
          <input id="people-search" type="search" placeholder="Search people" aria-label="Search people" value={filter}
            onChange={(e) => setQuery({ text: e.target.value })}
            onKeyDown={(e) => { if (e.key === 'Escape' && filter) { e.stopPropagation(); setQuery({ text: '' }); } }} />
        </label>
        {understoodAs(db, filter) && <div className="pl-understood small" title="How your search was read">Showing {understoodAs(db, filter)}</div>}
        <div className="pl-filter-row">
          <a className={`button small ${nFilters ? 'on' : ''}`} href="#/people?filters" title="Filter by tags, places, roles, life events, dates, met, flagged…">
            ⚲ Filters{nFilters ? ` (${nFilters})` : ''}
          </a>
          {(nFilters > 0 || filter) && <button className="small clear-search" onClick={() => resetQuery()} title="Clear the search box and every filter">✕ Clear search</button>}
          <span className="spacer" />
          <span className="muted small">{people.length + (self && (filter || nFilters) && results.some((h) => h.person.id === self.id) ? 1 : 0)} of {total}</span>
        </div>
        <div className="pl-sort">
          <label className="muted small" htmlFor="pl-sort">Sort by</label>
          <select id="pl-sort" value={sort} onChange={(e) => {
            const s = e.target.value as Sort;
            setSort(s);
            setDesc(!isName(s)); // dates default to newest first
          }}>
            <option value="last">Last name</option>
            <option value="first">First name</option>
            <option value="added">Date added</option>
            <option value="edited">Last edited</option>
          </select>
          <button className="sort-dir" onClick={() => setDesc(!desc)} title="Reverse the order">
            {isName(sort) ? (desc ? 'Z→A' : 'A→Z') : (desc ? 'Newest first' : 'Oldest first')}
          </button>
        </div>
      </div>
      {/* Always takes the same room, so the list doesn't jump when people are picked. */}
      <div className={`pl-multi hide-narrow ${multi.size ? 'on' : 'soft'}`}>
        {multi.size > 0 ? (
          <>
            <b title={`${multi.size} selected`}>{multi.size} picked</b>
            <button className="primary small" onClick={() => openPeopleGrid([...multi])} title="Edit them side by side">Edit in grid</button>
            <button className="small" onClick={() => openCompareTimelines([...multi])} title="Their timelines overlaid in one window">Timelines</button>
            <ExportMenu people={[...multi].map((id) => db.people.find((p) => p.id === id)!).filter(Boolean)} />
            <button className="icon pl-multi-x" onClick={() => setMulti(new Set())} title="Clear the selection" aria-label="Clear the selection">×</button>
          </>
        ) : (filter || nFilters > 0) && people.length > 1 ? (
          <>
            <button className="small" onClick={() => openPeopleGrid(people.map((p) => p.id))}>▦ Edit these {people.length} in a grid</button>
            <span className="muted small">or Ctrl+click to pick</span>
          </>
        ) : <span className="muted small">Ctrl+click or Shift+click to pick several</span>}
      </div>
      {!filter && <div className="pl-reminders"><ReachOut compact /></div>}
      <ul>
        {self && ((!filter && !nFilters) || results.some((h) => h.person.id === self.id)) && row(self)}
        {people.map((p) => {
          const letter = isName(sort)
            ? ((sort === 'last' ? p.lastName || p.firstName : p.firstName || p.lastName) || '#')[0].toUpperCase()
            : '';
          const header = letter !== lastLetter ? letter : '';
          lastLetter = letter;
          return row(p, header);
        })}
      </ul>

      {menu && (
        <div className="context-menu" style={{ left: menu.x, top: menu.y }} onClick={(e) => e.stopPropagation()}>
          <div className="cm-title">{displayName(menu.person)}</div>
          <button onClick={() => { onSelect(menu.person.id); setMenu(null); }}>Open</button>
          <button onClick={() => { onEdit(menu.person.id); setMenu(null); }}>✎ Edit</button>
          {menu.person.kind !== 'pet' && <button onClick={() => { setRenaming(menu.person); setMenu(null); }}>Update name…</button>}
          <button onClick={() => { openShareExport([menu.person.id]); setMenu(null); }}>Share…</button>
          <button onClick={() => { toggleList(menu.person.id); setMenu(null); }}>
            {menu.person.listIds.includes(FLAGGED_LIST_ID) ? '⚐ Unflag' : '⚑ Flag'}
          </button>
          <a href={`#/families/${menu.person.id}`} onClick={() => setMenu(null)}>Family view</a>
          <button onClick={() => { setMergeFrom(menu.person); setMenu(null); }}>Merge with…</button>
          {menu.person.id !== db.selfId && (
            <button className="danger-text" onClick={() => { setConfirmDel(menu.person); setMenu(null); }}>Delete…</button>
          )}
        </div>
      )}
      {hiddenCount > 0 && (
        <p className="pl-hidden muted small">
          {hiddenCount} who passed away {hiddenCount === 1 ? 'is' : 'are'} hidden ·{' '}
          <button className="link small" onClick={() => setQuery({ living: 'remembered' })}>show them</button> ·{' '}
          <button className="link small" onClick={() => setPref('hideRemembered', false)}>stop hiding</button>
        </p>
      )}
      {(db.trash || []).length > 0 && (
        <button className="pl-trash" onClick={() => setTrashOpen(true)} title="Deleted people, kept for a while">🗑 Trash ({(db.trash || []).length})</button>
      )}
      {trashOpen && <TrashDialog onClose={() => setTrashOpen(false)} />}
      {renaming && <ChangeNameDialog person={renaming} onClose={() => setRenaming(null)} />}
      {mergeFrom && <MergeDialog person={mergeFrom} onClose={() => setMergeFrom(null)} onMerged={(id) => onSelect(id)} />}
      {confirmDel && (
        <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && setConfirmDel(null)}>
          <div className="modal" role="alertdialog">
            <div className="modal-body">
              <p>Delete <strong>{displayName(confirmDel)}</strong>? They go to the trash with their timeline and links for {db.trashDays || 30} days, and can be restored from there.</p>
            </div>
            <div className="modal-foot">
              <span className="spacer" />
              <button onClick={() => setConfirmDel(null)}>Keep</button>
              <button className="danger" autoFocus onClick={() => {
                deletePerson(confirmDel.id);
                trashToast(displayName(confirmDel));
                if (selectedId === confirmDel.id) location.hash = '#/people';
                setConfirmDel(null);
              }}>Delete</button>
            </div>
          </div>
        </div>
      )}
    </aside>
  );
}

/** Download the picked people as contacts (.vcf), CSV or an Excel sheet. */
export function ExportMenu({ people }: { people: Person[] }) {
  const db = useDB();
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!open) return;
    const close = () => setOpen(false);
    window.addEventListener('click', close);
    return () => window.removeEventListener('click', close);
  }, [open]);
  const base = `people-${people.length === 1 ? displayName(people[0]).replace(/[^\w-]+/g, '-') : `${people.length}`}-${todayISO()}`;
  const humans = people.filter((p) => p.kind !== 'pet').length;
  const go = (fmt: 'vcf' | 'csv' | 'xlsx') => {
    setOpen(false);
    if (fmt === 'vcf') download(`${base}.vcf`, peopleToVCard(people), 'text/vcard');
    else {
      const { head, rows } = peopleTable(db, people);
      if (fmt === 'xlsx') download(`${base}.xlsx`, tableToXlsx(head, rows));
      else download(`${base}.csv`, [head, ...rows].map((r) => r.map((v) => /[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v).join(',')).join('\n'), 'text/csv');
    }
  };
  return (
    <span className="export-menu" onClick={(e) => e.stopPropagation()}>
      <button className="small" onClick={() => setOpen(!open)} aria-expanded={open} title="Download as contacts, Excel or CSV">⇧ Export</button>
      {open && (
        <div className="context-menu export-pop">
          <button onClick={() => go('vcf')} disabled={!humans} title="For iPhone/Mac Contacts, Google Contacts, Outlook, Android (pets are left out)">Contacts (.vcf){humans < people.length ? ` · ${humans}` : ''}</button>
          <button onClick={() => go('xlsx')}>Excel spreadsheet (.xlsx)</button>
          <button onClick={() => go('csv')}>CSV (.csv)</button>
        </div>
      )}
    </span>
  );
}
