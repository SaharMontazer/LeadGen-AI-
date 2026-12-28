export interface CsvMapping {
  companyName: number;
  contactName: number;
  firstName: number;
  lastName: number;
  jobTitle: number;
  businessEmail: number;
  website: number;
  linkedInUrl: number;
  industry: number;
  location: number;
  qualificationScore: number;
  notes: number;
}

export function detectDelimiter(sampleLine: string): ',' | ';' | '\t' {
  let commas = 0;
  let semis = 0;
  let tabs = 0;
  let inQuotes = false;
  for (let i = 0; i < sampleLine.length; i += 1) {
    const ch = sampleLine[i];
    if (ch === '"') inQuotes = !inQuotes;
    else if (!inQuotes) {
      if (ch === ',') commas += 1;
      else if (ch === ';') semis += 1;
      else if (ch === '\t') tabs += 1;
    }
  }
  if (tabs > commas && tabs >= semis) return '\t';
  if (semis > commas) return ';';
  return ',';
}

export function parseCsvText(raw: string): { headers: string[]; rows: string[][] } {
  const text = raw.replace(/^\uFEFF/, '').trim();
  if (!text) return { headers: [], rows: [] };

  const firstNewline = text.search(/\r?\n/);
  const headerSample = firstNewline >= 0 ? text.slice(0, firstNewline) : text;
  const delimiter = detectDelimiter(headerSample);

  const parsedRows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === delimiter) {
      row.push(field.trim());
      field = '';
    } else if (ch === '\r' || ch === '\n') {
      if (ch === '\r' && text[i + 1] === '\n') i += 1;
      row.push(field.trim());
      field = '';
      if (row.some((cell) => cell.length > 0)) {
        parsedRows.push(row);
      }
      row = [];
    } else {
      field += ch;
    }
  }

  if (field.length > 0 || row.length > 0) {
    row.push(field.trim());
    if (row.some((cell) => cell.length > 0)) {
      parsedRows.push(row);
    }
  }

  if (parsedRows.length === 0) return { headers: [], rows: [] };
  const headers = parsedRows[0].map((h, idx) => h || `Column ${idx + 1}`);
  const rows = parsedRows.slice(1).map((r) => headers.map((_, idx) => r[idx] ?? ''));
  return { headers, rows };
}

export function findHeaderIndex(headers: string[], candidates: string[]): number {
  const normalized = headers.map((h) => h.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim());
  for (const cand of candidates) {
    const exact = normalized.findIndex((h) => h === cand);
    if (exact >= 0) return exact;
  }
  for (const cand of candidates) {
    const partial = normalized.findIndex((h) => h.includes(cand));
    if (partial >= 0) return partial;
  }
  return -1;
}

export function autoDetectCsvMapping(headers: string[]): CsvMapping {
  const contactName = findHeaderIndex(headers, [
    'contact name',
    'full name',
    'lead name',
    'prospect name',
    'person name',
    'name',
  ]);
  return {
    companyName: findHeaderIndex(headers, [
      'company name',
      'company',
      'organization',
      'account name',
      'account',
      'business',
      'brand',
    ]),
    contactName,
    firstName: findHeaderIndex(headers, ['first name', 'firstname', 'given name']),
    lastName: findHeaderIndex(headers, ['last name', 'lastname', 'surname', 'family name']),
    jobTitle: findHeaderIndex(headers, [
      'job title',
      'title',
      'role',
      'position',
      'headline',
      'designation',
    ]),
    businessEmail: findHeaderIndex(headers, [
      'business email',
      'work email',
      'email address',
      'email',
      'e mail',
    ]),
    website: findHeaderIndex(headers, [
      'company website',
      'website',
      'domain',
      'web',
      'site',
      'url',
    ]),
    linkedInUrl: findHeaderIndex(headers, [
      'personal linkedin url',
      'linkedin url',
      'linkedin profile',
      'linkedin',
    ]),
    industry: findHeaderIndex(headers, ['industry', 'sector', 'vertical', 'category', 'niche']),
    location: findHeaderIndex(headers, ['location', 'city', 'country', 'region', 'state']),
    qualificationScore: findHeaderIndex(headers, [
      'qualification score',
      'fit score',
      'score',
      'fit',
    ]),
    notes: findHeaderIndex(headers, ['notes', 'note', 'summary', 'description', 'comments']),
  };
}
