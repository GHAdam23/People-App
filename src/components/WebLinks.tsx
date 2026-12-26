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

/**
 * Social media and other web links: paste a URL, the site is recognised. A saved link is shown
 * as a link; it only becomes editable after clicking its ✎ pencil, so it can't be changed by accident.
 */
export function WebLinks({ items, onChange }: { items: LabeledValue[]; onChange: (items: LabeledValue[]) => void }) {
  const [editing, setEditing] = useState<string[]>([]);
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
  const edit = (id: string) => { setEditing([...editing, id]); setFocusId(id); };
  const done = (x: LabeledValue) => {
    setEditing(editing.filter((id) => id !== x.id));
    if (!x.value.trim()) onChange(items.filter((y) => y.id !== x.id));
  };
  const add = () => { const id = uid(); onChange([...items, { id, label: '', value: '' }]); edit(id); };
  return (
    <div className="web-links" ref={box}>
      {items.length === 0 && <p className="muted">No links yet. Paste a profile link from Facebook, Instagram, Reddit, Spotify, a website…</p>}
      {items.map((x) => editing.includes(x.id) || !x.value.trim() ? (
        <div className="web-link-row editing" key={x.id}>
          <span className="site-icon" aria-hidden="true">{siteIcon(x.label)}</span>
          <input className="web-link-label" value={x.label} placeholder="Site" aria-label="Site name"
            onChange={(e) => onChange(items.map((y) => (y.id === x.id ? { ...y, label: e.target.value } : y)))}
            onKeyDown={(e) => e.key === 'Enter' && done(x)} />
          <input className="web-link-url" data-id={x.id} type="url" value={x.value} placeholder="Paste a link, e.g. instagram.com/name" aria-label="Link"
            onChange={(e) => setUrl(x, e.target.value)} onKeyDown={(e) => e.key === 'Enter' && done(x)} />
          <button className="icon" title="Done" onClick={() => done(x)}>✓</button>
          <button className="icon" title="Remove link" onClick={() => { setEditing(editing.filter((id) => id !== x.id)); onChange(items.filter((y) => y.id !== x.id)); }}>×</button>
        </div>
      ) : (
        <div className="web-link-row" key={x.id}>
          <span className="site-icon" aria-hidden="true">{siteIcon(x.label)}</span>
          <a className="web-link" href={withScheme(x.value)} target="_blank" rel="noreferrer noopener" title={x.value}>
            <strong>{x.label || siteName(x.value)}</strong> <span className="muted small">{x.value.replace(/^https?:\/\/(www\.)?/, '')}</span>
          </a>
          <button className="icon" title="Edit this link" aria-label={`Edit ${x.label || 'link'}`} onClick={() => edit(x.id)}>✎</button>
        </div>
      ))}
      <button className="primary small" onClick={add}>+ Add link</button>
    </div>
  );
}
