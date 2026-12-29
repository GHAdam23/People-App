import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import type { DatePrecision, LabeledValue, Person } from '../types';
import { byTyped, formatLooseDate, formatPhone, initials, parseBirthday, parseLooseDate, uid, type LooseDate } from '../util';

/**
 * A dialog. Escape or a click outside never closes it straight away once you've worked in it
 * (typed, clicked, picked): it asks first, so one stray key can't throw work away. The ×
 * button and the dialog's own buttons close it as before.
 */
export function Modal(props: { title: string; onClose: () => void; children: ReactNode; footer?: ReactNode; wide?: boolean; className?: string }) {
  const backdrop = useRef<HTMLDivElement>(null);
  const touched = useRef(false);
  const [asking, setAskingState] = useState(false);
  const askingRef = useRef(false);
  const setAsking = (v: boolean) => { askingRef.current = v; setAskingState(v); };
  const onClose = useRef(props.onClose);
  onClose.current = props.onClose;
  const tryClose = () => (touched.current ? setAsking(true) : onClose.current());
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      // Only the dialog on top answers (a dialog opened from another one).
      const all = document.querySelectorAll('.modal-backdrop');
      if (all[all.length - 1] !== backdrop.current) return;
      e.preventDefault();
      if (askingRef.current) setAsking(false);
      else tryClose();
    };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, []);
  const touch = () => { touched.current = true; };
  // Drawn at the top of the page, so nothing on it (sticky lanes, headers) can show through.
  return createPortal(
    <div className="modal-backdrop" ref={backdrop} onMouseDown={(e) => e.target === e.currentTarget && tryClose()}>
      <div className={`modal ${props.wide ? 'wide' : ''} ${props.className || ''}`} role="dialog" aria-label={props.title}
        onInput={touch} onChange={touch} onPointerDown={(e) => !(e.target as HTMLElement).closest('.modal-head') && touch()}
        onKeyDown={(e) => e.key !== 'Escape' && e.key !== 'Tab' && touch()}>
        <div className="modal-head">
          <h2>{props.title}</h2>
          <button className="icon" onClick={props.onClose} aria-label="Close">×</button>
        </div>
        <div className="modal-body">{props.children}</div>
        {props.footer && <div className="modal-foot">{props.footer}</div>}
        {asking && (
          <div className="modal-confirm" role="alertdialog" aria-label="Close this window?" onPointerDown={(e) => e.stopPropagation()}>
            <div className="mc-box">
              <strong>Close “{props.title}”?</strong>
              <p className="muted small">Anything not saved here will be lost.</p>
              <div className="row">
                <button className="primary" autoFocus onClick={() => setAsking(false)}>Keep working</button>
                <button className="danger" onClick={() => { setAsking(false); props.onClose(); }}>Close anyway</button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>,
    document.body,
  );
}

/** A steady colour per person for the initials circle (blue, green, orange or violet). */
const avatarHue = (id: string) => { let h = 0; for (const c of id) h = (h * 31 + c.charCodeAt(0)) | 0; return Math.abs(h) % 4; };

export function Avatar({ person, size = 40 }: { person: Person; size?: number }) {
  return person.photo ? (
    <img className="avatar" src={person.photo} alt="" style={{ width: size, height: size }} />
  ) : (
    <span className={`avatar placeholder av-${avatarHue(person.id)}`} style={{ width: size, height: size, fontSize: size * 0.38 }}>
      {initials(person)}
    </span>
  );
}

/** Text input that commits on every keystroke but keeps the cursor stable. */
export function TextField(props: {
  label?: string;
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  type?: string;
  multiline?: boolean;
  list?: string;
  autoFocus?: boolean;
  className?: string;
}) {
  const id = useId();
  const input = props.multiline ? (
    <textarea id={id} value={props.value} placeholder={props.placeholder} rows={4}
      onChange={(e) => props.onChange(e.target.value)} />
  ) : (
    <input id={id} type={props.type || 'text'} value={props.value} placeholder={props.placeholder}
      list={props.list} autoFocus={props.autoFocus} onChange={(e) => props.onChange(e.target.value)} />
  );
  if (!props.label) return input;
  return (
    <label className={`field ${props.className || ''}`} htmlFor={id}>
      <span>{props.label}</span>
      {input}
    </label>
  );
}

/** Editable list of label + value rows (phones, emails, favorites, custom fields…). */
export function LabeledList(props: {
  items: LabeledValue[];
  onChange: (items: LabeledValue[]) => void;
  labelSuggestions: string[];
  valuePlaceholder: string;
  addText: string;
  valueType?: string;
  multiline?: boolean;
  linkPrefix?: string;
  /** custom value editor (e.g. an address box with suggestions) */
  valueInput?: (value: string, onChange: (v: string) => void) => ReactNode;
  /** start a new row with the first suggestion as its label (phones: "Mobile"); off = an empty label to choose */
  prefillLabel?: boolean;
  labelPlaceholder?: string;
  /** show the rows A–Z by label, then value (favorite foods together); rows hold still while you type */
  sorted?: boolean;
}) {
  const listId = useId();
  const [fresh, setFresh] = useState('');
  const [frozen, setFrozen] = useState<string[] | null>(null);
  const az = (a: LabeledValue, b: LabeledValue) =>
    a.label.trim().localeCompare(b.label.trim(), undefined, { sensitivity: 'base' }) || a.value.trim().localeCompare(b.value.trim(), undefined, { sensitivity: 'base' });
  const shown = !props.sorted ? props.items : frozen
    ? [...props.items].sort((a, b) => ((frozen.indexOf(a.id) + 1) || 1e9) - ((frozen.indexOf(b.id) + 1) || 1e9))
    : [...props.items].filter((x) => x.label.trim() || x.value.trim()).sort(az).concat(props.items.filter((x) => !x.label.trim() && !x.value.trim()));
  const set = (id: string, patch: Partial<LabeledValue>) =>
    props.onChange(props.items.map((x) => (x.id === id ? { ...x, ...patch } : x)));
  return (
    <div className="labeled-list"
      onFocus={() => props.sorted && !frozen && setFrozen(shown.map((x) => x.id))}
      onBlur={(e) => props.sorted && !e.currentTarget.contains(e.relatedTarget as Node | null) && setFrozen(null)}>
      <datalist id={listId}>
        {props.labelSuggestions.map((s) => <option key={s} value={s} />)}
      </datalist>
      {shown.map((x) => (
        <div className="lv-row" key={x.id}>
          <input className="lv-label" value={x.label} list={listId} placeholder={props.labelPlaceholder || 'Label'} autoFocus={x.id === fresh}
            onChange={(e) => set(x.id, { label: e.target.value })} />
          {props.valueInput ? props.valueInput(x.value, (value) => set(x.id, { value }))
          : props.multiline ? (
            <textarea className="lv-value" rows={2} value={x.value} placeholder={props.valuePlaceholder}
              onChange={(e) => set(x.id, { value: e.target.value })} />
          ) : (
            <input className="lv-value" type={props.valueType || 'text'} value={x.value}
              placeholder={props.valuePlaceholder} onChange={(e) => set(x.id, { value: e.target.value })}
              onBlur={props.valueType === 'tel' ? () => { const f = formatPhone(x.value); if (f !== x.value) set(x.id, { value: f }); } : undefined} />
          )}
          {props.linkPrefix && x.value && (
            <a className="icon" href={props.linkPrefix + x.value} title="Open" target="_blank" rel="noreferrer">↗</a>
          )}
          <button className="icon" title="Remove" onClick={() => props.onChange(props.items.filter((y) => y.id !== x.id))}>×</button>
        </div>
      ))}
      <button className="link" onClick={() => {
        const id = uid();
        setFresh(id);
        props.onChange([...props.items, { id, label: props.prefillLabel === false ? '' : props.labelSuggestions[0] || '', value: '' }]);
      }}>
        + {props.addText}
      </button>
    </div>
  );
}

/** Small multi-select of chips with a typeahead. */
export function ChipPicker<T extends { id: string; name: string; color?: string }>(props: {
  options: T[];
  selected: string[];
  onChange: (ids: string[]) => void;
  placeholder: string;
}) {
  const [text, setText] = useState('');
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const h = (e: MouseEvent) => ref.current && !ref.current.contains(e.target as Node) && setOpen(false);
    document.addEventListener('mousedown', h);
    return () => document.removeEventListener('mousedown', h);
  }, []);
  const matches = props.options.filter(
    (o) => !props.selected.includes(o.id) && o.name.toLowerCase().includes(text.toLowerCase()),
  );
  // What starts with the typed letters first, then the rest (A–Z within each).
  const order = byTyped(matches.map((o) => o.name), text);
  matches.sort((a, b) => order.indexOf(a.name) - order.indexOf(b.name));
  return (
    <div className="chip-picker" ref={ref}>
      {props.selected.map((id) => {
        const o = props.options.find((x) => x.id === id);
        if (!o) return null;
        return (
          <span className="chip" key={id} style={o.color ? { background: o.color } : undefined}>
            {o.name}
            <button onClick={() => props.onChange(props.selected.filter((x) => x !== id))} aria-label={`Remove ${o.name}`}>×</button>
          </span>
        );
      })}
      <input value={text} placeholder={props.selected.length ? '' : props.placeholder}
        onFocus={() => setOpen(true)} onChange={(e) => { setText(e.target.value); setOpen(true); }}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && matches[0]) { props.onChange([...props.selected, matches[0].id]); setText(''); }
          if (e.key === 'Backspace' && !text && props.selected.length) props.onChange(props.selected.slice(0, -1));
        }} />
      {open && matches.length > 0 && (
        <div className="chip-menu">
          {matches.slice(0, 50).map((o) => (
            <button key={o.id} onMouseDown={(e) => { e.preventDefault(); props.onChange([...props.selected, o.id]); setText(''); }}>
              {o.color && <span className="dot" style={{ background: o.color }} />}
              {o.name}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export function Section(props: { title: string; children: ReactNode; actions?: ReactNode; id?: string }) {
  return (
    <section className="card" id={props.id}>
      <div className="card-head">
        <h3>{props.title}</h3>
        {props.actions && <div className="card-actions">{props.actions}</div>}
      </div>
      {props.children}
    </section>
  );
}

/**
 * Free-typed date: "2007", "06/2007" or "06/15/2007" (a leading "~" = approximate).
 * Commits on Enter / leaving the field; the 📅 button picks an exact day.
 */
export function LooseDateInput(props: {
  value: string;
  precision?: DatePrecision;
  approx?: boolean;
  edge: 'start' | 'end';
  /** called with null when the field is cleared */
  onCommit: (v: LooseDate | null) => void;
  placeholder?: string;
  /** extra words accepted as "still ongoing" (returned as null) */
  presentWords?: boolean;
  autoFocus?: boolean;
  ariaLabel?: string;
  /** a day without its year is fine too (a birthday): 6/15, June 15 */
  yearOptional?: boolean;
}) {
  const examples = props.yearOptional ? '6/15/1980, 6/15, 6/1980 or 1980' : '2007, 06/2007 or 06/15/2007';
  const shown = formatLooseDate(props.value, props.precision, props.approx);
  const [text, setText] = useState(shown);
  const [bad, setBad] = useState(false);
  const picker = useRef<HTMLInputElement>(null);
  useEffect(() => { setText(shown); setBad(false); }, [shown]);

  const commit = (t = text) => {
    const v = t.trim();
    if (!v || (props.presentWords && /^(now|present|today|current)$/i.test(v))) {
      setBad(false);
      if (props.value) props.onCommit(null);
      return;
    }
    const parsed = props.yearOptional ? parseBirthday(v) : parseLooseDate(v, props.edge);
    if (!parsed) return setBad(true);
    setBad(false);
    if (parsed.date !== props.value || parsed.precision !== (props.precision || 'day') || parsed.approx !== !!props.approx) props.onCommit(parsed);
    setText(formatLooseDate(parsed.date, parsed.precision, parsed.approx));
  };

  return (
    <span className={`loose-date ${bad ? 'bad' : ''}`}>
      <input value={text} placeholder={props.placeholder ?? 'mm/dd/yyyy'} autoFocus={props.autoFocus} aria-label={props.ariaLabel}
        aria-invalid={bad} title={bad ? `Try ${examples}` : props.yearOptional ? 'As much as you know: 6/15/1980, 6/15 or June 15 (no year), 6/1980, 1980 (~1980 = about)' : 'A year is enough: 2007, 06/2007 or 06/15/2007 (~2007 or ~06/2007 = about)'}
        onChange={(e) => { setText(e.target.value); setBad(false); }}
        onBlur={() => commit()}
        onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); commit(); } }} />
      <button type="button" className="icon cal-btn" tabIndex={-1} title="Pick a day" onClick={() => {
        const el = picker.current;
        if (!el) return;
        el.value = (props.precision === 'day' || !props.precision) && !props.value.startsWith('--') ? props.value : '';
        try { el.showPicker(); } catch { el.click(); }
      }}>📅</button>
      <input ref={picker} type="date" className="picker-proxy" tabIndex={-1} aria-hidden="true"
        onChange={(e) => { if (e.target.value) { const t = formatLooseDate(e.target.value); setText(t); commit(t); } }} />
      {bad && <span className="loose-hint">Try {examples}</span>}
    </span>
  );
}

// ---- toasts: a short message with an optional action (e.g. Undo) --------------

export interface Toast { id: string; text: string; action?: { label: string; run: () => void }; ms?: number }
let toasts: Toast[] = [];
const toastListeners = new Set<() => void>();
const emitToasts = () => toastListeners.forEach((l) => l());

export function showToast(t: Omit<Toast, 'id'>) {
  const toast = { ...t, id: uid() };
  toasts = [...toasts.slice(-2), toast];
  emitToasts();
  setTimeout(() => dismissToast(toast.id), t.ms ?? 8000);
}
export function dismissToast(id: string) {
  toasts = toasts.filter((t) => t.id !== id);
  emitToasts();
}

/** Floating toasts, bottom centre. */
export function Toasts() {
  const [, force] = useState(0);
  useEffect(() => {
    const l = () => force((n) => n + 1);
    toastListeners.add(l);
    return () => { toastListeners.delete(l); };
  }, []);
  if (!toasts.length) return null;
  return (
    <div className="toasts" role="status" aria-live="polite">
      {toasts.map((t) => (
        <div key={t.id} className="toast">
          <span>{t.text}</span>
          {t.action && <button className="primary small" onClick={() => { t.action!.run(); dismissToast(t.id); }}>{t.action.label}</button>}
          <button className="icon" aria-label="Dismiss" onClick={() => dismissToast(t.id)}>×</button>
        </div>
      ))}
    </div>
  );
}
