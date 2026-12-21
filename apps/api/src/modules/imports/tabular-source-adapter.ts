import { inflateRawSync } from 'node:zlib';
import { StageError, type ImportKind, type NormalizedSourceRow } from './staging-contract.js';
import { normalizedRowSchemas } from './fixture-source-adapter.js';

export interface ParsedTabular {
  kind: ImportKind;
  source_adapter_version: string;
  contract_version: string;
  metadata: Record<string, unknown>;
  rows: NormalizedSourceRow[];
}

/** Header CANDIDATE UJI: nama field normalized dan alias sumber yang sudah diketahui. */
const aliases: Record<string, string> = {
  'KODE BARANG': 'material_code',
  SATUAN: 'uom',
  'QTY AKHIR': 'system_quantity',
  'QTY TERSEDIA': 'available_quantity',
  INBOUND_REF: 'inbound_source_ref',
  COUNT_STATUS: 'is_counted',
};

const requiredColumns: Record<ImportKind, readonly string[]> = {
  EXPECTED: ['source_ref', 'material_code', 'supplier_code', 'uom', 'requested_date', 'expected_quantity'],
  COMMITMENT: ['inbound_source_ref', 'event_ref', 'event_type', 'promised_date', 'event_at'],
  RECEIVING: ['inbound_source_ref', 'event_ref', 'received_quantity', 'uom', 'received_at', 'is_closing', 'closing_reference'],
  STOCK: ['material_code', 'uom', 'system_quantity'],
  COUNT: ['material_code', 'uom', 'is_counted', 'physical_quantity'],
};

const quantities = new Set(['expected_quantity', 'received_quantity', 'system_quantity', 'available_quantity', 'physical_quantity']);

export class TabularFormatError extends StageError {
  constructor(readonly formatMessage: string) { super('INVALID_FILE'); }
}

function decodeXml(value: string): string {
  return value.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'").replace(/&#(\d+);/g, (_, code: string) => String.fromCodePoint(Number(code)))
    .replace(/&amp;/g, '&');
}

function parseCsv(bytes: Buffer): { rows: string[][]; decimalComma: boolean } {
  let text: string;
  try { text = new TextDecoder('utf-8', { fatal: true }).decode(bytes); }
  catch { throw new TabularFormatError('Simpan CSV dengan encoding UTF-8.'); }
  if (text.includes('\0')) throw new TabularFormatError('Simpan CSV dengan encoding UTF-8.');
  const separatorLine = /^sep=([,;])\r?\n/i.exec(text);
  if (separatorLine) text = text.slice(separatorLine[0].length);
  const headerLine = text.trimStart().split(/\r?\n/, 1)[0];
  const unquotedHeader = headerLine.replace(/"(?:[^"]|"")*"/g, '');
  const delimiter = separatorLine?.[1] ?? (unquotedHeader.includes(';') && !unquotedHeader.includes(',') ? ';' : ',');
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (quoted) {
      if (char === '"') {
        if (text[index + 1] === '"') { field += '"'; index += 1; }
        else quoted = false;
      } else field += char;
    } else if (char === '"') quoted = true;
    else if (char === delimiter) { row.push(field); field = ''; }
    else if (char === '\n') { row.push(field); rows.push(row); row = []; field = ''; }
    else if (char !== '\r') field += char;
  }
  if (quoted) throw new TabularFormatError('Kutip pada file CSV belum ditutup.');
  if (field || row.length) { row.push(field); rows.push(row); }
  return { rows: rows.filter((item) => item.some((cell) => cell.trim() !== '')), decimalComma: delimiter === ';' };
}

function zipEntries(bytes: Buffer): Map<string, Buffer> {
  let eocd = -1;
  for (let index = bytes.length - 22; index >= 0; index -= 1) {
    if (bytes.readUInt32LE(index) === 0x06054b50) { eocd = index; break; }
  }
  if (eocd < 0) throw new StageError('INVALID_FILE');
  const count = bytes.readUInt16LE(eocd + 10);
  let pointer = bytes.readUInt32LE(eocd + 16);
  const entries = new Map<string, Buffer>();
  for (let item = 0; item < count; item += 1) {
    if (bytes.readUInt32LE(pointer) !== 0x02014b50) throw new StageError('INVALID_FILE');
    const method = bytes.readUInt16LE(pointer + 10);
    const compressedSize = bytes.readUInt32LE(pointer + 20);
    const nameLength = bytes.readUInt16LE(pointer + 28);
    const extraLength = bytes.readUInt16LE(pointer + 30);
    const commentLength = bytes.readUInt16LE(pointer + 32);
    const localOffset = bytes.readUInt32LE(pointer + 42);
    const name = bytes.subarray(pointer + 46, pointer + 46 + nameLength).toString('utf8');
    if (bytes.readUInt32LE(localOffset) !== 0x04034b50) throw new StageError('INVALID_FILE');
    const localNameLength = bytes.readUInt16LE(localOffset + 26);
    const localExtraLength = bytes.readUInt16LE(localOffset + 28);
    const start = localOffset + 30 + localNameLength + localExtraLength;
    const raw = bytes.subarray(start, start + compressedSize);
    let content: Buffer;
    try { content = method === 8 ? inflateRawSync(raw) : method === 0 ? Buffer.from(raw) : Buffer.alloc(0); }
    catch { throw new StageError('INVALID_FILE'); }
    if (method !== 0 && method !== 8) throw new StageError('INVALID_FILE');
    entries.set(name, content);
    pointer += 46 + nameLength + extraLength + commentLength;
  }
  return entries;
}

function columnIndex(reference: string): number {
  const letters = (reference.match(/^[A-Z]+/) ?? [''])[0];
  let index = 0;
  for (const char of letters) index = index * 26 + (char.charCodeAt(0) - 64);
  return index - 1;
}

function parseXlsx(bytes: Buffer): string[][] {
  const entries = zipEntries(bytes);
  const shared = withoutSpreadsheetPrefixes(entries.get('xl/sharedStrings.xml')?.toString('utf8') ?? '');
  const strings = [...shared.matchAll(/<si\b[^>]*>([\s\S]*?)<\/si>/g)].map((match) =>
    decodeXml([...match[1].matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map((item) => item[1]).join('')),
  );
  const sheet = entries.get('xl/worksheets/sheet1.xml');
  if (!sheet) throw new StageError('INVALID_FILE');
  const rows: string[][] = [];
  for (const rowMatch of withoutSpreadsheetPrefixes(sheet.toString('utf8')).matchAll(/<row\b[^>]*>([\s\S]*?)<\/row>/g)) {
    const cells: string[] = [];
    let nextColumn = 0;
    for (const cell of rowMatch[1].matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const attrs = cell[1];
      const body = cell[2] ?? '';
      const reference = (attrs.match(/r="([A-Z]+\d+)"/) ?? [])[1] ?? '';
      const index = reference ? columnIndex(reference) : nextColumn;
      nextColumn = index + 1;
      const type = (attrs.match(/t="([^"]+)"/) ?? [])[1] ?? 'n';
      let value = '';
      if (type === 'inlineStr') value = decodeXml([...body.matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map((item) => item[1]).join(''));
      else {
        const raw = (body.match(/<v>([\s\S]*?)<\/v>/) ?? [])[1] ?? '';
        value = type === 's' ? (strings[Number(raw)] ?? '') : decodeXml(raw);
      }
      cells[index] = value;
    }
    while (cells.length && (cells[cells.length - 1] ?? '') === '') cells.pop();
    rows.push(cells.map((cell) => cell ?? ''));
  }
  return rows.filter((item) => item.some((cell) => cell.trim() !== ''));
}

function withoutSpreadsheetPrefixes(xml: string): string {
  return xml.replace(/(<\/?)[\w.-]+:(?=(?:row|c|si|v|t)(?:[\s/>]))/g, '$1');
}

function booleanOf(value: string): boolean | null {
  const normalized = value.trim().toUpperCase();
  if (['TRUE', '1', 'YA', 'YES'].includes(normalized)) return true;
  if (['FALSE', '0', 'TIDAK', 'NO'].includes(normalized)) return false;
  return null;
}

function cellValue(column: string, value: string, decimalComma: boolean): unknown {
  if (['is_closing', 'is_counted'].includes(column)) {
    const token = value.trim().toUpperCase();
    if (column === 'is_counted' && ['COUNTED', 'NOT_COUNTED'].includes(token)) return token === 'COUNTED';
    return booleanOf(value) ?? value;
  }
  if (quantities.has(column) && decimalComma && /^-?\d+,\d+$/.test(value.trim())) return value.trim().replace(',', '.');
  if (['closing_reference', 'physical_quantity', 'available_quantity', 'release_date', 'supersedes_event_ref', 'correction_event_at'].includes(column)) {
    return value.trim() === '' || value.trim().toUpperCase() === 'NULL' ? null : value.trim();
  }
  return value.trim();
}

/** Adapter CANDIDATE UJI untuk berkas CSV UTF-8 dan XLSX (sheet pertama). */
export class TabularSourceAdapter {
  readonly version: string;
  constructor(readonly kind: ImportKind) {
    this.version = kind === 'STOCK' ? 'uji-tabular/stock-0.2' : 'uji-tabular/candidate-0.1';
  }

  parse(bytes: Buffer, component: string, fileName: string, contractVersion: string, metadata: Record<string, unknown>): ParsedTabular {
    const lower = fileName.toLowerCase();
    let table: string[][];
    let decimalComma = false;
    if (lower.endsWith('.csv')) ({ rows: table, decimalComma } = parseCsv(bytes));
    else if (lower.endsWith('.xlsx')) {
      if (bytes.length < 4 || bytes.readUInt32LE(0) !== 0x04034b50) throw new StageError('INVALID_FILE');
      table = parseXlsx(bytes);
    } else throw new StageError('INVALID_FILE');
    const sourceHeader = table[0] ?? [];
    const header = sourceHeader.map((item) => aliases[item.trim().toUpperCase()] ?? item.trim().toLowerCase());
    if (this.kind === 'STOCK' && (header.includes('is_counted') || header.includes('physical_quantity'))) {
      throw new TabularFormatError('Berkas memuat kolom opname. Unggah berkas saldo sistem melalui Impor Stok Sistem dan berkas hitung fisik melalui Impor Hasil Opname.');
    }
    const expected = requiredColumns[this.kind];
    const stockFields = new Set([...requiredColumns.STOCK, 'available_quantity']);
    const missing = expected.filter((column) => !header.includes(column));
    if (missing.length > 0) throw new TabularFormatError(`Header ${this.kind} kurang kolom: ${missing.join(', ')}. Letakkan header pada baris pertama.`);
    if (new Set(header).size !== header.length) throw new TabularFormatError('Header memuat kolom ganda setelah nama kolom disesuaikan.');
    const rows = table.slice(1).map((cells, index): NormalizedSourceRow => {
      const normalized: Record<string, unknown> = {};
      for (const [columnIndex, column] of header.entries()) {
        if (this.kind === 'STOCK' && !stockFields.has(column)) continue;
        if (this.kind === 'EXPECTED' && ['po_ref', 'line_ref'].includes(column)) continue;
        normalized[column] = cellValue(column, cells[columnIndex] ?? '', decimalComma);
      }
      const parsed = normalizedRowSchemas[this.kind].safeParse(normalized);
      if (!parsed.success) {
        const fields = [...new Set(parsed.error.issues.map((issue) => issue.path[0]).filter((field) => typeof field === 'string'))];
        const problem = fields.length > 0 ? `periksa ${fields.join(', ')}` : 'periksa kolom tambahan atau kombinasi nilai yang diwajibkan';
        throw new TabularFormatError(`Data ${this.kind} baris ${index + 1} setelah header tidak valid, ${problem}.`);
      }
      return { row_number: index + 1, component, raw: { header: this.kind === 'STOCK' ? sourceHeader : header, cells }, normalized: parsed.data };
    });
    if (rows.length === 0) throw new StageError('INVALID_FILE');
    return {
      kind: this.kind,
      source_adapter_version: this.version,
      contract_version: contractVersion,
      metadata: { ...metadata, source_adapter_version: this.version, data_status: 'CANDIDATE' },
      rows,
    };
  }
}
