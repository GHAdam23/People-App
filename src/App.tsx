import { PlacePage, PlacesIndex } from './components/PlaceView';
import { TidyView } from './components/TidyView';
import { useEffect, useRef, useState } from 'react';
import { CalendarView } from './components/CalendarView';
import { FamilyView } from './components/FamilyView';
import { ExportMenu, PeopleList } from './components/PeopleList';
import { Avatar } from './components/ui';
import { displayName } from './util';
import type { Person } from './types';
import { PersonView } from './components/PersonView';
import { QuickAdd } from './components/QuickAdd';
import { openPeopleGrid, PeopleGrid } from './components/PeopleGrid';
import { CompareTimelines, openCompareTimelines } from './components/CompareTimelines';
import { ContactsImportHost } from './components/ContactsImport';
import { PeopleFilters } from './components/SearchView';
import { Dashboard } from './components/Dashboard';
import { resetQuery, setQuery } from './peopleQuery';
import { SettingsView } from './components/SettingsView';
import { addPerson, setSelf } from './actions';
import { PersonPicker } from './components/Relationships';
import { sampleDatabase } from './sample';
import { driveAvailable, enableDrive, signIn, useDrive } from './drive';
import { canRedo, canUndo, flushSaves, getDB, hasUnsavedChanges, reconnectFile, redo, replaceAll, undo, useDB, useSync } from './store';
import { getTheme, setTheme, type Theme } from './theme';
import { Toasts } from './components/ui';
import { ShareDialogHost } from './components/ShareDialogs';

type Route =
  | { view: 'dashboard' }
  | { view: 'people'; id?: string; edit?: boolean; filters?: boolean }
  | { view: 'families'; id?: string }
  | { view: 'calendar' }
  | { view: 'places'; id?: string }
  | { view: 'tidy' }
  | { view: 'settings' }
  | { view: 'lists' };

function parseHash(): Route {
  const h = location.hash.replace(/^#\/?/, '');
  const [path, query = ''] = h.split('?');
  const [a, b] = path.split('/');
  if (a === 'person') return { view: 'people', id: b, edit: new URLSearchParams(query).has('edit') };
  if (a === 'people') return { view: 'people', filters: new URLSearchParams(query).has('filters') };
  // Old Search links: the filters now live on the People page.
  if (a === 'search') {
    const ps = new URLSearchParams(query);
    resetQuery();
    if (ps.has('flagged') || ps.get('list') === 'list-flagged') setQuery({ flagged: true });
    history.replaceState(null, '', '#/people?filters');
    return { view: 'people', filters: true };
  }
  if (a === 'families') return { view: 'families', id: b };
  if (a === 'settings') return { view: 'settings' };
  if (a === 'lists') return { view: 'lists' };
  if (a === 'calendar') return { view: 'calendar' };
  if (a === 'places' || a === 'circles') return { view: 'places' };
  if (a === 'place') return { view: 'places', id: b };
  if (a === 'tidy') return { view: 'tidy' };
  return { view: 'dashboard' };
}

const go = (hash: string) => { location.hash = hash; };

/** "just now", "4 min ago", "2:15 PM", "Dec 19" — when something last synced. */
function ago(iso: string): string {
  if (!iso) return '';
  const d = new Date(iso), mins = Math.round((Date.now() - d.getTime()) / 60000);
  if (isNaN(mins)) return '';
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins} min ago`;
  if (d.toDateString() === new Date().toDateString()) return d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}
/** Re-render every 30 s so "4 min ago" stays true. */
function useTick(ms = 30000) {
  const [, set] = useState(0);
  useEffect(() => { const t = setInterval(() => set((n) => n + 1), ms); return () => clearInterval(t); }, [ms]);
}


function SyncBadge() {
  const s = useSync();
  const d = useDrive();
  useTick();
  if (d.status !== 'off') {
    if (d.status === 'signin') return <button className="sync warn" onClick={() => signIn(false)} title="Sign in to Google again to keep syncing">●<span className="sync-label"> Sign in to sync</span></button>;
    const label = { syncing: 'Syncing…', synced: 'Synced', offline: 'Offline', error: 'Sync problem' }[d.status];
    const when = d.status === 'syncing' ? '' : ago(d.lastSync);
    return <a className={`sync ${d.status === 'synced' || d.status === 'syncing' ? 'ok' : d.status === 'error' ? 'err' : 'warn'}`} href="#/settings"
      title={d.status === 'error' ? d.error : `Google Drive${d.lastSync ? ` · last synced ${new Date(d.lastSync).toLocaleString()}` : ''}`}>
      {d.status === 'syncing' ? '◌' : '●'}<span className="sync-label"> {label}</span>{when && <span className="sync-time">{d.status === 'synced' ? '' : 'last '}{when}</span>}
    </a>;
  }
  // Saving… while a change is on its way; then ✓ Saved and the time of the last write.
  if (s.fileStatus === 'linked') {
    return s.pending
      ? <a className="sync saving" href="#/settings" title={`Writing to ${s.fileName}…`}>◌<span className="sync-label"> Saving…</span></a>
      : <a className="sync ok" href="#/settings"
          title={`Saved to ${s.fileName}${s.lastFileWrite ? ` at ${new Date(s.lastFileWrite).toLocaleTimeString()}` : ''}. Your cloud drive app (iCloud, OneDrive…) uploads it from there, usually within a minute.`}>
          ✓<span className="sync-label"> Saved</span>{s.lastFileWrite && <span className="sync-time">{ago(s.lastFileWrite)}</span>}
        </a>;
  }
  if (s.fileStatus === 'needs-permission')
    return <button className="sync warn" onClick={() => reconnectFile()} title={`Click to let the app keep writing ${s.fileName}`}>●<span className="sync-label"> Reconnect file</span></button>;
  if (s.fileStatus === 'error') return <a className="sync err" href="#/settings" title={s.error}>●<span className="sync-label"> Sync problem</span></a>;
  return <a className="sync" href="#/settings" title={`Saved in this browser only${s.lastLocalSave ? ` (last at ${new Date(s.lastLocalSave).toLocaleTimeString()})` : ''}. Link a file in Settings to back up and sync.`}>
    {s.pending ? '◌' : '●'}<span className="sync-label"> {s.pending ? 'Saving…' : 'This device only'}</span>
  </a>;
}

function ThemeButton() {
  const [t, setT] = useState<Theme>(getTheme());
  const next: Record<Theme, Theme> = { system: 'light', light: 'dark', dark: 'system' };
  // Sun, moon, or a half-filled circle for "match my computer".
  const icon = t === 'light'
    ? <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="4.5" fill="currentColor" /><g stroke="currentColor" strokeWidth="2" strokeLinecap="round">{[0, 45, 90, 135, 180, 225, 270, 315].map((a) => <line key={a} x1="12" y1="2.5" x2="12" y2="5" transform={`rotate(${a} 12 12)`} />)}</g></svg>
    : t === 'dark'
      ? <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true"><path d="M20 14.5A8.5 8.5 0 0 1 9.5 4a8.5 8.5 0 1 0 10.5 10.5z" fill="currentColor" /></svg>
      : <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="8" fill="none" stroke="currentColor" strokeWidth="2" /><path d="M12 4a8 8 0 0 1 0 16z" fill="currentColor" /></svg>;
  return (
    <button className="sync theme-btn" title={`Theme: ${t === 'system' ? 'follows your computer' : t} — click for ${next[t] === 'system' ? 'your computer’s setting' : next[t]}`}
      onClick={() => { setTheme(next[t]); setT(next[t]); }}>{icon}</button>
  );
}

/** First run: the user's own entry comes first, since many links point to them. */
function Onboarding() {
  const db = useDB();
  const [f, setF] = useState({ firstName: '', lastName: '' });
  const [mode, setMode] = useState<'new' | 'pick'>(db.people.length ? 'pick' : 'new');
  const create = () => {
    if (!f.firstName.trim()) return;
    const p = addPerson({ firstName: f.firstName.trim(), lastName: f.lastName.trim() });
    setSelf(p.id);
    go(`#/person/${p.id}?edit`); // straight to your own contact for birthday etc.
  };
  return (
    <div className="welcome card">
      {db.people.length === 0 ? (
        <>
          <h1>Remember everyone you meet.</h1>
          <p>Add people with as little as a first name, then build up their timeline — where you met, tags like “Pickleball Team”, where they lived, and life events like weddings and births.</p>
          <h2>First, you</h2>
          <p className="muted">Your own entry is the centre of your relationships (“Linda is my wife’s sister”).</p>
        </>
      ) : (
        <>
          <h2>Which entry is you?</h2>
          <p className="muted">The app now keeps an entry for you, so relationships can point to you. Pick your existing entry or create one.</p>
          <div className="seg" style={{ marginBottom: 12 }}>
            <button className={mode === 'pick' ? 'on' : ''} onClick={() => setMode('pick')}>I’m already in the list</button>
            <button className={mode === 'new' ? 'on' : ''} onClick={() => setMode('new')}>Create my entry</button>
          </div>
        </>
      )}
      {mode === 'pick' ? (
        <PersonPicker onPick={(p) => setSelf(p.id)} placeholder="Type your name…" />
      ) : (
        <div className="form-grid" onKeyDown={(e) => e.key === 'Enter' && create()}>
          <label className="field"><span>Your first name *</span><input autoFocus value={f.firstName} onChange={(e) => setF({ ...f, firstName: e.target.value })} /></label>
          <label className="field"><span>Last name <span className="muted">(optional)</span></span><input value={f.lastName} onChange={(e) => setF({ ...f, lastName: e.target.value })} /></label>
          <div className="field"><span>&nbsp;</span><button className="primary" disabled={!f.firstName.trim()} onClick={create}>Continue</button></div>
        </div>
      )}
      {driveAvailable && db.people.length === 0 && (
        <p className="small drive-onboard">
          Already using People App on another device?{' '}
          <button className="link" onClick={enableDrive}>Sync with Google Drive</button> to bring your people here.
        </p>
      )}
      <p className="muted small">Your data stays on your devices{driveAvailable ? ' and, if you choose, your own Google Drive' : ''}. No account with us, no server. <a href="./privacy.html">Privacy policy</a></p>
    </div>
  );
}

function Welcome({ onQuickAdd }: { onQuickAdd: () => void }) {
  const db = useDB();
  const self = db.people.find((p) => p.id === db.selfId);
  return (
    <div className="welcome card">
      <h2>You’re all set{self?.firstName ? `, ${self.firstName}` : ''}.</h2>
      <p>Now add the people you know — as little as a first name is fine.</p>
      <div className="row wrap">
        <button className="primary" onClick={onQuickAdd}>+ Add someone</button>
        <button onClick={() => replaceAll(sampleDatabase(getDB()))}>Load sample people</button>
        <a className="button" href="#/settings">{driveAvailable ? 'Set up sync' : 'Set up a sync file'}</a>
      </div>
    </div>
  );
}


export function App() {
  const db = useDB();
  const [route, setRoute] = useState<Route>(parseHash);
  const [quickAdd, setQuickAdd] = useState(false);
  const [grid, setGrid] = useState<string[] | null>(null);
  const [multi, setMulti] = useState<Set<string>>(new Set());
  useEffect(() => {
    const open = (e: Event) => setGrid((e as CustomEvent<string[]>).detail || []);
    window.addEventListener('people-grid', open);
    return () => window.removeEventListener('people-grid', open);
  }, []);
  const [compare, setCompare] = useState<string[] | null>(null);
  useEffect(() => {
    const open = (e: Event) => setCompare((e as CustomEvent<string[]>).detail || []);
    window.addEventListener('people-compare', open);
    return () => window.removeEventListener('people-compare', open);
  }, []);
  const [, force] = useState(0);

  useEffect(() => {
    const on = () => {
      const r = parseHash();
      // An opened family bubble stays open while you visit its trees, and shrinks once you leave Families.
      if (r.view !== 'families') sessionStorage.removeItem('people.familyOpen');
      setRoute(r);
    };
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);

  // Write pending changes right away when leaving, and warn if any couldn't finish yet.
  useEffect(() => {
    const before = (e: BeforeUnloadEvent) => {
      if (!hasUnsavedChanges()) return;
      flushSaves();
      e.preventDefault();
      e.returnValue = '';
    };
    const hide = () => { if (document.visibilityState === 'hidden') flushSaves(); };
    window.addEventListener('beforeunload', before);
    document.addEventListener('visibilitychange', hide);
    return () => { window.removeEventListener('beforeunload', before); document.removeEventListener('visibilitychange', hide); };
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement;
      const typing = el.matches('input, textarea, select, [contenteditable]');
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !typing) {
        e.preventDefault();
        if (e.shiftKey) redo(); else undo();
        force((n) => n + 1);
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y' && !typing) {
        e.preventDefault();
        redo();
      } else if (!typing && !e.ctrlKey && !e.metaKey && !e.altKey) {
        // Q (or N) quick add · F (or /) search
        const k = e.key.toLowerCase();
        if (k === 'q' || k === 'n') { e.preventDefault(); setQuickAdd(true); }
        if (k === 'f' || k === '/') {
          // Focus the people list's search box (opening the People page if needed).
          e.preventDefault();
          if (!location.hash.startsWith('#/person') && !location.hash.startsWith('#/people')) go('#/people');
          // Select what's already there, so typing replaces it.
          setTimeout(() => { const box = document.getElementById('people-search') as HTMLInputElement | null; box?.focus(); box?.select(); }, 50);
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const person = route.view === 'people' && route.id ? db.people.find((p) => p.id === route.id) : undefined;
  const needsSelf = !db.selfId && route.view !== 'settings';
  const othersCount = db.people.filter((p) => p.id !== db.selfId).length;
  // Each contact opens at the top, not where the previous one was scrolled to.
  const mainRef = useRef<HTMLDivElement>(null);
  const personId = person?.id;
  useEffect(() => {
    if (!personId) return;
    mainRef.current?.scrollTo({ top: 0 });
    window.scrollTo({ top: 0 });
  }, [personId]);

  return (
    <div className={`app view-${route.view} ${person ? 'has-person' : ''} ${route.view === 'people' && route.filters ? 'filters-open' : ''}`}>
      <header className="topbar">
        <a className={`brand ${route.view === 'dashboard' ? 'on' : ''}`} href="#/" title="Home — your dashboard"><img src="./icon.svg" alt="" /> <span className="brand-word">People App</span></a>
        <nav>
          <a className={route.view === 'people' ? 'on' : ''} href="#/people" title="Everyone — clears any search or filters"
            onClick={() => { resetQuery(); setMulti(new Set()); }}>People</a>
          <a className={route.view === 'families' ? 'on' : ''} href="#/families">Families</a>
          <a className={route.view === 'places' ? 'on' : ''} href="#/circles" title="Schools, workplaces, groups and locations: who shared them">Circles</a>
          <a className={route.view === 'calendar' ? 'on' : ''} href="#/calendar">Calendar</a>
          <a className={route.view === 'lists' ? 'on' : ''} href="#/lists" title="Tags, place types, timeline lanes, life events, favorites and relationship words">Tags & types</a>
        </nav>
        <span className="spacer" />
        <SyncBadge />
        <ThemeButton />
        <a className={`sync settings-btn ${route.view === 'settings' ? 'on' : ''}`} href="#/settings" title="Settings: sync, backups, appearance, address lookup" aria-label="Settings">
          <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M19.4 13a7.5 7.5 0 0 0 0-2l2-1.6-2-3.4-2.4 1a7.6 7.6 0 0 0-1.7-1L15 3.5h-4L10.6 6a7.6 7.6 0 0 0-1.7 1l-2.4-1-2 3.4L4.6 11a7.5 7.5 0 0 0 0 2l-2 1.6 2 3.4 2.4-1a7.6 7.6 0 0 0 1.7 1l.4 2.5h4l.4-2.5a7.6 7.6 0 0 0 1.7-1l2.4 1 2-3.4zM12 15.5a3.5 3.5 0 1 1 0-7 3.5 3.5 0 0 1 0 7z"/></svg>
          <span className="sync-label"> Settings</span>
        </a>
        <button className="icon hide-narrow" onClick={undo} disabled={!canUndo()} title="Undo (Ctrl+Z)">↶</button>
        <button className="icon hide-narrow" onClick={redo} disabled={!canRedo()} title="Redo (Ctrl+Shift+Z)">↷</button>
        {!needsSelf && <button className="primary" onClick={() => setQuickAdd(true)} title="Quick add (Q)">+ Quick add</button>}
      </header>

      <main>
        {!needsSelf && route.view === 'dashboard' && (othersCount === 0 ? <Welcome onQuickAdd={() => setQuickAdd(true)} /> : <Dashboard onQuickAdd={() => setQuickAdd(true)} onBulkAdd={() => openPeopleGrid()} />)}
        {needsSelf ? <Onboarding /> : route.view === 'people' && (
          othersCount === 0 && !person ? <Welcome onQuickAdd={() => setQuickAdd(true)} /> : (
            <div className="people-layout">
              <PeopleList selectedId={person?.id} onSelect={(id) => go(`#/person/${id}`)} onEdit={(id) => go(`#/person/${id}?edit`)} multi={multi} setMulti={setMulti} />
              <div className="people-main" ref={mainRef}>
                {multi.size > 1 ? (
                  <MultiSelected ids={[...multi]} setMulti={setMulti} onOpen={(id) => { setMulti(new Set()); go(`#/person/${id}`); }} />
                ) : person ? (
                  <>
                    <a className="back-link" href="#/people">← All people</a>
                    <PersonView key={person.id} person={person} startEditing={!!route.edit} onOpen={(id) => go(`#/person/${id}`)} onClosed={() => go('#/people')} />
                  </>
                ) : route.id ? (
                  <p className="muted">That person no longer exists.</p>
                ) : (
                  <PeopleFilters onOpen={(id) => go(`#/person/${id}`)} />
                )}
              </div>
            </div>
          )
        )}
        {!needsSelf && route.view === 'families' && <FamilyView focusId={route.id} />}
        {route.view === 'settings' && <SettingsView page="settings" />}
        {!needsSelf && route.view === 'lists' && <SettingsView page="lists" />}
        {!needsSelf && route.view === 'calendar' && <CalendarView />}
        {!needsSelf && route.view === 'places' && (route.id ? <PlacePage key={route.id} id={route.id} /> : <PlacesIndex />)}
        {!needsSelf && route.view === 'tidy' && <TidyView />}
      </main>

      <Toasts />
      <ShareDialogHost />
      <ContactsImportHost />
      {quickAdd && !needsSelf && <QuickAdd onClose={() => setQuickAdd(false)} onCreated={(id) => go(`#/person/${id}?edit`)} onBulk={() => openPeopleGrid()} />}
      {grid && !needsSelf && <PeopleGrid ids={grid} onClose={() => setGrid(null)} />}
      {compare && !needsSelf && <CompareTimelines ids={compare} onClose={() => setCompare(null)} />}
    </div>
  );
}

/** Main pane while several people are Ctrl/Shift-picked in the list. */
function MultiSelected({ ids, setMulti, onOpen }: { ids: string[]; setMulti: (s: Set<string>) => void; onOpen: (id: string) => void }) {
  const db = useDB();
  const people = ids.map((id) => db.people.find((p) => p.id === id)).filter(Boolean) as Person[];
  return (
    <section className="card multi-pane">
      <h2>{people.length} people selected</h2>
      <p className="muted">Ctrl+click or Shift+click in the list to add or remove people. Click a name here to open just that person.</p>
      <div className="multi-actions">
        <button className="primary" onClick={() => openPeopleGrid(ids)}>▦ Edit them in a grid</button>
        <button onClick={() => openCompareTimelines(ids)} title="Their timelines overlaid in one window, a colour each">☰ Timelines together</button>
        <ExportMenu people={people} />
        <button onClick={() => setMulti(new Set())}>Clear selection</button>
      </div>
      <ul className="multi-faces">
        {people.map((p) => (
          <li key={p.id}>
            <button className="link" onClick={() => onOpen(p.id)}><Avatar person={p} size={36} /> {displayName(p)}</button>
            <button className="icon" title="Remove from the selection" aria-label={`Remove ${displayName(p)} from the selection`}
              onClick={() => setMulti(new Set(ids.filter((x) => x !== p.id)))}>×</button>
          </li>
        ))}
      </ul>
    </section>
  );
}
