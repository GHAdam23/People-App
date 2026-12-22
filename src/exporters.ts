import type { Person } from './types';

// ---- vCard (.vcf) -----------------------------------------------------------------------

const esc = (s: string) => s.replace(/\\/g, '\\\\').replace(/\n/g, '\\n').replace(/([,;])/g, '\\$1');
const TYPE: Record<string, string> = { mobile: 'CELL', cell: 'CELL', home: 'HOME', work: 'WORK', main: 'MAIN', fax: 'FAX', personal: 'HOME' };
const typeOf = (label: string) => TYPE[label.trim().toLowerCase()] || '';

/** Fold lines longer than 75 characters, as the vCard spec asks. */
const fold = (line: string) => line.length <= 75 ? line : line.match(/.{1,74}/g)!.join('\r\n ');

/** vCard 3.0 for each person: opens in iPhone/Mac Contacts, Google Contacts, Outlook, Android. */
export function peopleToVCard(people: Person[]): string {
  const cards = people.filter((p) => p.kind !== 'pet').map((p) => {
    const L: string[] = ['BEGIN:VCARD', 'VERSION:3.0'];
    L.push(`N:${[p.lastName, p.firstName, p.middleName, p.title, p.suffix].map((x) => esc(x || '')).join(';')}`);
    L.push(`FN:${esc([p.title, p.firstName, p.middleName, p.lastName, p.suffix].filter(Boolean).join(' ') || p.nickname || 'Unnamed')}`);
    if (p.nickname) L.push(`NICKNAME:${esc(p.nickname)}`);
    if (p.birthday && !p.birthdayPrecision) { // a year-only birthday isn't a vCard date
      const md = p.birthday.match(/^--(\d\d)-(\d\d)$/);
      L.push(md ? `BDAY;X-APPLE-OMIT-YEAR=1604:1604-${md[1]}-${md[2]}` : `BDAY:${p.birthday}`);
    }
    for (const x of p.phones) if (x.value) L.push(`TEL${typeOf(x.label) ? `;TYPE=${typeOf(x.label)}` : ''}:${esc(x.value)}`);
    for (const x of p.emails) if (x.value) L.push(`EMAIL;TYPE=INTERNET${typeOf(x.label) ? `,${typeOf(x.label)}` : ''}:${esc(x.value)}`);
    for (const x of p.addresses) {
      if (!x.value) continue;
      // Our addresses are free text: "street\ncity, ST zip" — put line 1 as street, the rest as city/region when it reads that way.
      const [street, ...rest] = x.value.split('\n');
      const m = rest.join(', ').match(/^(.*?),\s*([A-Za-z .]+?)\s+(\d{5}(?:-\d{4})?)?$/);
      const adr = m ? ['', '', street, m[1], m[2], m[3] || '', ''] : ['', '', x.value, '', '', '', ''];
      L.push(`ADR${typeOf(x.label) ? `;TYPE=${typeOf(x.label)}` : ''}:${adr.map(esc).join(';')}`);
    }
    const company = p.customFields?.find((c) => /^company|organi[sz]ation|employer$/i.test(c.label));
    const job = p.customFields?.find((c) => /job|title|role/i.test(c.label));
    if (company) L.push(`ORG:${esc(company.value)}`);
    if (job) L.push(`TITLE:${esc(job.value)}`);
    for (const l of p.links || []) if (l.value) L.push(`URL:${l.value}`);
    if (p.notes) L.push(`NOTE:${esc(p.notes)}`);
    const photo = p.photo?.match(/^data:image\/(\w+);base64,(.+)$/);
    if (photo) L.push(`PHOTO;ENCODING=b;TYPE=${photo[1].toUpperCase() === 'JPG' ? 'JPEG' : photo[1].toUpperCase()}:${photo[2]}`);
    L.push('END:VCARD');
    return L.map(fold).join('\r\n');
  });
  return cards.join('\r\n') + '\r\n';
}

// ---- Excel (.xlsx) ------------------------------------------------------------------------

const CRC = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; }
  return t;
})();
function crc32(b: Uint8Array) { let c = 0xffffffff; for (const x of b) c = CRC[(c ^ x) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }

/** A minimal zip (stored, no compression) — all an .xlsx needs. */
function zip(files: { name: string; data: string }[]): Uint8Array {
  const enc = new TextEncoder();
  const parts: Uint8Array[] = [], central: Uint8Array[] = [];
  let offset = 0;
  for (const f of files) {
    const name = enc.encode(f.name), data = enc.encode(f.data), crc = crc32(data);
    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true); local.setUint16(4, 20, true); local.setUint16(8, 0, true);
    local.setUint32(14, crc, true); local.setUint32(18, data.length, true); local.setUint32(22, data.length, true);
    local.setUint16(26, name.length, true);
    parts.push(new Uint8Array(local.buffer), name, data);
    const c = new DataView(new ArrayBuffer(46));
    c.setUint32(0, 0x02014b50, true); c.setUint16(4, 20, true); c.setUint16(6, 20, true);
    c.setUint32(16, crc, true); c.setUint32(20, data.length, true); c.setUint32(24, data.length, true);
    c.setUint16(28, name.length, true); c.setUint32(42, offset, true);
    central.push(new Uint8Array(c.buffer), name);
    offset += 30 + name.length + data.length;
  }
  const size = central.reduce((n, x) => n + x.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true); end.setUint16(8, files.length, true); end.setUint16(10, files.length, true);
  end.setUint32(12, size, true); end.setUint32(16, offset, true);
  const all = [...parts, ...central, new Uint8Array(end.buffer)];
  const out = new Uint8Array(all.reduce((n, x) => n + x.length, 0));
  let i = 0;
  for (const x of all) { out.set(x, i); i += x.length; }
  return out;
}

const xml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
  // characters Excel refuses inside XML
  .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '');
const colName = (i: number) => { let s = ''; i++; while (i) { const m = (i - 1) % 26; s = String.fromCharCode(65 + m) + s; i = Math.floor((i - 1) / 26); } return s; };

/** One sheet with a bold, frozen header row. Opens in Excel, Numbers, Google Sheets, LibreOffice. */
export function tableToXlsx(head: string[], rows: string[][], sheet = 'People'): Blob {
  const cell = (v: string, r: number, c: number, s = 0) =>
    `<c r="${colName(c)}${r}" t="inlineStr"${s ? ` s="${s}"` : ''}><is><t xml:space="preserve">${xml(v)}</t></is></c>`;
  const body = [head, ...rows].map((row, r) => `<row r="${r + 1}">${row.map((v, c) => cell(v, r + 1, c, r === 0 ? 1 : 0)).join('')}</row>`).join('');
  const widths = head.map((h, c) => Math.min(50, Math.max(h.length, ...rows.map((r) => Math.max(...(r[c] || '').split('\n').map((l) => l.length)))) + 2));
  const files = [
    { name: '[Content_Types].xml', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>' },
    { name: '_rels/.rels', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>' },
    { name: 'xl/workbook.xml', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="${xml(sheet)}" sheetId="1" r:id="rId1"/></sheets></workbook>` },
    { name: 'xl/_rels/workbook.xml.rels', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>' },
    { name: 'xl/styles.xml', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf/></cellStyleXfs><cellXfs count="2"><xf xfId="0"/><xf fontId="1" applyFont="1" xfId="0"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>' },
    { name: 'xl/worksheets/sheet1.xml', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols>${widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('')}</cols><sheetData>${body}</sheetData></worksheet>` },
  ];
  return new Blob([zip(files) as BlobPart], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
}
