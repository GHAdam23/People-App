import { useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  applyReview, buildReview, canPickContacts, findMatch, hasFiling, matchReason, contactStatus, csvToPeople, pickPhoneContacts, reviewFields,
  type ContactStatus, type ReviewContact,
} from '../contactsImport';
import { undo, useDB } from '../store';
import type { Database, Person } from '../types';
import { displayName } from '../util';
import { guessPlaceType } from '../places';
import { isVCard, parseVCards } from '../vcard';
import { confetti } from '../confetti';
import { Avatar, Modal, showToast } from './ui';

/** Open the contacts import from anywhere; pass people already read (e.g. a .vcf opened elsewhere). */
export function openContactsImport(people?: Person[], source = '') {
  window.dispatchEvent(new CustomEvent('contacts-import', { detail: { people, source } }));
}

/** Read a .vcf or .csv file into contacts. */
async function readFile(f: File): Promise<{ people: Person[]; note: string }> {
  const text = await f.text();
  if (isVCard(text)) {
    const { people, skippedPhotoLinks } = await parseVCards(text);
    return { people, note: skippedPhotoLinks ? `${skippedPhotoLinks} photo${skippedPhotoLinks === 1 ? ' is a web link' : 's are web links'} and can’t be brought in.` : '' };
  }
  return { people: csvToPeople(text), note: '' };
}

const STATUS_TEXT: Record<ContactStatus, string> = { new: 'New person', merge: 'Has new info', conflict: 'Differs — choose', duplicate: 'Duplicate — skipped' };

/**
 * Bring in contacts from a phone or email account (vCard or CSV file, or the phone's
 * contact picker on Android). Each contact gets a review card: matched to someone already
 * here by name, with every detail ticked or not, new info highlighted, differences to choose.
 */
export function ContactsImport({ initial, source, onClose }: { initial?: Person[]; source?: string; onClose: () => void }) {
  const db = useDB();
  const [contacts, setContacts] = useState<ReviewContact[] | null>(() => (initial?.length ? buildReview(db, initial) : null));
  const [name, setName] = useState(source || '');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [show, setShow] = useState<ContactStatus | 'all'>('all');
  const fileList = useId();
  /** names typed on the cards that will become new circles (lower-case name → type); the rest are tags */
  const [newCircles, setNewCircles] = useState<Record<string, string>>({});

  const load = async (get: () => Promise<{ people: Person[]; note: string }>, label: string) => {
    setBusy(true); setNote('');
    try {
      const { people, note: n } = await get();
      if (!people.length) { setNote(`No contacts found in ${label}. Use a vCard (.vcf) or a CSV with a header row (Name or First Name, Phone, Email…).`); return; }
      setContacts(buildReview(db, people)); setName(label); setNote(n);
    } catch (e) {
      setNote(`Could not read ${label}: ${(e as Error).message}`);
    } finally { setBusy(false); }
  };

  // Shift+click ticks (or unticks) every card from the last one clicked to this one, in the order shown.
  const anchor = useRef<string | null>(null);
  const tickCard = (key: string, shift: boolean) => {
    const from = anchor.current; // read now: the update below runs later
    setContacts((cs) => {
      const target = cs!.find((c) => c.key === key);
      if (!target) return cs;
      const on = !target.include;
      const order = (shownRef.current || cs!).map((c) => c.key);
      let keys = [key];
      if (shift && from) {
        const [a, b] = [order.indexOf(from), order.indexOf(key)].sort((x, y) => x - y);
        if (a >= 0 && b >= 0) keys = order.slice(a, b + 1);
      }
      const set = new Set(keys);
      return cs!.map((c) => (set.has(c.key) ? { ...c, include: on } : c));
    });
    anchor.current = key;
  };
  const shownRef = useRef<ReviewContact[] | null>(null);
  const setContact = (key: string, fn: (c: ReviewContact) => ReviewContact) => setContacts((cs) => cs!.map((c) => (c.key === key ? fn(c) : c)));
  /** Fix the name as it'll be saved ("Kim Park – Park Realty" → Kim / Park); looks for a match again. */
  const rename = (c: ReviewContact, patch: { firstName?: string; lastName?: string }) => {
    const incoming = { ...c.incoming, ...patch };
    const m = findMatch(db, incoming);
    const matchId = m?.id || '';
    const next = { ...c, incoming, matchId, fields: reviewFields(incoming, m) };
    return { ...next, include: contactStatus(next) !== 'duplicate' || c.include };
  };
  const rematch = (c: ReviewContact, matchId: string) => {
    const m = db.people.find((p) => p.id === matchId);
    const next = { ...c, matchId, fields: reviewFields(c.incoming, m) };
    return { ...next, include: contactStatus(next) !== 'duplicate' };
  };

  const counts = useMemo(() => {
    const n = { all: 0, new: 0, merge: 0, conflict: 0, duplicate: 0 };
    contacts?.forEach((c) => { n.all++; n[contactStatus(c)]++; });
    return n;
  }, [contacts]);
  const willAdd = contacts?.filter((c) => c.include && !c.matchId).length || 0;
  const willUpdate = contacts?.filter((c) => c.include && c.matchId && (hasFiling(c) || c.fields.some((f) => f.checked && f.status !== 'same'))).length || 0;

  const save = () => {
    if (!contacts) return;
    const res = applyReview(contacts, name, newCircles);
    onClose();
    const parts = [res.added.length && `added ${res.added.length}`, res.updated && `updated ${res.updated}`].filter(Boolean).join(', ');
    showToast({ text: parts ? `Contacts: ${parts}.` : 'Nothing to bring in.', action: parts ? { label: 'Undo', run: () => undo() } : undefined, ms: 9000 });
    if (res.added.length) confetti();
  };

  const shown = contacts?.filter((c) => show === 'all' || contactStatus(c) === show) || [];
  shownRef.current = shown;

  return (
    <Modal title="Import contacts" onClose={onClose} wide className="contacts-modal" footer={contacts ? (
      <>
        <button className="link small" onClick={() => setContacts(null)}>← Choose another file</button>
        <span className="spacer" />
        <span className="muted small">{willAdd} new · {willUpdate} updated · {counts.all - willAdd - willUpdate} skipped</span>
        <button onClick={onClose}>Cancel</button>
        <button className="primary" disabled={!willAdd && !willUpdate} onClick={save}>Bring in {willAdd + willUpdate}</button>
      </>
    ) : undefined}>
      {!contacts ? (
        <div className="ci-start">
          <div className="ci-sources">
            <label className="ci-source">
              <span className="ci-big">📇</span>
              <b>From a file</b>
              <span className="muted small">vCard (.vcf) or CSV from iPhone/iCloud, Google Contacts, Outlook, or a spreadsheet.</span>
              <input type="file" accept=".vcf,.vcard,.csv,.tsv,.txt,text/vcard,text/csv" disabled={busy}
                onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) load(() => readFile(f), f.name); }} />
            </label>
            {canPickContacts() ? (
              <button className="ci-source" disabled={busy} onClick={() => load(async () => ({ people: await pickPhoneContacts(), note: '' }), 'your phone')}>
                <span className="ci-big">📱</span>
                <b>Pick from phone contacts</b>
                <span className="muted small">Choose as many as you like — select all works too.</span>
              </button>
            ) : (
              <div className="ci-source ci-how">
                <span className="ci-big">📱</span>
                <b>From your phone</b>
                <span className="muted small"><b>Android (Chrome):</b> open People App on the phone and a “Pick from phone contacts” button appears here.</span>
                <span className="muted small"><b>iPhone:</b> Safari can’t read your contacts. On icloud.com → Contacts, select all, ⚙ → Export vCard, then choose that file.</span>
                <span className="muted small"><b>Gmail:</b> contacts.google.com → Export → Google CSV or vCard.</span>
              </div>
            )}
          </div>
          {busy && <p className="muted">Reading…</p>}
          {note && <p className="small tag-warning">{note}</p>}
          <p className="muted small">Read on this device only. Next you’ll review each contact before anything is saved.</p>
        </div>
      ) : (
        <div className="ci-review">
          <div className="row wrap ci-head">
            <span className="muted small">{counts.all} contact{counts.all === 1 ? '' : 's'} from <b>{name}</b>{note && ` · ${note}`}</span>
            <span className="spacer" />
            <div className="seg ci-filter">
              {(['all', 'new', 'merge', 'conflict', 'duplicate'] as const).map((k) => counts[k] > 0 || k === 'all' ? (
                <button key={k} className={`${show === k ? 'on' : ''} cf-${k}`} onClick={() => setShow(k)}>
                  {k === 'all' ? 'All' : k === 'new' ? 'New' : k === 'merge' ? 'New info' : k === 'conflict' ? 'Differences' : 'Duplicates'} {counts[k]}
                </button>
              ) : null)}
            </div>
            <button className="small" onClick={() => setContacts((cs) => cs!.map((c) => ({ ...c, include: contactStatus(c) !== 'duplicate' })))}>Tick all</button>
            <button className="small" onClick={() => setContacts((cs) => cs!.map((c) => ({ ...c, include: false })))}>Untick all</button>
          </div>
          <datalist id={fileList}>
            {[...new Set([...db.tags.map((t) => t.name), ...db.places.map((p) => p.name),
              ...(contacts || []).flatMap((c) => c.file || []).filter((n) => newCircles[n.toLowerCase()])])].sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' })).map((n) => <option key={n} value={n} />)}
          </datalist>
          <div className="ci-grid">
            {shown.map((c) => {
              const st = contactStatus(c);
              const match = c.matchId ? db.people.find((p) => p.id === c.matchId) : undefined;
              const original = buildReviewMatch(db.people, c);
              return (
                <div key={c.key} className={`ci-card st-${st} ${c.include ? '' : 'off'}`} onMouseDown={(e) => {
                  // Ctrl/⌘+click or Shift+click anywhere on a card ticks / unticks it (Shift: a range), like the people list.
                  if (!(e.ctrlKey || e.metaKey || e.shiftKey) || (e.target as HTMLElement).closest('input, select, button, label')) return;
                  e.preventDefault();
                  tickCard(c.key, e.shiftKey);
                }}>
                  <div className="ci-card-head">
                    <input type="checkbox" checked={c.include} onChange={() => { /* handled on click, which knows about Shift */ }}
                      onClick={(e) => tickCard(c.key, e.shiftKey)} title="Shift+click to tick or untick a range" aria-label={`Bring in ${displayName(c.incoming)}`} />
                    <Avatar person={match || c.incoming} size={34} />
                    <div className="ci-name">
                      <span className="ci-name-edit" title="Edit the name as it should be saved">
                        <input value={c.incoming.firstName} aria-label="First name" placeholder="First" size={Math.max(5, c.incoming.firstName.length + 1)}
                          onChange={(e) => setContact(c.key, (x) => rename(x, { firstName: e.target.value }))} />
                        <input value={c.incoming.lastName} aria-label="Last name" placeholder="Last" size={Math.max(5, c.incoming.lastName.length + 1)}
                          onChange={(e) => setContact(c.key, (x) => rename(x, { lastName: e.target.value }))} />
                      </span>
                      <span className={`ci-badge b-${st}`}>{STATUS_TEXT[st]}</span>
                    </div>
                  </div>
                  <label className={`ci-match small ${original ? (c.matchId ? 'is-match merging' : 'is-match') : ''}`}>
                    {original && <span className="ci-match-note">⚠ Already in People App{c.matchId ? ' — merging' : ' — kept separate'}
                      {matchReason(c.incoming, original) && <span className="ci-match-why"> · {matchReason(c.incoming, original)}</span>}</span>}
                    {original ? (
                      <select value={c.matchId} onChange={(e) => setContact(c.key, (x) => rematch(x, e.target.value))}>
                        <option value={original.id}>Merge into {displayName(original)}</option>
                        <option value="">Add as a separate new person</option>
                      </select>
                    ) : <span className="muted">Not in People App yet — will be added</span>}
                  </label>
                  {st === 'duplicate' && !c.include ? (
                    <p className="muted small ci-dup">Everything here is already on {match ? displayName(match) : 'their'}’s page.</p>
                  ) : (
                    <table className="ci-fields">
                      <tbody>
                        {c.fields.filter((f) => f.key !== 'firstName' && f.key !== 'lastName').map((f) => f.key === 'photo' && f.status === 'conflict' ? (
                          <tr key={f.id} className="f-conflict ci-photo-row">
                            <td className="ci-check" />
                            <th>Photo</th>
                            <td>
                              <span className="ci-photo-pick" role="group" aria-label="Which photo to keep">
                                {([['current', 'Current', f.current || '', f.keepCurrent !== false], ['new', 'New', f.incoming, f.checked]] as const).map(([which, label, src, on]) => (
                                  <label key={which} className={`ci-photo-opt ${on ? 'on' : ''}`} title={which === 'current' ? 'The photo already in People App' : 'The photo in this contact'}>
                                    <input type="checkbox" checked={on} disabled={!c.include} onChange={(e) => setContact(c.key, (x) => ({
                                      ...x, fields: x.fields.map((y) => {
                                        if (y.id !== f.id) return y;
                                        let keep = which === 'current' ? e.target.checked : y.keepCurrent !== false;
                                        let use = which === 'new' ? e.target.checked : y.checked;
                                        if (!keep && !use) { if (which === 'current') use = true; else keep = true; } // one of them, at least
                                        return { ...y, keepCurrent: keep, checked: use };
                                      }),
                                    }))} />
                                    <img src={src} alt={`${label} photo`} className="ci-photo" />
                                    <span className="small">{label}</span>
                                  </label>
                                ))}
                              </span>
                              <span className="ci-cur">
                                {f.checked && f.keepCurrent !== false ? 'keeping both — the current one stays the main photo'
                                  : f.checked ? 'the new photo replaces the current one' : 'keeping the current photo'}
                              </span>
                            </td>
                          </tr>
                        ) : (
                          <tr key={f.id} className={`f-${f.status}`}>
                            <td className="ci-check">
                              {f.status === 'same' ? <span className="ci-same" title="Already in People App">✓</span>
                                : <input type="checkbox" checked={f.checked} disabled={!c.include}
                                  onChange={(e) => setContact(c.key, (x) => ({ ...x, fields: x.fields.map((y) => (y.id === f.id ? { ...y, checked: e.target.checked } : y)) }))}
                                  aria-label={f.status === 'conflict' ? `Use the new ${f.label}` : `Bring in ${f.label}`} />}
                            </td>
                            <th>{f.label}</th>
                            <td className="ci-val">
                              {f.key === 'photo' ? <img src={f.incoming} alt="" className="ci-photo" /> : <span className="ci-inc">{f.incoming}</span>}
                              {f.status === 'conflict' && (
                                <span className="ci-cur">
                                  {f.checked ? 'replaces' : 'keeping'} {f.key === 'photo' ? 'current photo' : <>“{f.current}”</>}
                                  {f.key === 'notes' && f.checked && ' (added below it)'}
                                </span>
                              )}
                            </td>
                          </tr>
                        ))}
                        {!c.fields.length && <tr><td colSpan={3} className="muted small">Just a name.</td></tr>}
                      </tbody>
                    </table>
                  )}
                  {c.include && <FileBox c={c} metNow={match ? match.met !== false : true} list={fileList} newCircles={newCircles} setNewCircles={setNewCircles} onChange={(patch) => setContact(c.key, (x) => ({ ...x, ...patch }))} />}
                </div>
              );
            })}
          </div>
          <p className="muted small ci-legend"><span className="lg lg-new" /> new info (ticked) <span className="lg lg-conflict" /> different from what’s here — tick to use the new one <span className="ci-same">✓</span> already here</p>
        </div>
      )}
    </Modal>
  );
}

/**
 * File someone as they come in (v3.18): tags — or circles, by typing a circle's name — and a note.
 * Enter or a comma adds a chip; the last comma-less word is added on save too.
 */
function FileBox({ c, metNow, list, newCircles, setNewCircles, onChange }: {
  c: ReviewContact; metNow: boolean; list: string; newCircles: Record<string, string>;
  setNewCircles: (fn: (m: Record<string, string>) => Record<string, string>) => void;
  onChange: (patch: Partial<ReviewContact>) => void;
}) {
  const db = useDB();
  const [text, setText] = useState('');
  const [noteOpen, setNoteOpen] = useState(!!c.myNote);
  const file = c.file || [];
  const push = (raw: string) => {
    const n = raw.trim().replace(/,$/, '').trim();
    if (!n || file.some((x) => x.toLowerCase() === n.toLowerCase())) { setText(''); return; }
    // Something new: guess whether it's a circle from its name ("Grace Church" → Church); else a tag.
    const k = n.toLowerCase();
    if (!known(n) && !(k in newCircles)) {
      const guess = guessPlaceType(n, db.placeTypes || []);
      setNewCircles((m) => ({ ...m, [k]: guess && (db.placeTypes || []).includes(guess) ? guess : '' }));
    }
    onChange({ file: [...file, n] }); setText('');
  };
  const isCircle = (n: string) => db.places.some((p) => p.name.trim().toLowerCase() === n.toLowerCase()) || !!newCircles[n.toLowerCase()];
  const known = (n: string) => db.places.some((p) => p.name.trim().toLowerCase() === n.toLowerCase()) || db.tags.some((t) => t.name.trim().toLowerCase() === n.toLowerCase());
  return (
    <div className="ci-file">
      <div className="ci-file-row ci-met-row">
        <span className="ci-file-label">Met</span>
        <span className="seg small" role="group" aria-label={`Have you met ${displayName(c.incoming)}?`}>
          {([[true, 'Have met'], [false, 'Not met yet']] as const).map(([v, label]) => (
            <button key={label} type="button" className={(c.met ?? metNow) === v ? 'on' : ''}
              onClick={() => onChange({ met: v === metNow ? undefined : v })}>{label}</button>
          ))}
        </span>
      </div>
      <div className="ci-file-row">
        <span className="ci-file-label">Tags</span>
        <span className="ci-chips">
          {file.map((n) => (
            <span key={n} className={`chip ci-chip ${isCircle(n) ? 'is-circle' : ''}`} title={isCircle(n) ? (known(n) ? 'A circle: they’ll be added to it' : 'A new circle, made when you bring them in') : 'A tag'}>
              {isCircle(n) ? '◎ ' : ''}{n}
              {!known(n) && (
                <select className="ci-chip-as" value={newCircles[n.toLowerCase()] || ''} aria-label={`What ${n} is`}
                  title="New: a tag, or a circle of this type (made once, for every card that names it)"
                  onChange={(e) => { const v = e.target.value; setNewCircles((m) => ({ ...m, [n.toLowerCase()]: v })); }}>
                  <option value="">new tag</option>
                  <optgroup label="New circle">
                    {(db.placeTypes || []).map((t) => <option key={t} value={t}>{t}</option>)}
                  </optgroup>
                </select>
              )}
              <button type="button" className="icon" aria-label={`Remove ${n}`} onClick={() => onChange({ file: file.filter((x) => x !== n) })}>×</button>
            </span>
          ))}
          <input value={text} list={list} placeholder={file.length ? 'another…' : 'Add a tag or circle…'} aria-label={`Tags for ${displayName(c.incoming)}`}
            onChange={(e) => { const v = e.target.value; if (v.endsWith(',')) push(v); else setText(v); }}
            onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); push(text); } if (e.key === 'Backspace' && !text && file.length) onChange({ file: file.slice(0, -1) }); }}
            onBlur={() => text.trim() && push(text)} />
        </span>
      </div>
      {noteOpen ? (
        <div className="ci-file-row">
          <span className="ci-file-label">Note</span>
          <textarea rows={2} value={c.myNote || ''} placeholder="How you know them, what to remember…" aria-label={`Note for ${displayName(c.incoming)}`}
            onChange={(e) => onChange({ myNote: e.target.value })} />
        </div>
      ) : <button type="button" className="link small ci-add-note" onClick={() => setNoteOpen(true)}>+ Note</button>}
    </div>
  );
}

/** The person this contact was (or could be) matched to by name, so the choice can be switched back. */
function buildReviewMatch(people: Person[], c: ReviewContact): Person | undefined {
  if (c.matchId) return people.find((p) => p.id === c.matchId);
  return findMatch({ people } as Database, c.incoming);
}

/** Mounted once by App; opens when something calls openContactsImport(). */
export function ContactsImportHost() {
  const [req, setReq] = useState<{ people?: Person[]; source?: string } | null>(null);
  useEffect(() => {
    const open = (e: Event) => setReq((e as CustomEvent<{ people?: Person[]; source?: string }>).detail || {});
    window.addEventListener('contacts-import', open);
    return () => window.removeEventListener('contacts-import', open);
  }, []);
  return req ? <ContactsImport initial={req.people} source={req.source} onClose={() => setReq(null)} /> : null;
}
