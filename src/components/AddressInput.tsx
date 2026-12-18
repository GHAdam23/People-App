import { useEffect, useMemo, useRef, useState } from 'react';
import { useDB } from '../store';

/**
 * Address box with suggestions as you type.
 *
 * - Always: addresses already saved on other people (family at the same house, a shared office…).
 *   Nothing leaves the device for these.
 * - Only if you turn it on (Settings → Address lookup), or ask for one lookup: matches from an
 *   online address search. Only the typed address text is sent — never names or anything else.
 *   Providers: Photon (komoot, OpenStreetMap; no account) or Geoapify (OpenStreetMap plus
 *   OpenAddresses' official address points, so far more house numbers; free key you create).
 *   The key stays on this device: it isn't saved in your data file or shared.
 */

const PREF_KEY = 'people.addressLookup';
const PROVIDER_KEY = 'people.addressProvider';
const GEOAPIFY_KEY = 'people.geoapifyKey';
export const LOOKUP_HOST = 'photon.komoot.io';
export const GEOAPIFY_HOST = 'api.geoapify.com';
export type AddressProvider = 'photon' | 'geoapify';

const ls = (k: string) => { try { return localStorage.getItem(k) || ''; } catch { return ''; } };
const lsSet = (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* storage unavailable */ } };
export const addressProvider = (): AddressProvider => (ls(PROVIDER_KEY) === 'geoapify' && ls(GEOAPIFY_KEY) ? 'geoapify' : 'photon');
export const savedProvider = (): AddressProvider => (ls(PROVIDER_KEY) === 'geoapify' ? 'geoapify' : 'photon');
export const setAddressProvider = (p: AddressProvider) => lsSet(PROVIDER_KEY, p);
export const geoapifyKey = () => ls(GEOAPIFY_KEY);
export const setGeoapifyKey = (k: string) => lsSet(GEOAPIFY_KEY, k.trim());
export const providerHost = () => (addressProvider() === 'geoapify' ? GEOAPIFY_HOST : LOOKUP_HOST);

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

interface GeoapifyResult {
  housenumber?: string; street?: string; name?: string; city?: string; town?: string; village?: string; suburb?: string;
  state?: string; state_code?: string; postcode?: string; country?: string; country_code?: string; address_line1?: string; result_type?: string;
}

/** A Geoapify result, envelope style: "12 Lake Ave" then "Duluth, MN 55802". */
export function formatGeoapify(r: GeoapifyResult): string {
  const street = [r.housenumber, r.street].filter(Boolean).join(' ');
  const line1 = street || r.address_line1 || r.name || '';
  const city = r.city || r.town || r.village || r.suburb || '';
  const us = (r.country_code || '').toLowerCase() === 'us';
  const region = [us ? (r.state_code || r.state) : r.state, r.postcode].filter(Boolean).join(' ');
  let line2 = [city, region].filter(Boolean).join(', ');
  if (!us && r.country) line2 = [line2, r.country].filter(Boolean).join(', ');
  return [line1, line2].filter(Boolean).join('\n');
}

async function lookup(q: string, signal: AbortSignal): Promise<string[]> {
  const text = encodeURIComponent(q.replace(/\s+/g, ' ').trim());
  const opts: RequestInit = { signal, referrerPolicy: 'no-referrer', credentials: 'omit' };
  let out: string[];
  if (addressProvider() === 'geoapify') {
    const res = await fetch(`https://${GEOAPIFY_HOST}/v1/geocode/autocomplete?text=${text}&format=json&limit=6&lang=en&apiKey=${encodeURIComponent(geoapifyKey())}`, opts);
    if (!res.ok) throw new Error(res.status === 401 ? 'key' : String(res.status));
    const data = await res.json() as { results?: GeoapifyResult[] };
    out = (data.results || []).map(formatGeoapify);
  } else {
    const res = await fetch(`https://${LOOKUP_HOST}/api/?limit=6&lang=en&q=${text}`, opts);
    if (!res.ok) throw new Error(String(res.status));
    const data = await res.json() as { features?: { properties: PhotonProps }[] };
    out = (data.features || []).map((f) => formatPhoton(f.properties));
  }
  return [...new Set(out.filter(Boolean))];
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
  const [status, setStatus] = useState<'' | 'loading' | 'error' | 'key'>('');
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
        .catch((e) => { if (e.name !== 'AbortError') { setOnline([]); setStatus(e.message === 'key' ? 'key' : 'error'); } });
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
          {status === 'key' && <div className="picker-note muted small">The Geoapify key in Settings → Address lookup wasn’t accepted.</div>}
          {!auto && q.length >= 5 && !askOnce && (
            <button className="create small" tabIndex={-1} onMouseDown={(e) => e.preventDefault()} onClick={() => setAskOnce((n) => n + 1)}
              title={`Sends only the address text to ${providerHost()}. Turn on automatic lookup in Settings.`}>
              🌐 Look up this address online
            </button>
          )}
          {(auto || askOnce > 0) && online.length > 0 && (
            <div className="picker-note muted small">{addressProvider() === 'geoapify' ? 'Powered by Geoapify · © OpenStreetMap contributors' : 'Addresses © OpenStreetMap contributors, via Photon'}</div>
          )}
        </div>
      )}
    </div>
  );
}
