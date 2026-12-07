import { useState } from 'react';
import { update, useDB } from '../store';
import type { ISODate, DatePrecision, Person, PreviousName, PreviousNameKind } from '../types';
import { displayName, nowStamp, PREVIOUS_NAME_KINDS, sortedPreviousNames, uid } from '../util';
import { LooseDateInput, Modal } from './ui';

/**
 * Earlier names, any number of them: a birth / maiden name, an earlier married name, an
 * earlier legal name… each with when it stopped being used. A name can be kept private
 * (still found by search and duplicate checks, never shown).
 */
export function PreviousNamesEditor({ person, onChange, onChangeName }: { person: Person; onChange: (names: PreviousName[]) => void; onChangeName?: () => void }) {
  const names = person.previousNames || [];
  const set = (id: string, patch: Partial<PreviousName>) => onChange(names.map((n) => (n.id === id ? { ...n, ...patch } : n)));
  return (
    <div className="previous-names">
      <h4>Previous names</h4>
      {names.length === 0 && <p className="muted small">Maiden name, an earlier married name, a legal name change… add as many as needed, oldest first.</p>}
      {sortedPreviousNames(person).map((n) => (
        <div key={n.id} className="pn-row">
          <select value={n.kind} onChange={(e) => set(n.id, { kind: e.target.value as PreviousNameKind })} aria-label="Kind of name">
            {PREVIOUS_NAME_KINDS.map((k) => <option key={k.kind} value={k.kind}>{k.label}</option>)}
          </select>
          <input value={n.firstName} placeholder={person.firstName || 'First'} aria-label="First name then" title="Leave blank if the first name was the same"
            onChange={(e) => set(n.id, { firstName: e.target.value })} />
          <input className="pn-middle" value={n.middleName || ''} placeholder="Middle" aria-label="Middle name then" title="Only if the middle name was different"
            onChange={(e) => set(n.id, { middleName: e.target.value || undefined })} />
          <input value={n.lastName} placeholder="Last name" aria-label="Last name then" onChange={(e) => set(n.id, { lastName: e.target.value })} />
          <span className="muted small">until</span>
          <LooseDateInput value={n.until || ''} precision={n.untilPrecision} edge="end" placeholder="year or date" ariaLabel="Used until"
            onCommit={(v) => set(n.id, { until: v?.date, untilPrecision: v && v.precision !== 'day' ? v.precision : undefined })} />
          <label className="check small" title="Still used for search and duplicate checks, but never shown">
            <input type="checkbox" checked={!!n.private} onChange={(e) => set(n.id, { private: e.target.checked || undefined })} /> private
          </label>
          <button className="icon" title="Remove this name" onClick={() => onChange(names.filter((x) => x.id !== n.id))}>×</button>
        </div>
      ))}
      <button className="link" onClick={() => onChange([...names, { id: uid(), kind: names.some((n) => n.kind === 'birth') ? 'married' : 'birth', firstName: '', lastName: '' }])}>
        + Add a previous name
      </button>
      {onChangeName && (
        <button className="link change-name-btn" onClick={onChangeName} title="They now go by a new name: the current one is kept as a previous name">
          ✎ Update name…
        </button>
      )}
    </div>
  );
}

/** Record a name change: the current name goes into the history, the new one becomes current. */
export function changeLastName(personId: string, newLast: string, until: ISODate, untilPrecision: DatePrecision | undefined, kind: PreviousNameKind) {
  update((db) => ({
    ...db,
    people: db.people.map((p) => {
      if (p.id !== personId || !newLast.trim() || newLast.trim() === p.lastName) return p;
      const old: PreviousName = { id: uid(), kind, firstName: '', lastName: p.lastName, until, untilPrecision };
      return { ...p, lastName: newLast.trim(), previousNames: p.lastName ? [...(p.previousNames || []), old] : p.previousNames, updatedAt: nowStamp() };
    }),
  }));
}

/**
 * After a wedding (or a divorce): did either of them change their name? Offers the partner's
 * last name, a hyphenated one, or (after a divorce) the name they had before; or type one.
 */
export function NameChangeDialog({ ids, date, precision, event, onClose }: {
  ids: [string, string]; date: ISODate; precision?: DatePrecision; event: string; onClose: () => void;
}) {
  const db = useDB();
  const [a, b] = ids.map((id) => db.people.find((p) => p.id === id)) as [Person | undefined, Person | undefined];
  const [names, setNames] = useState<Record<string, string>>({});
  if (!a || !b) return null;
  const divorce = /divorce/i.test(event);
  const options = (p: Person, other: Person) => {
    const out: { label: string; value: string }[] = [];
    if (divorce) {
      const earlier = sortedPreviousNames(p).filter((n) => n.lastName && n.lastName !== p.lastName).reverse();
      earlier.forEach((n) => out.push({ label: `back to ${n.lastName}`, value: n.lastName }));
    } else if (other.lastName && other.lastName !== p.lastName) {
      out.push({ label: `takes ${other.lastName}`, value: other.lastName });
      if (p.lastName) out.push({ label: `${p.lastName}-${other.lastName}`, value: `${p.lastName}-${other.lastName}` });
    }
    return out.filter((o, i, xs) => xs.findIndex((x) => x.value === o.value) === i);
  };
  const apply = () => {
    for (const p of [a, b]) {
      const v = names[p.id]?.trim();
      if (v && v !== p.lastName) changeLastName(p.id, v, date, precision, divorce ? 'married' : p.previousNames?.length ? 'married' : 'birth');
    }
    onClose();
  };
  const changed = [a, b].some((p) => names[p.id]?.trim() && names[p.id].trim() !== p.lastName);
  return (
    <Modal title={divorce ? 'Did anyone change their name back?' : 'Did anyone change their name?'} onClose={onClose} footer={
      <>
        <span className="spacer" />
        <button onClick={onClose}>{changed ? 'Cancel' : 'No name change'}</button>
        <button className="primary" disabled={!changed} onClick={apply}>Save name change</button>
      </>
    }>
      <p className="muted small">The old last name is kept under “Previous names” (used until this {divorce ? 'divorce' : 'wedding'}), so searches and duplicate checks still find them by it.</p>
      {[a, b].map((p, i) => {
        const other = i ? a : b;
        const v = names[p.id] ?? '';
        return (
          <div key={p.id} className="name-change-row">
            <strong>{p.id === db.selfId ? 'You' : displayName(p)}</strong>
            <div className="row wrap">
              <button className={!v || v === p.lastName ? 'small on' : 'small'} onClick={() => setNames({ ...names, [p.id]: '' })}>keeps {p.lastName || 'their name'}</button>
              {options(p, other).map((o) => (
                <button key={o.value} className={v === o.value ? 'small on' : 'small'} onClick={() => setNames({ ...names, [p.id]: o.value })}>{o.label}</button>
              ))}
              <input className="small-input" value={v} placeholder="or type a new last name" onChange={(e) => setNames({ ...names, [p.id]: e.target.value })} />
            </div>
            {v.trim() && v.trim() !== p.lastName && <p className="small muted">→ {p.firstName} {v.trim()} <span>({p.firstName} {p.lastName} becomes a previous name)</span></p>}
          </div>
        );
      })}
    </Modal>
  );
}

type Reason = 'married' | 'divorced' | 'legal' | 'other';
const REASONS: { value: Reason; label: string }[] = [
  { value: 'married', label: 'Got married' },
  { value: 'divorced', label: 'Divorced / went back to an earlier name' },
  { value: 'legal', label: 'Legal name change' },
  { value: 'other', label: 'Goes by a different name now' },
];

/**
 * "Update name": type the name they go by now; the current one moves into Previous names
 * (with when it stopped being used), so search and duplicate checks still find them by it.
 * To fix a typo, edit the name fields directly instead.
 */
export function ChangeNameDialog({ person, onClose }: { person: Person; onClose: () => void }) {
  const [first, setFirst] = useState(person.firstName);
  const [middle, setMiddle] = useState(person.middleName);
  const [last, setLast] = useState(person.lastName);
  const [reason, setReason] = useState<Reason>('married');
  const [when, setWhen] = useState<{ date: ISODate; precision: DatePrecision } | null>(null);
  const [priv, setPriv] = useState(false);
  const earlier = sortedPreviousNames(person).filter((n) => n.lastName && n.lastName !== person.lastName).reverse();
  const changed = first.trim() !== person.firstName || last.trim() !== person.lastName || middle.trim() !== person.middleName;
  const middleReplaced = !!person.middleName && middle.trim() !== person.middleName;
  const oldFull = [person.firstName, middleReplaced ? person.middleName : '', person.lastName].filter(Boolean).join(' ');
  const oldKind: PreviousNameKind = reason === 'married' ? (person.previousNames?.some((n) => n.kind === 'birth') ? 'married' : 'birth')
    : reason === 'divorced' ? 'married' : reason;
  const save = () => {
    if (!changed || !first.trim()) return;
    update((db) => ({
      ...db,
      people: db.people.map((p) => {
        if (p.id !== person.id) return p;
        const old: PreviousName = {
          id: uid(), kind: oldKind,
          firstName: first.trim() !== p.firstName ? p.firstName : '',
          middleName: middleReplaced ? p.middleName : undefined,
          lastName: p.lastName,
          until: when?.date, untilPrecision: when && when.precision !== 'day' ? when.precision : undefined,
          private: priv || undefined,
        };
        // Adding a middle name for the first time isn't a name change; replacing one is.
        const keep = !!(p.firstName || p.lastName) && (first.trim() !== p.firstName || last.trim() !== p.lastName || middleReplaced);
        return {
          ...p, firstName: first.trim(), middleName: middle.trim(), lastName: last.trim(),
          previousNames: keep ? [...(p.previousNames || []), old] : p.previousNames,
          updatedAt: nowStamp(),
        };
      }),
    }));
    onClose();
  };
  return (
    <Modal title={`Update ${person.firstName || 'their'}’s name`} onClose={onClose} footer={
      <>
        <span className="muted small">Just fixing a typo? Edit the name fields directly instead.</span>
        <span className="spacer" />
        <button onClick={onClose}>Cancel</button>
        <button className="primary" disabled={!changed || !first.trim()} onClick={save}>Update name</button>
      </>
    }>
      <div className="rename-grid" onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLElement).tagName === 'INPUT' && save()}>
        <label className="field"><span>First name now</span><input value={first} onChange={(e) => setFirst(e.target.value)} /></label>
        <label className="field"><span>Middle</span><input value={middle} onChange={(e) => setMiddle(e.target.value)} /></label>
        <label className="field"><span>Last name now</span>
          <input autoFocus value={last} onFocus={(e) => e.target.select()} onChange={(e) => setLast(e.target.value)} />
        </label>
        <label className="field rg-wide"><span>Why the change?</span>
          <select value={reason} onChange={(e) => {
            const r = e.target.value as Reason;
            setReason(r);
            if (r === 'divorced' && earlier[0] && last === person.lastName) setLast(earlier[0].lastName);
          }}>
            {REASONS.map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}
          </select>
        </label>
        <div className="field"><span>Changed on <span className="muted">(optional)</span></span>
          <LooseDateInput value={when?.date || ''} precision={when?.precision} edge="start" placeholder="year or date" ariaLabel="Changed on"
            onCommit={(v) => setWhen(v ? { date: v.date, precision: v.precision } : null)} />
        </div>
        {reason === 'divorced' && earlier.length > 0 && (
          <div className="row wrap rg-all">
            {earlier.map((n) => <button key={n.id} className={last === n.lastName ? 'small on' : 'small'} onClick={() => setLast(n.lastName)}>back to {n.lastName}</button>)}
          </div>
        )}
      </div>
      {changed && (first.trim() !== person.firstName || last.trim() !== person.lastName || middleReplaced) && (
        <p className="small">
          {oldFull} → <strong>{[first.trim(), middle.trim(), last.trim()].filter(Boolean).join(' ')}</strong>.{' '}
          <span className="muted">“{oldFull}” is kept under Previous names
            ({PREVIOUS_NAME_KINDS.find((k) => k.kind === oldKind)?.label.toLowerCase()}), so searching the old name still finds them.</span>
        </p>
      )}
      <label className="check small">
        <input type="checkbox" checked={priv} onChange={(e) => setPriv(e.target.checked)} /> Keep the old name private (searchable, never shown)
      </label>
    </Modal>
  );
}
