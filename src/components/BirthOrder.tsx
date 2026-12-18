import { useState } from 'react';
import { setBirthOrder } from '../actions';
import { useDB } from '../store';
import { displayName, fmtDate, isOlder, siblingGroup, sortByBirth } from '../util';
import { Avatar, Modal } from './ui';

/** Put brothers and sisters in order, oldest first — for when birthdays aren't known. */
export function BirthOrderDialog({ personId, onClose }: { personId: string; onClose: () => void }) {
  const db = useDB();
  const group = siblingGroup(db, personId);
  const [order, setOrder] = useState(() => sortByBirth(group).map((p) => p.id));
  const people = order.map((id) => group.find((p) => p.id === id)!).filter(Boolean);
  const move = (i: number, d: -1 | 1) => {
    const next = [...order];
    [next[i], next[i + d]] = [next[i + d], next[i]];
    setOrder(next);
  };
  // Birthdays that disagree with the chosen order (a typo, or the order is wrong).
  const clash = people.flatMap((a, i) => people.slice(i + 1).filter((b) => {
    const strip = (p: typeof a) => ({ ...p, birthOrder: undefined });
    return isOlder(strip(a), strip(b)) === false;
  }).map((b) => `${a.firstName || displayName(a)} / ${b.firstName || displayName(b)}`));
  const hasOrder = group.some((p) => p.birthOrder);

  return (
    <Modal title="Birth order" onClose={onClose} footer={
      <>
        {hasOrder && <button onClick={() => { setBirthOrder(group.map((p) => p.id), true); onClose(); }}>Forget the order</button>}
        <span className="spacer" />
        <button onClick={onClose}>Cancel</button>
        <button className="primary" onClick={() => { setBirthOrder(order); onClose(); }}>Save</button>
      </>
    }>
      <p className="muted small">Oldest at the top. Use the arrows — no birthdays needed.</p>
      <ol className="birth-order">
        {people.map((p, i) => (
          <li key={p.id}>
            <span className="bo-num">{i + 1}</span>
            <Avatar person={p} size={28} />
            <span className="bo-name">
              {p.id === db.selfId ? 'You' : displayName(p)}
              {p.birthday && !p.birthday.startsWith('--') && <span className="muted small block">born {fmtDate(p.birthday)}</span>}
            </span>
            <button className="icon" aria-label={`Move ${p.firstName} up (older)`} disabled={i === 0} onClick={() => move(i, -1)}>↑</button>
            <button className="icon" aria-label={`Move ${p.firstName} down (younger)`} disabled={i === people.length - 1} onClick={() => move(i, 1)}>↓</button>
          </li>
        ))}
      </ol>
      {clash.length > 0 && <p className="small warn-text">Their birthdays say otherwise for {clash.join(', ')} — the order you set here wins.</p>}
      <p className="muted small">Brothers and sisters are found from shared parents and from Brother / Sister / Sibling links.</p>
    </Modal>
  );
}
