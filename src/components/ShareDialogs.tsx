import { useEffect, useMemo, useState } from 'react';
import { getDB, undo, update, useDB } from '../store';
import {
  buildShare, isShareFile, defaultActions, importShare, SHARE_FIELDS, type ImportAction, type ShareField, type ShareFile,
} from '../share';
import { displayName, download, lanesFor, sortKey, todayISO } from '../util';
import { Avatar, Modal, showToast } from './ui';
import { isVCard, parseVCards, vcardShareFile } from '../vcard';

// Open the dialogs from anywhere (sidebar menu, Search, Settings); App renders them.
type ShareRequest = { kind: 'export'; ids: string[] } | { kind: 'import'; file: ShareFile; name: string };
const listeners = new Set<(r: ShareRequest) => void>();
export const onShareRequest = (l: (r: ShareRequest) => void) => { listeners.add(l); return () => { listeners.delete(l); }; };
export const openShareExport = (ids: string[] = []) => listeners.forEach((l) => l({ kind: 'export', ids }));

/** Let the user pick a .people-share.json (or a .vcf contacts file), then show the import dialog. */
export function openShareImport(vcard = false) {
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = vcard ? '.vcf,.vcard,text/vcard,text/x-vcard' : '.json,application/json,.vcf,.vcard,text/vcard';
  input.onchange = async () => {
    const f = input.files?.[0];
    if (!f) return;
    try {
      const text = await f.text();
      if (isVCard(text)) {
        const { people, skippedPhotoLinks } = await parseVCards(text);
        if (!people.length) { showToast({ text: `No contacts found in ${f.name}.` }); return; }
        if (skippedPhotoLinks) showToast({ text: `${skippedPhotoLinks} photo${skippedPhotoLinks === 1 ? ' is a web link' : 's are web links'} in this file and can’t be imported — paste or drag those photos onto the contact instead.`, ms: 9000 });
        listeners.forEach((l) => l({ kind: 'import', file: vcardShareFile(people), name: f.name }));
        return;
      }
      const data = JSON.parse(text);
      if (!isShareFile(data)) {
        showToast({ text: `${f.name} isn’t a shared-people file. A full backup is imported in Settings → Your data.` });
        return;
      }
      listeners.forEach((l) => l({ kind: 'import', file: data, name: f.name }));
    } catch (e) {
      showToast({ text: `Could not read ${f.name}: ${(e as Error).message}` });
    }
  };
  input.click();
}

/** Renders whichever share dialog was asked for. */
export function ShareDialogHost() {
  const [req, setReq] = useState<ShareRequest | null>(null);
  useEffect(() => onShareRequest(setReq), []);
  if (!req) return null;
  return req.kind === 'export'
    ? <ShareExportDialog initialIds={req.ids} onClose={() => setReq(null)} />
    : <ShareImportDialog file={req.file} fileName={req.name} onClose={() => setReq(null)} />;
}

/** Pick people, and exactly what about them, to send to another People App user. */
export function ShareExportDialog({ initialIds = [], onClose }: { initialIds?: string[]; onClose: () => void }) {
  const db = useDB();
  const [ids, setIds] = useState<string[]>(initialIds);
  const [filter, setFilter] = useState('');
  const [fields, setFields] = useState(() => Object.fromEntries(SHARE_FIELDS.map((f) => [f.key, f.on])) as Record<ShareField, boolean>);
  const [laneIds, setLaneIds] = useState<string[]>([]);
  const [tagIds, setTagIds] = useState<string[]>([]);
  const [rels, setRels] = useState(true);

  const sorted = useMemo(() => [...db.people].sort((a, b) => sortKey(a).localeCompare(sortKey(b))), [db.people]);
  const shown = sorted.filter((p) => `${p.firstName} ${p.lastName} ${p.nickname}`.toLowerCase().includes(filter.toLowerCase().trim()));
  const chosen = new Set(ids);
  const toggle = (list: string[], set: (v: string[]) => void, id: string) => set(list.includes(id) ? list.filter((x) => x !== id) : [...list, id]);

  // Only offer lanes and tags the chosen people actually have entries in.
  const items = db.timeline.filter((t) => chosen.has(t.personId));
  const lanes = db.lanes.filter((l) => l.kind !== 'tags' && l.kind !== 'people' && items.some((t) => t.laneId === l.id && !t.tagId)
    && ids.some((id) => lanesFor(db, id).some((x) => x.id === l.id)));
  const tags = db.tags.filter((t) => items.some((i) => i.tagId === t.id)).sort((a, b) => a.name.localeCompare(b.name));
  const share = useMemo(() => buildShare(db, { personIds: ids, fields, laneIds, tagIds, relationships: rels }), [db, ids, fields, laneIds, tagIds, rels]);
  const linksAmong = db.relationships.filter((r) => chosen.has(r.fromId) && chosen.has(r.toId) && r.fromId < r.toId).length;

  const save = () => {
    const first = db.people.find((p) => p.id === ids[0]);
    const name = ids.length === 1 && first ? displayName(first).replace(/[^\w -]+/g, '').trim().replace(/\s+/g, '-') : `${ids.length}-people`;
    download(`${name}-${todayISO()}.people-share.json`, JSON.stringify(share, null, 1));
    onClose();
  };

  return (
    <Modal title="Share people" wide onClose={onClose} footer={
      <>
        <span className="muted small">
          {share.people.length} {share.people.length === 1 ? 'person' : 'people'} · {share.timeline.length} timeline entr{share.timeline.length === 1 ? 'y' : 'ies'}
          {share.relationships.length > 0 && (() => { const n = new Set(share.relationships.map((r) => r.pairId)).size; return ` · ${n} link${n === 1 ? '' : 's'}`; })()}
        </span>
        <span className="spacer" />
        <button onClick={onClose}>Cancel</button>
        <button className="primary" disabled={!ids.length} onClick={save}>Save share file</button>
      </>
    }>
      <p className="muted small">
        Makes a small file with only what you tick, to send to someone who also uses People App (by email, a message, a shared folder…).
        They can import it into their own app. Your flags and “Last contacted” dates are never included.
      </p>
      <div className="share-grid">
        <div>
          <h4>People ({ids.length})</h4>
          <input type="search" placeholder="Filter people" value={filter} onChange={(e) => setFilter(e.target.value)} />
          <div className="row small">
            <button className="link" onClick={() => setIds([...new Set([...ids, ...shown.map((p) => p.id)])])}>Select {filter ? 'shown' : 'all'}</button>
            <button className="link" onClick={() => setIds([])}>None</button>
          </div>
          <ul className="share-people">
            {shown.map((p) => (
              <li key={p.id}>
                <label className="check">
                  <input type="checkbox" checked={chosen.has(p.id)} onChange={() => toggle(ids, setIds, p.id)} />
                  <Avatar person={p} size={22} /> {displayName(p)}{p.id === db.selfId && <span className="muted small"> (you)</span>}
                </label>
              </li>
            ))}
          </ul>
        </div>
        <div>
          <h4>Include</h4>
          {SHARE_FIELDS.map((f) => (
            <label key={f.key} className="check block">
              <input type="checkbox" checked={fields[f.key]} onChange={(e) => setFields({ ...fields, [f.key]: e.target.checked })} />
              {f.label}{f.hint && <span className="muted small"> — {f.hint}</span>}
            </label>
          ))}
          <label className="check block">
            <input type="checkbox" checked={rels} onChange={(e) => setRels(e.target.checked)} />
            Links between the people you picked{ids.length > 1 && <span className="muted small"> ({linksAmong})</span>}
          </label>

          <h4>Timeline lanes</h4>
          {lanes.length === 0 && <p className="muted small">{ids.length ? 'No timeline entries in these lanes.' : 'Pick people first.'}</p>}
          {lanes.map((l) => (
            <label key={l.id} className="check block">
              <input type="checkbox" checked={laneIds.includes(l.id)} onChange={() => toggle(laneIds, setLaneIds, l.id)} />
              {l.name} <span className="muted small">({items.filter((t) => t.laneId === l.id && t.eventType !== 'Last contacted').length})</span>
            </label>
          ))}

          <h4>Tags {tags.length > 0 && (
            <span className="small">
              <button className="link" onClick={() => setTagIds(tags.map((t) => t.id))}>all</button> · <button className="link" onClick={() => setTagIds([])}>none</button>
            </span>
          )}</h4>
          {tags.length === 0 && <p className="muted small">{ids.length ? 'These people have no tags.' : 'Pick people first.'}</p>}
          <div className="share-tags">
            {tags.map((t) => (
              <label key={t.id} className="check">
                <input type="checkbox" checked={tagIds.includes(t.id)} onChange={() => toggle(tagIds, setTagIds, t.id)} />
                <span className="chip" style={{ background: t.color }}>{t.name}</span>
              </label>
            ))}
          </div>
        </div>
      </div>
    </Modal>
  );
}

/** Bring people from someone's share file in: add each as new, merge into an existing entry, or skip. */
export function ShareImportDialog({ file, fileName, onClose }: { file: ShareFile; fileName: string; onClose: () => void }) {
  const db = useDB();
  const [actions, setActions] = useState<Record<string, ImportAction>>(() => defaultActions(db, file));
  const vcard = file.source === 'vcard';
  const [replacePhotos, setReplacePhotos] = useState(false);
  const [onlyMatches, setOnlyMatches] = useState(false);
  const matchIds = useMemo(() => new Set(Object.entries(defaultActions(db, file)).filter(([, a]) => a.kind === 'merge').map(([id]) => id)), [db, file]);
  const setAllNew = (kind: 'new' | 'skip') => setActions(Object.fromEntries(Object.entries(actions).map(([id, a]) => [id, a.kind === 'merge' ? a : { kind }])));
  const sorted = useMemo(() => [...db.people].sort((a, b) => sortKey(a).localeCompare(sortKey(b))), [db.people]);
  const counts = (id: string) => ({
    items: file.timeline.filter((t) => t.personId === id).length,
  });
  const run = () => {
    let res = { added: 0, merged: 0 };
    update((cur) => { const r = importShare(cur, file, actions, { replacePhotos }); res = r; return r.db; });
    onClose();
    showToast({
      text: `Imported from ${fileName}: ${res.added} added${res.merged ? `, ${res.merged} merged` : ''}.`,
      action: { label: 'Undo import', run: () => undo() },
      ms: 10000,
    });
  };
  const n = Object.values(actions).filter((a) => a.kind !== 'skip').length;
  return (
    <Modal title={vcard ? `Import contacts (${file.people.length})` : 'Import shared people'} wide onClose={onClose} footer={
      <>
        <span className="spacer" />
        <button onClick={onClose}>Cancel</button>
        <button className="primary" disabled={!n} onClick={run}>Import {n}</button>
      </>
    }>
      {vcard ? (
        <>
          <p className="muted small">
            From <strong>{fileName}</strong>. Contacts with the same name as someone here are merged into them: missing phones, emails,
            addresses, birthday and photo are filled in; nothing you have is overwritten. Everyone else can be added as new entries or skipped.
          </p>
          <div className="row wrap">
            <button className="small" onClick={() => setAllNew('new')}>Add all the others as new</button>
            <button className="small" onClick={() => setAllNew('skip')}>Only update people I already have</button>
            <label className="check small"><input type="checkbox" checked={replacePhotos} onChange={(e) => setReplacePhotos(e.target.checked)} /> Use the contact’s photo even if the entry already has one</label>
            <label className="check small"><input type="checkbox" checked={onlyMatches} onChange={(e) => setOnlyMatches(e.target.checked)} /> Show matches only ({matchIds.size})</label>
          </div>
        </>
      ) : (
        <p className="muted small">
          From <strong>{fileName}</strong>{file.exportedAt && `, shared ${new Date(file.exportedAt).toLocaleDateString()}`}.
          Nothing you already have is overwritten: merging only fills in what’s missing and adds their timeline entries, tags and links.
          New entries start as “Have not met”.
        </p>
      )}
      <ul className="share-import">
        {file.people.filter((p) => !onlyMatches || matchIds.has(p.id)).map((p) => {
          const a = actions[p.id] || { kind: 'new' };
          const value = a.kind === 'merge' ? `merge:${a.targetId}` : a.kind;
          const c = counts(p.id);
          return (
            <li key={p.id}>
              <Avatar person={p} size={30} />
              <span className="share-import-name">
                <strong>{displayName(p)}</strong>
                <span className="muted small">{[p.kind === 'pet' && (p.species || 'Pet'), c.items && `${c.items} timeline entr${c.items === 1 ? 'y' : 'ies'}`,
                  vcard && p.photo && 'photo', vcard && p.phones[0]?.value, vcard && p.emails[0]?.value].filter(Boolean).join(' · ') || ' '}</span>
              </span>
              <select value={value} onChange={(e) => {
                const v = e.target.value;
                setActions({ ...actions, [p.id]: v.startsWith('merge:') ? { kind: 'merge', targetId: v.slice(6) } : { kind: v as 'new' | 'skip' } });
              }}>
                <option value="new">Add as a new entry</option>
                {a.kind === 'merge' && <option value={`merge:${a.targetId}`}>Merge into {displayName(getDB().people.find((x) => x.id === a.targetId)!)} (same name)</option>}
                <optgroup label="Merge into…">
                  {sorted.filter((x) => !(a.kind === 'merge' && x.id === a.targetId)).map((x) => <option key={x.id} value={`merge:${x.id}`}>{displayName(x)}</option>)}
                </optgroup>
                <option value="skip">Skip</option>
              </select>
            </li>
          );
        })}
      </ul>
    </Modal>
  );
}
