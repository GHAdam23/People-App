import { useState } from 'react';
import { emptyTrash, restoreFromTrash, setTrashDays } from '../actions';
import { undo, useDB } from '../store';
import { displayName } from '../util';
import { Avatar, Modal, showToast } from './ui';

/** "Moved Kim to the trash" with Undo. */
export function trashToast(name: string) {
  showToast({ text: `Moved ${name} to the trash.`, action: { label: 'Undo', run: () => undo() }, ms: 8000 });
}

export const TRASH_DAYS = [7, 30, 90, 365];

const daysLeft = (deletedAt: string, keep: number) =>
  Math.max(0, Math.ceil(keep - (Date.now() - new Date(deletedAt).getTime()) / 86400000));

/** Deleted people, kept for a while: restore them or delete them for good. */
export function TrashDialog({ onClose }: { onClose: () => void }) {
  const db = useDB();
  const keep = db.trashDays || 30;
  const list = [...(db.trash || [])].sort((a, b) => b.deletedAt.localeCompare(a.deletedAt));
  const [confirmEmpty, setConfirmEmpty] = useState(false);
  return (
    <Modal title="Trash" onClose={onClose} footer={
      <>
        {list.length > 0 && (confirmEmpty
          ? <><span className="small">Delete all {list.length} for good?</span><button className="danger" onClick={() => { emptyTrash(); setConfirmEmpty(false); }}>Empty trash</button><button onClick={() => setConfirmEmpty(false)}>Keep</button></>
          : <button className="link danger-text small" onClick={() => setConfirmEmpty(true)}>Empty trash…</button>)}
        <span className="spacer" />
        <button className="primary" onClick={onClose}>Done</button>
      </>
    }>
      <p className="muted small">
        Deleted people stay here, with their timeline and links, for{' '}
        <select value={keep} onChange={(e) => setTrashDays(Number(e.target.value))} aria-label="Days to keep">
          {TRASH_DAYS.map((d) => <option key={d} value={d}>{d} days</option>)}
        </select>{' '}
        and are then removed for good.
      </p>
      {list.length === 0 ? <p className="muted">The trash is empty.</p> : (
        <ul className="trash-list">
          {list.map((e) => (
            <li key={e.id}>
              <Avatar person={e.person} size={30} />
              <span className="trash-name">
                <strong>{displayName(e.person)}</strong>
                <span className="muted small">deleted {new Date(e.deletedAt).toLocaleDateString()} · {daysLeft(e.deletedAt, keep)} days left
                  {e.timeline.length ? ` · ${e.timeline.length} timeline entr${e.timeline.length === 1 ? 'y' : 'ies'}` : ''}</span>
              </span>
              <button onClick={() => {
                const id = restoreFromTrash(e.id);
                showToast({ text: `${displayName(e.person)} is back.`, action: { label: 'Open', run: () => { location.hash = `#/person/${id}`; onClose(); } }, ms: 6000 });
              }}>Restore</button>
              <button className="icon" title="Delete for good" onClick={() => confirm(`Delete ${displayName(e.person)} for good? This can't be undone from the trash.`) && emptyTrash([e.id])}>×</button>
            </li>
          ))}
        </ul>
      )}
    </Modal>
  );
}
