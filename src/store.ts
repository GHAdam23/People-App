import { useSyncExternalStore } from 'react';
import { emptyDatabase, normalize } from './defaults';
import { mergeDatabases } from './merge';
import { idbDel, idbGet, idbSet } from './storage';
import type { Database } from './types';
import { nowStamp } from './util';
import { setPlaceTypeKinds } from './places';

// ---------------------------------------------------------------------------
// In-memory state with immutable updates, undo, and two persistence targets:
//  1. IndexedDB in this browser (always)
//  2. Optionally a linked file on disk (File System Access API). Put that file
//     in a OneDrive / Dropbox / iCloud Drive / Syncthing folder and every
//     device that links the same file stays in sync — no server of ours.
// ---------------------------------------------------------------------------

let state: Database = emptyDatabase();
let loaded = false;
const listeners = new Set<() => void>();
const emit = () => { setPlaceTypeKinds(state.placeTypeKinds); listeners.forEach((l) => l()); };

const undoStack: Database[] = [];
const redoStack: Database[] = [];
let lastUndoKey = '';
let lastUndoTime = 0;

export function getDB() {
  return state;
}

export function useDB(): Database {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => state,
  );
}

/**
 * Apply an immutable update. `undoKey` groups rapid edits (typing in one
 * field) into a single undo step.
 */
export function update(recipe: (db: Database) => Database, undoKey = '') {
  const next = recipe(state);
  if (next === state) return;
  const t = Date.now();
  if (!(undoKey && undoKey === lastUndoKey && t - lastUndoTime < 1500)) {
    undoStack.push(state);
    if (undoStack.length > 100) undoStack.shift();
  }
  lastUndoKey = undoKey;
  lastUndoTime = t;
  redoStack.length = 0;
  state = { ...next, savedAt: nowStamp() };
  emit();
  scheduleSave();
}

export function undo() {
  const prev = undoStack.pop();
  if (!prev) return;
  redoStack.push(state);
  state = { ...prev, savedAt: nowStamp() };
  lastUndoKey = '';
  emit();
  scheduleSave();
}

export function redo() {
  const next = redoStack.pop();
  if (!next) return;
  undoStack.push(state);
  state = { ...next, savedAt: nowStamp() };
  lastUndoKey = '';
  emit();
  scheduleSave();
}

/** Be told about every change (used by Google Drive sync). */
export function subscribe(l: () => void) {
  listeners.add(l);
  return () => listeners.delete(l);
}

/**
 * Bring in a copy from elsewhere (Google Drive). Merges it into what's here, or — when this
 * device has nothing but your own entry yet (a new phone) — takes the other copy as is.
 * Not undoable (it isn't the user's edit). Returns the result.
 */
export function applyRemote(remote: Database): Database {
  const others = state.people.filter((p) => p.id !== state.selfId).length;
  state = others === 0 && remote.people.length > 0 ? remote : mergeDatabases(state, remote);
  emit();
  idbSet('db', state).catch(() => {});
  return state;
}

/** Mark the current data as just saved (after a merge that has to be written back). */
export function touchSavedAt() {
  state = { ...state, savedAt: nowStamp() };
  idbSet('db', state).catch(() => {});
  return state;
}

export const canUndo = () => undoStack.length > 0;
export const canRedo = () => redoStack.length > 0;

/** Replace everything (import). Undoable. */
export function replaceAll(db: Database) {
  update(() => normalize(db));
}

// ---------------------------------------------------------------------------
// Sync status (shown in the header)
// ---------------------------------------------------------------------------

export type FileStatus = 'none' | 'linked' | 'needs-permission' | 'error' | 'unsupported';
export interface SyncInfo {
  fileStatus: FileStatus;
  fileName: string;
  lastFileWrite: string;
  lastLocalSave: string;
  error: string;
  persisted: boolean;
  /** a change is waiting to be written (to this browser or to the linked file) */
  pending: boolean;
}

let sync: SyncInfo = {
  fileStatus: 'showSaveFilePicker' in window ? 'none' : 'unsupported',
  fileName: '',
  lastFileWrite: '',
  lastLocalSave: '',
  error: '',
  persisted: false,
  pending: false,
};
const syncListeners = new Set<() => void>();
function setSync(patch: Partial<SyncInfo>) {
  sync = { ...sync, ...patch };
  syncListeners.forEach((l) => l());
}
export function useSync(): SyncInfo {
  return useSyncExternalStore(
    (l) => {
      syncListeners.add(l);
      return () => syncListeners.delete(l);
    },
    () => sync,
  );
}

// ---------------------------------------------------------------------------
// Persistence
// ---------------------------------------------------------------------------

let fileHandle: any = null; // FileSystemFileHandle
let fileSavedAt = ''; // savedAt of the copy last read from / written to the file
let localTimer: number | undefined;
let fileTimer: number | undefined;

function scheduleSave() {
  if (!loaded) return;
  clearTimeout(localTimer);
  localPending = true;
  if (!sync.pending) setSync({ pending: true });
  localTimer = window.setTimeout(saveLocal, 250);
  if (fileHandle && sync.fileStatus === 'linked') {
    clearTimeout(fileTimer);
    filePending = true;
    fileTimer = window.setTimeout(writeFile, 1200);
  }
}

let localPending = false;
let filePending = false;
const settle = () => { if (sync.pending && !localPending && !filePending) setSync({ pending: false }); };

// ---------------------------------------------------------------------------
// Several tabs (v3.19): each keeps its own copy, so before writing, take in what another tab
// saved since; after writing, tell the other tabs, which take it in right away.
// ---------------------------------------------------------------------------

/** savedAt of the copy this tab last read from or wrote to this browser's storage */
let diskSavedAt = '';
let tabs: BroadcastChannel | null = null; // opened in init(), in the browser

/** Merge in anything another tab saved since we last looked. True when something came in. */
async function mergeFromDisk(): Promise<boolean> {
  const disk = await idbGet<Database>('db').catch(() => undefined);
  if (!disk?.savedAt || disk.savedAt === diskSavedAt || disk.savedAt === state.savedAt) {
    if (disk?.savedAt) diskSavedAt = disk.savedAt;
    return false;
  }
  diskSavedAt = disk.savedAt;
  state = mergeDatabases(state, normalize(disk));
  // Undoing past this point would quietly drop the other tab's changes: start undo afresh.
  undoStack.length = 0; redoStack.length = 0; lastUndoKey = '';
  emit();
  return true;
}

async function saveLocal() {
  try {
    // Another tab may have saved since: keep its changes as well as ours.
    if (await mergeFromDisk()) state = { ...state, savedAt: nowStamp() };
    await idbSet('db', state);
    diskSavedAt = state.savedAt;
    tabs?.postMessage({ savedAt: state.savedAt });
    localPending = false;
    setSync({ lastLocalSave: nowStamp() });
  } catch (e) {
    setSync({ error: `Could not save in this browser: ${(e as Error).message}` });
  }
  settle();
}

/** Write anything still waiting right away (closing the tab, switching away). */
export function flushSaves() {
  if (localPending) { clearTimeout(localTimer); void saveLocal(); }
  if (filePending && fileHandle) { clearTimeout(fileTimer); void writeFile(); }
}
/** True while a change hasn't reached this browser's storage or the linked file yet. */
export const hasUnsavedChanges = () => localPending || filePending;

async function readFile(): Promise<Database | null> {
  const f: File = await fileHandle.getFile();
  const text = await f.text();
  if (!text.trim()) return null;
  return normalize(JSON.parse(text));
}

async function writeFile() {
  if (!fileHandle) return;
  try {
    // Pick up edits another device saved to the file since we last looked.
    const remote = await readFile().catch(() => null);
    if (remote && remote.savedAt !== fileSavedAt && remote.savedAt !== state.savedAt) {
      state = mergeDatabases(state, remote);
      emit();
      await idbSet('db', state);
    }
    const w = await fileHandle.createWritable();
    await w.write(JSON.stringify(state));
    await w.close();
    fileSavedAt = state.savedAt;
    filePending = false;
    setSync({ lastFileWrite: nowStamp(), error: '', fileStatus: 'linked' });
  } catch (e) {
    setSync({ fileStatus: 'error', error: `Could not write ${sync.fileName}: ${(e as Error).message}` });
  }
  settle();
}

/** Read the linked file and merge in anything newer from other devices. */
export async function pullFromFile() {
  if (!fileHandle || sync.fileStatus !== 'linked') return;
  try {
    const remote = await readFile();
    if (!remote || remote.savedAt === fileSavedAt) return;
    fileSavedAt = remote.savedAt;
    const merged = mergeDatabases(state, remote);
    state = merged;
    emit();
    await idbSet('db', state);
    if (merged.savedAt !== remote.savedAt || JSON.stringify(merged) !== JSON.stringify(remote)) {
      clearTimeout(fileTimer);
      fileTimer = window.setTimeout(writeFile, 1200);
    }
  } catch (e) {
    setSync({ error: `Could not read ${sync.fileName}: ${(e as Error).message}` });
  }
}

async function attachHandle(handle: any, mode: 'merge' | 'overwrite') {
  fileHandle = handle;
  await idbSet('fileHandle', handle);
  setSync({ fileStatus: 'linked', fileName: handle.name, error: '' });
  if (mode === 'merge') {
    const remote = await readFile().catch(() => null);
    if (remote) {
      state = mergeDatabases(state, remote);
      fileSavedAt = remote.savedAt;
      emit();
      await idbSet('db', state);
    }
  }
  await writeFile();
}

const FILE_TYPES = [{ description: 'People data', accept: { 'application/json': ['.people.json', '.json'] } }];

/** Create a new data file (e.g. inside a Dropbox / OneDrive folder). */
export async function linkNewFile() {
  const handle = await (window as any).showSaveFilePicker({
    suggestedName: 'my-people.people.json',
    types: FILE_TYPES,
  });
  await attachHandle(handle, 'overwrite');
}

/** Open an existing data file (e.g. one created on another device) and merge. */
export async function linkExistingFile() {
  const [handle] = await (window as any).showOpenFilePicker({ types: FILE_TYPES });
  const perm = await handle.requestPermission({ mode: 'readwrite' });
  if (perm !== 'granted') throw new Error('Permission to edit the file was not given.');
  await attachHandle(handle, 'merge');
}

/**
 * Browsers never reveal a file's full path to a web page. The closest thing: open the
 * system file picker inside the linked file's folder, where the path is shown. Cancel closes it.
 */
export async function showFileFolder() {
  if (!fileHandle) return;
  try {
    await (window as any).showOpenFilePicker({ startIn: fileHandle, types: FILE_TYPES });
  } catch { /* closed without choosing: that's the normal way out */ }
}

/** After a browser restart the file needs one click to re-grant access. */
export async function reconnectFile() {
  if (!fileHandle) return;
  const perm = await fileHandle.requestPermission({ mode: 'readwrite' });
  if (perm === 'granted') await attachHandle(fileHandle, 'merge');
}

export async function unlinkFile() {
  fileHandle = null;
  filePending = false;
  await idbDel('fileHandle');
  setSync({ fileStatus: 'none', fileName: '', lastFileWrite: '' });
}

export async function init() {
  try {
    const saved = await idbGet<Database>('db');
    if (saved) { state = normalize(saved); diskSavedAt = saved.savedAt; }
  } catch (e) {
    setSync({ error: `Browser storage unavailable: ${(e as Error).message}` });
  }
  loaded = true;
  emit();

  try {
    if (navigator.storage?.persist) setSync({ persisted: await navigator.storage.persist() });
  } catch {
    /* ignore */
  }

  try {
    const handle = await idbGet<any>('fileHandle');
    if (handle) {
      fileHandle = handle;
      const perm = await handle.queryPermission({ mode: 'readwrite' });
      if (perm === 'granted') await attachHandle(handle, 'merge');
      else setSync({ fileStatus: 'needs-permission', fileName: handle.name });
    }
  } catch (e) {
    setSync({ fileStatus: 'error', error: (e as Error).message });
  }

  // Check for edits from other devices whenever the app comes back into view.
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') { void mergeFromDisk(); pullFromFile(); }
  });
  // Another tab saved: show its changes here now (new circles, tags, people…).
  tabs = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel('people-app-db') : null;
  if (tabs) tabs.onmessage = (e: MessageEvent<{ savedAt?: string }>) => {
    if (e.data?.savedAt && e.data.savedAt !== state.savedAt) void mergeFromDisk();
  };
  window.addEventListener('beforeunload', () => {
    // Only a change that hasn't been written yet: a stale copy mustn't overwrite another tab's save.
    if (localPending) idbSet('db', state);
  });
}
