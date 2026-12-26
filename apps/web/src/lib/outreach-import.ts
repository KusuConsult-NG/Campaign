/**
 * Reads a campaign's number list from a CSV (Excel: File → Save As → CSV) or
 * plain text, in the browser, so a 200,000-row file never has to fit in one
 * request. The Outreach page sends the rows in parts.
 */

export interface ImportRow {
  phoneNumber: string;
  fullName?: string;
  state?: string;
  lga?: string;
  preferredLanguage?: string;
}

/** Splits CSV text into rows of cells, honouring quotes ("a, b") and doubled quotes. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  const delimiter = detectDelimiter(text);
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i++;
        } else quoted = false;
      } else cell += ch;
    } else if (ch === '"' && cell === '') quoted = true;
    else if (ch === delimiter) {
      row.push(cell);
      cell = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else cell += ch;
  }
  if (cell !== '' || row.length) {
    row.push(cell);
    rows.push(row);
  }
  return rows.map((r) => r.map((c) => c.trim())).filter((r) => r.some((c) => c !== ''));
}

function detectDelimiter(text: string): string {
  const first = text.slice(0, text.search(/\r?\n|$/));
  const counts = [',', ';', '\t'].map((d) => [d, first.split(d).length] as const);
  counts.sort((a, b) => b[1] - a[1]);
  return counts[0][1] > 1 ? counts[0][0] : ',';
}

const HEADERS: Record<keyof ImportRow, RegExp> = {
  phoneNumber: /^(phone|phone ?number|mobile|mobile ?number|msisdn|number|tel|telephone|gsm|contact)$/i,
  fullName: /^(name|full ?name|fullname|citizen|first ?name)$/i,
  state: /^state$/i,
  lga: /^(lga|local ?government|local ?government ?area)$/i,
  preferredLanguage: /^(language|preferred ?language|lang)$/i,
};

/** Looks like a Nigerian or international phone number (digits, spaces, dashes, a leading +). */
export function looksLikePhone(value: string): boolean {
  const digits = value.replace(/[\s\-().]/g, '');
  return /^\+?[0-9]{10,15}$/.test(digits);
}

/** Turns CSV or pasted text into rows. Uses a header row when there is one; otherwise the first phone-like cell of each line. */
export function rowsFromText(text: string): ImportRow[] {
  const table = parseCsv(text);
  if (!table.length) return [];
  const header = table[0].map((h) => h.replace(/^\uFEFF/, '').trim());
  const columns: Partial<Record<keyof ImportRow, number>> = {};
  for (const key of Object.keys(HEADERS) as Array<keyof ImportRow>) {
    const index = header.findIndex((h) => HEADERS[key].test(h));
    if (index >= 0) columns[key] = index;
  }
  if (columns.phoneNumber !== undefined) {
    return table.slice(1).flatMap((cells) => {
      const phone = cells[columns.phoneNumber!] ?? '';
      if (!phone) return [];
      const pick = (key: keyof ImportRow) => (columns[key] !== undefined ? cells[columns[key]!] || undefined : undefined);
      return [{ phoneNumber: phone, fullName: pick('fullName'), state: pick('state'), lga: pick('lga'), preferredLanguage: pick('preferredLanguage') }];
    });
  }
  // No header: every phone-like cell (a pasted list may hold several per line).
  return table.flatMap((cells) => cells.filter(looksLikePhone).map((phoneNumber) => ({ phoneNumber })));
}

export function chunk<T>(items: T[], size: number): T[][] {
  const parts: T[][] = [];
  for (let i = 0; i < items.length; i += size) parts.push(items.slice(i, i + size));
  return parts;
}
