import { newPerson } from './defaults';
import { SHARE_FORMAT, type ShareFile } from './share';
import type { LabeledValue, Person } from './types';
import { imageToThumb, nowStamp, uid } from './util';

/**
 * Contacts from a vCard file (.vcf): what iPhone Contacts, iCloud.com, Google Contacts,
 * Outlook and Android export. Photos stored inside the file come along; a photo that's only
 * a web link (Google's export does this) is skipped. Read entirely on this device.
 */

interface Prop { name: string; group: string; params: Record<string, string[]>; value: string }

/** Unfold lines (a line starting with a space continues the previous one) and split properties. */
function props(card: string): Prop[] {
  const raw = card.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n');
  const lines: string[] = [];
  for (const l of raw) {
    const prev = lines.length - 1;
    if ((l.startsWith(' ') || l.startsWith('\t')) && prev >= 0) lines[prev] += l.slice(1);
    // quoted-printable soft line break: "=" at the end joins the next line
    else if (prev >= 0 && /QUOTED-PRINTABLE/i.test(lines[prev].split(':')[0]) && lines[prev].endsWith('=')) lines[prev] = lines[prev].slice(0, -1) + l;
    else lines.push(l);
  }
  const out: Prop[] = [];
  for (const line of lines) {
    const i = line.indexOf(':');
    if (i < 0) continue;
    const [head, ...paramParts] = line.slice(0, i).split(';');
    const dot = head.lastIndexOf('.');
    const params: Record<string, string[]> = {};
    for (const p of paramParts) {
      const [k, v] = p.includes('=') ? p.split('=') : ['TYPE', p];
      params[k.toUpperCase()] = [...(params[k.toUpperCase()] || []), ...v.replace(/"/g, '').split(',').map((x) => x.trim())];
    }
    let value = line.slice(i + 1);
    if (params.ENCODING?.some((e) => /quoted-printable/i.test(e))) value = decodeQP(value);
    out.push({ name: head.slice(dot + 1).toUpperCase(), group: dot > 0 ? head.slice(0, dot).toLowerCase() : '', params, value });
  }
  return out;
}

function decodeQP(s: string): string {
  const bytes: number[] = [];
  for (let i = 0; i < s.length; i++) {
    if (s[i] === '=' && /^[0-9A-F]{2}$/i.test(s.slice(i + 1, i + 3))) { bytes.push(parseInt(s.slice(i + 1, i + 3), 16)); i += 2; }
    else bytes.push(s.charCodeAt(i));
  }
  return new TextDecoder().decode(new Uint8Array(bytes));
}

const unescape = (s: string) => s.replace(/\\n/gi, '\n').replace(/\\([,;\\])/g, '$1').trim();
/** Split a structured value on unescaped ";". */
const parts = (s: string) => s.split(/(?<!\\);/).map(unescape);

const LABELS: Record<string, string> = {
  CELL: 'Mobile', IPHONE: 'Mobile', MOBILE: 'Mobile', HOME: 'Home', WORK: 'Work', MAIN: 'Main', FAX: 'Fax', PAGER: 'Pager', OTHER: 'Other', INTERNET: '', PREF: '', VOICE: '',
};
function labelOf(p: Prop, all: Prop[], fallback: string): string {
  // Apple keeps custom labels in a grouped X-ABLabel: "item1.X-ABLabel:_$!<Mobile>!$_"
  const ab = p.group && all.find((x) => x.group === p.group && x.name === 'X-ABLABEL');
  if (ab) return ab.value.replace(/^_\$!<(.*)>!\$_$/, '$1');
  for (const t of p.params.TYPE || []) {
    const l = LABELS[t.toUpperCase()];
    if (l) return l;
  }
  return fallback;
}

function birthday(v: string): string {
  const s = v.trim().replace(/T.*$/, '');
  let m = s.match(/^(\d{4})-?(\d{2})-?(\d{2})$/);
  if (m) return m[1] === '1604' || m[1] === '0000' ? `--${m[2]}-${m[3]}` : `${m[1]}-${m[2]}-${m[3]}`; // Apple uses 1604 for "no year"
  m = s.match(/^--(\d{2})-?(\d{2})$/);
  return m ? `--${m[1]}-${m[2]}` : '';
}

function address(v: string): string {
  const [, ext, street, city, region, code, country] = parts(v);
  const line2 = [city, [region, code].filter(Boolean).join(' ')].filter(Boolean).join(', ');
  const c = /^(us|usa|united states( of america)?)$/i.test(country || '') ? '' : country;
  return [[street, ext].filter(Boolean).join(' '), line2, c].filter(Boolean).join('\n');
}

const SITES: [RegExp, string][] = [[/facebook/i, 'Facebook'], [/instagram/i, 'Instagram'], [/linkedin/i, 'LinkedIn'], [/twitter|x\.com/i, 'X'], [/tiktok/i, 'TikTok']];

export interface VCardResult { people: Person[]; skippedPhotoLinks: number }

/** Parse a .vcf file's text. Async because embedded photos are shrunk to thumbnails. */
export async function parseVCards(text: string): Promise<VCardResult> {
  const cards = text.split(/BEGIN:VCARD/i).slice(1).map((c) => c.split(/END:VCARD/i)[0]);
  const people: Person[] = [];
  let skippedPhotoLinks = 0;
  for (const card of cards) {
    const ps = props(card);
    const get = (n: string) => ps.find((p) => p.name === n);
    const all = (n: string) => ps.filter((p) => p.name === n);
    const n = get('N') ? parts(get('N')!.value) : [];
    let [last, first, middle, prefix, suffix] = [n[0] || '', n[1] || '', n[2] || '', n[3] || '', n[4] || ''];
    const fn = get('FN') ? unescape(get('FN')!.value) : '';
    const org = get('ORG') ? parts(get('ORG')!.value)[0] : '';
    if (!first && !last) {
      if (fn && fn !== org) { const w = fn.split(/\s+/); first = w.shift() || ''; last = w.join(' '); }
      else if (!org) continue;
    }
    const lv = (label: string, value: string): LabeledValue => ({ id: uid(), label, value });
    const custom: LabeledValue[] = [];
    const title = get('TITLE') ? unescape(get('TITLE')!.value) : '';
    if (title) custom.push(lv('Job title', title));
    if (org) custom.push(lv('Company', org));
    const links: LabeledValue[] = [];
    for (const u of [...all('URL'), ...all('X-SOCIALPROFILE')]) {
      const url = unescape(u.value).replace(/^x-apple:/, '');
      if (!/^https?:\/\//i.test(url) && !/\./.test(url)) continue;
      links.push(lv(SITES.find(([re]) => re.test(url))?.[1] || labelOf(u, ps, 'Website'), /^https?:/i.test(url) ? url : `https://${url}`));
    }
    let photo = '';
    const ph = get('PHOTO');
    if (ph) {
      const v = ph.value.trim();
      try {
        if (/^data:image\//i.test(v)) photo = await imageToThumb(await (await fetch(v)).blob());
        else if (/^https?:/i.test(v)) skippedPhotoLinks++;
        else if (v) {
          const type = (ph.params.TYPE || ph.params.MEDIATYPE || ['jpeg'])[0].replace(/^image\//i, '').toLowerCase();
          const bin = Uint8Array.from(atob(v.replace(/\s/g, '')), (c) => c.charCodeAt(0));
          photo = await imageToThumb(new Blob([bin], { type: `image/${type === 'jpg' ? 'jpeg' : type}` }));
        }
      } catch { /* unreadable photo: skip it */ }
    }
    people.push(newPerson({
      id: uid(),
      firstName: first || org, lastName: first ? last : '', middleName: middle, title: prefix, suffix,
      nickname: get('NICKNAME') ? unescape(get('NICKNAME')!.value).split(',')[0] : '',
      birthday: get('BDAY') ? birthday(get('BDAY')!.value) : '',
      phones: all('TEL').map((p) => lv(labelOf(p, ps, 'Phone'), unescape(p.value).replace(/^tel:/i, ''))).filter((x) => x.value),
      emails: all('EMAIL').map((p) => lv(labelOf(p, ps, 'Personal'), unescape(p.value))).filter((x) => x.value),
      addresses: all('ADR').map((p) => lv(labelOf(p, ps, 'Home'), address(p.value))).filter((x) => x.value),
      links, customFields: custom, photo,
      notes: get('NOTE') ? unescape(get('NOTE')!.value) : '',
      met: true,
    }));
  }
  return { people, skippedPhotoLinks };
}

export const isVCard = (text: string) => /BEGIN:VCARD/i.test(text.slice(0, 2000));

/** Wrap contacts as a share file so the shared-people import dialog can bring them in. */
export function vcardShareFile(people: Person[]): ShareFile {
  return {
    format: SHARE_FORMAT, version: 1, exportedAt: nowStamp(), source: 'vcard',
    people, relationships: [], tags: [], places: [], lanes: [], timeline: [], relationshipTypes: [], eventTypes: [],
  };
}
