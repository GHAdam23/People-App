import { useEffect, useRef, useState } from 'react';
import type { LabeledValue } from '../types';
import { uid } from '../util';

/** Known sites, recognised from a pasted URL. */
const SITES: { name: string; hosts: RegExp; icon: string }[] = [
  { name: 'Facebook', hosts: /(^|\.)(facebook\.com|fb\.com|fb\.me)$/, icon: 'f' },
  { name: 'Instagram', hosts: /(^|\.)instagram\.com$/, icon: '◎' },
  { name: 'X / Twitter', hosts: /(^|\.)(twitter\.com|x\.com)$/, icon: '𝕏' },
  { name: 'Threads', hosts: /(^|\.)threads\.(net|com)$/, icon: '@' },
  { name: 'Bluesky', hosts: /(^|\.)bsky\.(app|social)$/, icon: '🦋' },
  { name: 'Mastodon', hosts: /(^|\.)(mastodon\.[a-z.]+|mstdn\.[a-z.]+)$/, icon: '🐘' },
  { name: 'LinkedIn', hosts: /(^|\.)linkedin\.com$/, icon: 'in' },
  { name: 'TikTok', hosts: /(^|\.)tiktok\.com$/, icon: '♪' },
  { name: 'YouTube', hosts: /(^|\.)(youtube\.com|youtu\.be)$/, icon: '▶' },
  { name: 'Reddit', hosts: /(^|\.)reddit\.com$/, icon: '👽' },
  { name: 'Spotify', hosts: /(^|\.)spotify\.com$/, icon: '♫' },
  { name: 'SoundCloud', hosts: /(^|\.)soundcloud\.com$/, icon: '☁' },
  { name: 'Pinterest', hosts: /(^|\.)pinterest\.[a-z.]+$/, icon: 'P' },
  { name: 'Snapchat', hosts: /(^|\.)snapchat\.com$/, icon: '👻' },
  { name: 'GitHub', hosts: /(^|\.)github\.com$/, icon: '⌥' },
  { name: 'Strava', hosts: /(^|\.)strava\.com$/, icon: '🏃' },
  { name: 'Goodreads', hosts: /(^|\.)goodreads\.com$/, icon: '📚' },
  { name: 'Venmo', hosts: /(^|\.)venmo\.com$/, icon: 'V' },
  { name: 'WhatsApp', hosts: /(^|\.)(wa\.me|whatsapp\.com)$/, icon: '✆' },
];

function hostOf(url: string): string {
  try { return new URL(withScheme(url)).hostname.replace(/^www\./, '').toLowerCase(); } catch { return ''; }
}
const withScheme = (url: string) => (/^[a-z][a-z0-9+.-]*:/i.test(url.trim()) ? url.trim() : `https://${url.trim()}`);

/** "Instagram" for an instagram.com link, otherwise the site's name ("example.com"). */
export function siteName(url: string): string {
  const h = hostOf(url);
  if (!h) return '';
  return SITES.find((s) => s.hosts.test(h))?.name || h;
}
const siteIcon = (label: string) => SITES.find((s) => s.name === label)?.icon || '🔗';

/** Social media and other web links: paste a URL, the site is recognised. */
export function WebLinks({ items, onChange }: { items: LabeledValue[]; onChange: (items: LabeledValue[]) => void }) {
  const [focusId, setFocusId] = useState('');
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (focusId) box.current?.querySelector<HTMLInputElement>(`[data-id="${focusId}"]`)?.focus();
  }, [focusId]);
  // The label follows the URL until someone edits the label by hand.
  const setUrl = (x: LabeledValue, value: string) => {
    const auto = !x.label || x.label === siteName(x.value);
    onChange(items.map((y) => (y.id === x.id ? { ...y, value, label: auto ? siteName(value) : y.label } : y)));
  };
  const add = () => { const id = uid(); onChange([...items, { id, label: '', value: '' }]); setFocusId(id); };
  return (
    <div className="web-links" ref={box}>
      {items.length === 0 && <p className="muted">No links yet. Paste a profile link from Facebook, Instagram, Reddit, Spotify, a website…</p>}
      {items.map((x) => (
        <div className="web-link-row" key={x.id}>
          <span className="site-icon" aria-hidden="true">{siteIcon(x.label)}</span>
          <input className="web-link-label" value={x.label} placeholder="Site" aria-label="Site name"
            onChange={(e) => onChange(items.map((y) => (y.id === x.id ? { ...y, label: e.target.value } : y)))} />
          <input className="web-link-url" data-id={x.id} type="url" value={x.value} placeholder="Paste a link, e.g. instagram.com/name" aria-label="Link"
            onChange={(e) => setUrl(x, e.target.value)} onBlur={() => { if (!x.value.trim() && !x.label.trim()) onChange(items.filter((y) => y.id !== x.id)); }} />
          {x.value.trim() && <a className="icon" href={withScheme(x.value)} target="_blank" rel="noreferrer noopener" title={`Open ${x.label || 'link'}`}>↗</a>}
          <button className="icon" title="Remove link" onClick={() => onChange(items.filter((y) => y.id !== x.id))}>×</button>
        </div>
      ))}
      <button className="link" onClick={add}>+ Add link</button>
    </div>
  );
}
