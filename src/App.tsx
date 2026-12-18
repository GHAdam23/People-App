import { useEffect, useState } from 'react';
import { CalendarView } from './components/CalendarView';
import { FamilyView } from './components/FamilyView';
import { PeopleList } from './components/PeopleList';
import { PersonView } from './components/PersonView';
import { QuickAdd } from './components/QuickAdd';
import { SearchView } from './components/SearchView';
import { SettingsView } from './components/SettingsView';
import { addPerson, setSelf } from './actions';
import { PersonPicker } from './components/Relationships';
import { sampleDatabase } from './sample';
import { canRedo, canUndo, getDB, reconnectFile, redo, replaceAll, undo, useDB, useSync } from './store';
import { daysUntilAnniversary, displayName } from './util';
import { Avatar } from './components/ui';
import { ReachOut } from './components/Reminders';
import { driveAvailable, enableDrive, signIn, useDrive } from './drive';

type Route =
  | { view: 'people'; id?: string; edit?: boolean }
  | { view: 'search'; flagged?: boolean }
  | { view: 'families'; id?: string }
  | { view: 'calendar' }
  | { view: 'settings' };

function parseHash(): Route {
  const h = location.hash.replace(/^#\/?/, '');
  const [path, query = ''] = h.split('?');
  const [a, b] = path.split('/');
  if (a === 'person') return { view: 'people', id: b, edit: new URLSearchParams(query).has('edit') };
  if (a === 'search') { const ps = new URLSearchParams(query); return { view: 'search', flagged: ps.has('flagged') || ps.get('list') === 'list-flagged' }; }
  if (a === 'families') return { view: 'families', id: b };
  if (a === 'settings') return { view: 'settings' };
  if (a === 'calendar') return { view: 'calendar' };
  return { view: 'people' };
}

const go = (hash: string) => { location.hash = hash; };

function SyncBadge() {
  const s = useSync();
  const d = useDrive();
  if (d.status !== 'off') {
    if (d.status === 'signin') return <button className="sync warn" onClick={() => signIn(false)} title="Sign in to Google again to keep syncing">●<span className="sync-label"> Sign in to sync</span></button>;
    const label = { syncing: 'Syncing…', synced: 'Google Drive', offline: 'Offline', error: 'Sync problem' }[d.status];
    return <a className={`sync ${d.status === 'synced' || d.status === 'syncing' ? 'ok' : d.status === 'error' ? 'err' : 'warn'}`} href="#/settings"
      title={d.status === 'error' ? d.error : 'Synced with your Google Drive'}>●<span className="sync-label"> {label}</span></a>;
  }
  if (s.fileStatus === 'linked') return <a className="sync ok" href="#/settings" title={`Saving to ${s.fileName}`}>●<span className="sync-label"> Synced to file</span></a>;
  if (s.fileStatus === 'needs-permission')
    return <button className="sync warn" onClick={() => reconnectFile()} title={`Click to let the app keep writing ${s.fileName}`}>●<span className="sync-label"> Reconnect file</span></button>;
  if (s.fileStatus === 'error') return <a className="sync err" href="#/settings" title={s.error}>●<span className="sync-label"> Sync problem</span></a>;
  return <a className="sync" href="#/settings" title="Saved in this browser only. Link a file in Settings to back up and sync.">●<span className="sync-label"> This device only</span></a>;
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

function Upcoming() {
  const db = useDB();
  const soon = db.people
    .map((p) => ({ p, days: daysUntilAnniversary(p.birthday) }))
    .filter((x): x is { p: (typeof db.people)[number]; days: number } => x.days !== null && x.days <= 21)
    .sort((a, b) => a.days - b.days);
  const flagged = db.people.filter((p) => p.listIds.includes('list-flagged'));
  const recent = [...db.people].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0, 6);
  return (
    <div className="home">
      <section className="card">
        <ReachOut />
      </section>
      <section className="card">
        <h3>Upcoming birthdays</h3>
        {soon.length === 0 ? <p className="muted">None in the next three weeks.</p> : (
          <ul className="mini-list">
            {soon.map(({ p, days }) => (
              <li key={p.id}><a href={`#/person/${p.id}`}><Avatar person={p} size={24} /> {displayName(p)}</a>
                <span className="muted small">{days === 0 ? 'today 🎂' : `in ${days} day${days === 1 ? '' : 's'}`}</span></li>
            ))}
          </ul>
        )}
      </section>
      <section className="card">
        <h3>Flagged ({flagged.length})</h3>
        {flagged.length === 0 ? <p className="muted">Flag people you want to come back to.</p> : (
          <ul className="mini-list">
            {flagged.slice(0, 8).map((p) => (
              <li key={p.id}><a href={`#/person/${p.id}`}><Avatar person={p} size={24} /> {displayName(p)}</a></li>
            ))}
          </ul>
        )}
      </section>
      <section className="card">
        <h3>Recently edited</h3>
        <ul className="mini-list">
          {recent.map((p) => (
            <li key={p.id}><a href={`#/person/${p.id}`}><Avatar person={p} size={24} /> {displayName(p)}</a></li>
          ))}
        </ul>
      </section>
    </div>
  );
}

export function App() {
  const db = useDB();
  const [route, setRoute] = useState<Route>(parseHash);
  const [quickAdd, setQuickAdd] = useState(false);
  const [, force] = useState(0);

  useEffect(() => {
    const on = () => setRoute(parseHash());
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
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
        if (e.key === 'n') { e.preventDefault(); setQuickAdd(true); }
        if (e.key === '/') { e.preventDefault(); go('#/search'); }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const person = route.view === 'people' && route.id ? db.people.find((p) => p.id === route.id) : undefined;
  const needsSelf = !db.selfId && route.view !== 'settings';
  const othersCount = db.people.filter((p) => p.id !== db.selfId).length;

  return (
    <div className={`app view-${route.view} ${person ? 'has-person' : ''}`}>
      <header className="topbar">
        <a className="brand" href="#/"><img src="./icon.svg" alt="" /> People App</a>
        <nav>
          <a className={route.view === 'people' ? 'on' : ''} href={person ? `#/person/${person.id}` : '#/'}>People</a>
          <a className={route.view === 'search' ? 'on' : ''} href="#/search">Search</a>
          <a className={route.view === 'families' ? 'on' : ''} href="#/families">Families</a>
          <a className={route.view === 'calendar' ? 'on' : ''} href="#/calendar">Calendar</a>
          <a className={route.view === 'settings' ? 'on' : ''} href="#/settings">Settings</a>
        </nav>
        <span className="spacer" />
        <SyncBadge />
        <button className="icon hide-narrow" onClick={undo} disabled={!canUndo()} title="Undo (Ctrl+Z)">↶</button>
        <button className="icon hide-narrow" onClick={redo} disabled={!canRedo()} title="Redo (Ctrl+Shift+Z)">↷</button>
        {!needsSelf && <button className="primary" onClick={() => setQuickAdd(true)} title="Quick add (N)">+ Quick add</button>}
      </header>

      <main>
        {needsSelf ? <Onboarding /> : route.view === 'people' && (
          othersCount === 0 && !person ? <Welcome onQuickAdd={() => setQuickAdd(true)} /> : (
            <div className="people-layout">
              <PeopleList selectedId={person?.id} onSelect={(id) => go(`#/person/${id}`)} onEdit={(id) => go(`#/person/${id}?edit`)} />
              <div className="people-main">
                {person ? (
                  <>
                    <a className="back-link" href="#/">← All people</a>
                    <PersonView key={person.id} person={person} startEditing={!!route.edit} onOpen={(id) => go(`#/person/${id}`)} onClosed={() => go('#/')} />
                  </>
                ) : route.id ? (
                  <p className="muted">That person no longer exists.</p>
                ) : (
                  <Upcoming />
                )}
              </div>
            </div>
          )
        )}
        {!needsSelf && route.view === 'search' && <SearchView key={route.flagged ? 'f' : ''} flagged={route.flagged} onOpen={(id) => go(`#/person/${id}`)} />}
        {!needsSelf && route.view === 'families' && <FamilyView focusId={route.id} />}
        {route.view === 'settings' && <SettingsView />}
        {!needsSelf && route.view === 'calendar' && <CalendarView />}
      </main>

      {quickAdd && !needsSelf && <QuickAdd onClose={() => setQuickAdd(false)} onCreated={(id) => go(`#/person/${id}?edit`)} />}
    </div>
  );
}
