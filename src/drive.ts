import { useSyncExternalStore } from 'react';
import { normalize } from './defaults';
import { applyRemote, getDB, subscribe, touchSavedAt } from './store';
import type { Database } from './types';
import { nowStamp } from './util';

// ---------------------------------------------------------------------------
// Google Drive sync. The data is one JSON file ("People App data.json") in the
// user's own Google Drive. The app talks to Drive straight from the browser —
// no server of ours — and can only see files it created itself (drive.file).
//
// Sign-in uses Google's redirect flow rather than a pop-up, so it also works in
// an app installed on an iPhone home screen. Google's access tokens last an
// hour; when one runs out, the app quietly fetches a new one the next time it's
// opened (a quick trip to Google and back), or asks for a tap.
// ---------------------------------------------------------------------------

const CLIENT_ID: string = import.meta.env.VITE_GOOGLE_CLIENT_ID || '';
const SCOPE = 'https://www.googleapis.com/auth/drive.file';
const FILE_NAME = 'People App data.json';
const API = 'https://www.googleapis.com/drive/v3';
const UPLOAD = 'https://www.googleapis.com/upload/drive/v3';

/** Drive sync is offered only when the app was built with a Google client ID. */
export const driveAvailable = !!CLIENT_ID;

export type DriveStatus = 'off' | 'syncing' | 'synced' | 'signin' | 'offline' | 'error';
export interface DriveInfo {
  status: DriveStatus;
  lastSync: string;
  error: string;
  fileId: string;
}

// ---- small persisted settings ---------------------------------------------

interface Saved { enabled: boolean; fileId: string; version: string }
interface Token { token: string; exp: number }

const read = <T,>(k: string, store: Storage = localStorage): T | null => {
  try { return JSON.parse(store.getItem(k) || 'null'); } catch { return null; }
};
const write = (k: string, v: unknown, store: Storage = localStorage) => {
  try { if (v === null) store.removeItem(k); else store.setItem(k, JSON.stringify(v)); } catch { /* storage unavailable */ }
};

let saved: Saved = read<Saved>('people.drive') || { enabled: false, fileId: '', version: '' };
const save = (patch: Partial<Saved>) => { saved = { ...saved, ...patch }; write('people.drive', saved); };
let token: Token | null = read<Token>('people.driveToken');
const tokenValid = () => !!token && token.exp - Date.now() > 60_000;

let info: DriveInfo = { status: saved.enabled ? 'syncing' : 'off', lastSync: read<string>('people.driveLastSync') || '', error: '', fileId: saved.fileId };
const listeners = new Set<() => void>();
function setInfo(patch: Partial<DriveInfo>) {
  info = { ...info, ...patch };
  if (patch.lastSync) write('people.driveLastSync', patch.lastSync);
  listeners.forEach((l) => l());
}
export function useDrive(): DriveInfo {
  return useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l); }, () => info);
}
export const driveEnabled = () => saved.enabled;

// ---- sign-in (redirect) ----------------------------------------------------

const redirectUri = () => location.origin + location.pathname.replace(/index\.html$/, '');

/** Go to Google to sign in. `silent` = don't show anything if Google needs the user (comes back with an error). */
export function signIn(silent = false) {
  if (!CLIENT_ID) return;
  const state = Math.random().toString(36).slice(2) + Date.now().toString(36);
  write('people.driveAuth', { state, hash: location.hash, silent }, sessionStorage);
  const q = new URLSearchParams({
    client_id: CLIENT_ID,
    redirect_uri: redirectUri(),
    response_type: 'token',
    scope: SCOPE,
    include_granted_scopes: 'true',
    state,
  });
  if (silent) q.set('prompt', 'none');
  location.assign(`https://accounts.google.com/o/oauth2/v2/auth?${q}`);
}

/**
 * Coming back from Google: the token is in the address (#access_token=…). Store it and put
 * the address back the way it was. Runs before the app renders.
 */
function takeRedirectResult(): 'token' | 'error' | null {
  const h = location.hash;
  if (!/^#(access_token|error)=/.test(h) && !/[#&](access_token|error)=/.test(h)) return null;
  const p = new URLSearchParams(h.slice(1));
  const pending = read<{ state: string; hash: string; silent: boolean }>('people.driveAuth', sessionStorage);
  write('people.driveAuth', null, sessionStorage);
  history.replaceState(null, '', location.pathname + location.search + (pending?.hash || '#/'));
  if (!pending || p.get('state') !== pending.state) return null; // not ours
  const t = p.get('access_token');
  if (t) {
    if (!(p.get('scope') || '').includes('drive.file')) {
      setInfo({ status: 'error', error: 'Google Drive access wasn’t allowed. Turn sync on again and tick the Drive box on Google’s screen.' });
      return 'error';
    }
    token = { token: t, exp: Date.now() + Number(p.get('expires_in') || 3600) * 1000 };
    write('people.driveToken', token);
    return 'token';
  }
  const err = p.get('error') || 'unknown';
  if (pending.silent) setInfo({ status: 'signin', error: '' });
  else if (err === 'access_denied') { save({ enabled: false }); setInfo({ status: 'off', error: 'Google sign-in was cancelled.' }); }
  else setInfo({ status: 'error', error: `Google sign-in failed (${err}).` });
  return 'error';
}

// ---- Drive API -------------------------------------------------------------

class NeedsSignIn extends Error {}

async function api(url: string, init: RequestInit = {}): Promise<Response> {
  if (!tokenValid()) throw new NeedsSignIn();
  const res = await fetch(url, { ...init, headers: { ...(init.headers || {}), Authorization: `Bearer ${token!.token}` } });
  if (res.status === 401) { token = null; write('people.driveToken', null); throw new NeedsSignIn(); }
  if (!res.ok) {
    let msg = `${res.status}`;
    try { msg = (await res.json()).error?.message || msg; } catch { /* not json */ }
    throw new Error(`Google Drive: ${msg}`);
  }
  return res;
}

interface Meta { id: string; version: string; modifiedTime: string }

async function findFile(): Promise<Meta | null> {
  const q = encodeURIComponent("appProperties has { key='peopleApp' and value='data' } and trashed=false");
  const r = await api(`${API}/files?q=${q}&spaces=drive&orderBy=modifiedTime desc&fields=files(id,version,modifiedTime)`);
  return (await r.json()).files?.[0] || null;
}

async function getMeta(id: string): Promise<Meta | null> {
  try {
    const r = await api(`${API}/files/${id}?fields=id,version,modifiedTime,trashed`);
    const m = await r.json();
    return m.trashed ? null : m;
  } catch (e) {
    if (e instanceof Error && /404|not found/i.test(e.message)) return null;
    throw e;
  }
}

async function download(id: string): Promise<Database> {
  const r = await api(`${API}/files/${id}?alt=media`);
  return normalize(await r.json());
}

/** Upload (resumable, so large files with photos and attachments are fine). Creates the file when id is ''. */
async function upload(id: string, db: Database): Promise<Meta> {
  const body = JSON.stringify(db);
  const meta = id ? {} : { name: FILE_NAME, mimeType: 'application/json', appProperties: { peopleApp: 'data' } };
  const start = await api(`${UPLOAD}/files${id ? `/${id}` : ''}?uploadType=resumable&fields=id,version,modifiedTime`, {
    method: id ? 'PATCH' : 'POST',
    headers: { 'Content-Type': 'application/json; charset=UTF-8', 'X-Upload-Content-Type': 'application/json' },
    body: JSON.stringify(meta),
  });
  const location = start.headers.get('Location');
  if (!location) throw new Error('Google Drive: no upload address');
  const r = await api(location, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body });
  return r.json();
}

// ---- syncing ---------------------------------------------------------------

let running: Promise<void> | null = null;
let again = false;
let pushedSavedAt = read<string>('people.drivePushed') || ''; // savedAt of the copy Drive has
let applying = false;

/** Pull changes from Drive and push ours. Safe to call often; runs one at a time. */
export function syncNow(): Promise<void> {
  if (!saved.enabled) return Promise.resolve();
  if (running) { again = true; return running; }
  running = doSync().finally(() => {
    running = null;
    if (again) { again = false; syncNow(); }
  });
  return running;
}

async function doSync() {
  if (!navigator.onLine) return setInfo({ status: 'offline' });
  setInfo({ status: 'syncing', error: '' });
  try {
    let meta = saved.fileId ? await getMeta(saved.fileId) : null;
    if (!meta) meta = await findFile(); // first time on this device, or the file was replaced
    if (meta && meta.version !== saved.version) {
      // Someone (another device) changed the file: merge it in.
      const remote = await download(meta.id);
      applying = true;
      const merged = applyRemote(remote);
      applying = false;
      save({ fileId: meta.id, version: meta.version });
      // Anything here that Drive didn't have yet goes back up.
      if (JSON.stringify({ ...merged, savedAt: '' }) !== JSON.stringify({ ...remote, savedAt: '' })) touchSavedAt();
      else pushedSavedAt = merged.savedAt;
    }
    const db = getDB();
    if (!meta || db.savedAt !== pushedSavedAt) {
      const m = await upload(meta?.id || '', db);
      save({ fileId: m.id, version: m.version });
      pushedSavedAt = db.savedAt;
    }
    write('people.drivePushed', pushedSavedAt);
    setInfo({ status: 'synced', lastSync: nowStamp(), fileId: saved.fileId });
  } catch (e) {
    applying = false;
    if (e instanceof NeedsSignIn) setInfo({ status: 'signin' });
    else if (!navigator.onLine || e instanceof TypeError) setInfo({ status: 'offline' }); // fetch failed
    else setInfo({ status: 'error', error: (e as Error).message });
  }
}

let pushTimer: number | undefined;
let hiddenAt = 0;

/** Turn sync on: sign in with Google, then the first sync merges this device with the Drive file. */
export function enableDrive() {
  save({ enabled: true, version: '' });
  if (tokenValid()) syncNow();
  else signIn(false);
}

/** Turn sync off on this device. The file stays in Drive. */
export function disableDrive() {
  const t = token?.token;
  save({ enabled: false, fileId: '', version: '' });
  token = null;
  write('people.driveToken', null);
  write('people.drivePushed', null);
  pushedSavedAt = '';
  setInfo({ status: 'off', error: '', fileId: '', lastSync: '' });
  if (t) fetch(`https://oauth2.googleapis.com/revoke?token=${encodeURIComponent(t)}`, { method: 'POST' }).catch(() => {});
}

/**
 * Called once at start-up, before the app renders. Returns false when the page is about to
 * leave for Google's sign-in (nothing should render).
 */
export function startDrive(): boolean {
  if (!CLIENT_ID) return true;
  const result = takeRedirectResult();
  if (!saved.enabled) return true;
  if (!tokenValid()) {
    // Token ran out since last time: get a new one without asking (once per few minutes at most).
    const lastTry = Number(sessionStorage.getItem('people.driveSilent') || 0);
    if (result !== 'error' && Date.now() - lastTry > 5 * 60_000) {
      sessionStorage.setItem('people.driveSilent', String(Date.now()));
      signIn(true);
      return false;
    }
    if (info.status !== 'error') setInfo({ status: 'signin' });
  }

  // Push our edits a few seconds after the last change.
  subscribe(() => {
    if (applying || !saved.enabled) return;
    clearTimeout(pushTimer);
    pushTimer = window.setTimeout(() => syncNow(), 3000);
  });
  // Pick up other devices' changes when coming back to the app, and now and then while it's open.
  document.addEventListener('visibilitychange', () => {
    if (!saved.enabled) return;
    if (document.visibilityState === 'hidden') {
      hiddenAt = Date.now();
      if (getDB().savedAt !== pushedSavedAt) syncNow(); // last chance before the phone suspends us
      return;
    }
    // Back after a while with an expired token: refresh it the same quiet way as at start-up.
    if (!tokenValid() && hiddenAt && Date.now() - hiddenAt > 5 * 60_000) {
      sessionStorage.setItem('people.driveSilent', String(Date.now()));
      signIn(true);
      return;
    }
    syncNow();
  });
  window.addEventListener('online', () => saved.enabled && syncNow());
  window.setInterval(() => {
    if (saved.enabled && document.visibilityState === 'visible' && info.status !== 'signin') syncNow();
  }, 90_000);
  if (tokenValid()) syncNow();
  return true;
}
