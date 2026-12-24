import { alpha } from '../util';
import { renamePlaceType, setPlaceInfo, setPlaceTypeLane, setPlaceTypes } from '../actions';
import { CIRCLE_ICON, CIRCLE_LANES, type CircleLane, laneOfKind, laneOfPlace, placeKind, placeTypesOf } from '../places';
import { PlaceTypeSelect } from './PlaceView';
import { guessType } from '../kinship';
import { useEffect, useRef, useState } from 'react';
import {
  renameEventType, renameNamed, setTrashDays, renameRelationshipType,
  addTagCategory, setTagCategory, addPlace, addTag, deleteLane, deletePlace, deleteTag, moveLane, renameLane,
  setEventTypes, setFavoriteTypes, setRelationshipTypes, updateTag,
} from '../actions';
import { normalize } from '../defaults';
import { mergeDatabases } from '../merge';
import { sampleDatabase } from '../sample';
import { isShareFile } from '../share';
import {
  getDB, linkExistingFile, linkNewFile, reconnectFile, showFileFolder, replaceAll, unlinkFile, update, useDB, useSync,
} from '../store';
import { download, fmtBytes, fmtStamp, tagCategories, tagsLaneName, todayISO } from '../util';
import { peopleToCsv } from './SearchView';
import { Section } from './ui';
import { APP_BUILT, APP_COMMIT, APP_VERSION, fetchLiveVersion, type LiveVersion } from '../version';
import { TRASH_DAYS, TrashDialog } from './Trash';
import { disableDrive, driveAvailable, enableDrive, signIn, syncNow, useDrive } from '../drive';
import { getTheme, setTheme, type Theme } from '../theme';
import { addressLookupOn, GEOAPIFY_HOST, geoapifyKey, LOOKUP_HOST, savedProvider, setAddressLookup, setAddressProvider, setGeoapifyKey, type AddressProvider } from './AddressInput';
import { openContactsImport } from './ContactsImport';
import { setPref, usePrefs } from '../prefs';
import type { Query } from '../search';
import { resetQuery, setQuery } from '../peopleQuery';
import { openShareExport, openShareImport } from './ShareDialogs';

/**
 * A name that's changed everywhere it's used once you finish typing (Enter or leaving the box),
 * so half-typed names never touch your entries.
 */
function RenameInput({ value, onCommit, autoFocus, onDone }: { value: string; onCommit: (v: string) => void; autoFocus?: boolean; onDone?: () => void }) {
  const [text, setText] = useState(value);
  useEffect(() => setText(value), [value]);
  const cancelled = useRef(false);
  const commit = () => {
    if (!cancelled.current && text.trim() && text.trim() !== value) onCommit(text.trim()); else setText(value);
    cancelled.current = false;
    onDone?.();
  };
  return <input value={text} autoFocus={autoFocus} onFocus={(e) => autoFocus && e.target.select()} onChange={(e) => setText(e.target.value)} onBlur={commit}
    onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); if (e.key === 'Escape') { cancelled.current = true; setText(value); (e.target as HTMLInputElement).blur(); } }} />;
}

/**
 * A name in a Tags & types list: click it to see everyone who has it (People list, filtered);
 * the ✎ pencil renames it (Enter or click away to save, Esc to cancel).
 */
function NamedItem({ value, onRename, onOpen, what }: { value: string; onRename: (v: string) => void; onOpen?: () => void; what: string }) {
  const [editing, setEditing] = useState(false);
  return editing ? (
    <span className="named-item editing">
      <RenameInput value={value} autoFocus onCommit={onRename} onDone={() => setEditing(false)} />
    </span>
  ) : (
    <span className="named-item">
      {onOpen
        ? <button className="named-open" onClick={onOpen} title={`Show everyone with “${value}”`}>{value}</button>
        : <span className="named-open plain">{value}</span>}
      <button className="icon named-edit" onClick={() => setEditing(true)} title={`Rename this ${what}`} aria-label={`Rename ${value}`}>✎</button>
    </span>
  );
}

/** Open the People list filtered to one tag, location, life event… */
function openFilter(patch: Partial<Query>) {
  resetQuery();
  setQuery(patch);
  window.location.hash = '#/people?filters';
}

function AddRow({ placeholder, onAdd }: { placeholder: string; onAdd: (v: string) => void }) {
  const [v, setV] = useState('');
  const go = () => { if (v.trim()) { onAdd(v.trim()); setV(''); } };
  return (
    <div className="row">
      <input value={v} placeholder={placeholder} onChange={(e) => setV(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && go()} />
      <button onClick={go} disabled={!v.trim()}>Add</button>
    </div>
  );
}

/** Google Drive sync: works on phones and computers. */
function DriveBox() {
  const d = useDrive();
  const db = useDB();
  if (!driveAvailable) {
    return (
      <>
        <h4>Google Drive sync</h4>
        <p className="muted small">Not set up for this copy of the app yet (it needs a Google client ID — see SETUP.md in the project).</p>
      </>
    );
  }
  const others = db.people.filter((p) => p.id !== db.selfId).length;
  return (
    <div className={`drive-box ${d.status}`}>
      <h4>Google Drive sync <span className="muted small">— phones and computers</span></h4>
      {d.status === 'off' ? (
        <>
          <p className="muted small">
            Keep one copy of your data in <strong>your own Google Drive</strong> and every device you turn this on for stays in step —
            iPhone, Android and computers. The app can only see the one file it creates there.
          </p>
          <button className="primary" onClick={enableDrive}>Sync with Google Drive…</button>
          {d.error && <p className="error small">{d.error}</p>}
          <p className="muted small">
            {others === 0
              ? 'Already using the app on another device? Turn this on here too and your people come across.'
              : 'If Drive already has data from another device, the two are merged — nothing is lost.'}
          </p>
        </>
      ) : (
        <>
          <p className="small">
            <span className={`drive-dot ${d.status}`} />{' '}
            {{
              syncing: 'Syncing…',
              synced: `Synced${d.lastSync ? ` ${fmtStamp(d.lastSync)}` : ''}`,
              signin: 'Google needs you to sign in again before it can sync.',
              offline: 'Offline — changes will sync when you’re back online.',
              error: d.error || 'Something went wrong.',
              off: '',
            }[d.status]}
          </p>
          <div className="row wrap">
            {d.status === 'signin' ? <button className="primary" onClick={() => signIn(false)}>Sign in to Google</button>
              : <button onClick={() => syncNow()} disabled={d.status === 'syncing'}>Sync now</button>}
            {d.fileId && <a className="button" href={`https://drive.google.com/file/d/${d.fileId}/view`} target="_blank" rel="noreferrer">Open in Drive</a>}
            <button onClick={() => confirm('Stop syncing this device with Google Drive? Your data stays here and the file stays in your Drive.') && disableDrive()}>Turn off</button>
          </div>
          <p className="muted small">Syncs a few seconds after each change, when you come back to the app, and every couple of minutes while it’s open.</p>
        </>
      )}
    </div>
  );
}

function DataSection() {
  const db = useDB();
  const sync = useSync();
  const importInput = useRef<HTMLInputElement>(null);
  const [mode, setMode] = useState<'merge' | 'replace'>('merge');
  const [msg, setMsg] = useState('');
  const size = new Blob([JSON.stringify(db)]).size;

  const run = async (fn: () => Promise<void>) => {
    try { setMsg(''); await fn(); } catch (e) {
      if ((e as Error).name !== 'AbortError') setMsg((e as Error).message);
    }
  };

  return (
    <Section title="Your data" id="data">
      <p>
        Everything is stored <strong>on this device</strong> (in this browser’s private storage), and — only if you turn it on —
        in <strong>your own Google Drive</strong>. There is no account with us and no server of ours; the developer never sees your data.
      </p>
      <p className="muted small">
        {db.people.length} people · {db.timeline.length} timeline entries · {fmtBytes(size)}
        {sync.lastLocalSave && ` · saved ${fmtStamp(sync.lastLocalSave)}`}
        {sync.persisted ? ' · storage is marked persistent' : ' · the browser may clear storage if the disk gets full — link a file or export backups'}
      </p>

      <DriveBox />

      <h4>Sync &amp; backup file (computers)</h4>
      {sync.fileStatus === 'unsupported' ? (
        <p className="muted">This browser can’t keep a linked file (use Chrome or Edge on a computer). Use Export / Import below instead.</p>
      ) : (
        <>
          <p className="muted small">
            Link a data file and every change is written to it automatically. Put the file in a folder that your own cloud drive
            syncs (OneDrive, Dropbox, iCloud Drive, Google Drive for desktop, Syncthing) and open the same file on your other
            computers — edits from each device are merged.
          </p>
          {sync.fileStatus === 'none' && (
            <div className="row wrap">
              <button className="primary" onClick={() => run(linkNewFile)}>Create data file…</button>
              <button onClick={() => run(linkExistingFile)}>Open existing data file…</button>
            </div>
          )}
          {sync.fileStatus === 'linked' && (
            <div className="row wrap">
              <span>✓ Linked to <strong>{sync.fileName}</strong>{sync.lastFileWrite && ` · written ${fmtStamp(sync.lastFileWrite)}`}</span>
              <button onClick={() => run(showFileFolder)} title="Opens your computer’s file window inside the folder that holds the data file — its location shows at the top. Close it with Cancel.">📂 Show its folder</button>
              <button onClick={() => run(unlinkFile)}>Unlink</button>
            </div>
          )}
          {sync.fileStatus === 'linked' && <FileLocationNote />}
          {sync.fileStatus === 'needs-permission' && (
            <div className="row wrap">
              <span>Linked to <strong>{sync.fileName}</strong>, but the browser needs your OK again.</span>
              <button className="primary" onClick={() => run(reconnectFile)}>Reconnect</button>
              <button onClick={() => run(unlinkFile)}>Unlink</button>
            </div>
          )}
          {sync.fileStatus === 'error' && (
            <div className="row wrap">
              <span className="error">{sync.error}</span>
              <button onClick={() => run(reconnectFile)}>Retry</button>
              <button onClick={() => run(unlinkFile)}>Unlink</button>
            </div>
          )}
        </>
      )}

      <h4>Share people with another People App user</h4>
      <p className="muted small">Send only the people — and only the details, timeline lanes and tags — you choose. Also in the people list’s right-click menu and in the People filters (to share everyone who matches).</p>
      <div className="row wrap">
        <button onClick={() => openShareExport()}>Share people…</button>
        <button onClick={() => openShareImport()}>Import shared people…</button>
      </div>

      <h4>Import contacts from your phone or email</h4>
      <p className="muted small">
        A vCard (<b>.vcf</b>) or CSV file from iPhone/iCloud, Google Contacts or Outlook — or, on an Android phone, straight from your contacts.
        You review each contact first: people you already have are matched by name, new info is ticked, differences are shown to choose. Also on the Dashboard.
      </p>
      <div className="row wrap">
        <button onClick={() => openContactsImport()}>Import contacts (.vcf, .csv)…</button>
      </div>

      <h4>Export &amp; import</h4>
      <div className="row wrap">
        <button onClick={() => download(`people-backup-${todayISO()}.people.json`, JSON.stringify(getDB(), null, 1))}>Export full backup (.json)</button>
        <button onClick={() => download(`people-${todayISO()}.csv`, peopleToCsv(db, db.people), 'text/csv')}>Export people (.csv)</button>
      </div>
      <div className="row wrap">
        <select value={mode} onChange={(e) => setMode(e.target.value as 'merge' | 'replace')}>
          <option value="merge">Merge with what’s here</option>
          <option value="replace">Replace everything</option>
        </select>
        <button onClick={() => importInput.current?.click()}>Import backup…</button>
        <input ref={importInput} type="file" accept=".json,application/json" hidden onChange={async (e) => {
          const f = e.target.files?.[0];
          e.target.value = '';
          if (!f) return;
          try {
            const raw = JSON.parse(await f.text());
            if (isShareFile(raw)) { setMsg('That’s a shared-people file — use “Import shared people…” above.'); return; }
            const incoming = normalize(raw);
            if (mode === 'replace' && !confirm(`Replace all ${db.people.length} people with ${incoming.people.length} from ${f.name}? (You can undo.)`)) return;
            replaceAll(mode === 'merge' ? mergeDatabases(getDB(), incoming) : incoming);
            setMsg(`Imported ${incoming.people.length} people from ${f.name}.`);
          } catch (err) {
            setMsg(`Could not read ${f.name}: ${(err as Error).message}`);
          }
        }} />
      </div>
      {db.people.filter((p) => p.id !== db.selfId).length === 0 && (
        <div className="row wrap">
          <button onClick={() => replaceAll(sampleDatabase(getDB()))}>Load sample people to try things out</button>
        </div>
      )}
      {msg && <p className="small">{msg}</p>}
    </Section>
  );
}

/** Browsers keep a file's folder private, so let the user jot down where they put it. */
function FileLocationNote() {
  const [note, setNote] = useState(() => { try { return localStorage.getItem('people.fileLocation') || ''; } catch { return ''; } });
  return (
    <label className="field file-note">
      <span className="small muted">Where it lives (your note — browsers don’t tell web pages the full path; “Show its folder” displays it)</span>
      <input value={note} placeholder="e.g. Dropbox › Family › my-people.people.json"
        onChange={(e) => { setNote(e.target.value); try { localStorage.setItem('people.fileLocation', e.target.value); } catch { /* storage off */ } }} />
    </label>
  );
}

function RelationshipTypesSection() {
  const db = useDB();
  const types = db.relationshipTypes;
  const set = (i: number, patch: Partial<(typeof types)[number]>) =>
    setRelationshipTypes(types.map((t, j) => (j === i ? { ...t, ...patch } : t)));
  return (
    <Section title="Relationship types">
      <p className="muted small">“Generation” places the other person in the family view: −1 = one generation older (Parent), +1 = younger (Child). <b>Chosen family</b> (godchild, mentee…) shows in that generation, off to the side with a dashed outline and no line, and doesn’t bring in their own relatives.</p>
      <div className="table-wrap">
        <table className="edit-table">
          <thead><tr><th>Name</th><th>Other side is called</th><th>In family view</th><th>Generation</th><th /></tr></thead>
          <tbody>
            {types.map((t, i) => [t, i] as const).sort((a, b) => alpha(a[0].name, b[0].name)).map(([t, i]) => (
              <tr key={i}>
                <td><NamedItem value={t.name} what="relationship word" onOpen={() => openFilter({ relTypes: [t.name] })} onRename={(v) => renameRelationshipType(t.name, v)} /></td>
                <td><input value={t.inverse} onChange={(e) => set(i, { inverse: e.target.value })} /></td>
                <td>
                  <select value={!t.family ? 'no' : t.chosen ? 'chosen' : 'family'} aria-label="In family view"
                    onChange={(e) => set(i, { family: e.target.value !== 'no', chosen: e.target.value === 'chosen' || undefined })}>
                    <option value="no">No</option>
                    <option value="family">Family (lines)</option>
                    <option value="chosen">Chosen family (no line)</option>
                  </select>
                </td>
                <td>
                  <select value={t.generation} onChange={(e) => set(i, { generation: Number(e.target.value) })}>
                    {[-3, -2, -1, 0, 1, 2, 3].map((g) => <option key={g} value={g}>{g > 0 ? `+${g}` : g}</option>)}
                  </select>
                </td>
                <td><button className="icon" onClick={() => setRelationshipTypes(types.filter((_, j) => j !== i))}>×</button></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <AddRow placeholder="New relationship type" onAdd={(name) => setRelationshipTypes([...types, { name, ...guessType(name) }])} />
    </Section>
  );
}

function TrashSection() {
  const db = useDB();
  const [open, setOpen] = useState(false);
  return (
    <Section title="Trash">
      <div className="row wrap">
        <span>Keep deleted people for</span>
        <select value={db.trashDays || 30} onChange={(e) => setTrashDays(Number(e.target.value))} aria-label="Days to keep deleted people">
          {TRASH_DAYS.map((d) => <option key={d} value={d}>{d} days</option>)}
        </select>
        <button onClick={() => setOpen(true)}>Open trash ({(db.trash || []).length})</button>
      </div>
      {open && <TrashDialog onClose={() => setOpen(false)} />}
    </Section>
  );
}

/** Which version this is, and whether the website has a newer one — for helping someone out. */
function VersionSection() {
  const [live, setLive] = useState<LiveVersion | null | undefined>(undefined);
  const check = () => { setLive(undefined); fetchLiveVersion().then(setLive); };
  useEffect(check, []);
  const built = new Date(APP_BUILT);
  const newer = live && (live.version !== APP_VERSION || (live.commit && APP_COMMIT && live.commit !== APP_COMMIT));
  return (
    <Section title="App version">
      <div className="version-line">
        <strong className="version-num">Version {APP_VERSION}</strong>
        {APP_COMMIT && <code className="muted small" title="The exact build">{APP_COMMIT}</code>}
        <span className="muted small">built {built.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })}</span>
      </div>
      <p className={`small version-status ${newer ? 'stale' : live ? 'ok' : ''}`}>
        {live === undefined ? 'Checking for updates…'
          : live === null ? 'Couldn’t check for updates (offline?).'
          : newer ? <>A newer version is out: <strong>{live.version}</strong>{live.commit ? ` (${live.commit})` : ''}. <button className="small primary" onClick={() => location.reload()}>Reload to update</button></>
          : '✓ This is the latest version.'}
        {live !== undefined && !newer && <button className="small link-btn" onClick={check}>Check again</button>}
      </p>
    </Section>
  );
}

function AppearanceSection() {
  const [t, setT] = useState<Theme>(getTheme());
  const prefs = usePrefs();
  return (
    <Section title="Appearance &amp; list">
      <div className="seg">
        {([['system', '◐ Match my computer'], ['light', '☀ Light'], ['dark', '☾ Dark']] as const).map(([v, label]) => (
          <button key={v} className={t === v ? 'on' : ''} onClick={() => { setTheme(v); setT(v); }}>{label}</button>
        ))}
      </div>
      <p className="muted small">Also on the ◐ button at the top. Saved for this device.</p>
      <label className="check">
        <input type="checkbox" checked={prefs.hideRemembered} onChange={(e) => setPref('hideRemembered', e.target.checked)} />
        Hide people who passed away from the people list
      </label>
      <p className="muted small">They stay in families, the calendar and search — and the list’s “Remembered” filter still shows them. Saved for this device.</p>
    </Section>
  );
}

function AddressLookupSection() {
  const [on, setOn] = useState(addressLookupOn());
  const [provider, setProvider] = useState<AddressProvider>(savedProvider());
  const [key, setKey] = useState(geoapifyKey());
  return (
    <Section title="Address lookup">
      <p className="small">While you type an address, People always suggests addresses you’ve already saved for other people — that never leaves this device.</p>
      <label className="check">
        <input type="checkbox" checked={on} onChange={(e) => { setAddressLookup(e.target.checked); setOn(e.target.checked); }} />
        {' '}Also suggest matching street addresses from the internet as I type
      </label>
      <div className="field">
        <span>Address search</span>
        <select value={provider} onChange={(e) => { const p = e.target.value as AddressProvider; setAddressProvider(p); setProvider(p); }}>
          <option value="photon">Photon (OpenStreetMap) — no account needed</option>
          <option value="geoapify">Geoapify — many more house numbers, free key</option>
        </select>
      </div>
      {provider === 'geoapify' && (
        <div className="field">
          <span>Geoapify API key</span>
          <input value={key} placeholder="paste your key" spellCheck={false} autoComplete="off"
            onChange={(e) => { setKey(e.target.value); setGeoapifyKey(e.target.value); }} />
          <span className="muted small">
            Free at geoapify.com (sign up → create a project → copy its API key; 3,000 lookups a day free, no card).
            It adds official county / city address points (OpenAddresses) to OpenStreetMap, so whole streets of houses are usually there.
            The key stays on this device — it isn’t saved in your data file or shared.{!key && ' Until a key is entered, Photon is used.'}
          </span>
        </div>
      )}
      <p className="muted small">
        Only the address text you type is sent (after 5 or more characters) to {provider === 'geoapify' ? GEOAPIFY_HOST : LOOKUP_HOST} — never names or
        anything else about the person — and never to this app’s developer. Off by default; with it off you can still look up a single address
        from the suggestion list. These settings are per device. Photon only knows the houses mapped in OpenStreetMap, which can be patchy in
        some neighborhoods.
      </p>
    </Section>
  );
}

/** `settings` = how the app works (sync, backups, appearance…); `lists` = the tags and types your data uses. */
export function SettingsView({ page }: { page: 'settings' | 'lists' }) {
  const db = useDB();
  const usage = (pred: (t: (typeof db.timeline)[number]) => boolean) =>
    new Set(db.timeline.filter(pred).map((t) => t.personId)).size;
  const placeUsers = (id: string) => new Set(db.timeline.filter((t) => t.placeId === id).map((t) => t.personId)).size;
  const count = (n: number) => (n ? `${n} ${n === 1 ? 'person' : 'people'}` : 'not used');

  return (
    <div className="settings">
      {page === 'settings' ? (
        <>
          <h1 className="page-title">Settings</h1>
          <VersionSection />
          <DataSection />
          <TrashSection />
          <AppearanceSection />
          <AddressLookupSection />
          <Section title="Keyboard shortcuts">
            <ul className="shortcuts small">
              <li><kbd>Q</kbd> Quick add a person (or <kbd>N</kbd>)</li>
              <li><kbd>F</kbd> Search (or <kbd>/</kbd>)</li>
              <li><kbd>E</kbd> Edit the open contact</li>
              <li><kbd>Ctrl</kbd>+<kbd>Z</kbd> Undo · <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>Z</kbd> Redo</li>
              <li><kbd>Ctrl</kbd> + scroll on a timeline or family tree to zoom</li>
            </ul>
          </Section>
          <p className="muted small">Tags, circles, life events, favorites and relationship words are under <a href="#/lists">Tags & types</a>. <a href="./privacy.html">Privacy policy</a></p>
        </>
      ) : (
        <>
      <h1 className="page-title">Tags & types</h1>
      <p className="muted">The lists your entries are built from. Rename here and it changes everywhere it’s used.</p>
      <div className="settings-grid">
        <Section title="Tags">
          {[...tagCategories(db), undefined].map((cat) => {
            const tags = db.tags.filter((t) => (cat ? t.categoryId === cat.id : !t.categoryId)).sort((a, b) => a.name.localeCompare(b.name));
            if (!tags.length && !cat) return null;
            return (
              <div key={cat?.id || 'none'} className="tag-group">
                {tagCategories(db).length > 0 && <h4>{cat ? cat.name : 'Other tags'}</h4>}
                {cat && !tags.length && <p className="muted small">No tags in this category yet.</p>}
                <ul className="edit-list">
                  {tags.map((t) => (
                    <li key={t.id}>
                      <input type="color" value={t.color} onChange={(e) => updateTag(t.id, { color: e.target.value })} />
                      <NamedItem value={t.name} what="tag" onOpen={() => openFilter({ tagIds: [t.id] })} onRename={(v) => (!db.tags.some((x) => x.id !== t.id && x.name.toLowerCase() === v.toLowerCase())
                        || confirm(`There's already a tag called “${v}”. Combine “${t.name}” into it on every contact?`)) && renameNamed('tag', t.id, v)} />
                      {tagCategories(db).length > 0 && (
                        <select className="cat-select" value={t.categoryId || ''} aria-label="Category" title="Tag category"
                          onChange={(e) => setTagCategory(t.id, e.target.value || undefined)}>
                          <option value="">No category</option>
                          {tagCategories(db).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                        </select>
                      )}
                      <span className="muted small use-count">{count(usage((x) => x.tagId === t.id))}</span>
                      <button className="icon" title="Delete tag" onClick={() => confirm(`Delete “${t.name}” and remove it from every timeline?`) && deleteTag(t.id)}>×</button>
                    </li>
                  ))}
                </ul>
              </div>
            );
          })}
          <AddRow placeholder="e.g. Pickleball Team" onAdd={(n) => addTag(n)} />
        </Section>

        <Section title="Circles" actions={<a className="button small" href="#/tidy">🧹 Tidy up</a>}>
          <p className="muted small">Schools, workplaces, groups and locations. Open one to see everyone who was there. Its type decides its lane, the roles offered and who counts as a classmate or coworker.</p>
          {CIRCLE_LANES.map((l) => {
            const of = db.places.filter((p) => laneOfPlace(p) === l.id).sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));
            return of.length ? (
              <div key={l.id} className="tag-group">
                <h4>{CIRCLE_ICON[l.id]} {l.name}</h4>
                <ul className="edit-list">
                  {of.map((p) => (
                    <li key={p.id}>
                      <NamedItem value={p.name} what={l.one.toLowerCase()} onOpen={() => (location.hash = `#/place/${p.id}`)} onRename={(v) => (!db.places.some((x) => x.id !== p.id && x.name.toLowerCase() === v.toLowerCase())
                        || confirm(`There's already a circle called “${v}”. Combine “${p.name}” into it on every contact?`)) && renameNamed('place', p.id, v)} />
                      <PlaceTypeSelect className="cat-select" value={p.type || ''} onChange={(t) => setPlaceInfo(p.id, { type: t || undefined })} />
                      <span className="muted small use-count" title="People with it on their timeline">{count(placeUsers(p.id))}</span>
                      <button className="icon" title={`Delete ${l.one.toLowerCase()}`} onClick={() => confirm(`Delete “${p.name}”? It comes off every timeline.`) && deletePlace(p.id)}>×</button>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null;
          })}
          <AddRow placeholder="e.g. Hermantown High School or Duluth, MN" onAdd={addPlace} />
        </Section>

        <Section title="Circle types">
          <p className="muted small">Each type belongs to a lane. Add your own (Scout troop, Book club, Hospital…) and choose its lane. Renaming one changes it on every circle.</p>
          {CIRCLE_LANES.map((l) => {
            const of = placeTypesOf(db).filter((t) => laneOfKind(placeKind(t)) === l.id);
            return (
              <div key={l.id} className="tag-group">
                <h4>{CIRCLE_ICON[l.id]} {l.name}</h4>
                {!of.length && <p className="muted small">No types in this lane.</p>}
                <ul className="edit-list">
                  {of.map((t) => (
                    <li key={t}>
                      <NamedItem value={t} what="type" onOpen={() => (location.hash = '#/circles')} onRename={(v) => renamePlaceType(t, v)} />
                      <select className="cat-select" value={l.id} aria-label="Lane" title="The lane this type is drawn in"
                        onChange={(e) => setPlaceTypeLane(t, e.target.value as CircleLane)}>
                        {CIRCLE_LANES.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
                      </select>
                      <span className="muted small use-count">{((n) => (n ? `${n} ${n === 1 ? 'circle' : 'circles'}` : 'not used'))(db.places.filter((p) => p.type === t).length)}</span>
                      <button className="icon" title="Remove from the list (circles keep it)" onClick={() => setPlaceTypes(placeTypesOf(db).filter((x) => x !== t))}>×</button>
                    </li>
                  ))}
                </ul>
              </div>
            );
          })}
          <AddRow placeholder="e.g. Scout troop" onAdd={(v) => !placeTypesOf(db).some((x) => x.toLowerCase() === v.toLowerCase()) && setPlaceTypes([...placeTypesOf(db), v])} />
        </Section>

        <Section title="Timeline lanes & tag categories">
          <p className="muted small">
            Life events, Locations and Relationships are on every timeline; Education, Employment and Groups appear once someone has a
            school, workplace or group with a date. Each <b>tag category</b> you add (Hobbies, Health, Travel…) gets its own lane on contacts
            who have one of its dated tags; tags with no category go in the last lane. Deleting a category keeps its tags.
          </p>
          <ul className="edit-list">
            {db.lanes.map((l, i) => (
              <li key={l.id}>
                <input value={l.id === 'lane-tags' ? tagsLaneName(db, l) : l.name} onChange={(e) => renameLane(l.id, e.target.value)} />
                <span className="muted small" title={l.hiddenFor?.length ? `Removed from: ${l.hiddenFor.map((id) => db.people.find((p) => p.id === id)?.firstName || '?').join(', ')}` : undefined}>
                  {l.kind === 'tags' && !l.builtIn ? `category · ${db.tags.filter((t) => t.categoryId === l.id).length} tags`
                    : l.hiddenFor?.length ? `everyone but ${l.hiddenFor.length}` : 'everyone'}
                </span>
                <button className="icon" disabled={i === 0} onClick={() => moveLane(l.id, -1)} title="Move up">↑</button>
                <button className="icon" disabled={i === db.lanes.length - 1} onClick={() => moveLane(l.id, 1)} title="Move down">↓</button>
                {!l.builtIn && <button className="icon" title="Delete category (its tags are kept)" onClick={() => confirm(`Delete the “${l.name}” category? Its tags are kept, under Other tags.`) && deleteLane(l.id)}>×</button>}
              </li>
            ))}
          </ul>
          <AddRow placeholder="New tag category, e.g. Hobbies" onAdd={addTagCategory} />
        </Section>

        <Section title="Life event types">
          <ul className="edit-list">
            {db.eventTypes.map((e, i) => [e, i] as const).sort((a, b) => alpha(a[0], b[0])).map(([e, i]) => (
              <li key={i}>
                <NamedItem value={e} what="life event" onOpen={() => openFilter({ eventTypes: [e] })} onRename={(v) => renameEventType(e, v)} />
                <span className="muted small use-count">{count(usage((x) => x.eventType === e))}</span>
                <button className="icon" onClick={() => setEventTypes(db.eventTypes.filter((_, j) => j !== i))} title="Remove from suggestions">×</button>
              </li>
            ))}
          </ul>
          <AddRow placeholder="e.g. Baptism" onAdd={(v) => setEventTypes([...db.eventTypes, v])} />
        </Section>

        <Section title="Favorites">
          <p className="muted small">The kinds of favorites offered on every contact (you can still type any other).</p>
          <ul className="edit-list">
            {db.favoriteTypes.map((f, i) => {
              const used = db.people.filter((p) => p.favorites.some((x) => x.label.toLowerCase() === f.toLowerCase())).length;
              return (
                <li key={i}>
                  <NamedItem value={f} what="favorite" onOpen={() => openFilter({ text: f })} onRename={(name) => {
                    const old = f;
                    setFavoriteTypes(db.favoriteTypes.map((x, j) => (j === i ? name : x)));
                    // renaming updates the favorites already filled in under it
                    update((d) => ({ ...d, people: d.people.map((p) => p.favorites.some((x) => x.label === old)
                      ? { ...p, favorites: p.favorites.map((x) => (x.label === old ? { ...x, label: name, }: x)), updatedAt: new Date().toISOString() } : p) }));
                  }} />
                  <span className="muted small use-count">{count(used)}</span>
                  <button className="icon" disabled={i === 0} title="Move up" onClick={() => { const xs = [...db.favoriteTypes]; [xs[i - 1], xs[i]] = [xs[i], xs[i - 1]]; setFavoriteTypes(xs); }}>↑</button>
                  <button className="icon" onClick={() => setFavoriteTypes(db.favoriteTypes.filter((_, j) => j !== i))} title="Remove from the list">×</button>
                </li>
              );
            })}
          </ul>
          <AddRow placeholder="e.g. Ice cream flavor" onAdd={(v) => !db.favoriteTypes.some((x) => x.toLowerCase() === v.toLowerCase()) && setFavoriteTypes([...db.favoriteTypes, v])} />
        </Section>

      </div>

      <RelationshipTypesSection />
        </>
      )}
    </div>
  );
}
