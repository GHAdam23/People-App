import { useEffect, useMemo, useRef, useState } from 'react';
import { useDB } from '../store';

/**
 * Address box with suggestions as you type.
 *
 * - Always: addresses already saved on other people (family at the same house, a shared office…).
 *   Nothing leaves the device for these.
 * - Only if you turn it on (Settings → Address lookup), or ask for one lookup: matches from
 *   Photon, a free public address search run by komoot (photon.komoot.io), built on
 *   OpenStreetMap. Only the typed address text is sent there — never names or anything else.
 */

const PREF_KEY = 'people.addressLookup';
export const LOOKUP_HOST = 'photon.komoot.io';

export function addressLookupOn(): boolean {
  try { return localStorage.getItem(PREF_KEY) === '1'; } catch { return false; }
}
export function setAddressLookup(on: boolean) {
  try { localStorage.setItem(PREF_KEY, on ? '1' : '0'); } catch { /* storage unavailable */ }
}

interface PhotonProps {
  name?: string; housenumber?: string; street?: string; city?: string; town?: string; village?: string;
  district?: string; county?: string; state?: string; postcode?: string; country?: string; countrycode?: string; type?: string;
}

/** A Photon result written the way you'd address an envelope (US style: "12 Main St" then "City, ST 12345"). */
export function formatPhoton(p: PhotonProps): string {
  const street = [p.housenumber, p.street].filter(Boolean).join(' ');
  const line1 = street ? (p.name && p.name !== street && p.type !== 'house' ? `${p.name}\n${street}` : street) : p.name || '';
  const city = p.city || p.town || p.village || p.district || '';
  const region = [p.state, p.postcode].filter(Boolean).join(' ');
  let line2 = [city, region].filter(Boolean).join(', ');
  if (p.countrycode && p.countrycode.toUpperCase() !== 'US' && p.country) line2 = [line2, p.country].filter(Boolean).join(', ');
  return [line1, line2].filter(Boolean).join('\n');
}

async function lookup(q: string, signal: AbortSignal): Promise<string[]> {
  const url = `https://${LOOKUP_HOST}/api/?limit=6&lang=en&q=${encodeURIComponent(q.replace(/\s+/g, ' ').trim())}`;
  const res = await fetch(url, { signal, referrerPolicy: 'no-referrer', credentials: 'omit' });
  if (!res.ok) throw new Error(String(res.status));
  const data = await res.json() as { features?: { properties: PhotonProps }[] };
  const out = (data.features || []).map((f) => formatPhoton(f.properties)).filter(Boolean);
  return [...new Set(out)];
}

const oneLine = (s: string) => s.replace(/\s*\n\s*/g, ', ');

export function AddressInput({ value, onChange, placeholder, className }: {
  value: string; onChange: (v: string) => void; placeholder?: string; className?: string;
}) {
  const db = useDB();
  const [focused, setFocused] = useState(false);
  const [typed, setTyped] = useState(false); // only suggest after the user types here
  const [active, setActive] = useState(-1);
  const [online, setOnline] = useState<string[]>([]);
  const [status, setStatus] = useState<'' | 'loading' | 'error'>('');
  const [askOnce, setAskOnce] = useState(0);
  const auto = addressLookupOn();
  const wrap = useRef<HTMLDivElement>(null);

  const q = value.trim();
  const local = useMemo(() => {
    if (q.length < 2) return [];
    const words = q.toLowerCase().split(/[\s,]+/).filter(Boolean);
    const seen = new Set<string>();
    const out: { text: string; who: string }[] = [];
    for (const p of db.people) {
      for (const a of p.addresses) {
        const t = a.value.trim();
        const key = oneLine(t).toLowerCase();
        if (!t || key === oneLine(q).toLowerCase() || seen.has(key)) continue;
        if (!words.every((w) => key.includes(w))) continue;
        seen.add(key);
        out.push({ text: t, who: [p.firstName, p.lastName].filter(Boolean).join(' ') });
      }
    }
    return out.slice(0, 5);
  }, [db.people, q]);

  // Online lookup: debounced, only for real typing, at least 5 characters.
  useEffect(() => {
    if (!typed || q.length < 5 || !(auto || askOnce)) { setOnline([]); setStatus(''); return; }
    const ctl = new AbortController();
    const t = setTimeout(() => {
      setStatus('loading');
      lookup(q, ctl.signal)
        .then((xs) => { setOnline(xs.filter((x) => oneLine(x).toLowerCase() !== oneLine(q).toLowerCase())); setStatus(''); })
        .catch((e) => { if (e.name !== 'AbortError') { setOnline([]); setStatus('error'); } });
    }, 350);
    return () => { clearTimeout(t); ctl.abort(); };
  }, [q, typed, auto, askOnce]);

  const all = [...local.map((l) => l.text), ...online.filter((o) => !local.some((l) => oneLine(l.text).toLowerCase() === oneLine(o).toLowerCase()))];
  const open = focused && typed && q.length >= 2 && (all.length > 0 || status !== '' || (!auto && q.length >= 5));
  const pick = (s: string) => { onChange(s); setTyped(false); setActive(-1); setOnline([]); setAskOnce(0); };

  return (
    <div className={`address-input ${className || ''}`} ref={wrap}
      onFocus={() => setFocused(true)}
      onBlur={(e) => { if (!wrap.current?.contains(e.relatedTarget as Node)) setFocused(false); }}>
      <textarea className="lv-value" rows={2} value={value} placeholder={placeholder}
        onChange={(e) => { onChange(e.target.value); setTyped(true); setActive(-1); }}
        onKeyDown={(e) => {
          if (!open || !all.length) return;
          if (e.key === 'ArrowDown') { e.preventDefault(); setActive((active + 1) % all.length); }
          else if (e.key === 'ArrowUp') { e.preventDefault(); setActive((active - 1 + all.length) % all.length); }
          else if (e.key === 'Enter' && active >= 0) { e.preventDefault(); pick(all[active]); }
          else if (e.key === 'Escape') { e.stopPropagation(); setTyped(false); }
        }} />
      {open && (
        <div className="picker-menu address-menu" role="listbox">
          {local.map((l, i) => (
            <button key={`l${i}`} tabIndex={-1} className={i === active ? 'active' : ''} onMouseDown={(e) => e.preventDefault()} onClick={() => pick(l.text)}>
              <span>📍 {oneLine(l.text)}</span><span className="muted small pm-sub">{l.who}’s</span>
            </button>
          ))}
          {all.slice(local.length).map((o, j) => (
            <button key={`o${j}`} tabIndex={-1} className={local.length + j === active ? 'active' : ''} onMouseDown={(e) => e.preventDefault()} onClick={() => pick(o)}>
              <span>🌐 {oneLine(o)}</span>
            </button>
          ))}
          {status === 'loading' && <div className="picker-note muted small">Looking up addresses…</div>}
          {status === 'error' && <div className="picker-note muted small">Couldn’t reach the address lookup (offline?).</div>}
          {!auto && q.length >= 5 && !askOnce && (
            <button className="create small" tabIndex={-1} onMouseDown={(e) => e.preventDefault()} onClick={() => setAskOnce((n) => n + 1)}
              title={`Sends only the address text to ${LOOKUP_HOST} (OpenStreetMap). Turn on automatic lookup in Settings.`}>
              🌐 Look up this address online
            </button>
          )}
          {(auto || askOnce > 0) && online.length > 0 && <div className="picker-note muted small">Addresses © OpenStreetMap contributors, via Photon</div>}
        </div>
      )}
    </div>
  );
}
