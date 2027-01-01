import { StageError, type ImportKind, type NormalizedSourceRow } from './staging-contract.js';
import { normalizedRowSchemas, sourceDecimal } from '../import-validation/normalized-row-schemas.js';
import { readWorkbookEntries } from './xlsx-archive.js';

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
  'JENIS BARIS': 'row_type',
};

const requiredColumns: Record<ImportKind, readonly string[]> = {
  EXPECTED: ['source_ref', 'material_code', 'supplier_code', 'uom', 'requested_date', 'expected_quantity'],
  COMMITMENT: ['inbound_source_ref', 'event_ref', 'event_type', 'promised_date', 'event_at'],
  RECEIVING: ['inbound_source_ref', 'event_ref', 'received_quantity', 'uom', 'received_at', 'is_closing', 'closing_reference'],
  STOCK: ['material_code', 'uom', 'system_quantity'],
  COUNT: ['material_code', 'uom', 'is_counted', 'physical_quantity'],
};

const quantities = new Set(['expected_quantity', 'received_quantity', 'system_quantity', 'available_quantity', 'physical_quantity',
  'inspection_inspected_quantity', 'inspection_good_quantity', 'inspection_damaged_quantity']);
const inspectionColumns = new Map([
  ['inspection_ref', 'inspection_ref'], ['inspection_evidence_ref', 'evidence_ref'], ['inspection_at', 'inspected_at'],
  ['inspection_inspected_quantity', 'inspected_quantity'], ['inspection_good_quantity', 'good_quantity'],
  ['inspection_damaged_quantity', 'damaged_quantity'],
]);

export class TabularFormatError extends StageError {
  constructor(readonly formatMessage: string) { super('INVALID_FILE'); }
}

function decodeXml(value: string): string {
  return value.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'").replace(/&#(x[0-9a-f]+|\d+);/gi, (_, code: string) => {
      const point = /^x/i.test(code) ? Number.parseInt(code.slice(1), 16) : Number(code);
      if (point > 0x10ffff || point === 0 || (point >= 0xd800 && point <= 0xdfff)) throw new StageError('INVALID_FILE');
      return String.fromCodePoint(point);
    })
    .replace(/&amp;/g, '&');
}

interface TabularRow { cells: string[]; physicalRow: number }

function parseCsv(bytes: Buffer): { rows: TabularRow[]; decimalComma: boolean } {
  let text: string;
  try { text = new TextDecoder('utf-8', { fatal: true }).decode(bytes); }
  catch { throw new TabularFormatError('Simpan CSV dengan encoding UTF-8.'); }
  if (text.includes('\0')) throw new TabularFormatError('Simpan CSV dengan encoding UTF-8.');
  const separatorLine = /^sep=([,;])\r?\n/i.exec(text);
  if (separatorLine) text = text.slice(separatorLine[0].length);
  const headerLine = text.trimStart().split(/\r?\n/, 1)[0];
  const unquotedHeader = headerLine.replace(/"(?:[^"]|"")*"/g, '');
  const delimiter = separatorLine?.[1] ?? (unquotedHeader.includes(';') && !unquotedHeader.includes(',') ? ';' : ',');
  const rows: TabularRow[] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  let quoteClosed = false;
  let line = separatorLine ? 2 : 1;
  let physicalRow = line;
  const finishRow = () => {
    row.push(field);
    if (row.some((cell) => cell.trim() !== '')) rows.push({ cells: row, physicalRow });
    row = [];
    field = '';
    quoteClosed = false;
  };
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (quoted) {
      if (char === '"') {
        if (text[index + 1] === '"') { field += '"'; index += 1; }
        else { quoted = false; quoteClosed = true; }
      } else field += char;
      if (char === '\n') line += 1;
    } else if (char === '\n') {
      finishRow();
      physicalRow = ++line;
    } else if (char === delimiter) { row.push(field); field = ''; quoteClosed = false; }
    else if (char === '\r' && text[index + 1] === '\n') continue;
    else if (char === '"' && field === '' && !quoteClosed) quoted = true;
    else if (char === '"' || char === '\r' || quoteClosed) throw new TabularFormatError('Susunan kutip CSV tidak sah.');
    else field += char;
  }
  if (quoted) throw new TabularFormatError('Kutip pada file CSV belum ditutup.');
  if (field || row.length) finishRow();
  return { rows, decimalComma: delimiter === ';' };
}

function columnIndex(reference: string): number {
  const letters = (reference.match(/^[A-Z]+/) ?? [''])[0];
  let index = 0;
  for (const char of letters) index = index * 26 + (char.charCodeAt(0) - 64);
  return index - 1;
}

function xmlAttribute(attributes: string, name: string): string | undefined {
  const value = new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`).exec(attributes);
  return value ? decodeXml(value[1] ?? value[2]) : undefined;
}

function parseXlsx(bytes: Buffer): TabularRow[] {
  const metadata = readWorkbookEntries(bytes, new Set(['xl/workbook.xml', 'xl/_rels/workbook.xml.rels']));
  const workbook = metadata.get('xl/workbook.xml')?.toString('utf8') ?? '';
  const relationships = metadata.get('xl/_rels/workbook.xml.rels')?.toString('utf8') ?? '';
  const firstSheet = /<(?:[\w.-]+:)?sheet\b([^>]*)>/.exec(workbook)?.[1] ?? '';
  const relationshipId = xmlAttribute(firstSheet, '[\\w.-]+:id');
  const relationship = [...relationships.matchAll(/<(?:[\w.-]+:)?Relationship\b([^>]*)>/g)]
    .map((match) => match[1]).find((attributes) => relationshipId && xmlAttribute(attributes, 'Id') === relationshipId);
  const target = relationship && (xmlAttribute(relationship, 'TargetMode') ?? 'Internal') === 'Internal' &&
    xmlAttribute(relationship, 'Type')?.endsWith('/worksheet') && xmlAttribute(relationship, 'Target');
  if (!target || !/^(?:\/xl\/)?worksheets\/[A-Za-z0-9_.-]+\.xml$/.test(target)) throw new StageError('INVALID_FILE');
  const sheetPath = target.startsWith('/') ? target.slice(1) : `xl/${target}`;
  const metadataSize = [...metadata.values()].reduce((size, entry) => size + entry.length, 0);
  const entries = readWorkbookEntries(bytes, new Set([sheetPath, 'xl/sharedStrings.xml']), metadataSize);
  const sheet = entries.get(sheetPath);
  if (!sheet) throw new StageError('INVALID_FILE');
  const shared = withoutSpreadsheetPrefixes(entries.get('xl/sharedStrings.xml')?.toString('utf8') ?? '');
  const strings = [...shared.matchAll(/<si\b[^>]*>([\s\S]*?)<\/si>/g)].map((match) =>
    decodeXml([...match[1].matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map((item) => item[1]).join('')),
  );
  const rows: TabularRow[] = [];
  let physicalRow = 0;
  for (const rowMatch of withoutSpreadsheetPrefixes(sheet.toString('utf8')).matchAll(/<row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/row>)/g)) {
    const rowReference = xmlAttribute(rowMatch[1], 'r');
    if (rowReference !== undefined && !/^[1-9]\d{0,6}$/.test(rowReference)) throw new StageError('INVALID_FILE');
    const nextRow = rowReference === undefined ? physicalRow + 1 : Number(rowReference);
    if (nextRow <= physicalRow || nextRow > 1_048_576) throw new StageError('INVALID_FILE');
    physicalRow = nextRow;
    const cells: string[] = [];
    let nextColumn = 0;
    for (const cell of (rowMatch[2] ?? '').matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const attrs = cell[1];
      const body = cell[2] ?? '';
      const reference = xmlAttribute(attrs, 'r');
      if (reference !== undefined && (!/^[A-Z]{1,3}[1-9]\d{0,6}$/.test(reference) ||
          Number(reference.replace(/^[A-Z]+/, '')) !== physicalRow)) throw new StageError('INVALID_FILE');
      const index = reference ? columnIndex(reference) : nextColumn;
      if (index < 0 || index >= 16_384 || cells[index] !== undefined) throw new StageError('INVALID_FILE');
      nextColumn = index + 1;
      const type = (attrs.match(/t="([^"]+)"/) ?? [])[1] ?? 'n';
      let value = '';
      if (type === 'inlineStr') value = decodeXml([...body.matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map((item) => item[1]).join(''));
      else {
        const raw = (body.match(/<v>([\s\S]*?)<\/v>/) ?? [])[1] ?? '';
        if (type === 's' && (!/^\d+$/.test(raw) || strings[Number(raw)] === undefined)) {
          throw new StageError('INVALID_FILE');
        }
        value = type === 's' ? strings[Number(raw)] : decodeXml(raw);
      }
      cells[index] = value;
    }
    while (cells.length && (cells[cells.length - 1] ?? '') === '') cells.pop();
    if (cells.some((cell) => cell?.trim())) rows.push({ cells: Array.from(cells, (cell) => cell ?? ''), physicalRow });
  }
  return rows;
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
  if (['physical_delivery_ref', 'closing_reference', 'physical_quantity', 'available_quantity', 'release_date', 'order_date', 'po_ref', 'line_ref',
    'supersedes_event_ref', 'correction_event_at'].includes(column)) {
    return value.trim() === '' || value.trim().toUpperCase() === 'NULL' ? null : value.trim();
  }
  return value.trim();
}

/** Adapter CANDIDATE UJI untuk berkas CSV UTF-8 dan XLSX (sheet pertama). */
export class TabularSourceAdapter {
  readonly version: string;
  constructor(readonly kind: ImportKind) {
    this.version = kind === 'STOCK' ? 'uji-tabular/stock-0.4' : 'uji-tabular/candidate-0.3';
  }

  parse(bytes: Buffer, component: string, fileName: string, contractVersion: string, metadata: Record<string, unknown>): ParsedTabular {
    const lower = fileName.toLowerCase();
    let table: TabularRow[];
    let decimalComma = false;
    if (lower.endsWith('.csv')) ({ rows: table, decimalComma } = parseCsv(bytes));
    else if (lower.endsWith('.xlsx')) {
      if (bytes.length < 4 || bytes.readUInt32LE(0) !== 0x04034b50) throw new StageError('INVALID_FILE');
      table = parseXlsx(bytes);
    } else throw new StageError('INVALID_FILE');
    const sourceHeader = table[0]?.cells ?? [];
    const header = sourceHeader.map((item) => {
      const key = item.trim().toUpperCase();
      return Object.hasOwn(aliases, key) ? aliases[key] : item.trim().toLowerCase();
    });
    if (this.kind === 'STOCK' && (header.includes('is_counted') || header.includes('physical_quantity'))) {
      throw new TabularFormatError('Berkas memuat kolom opname. Unggah berkas saldo sistem melalui Impor Stok Sistem dan berkas hitung fisik melalui Impor Hasil Opname.');
    }
    const expected = requiredColumns[this.kind];
    const stockFields = new Set([...requiredColumns.STOCK, 'available_quantity']);
    const missing = expected.filter((column) => !header.includes(column));
    if (missing.length > 0) throw new TabularFormatError(`Header ${this.kind} kurang kolom: ${missing.join(', ')}. Letakkan header pada baris pertama.`);
    if (new Set(header).size !== header.length) throw new TabularFormatError('Header memuat kolom ganda setelah nama kolom disesuaikan.');
    let balanceRow: number | null = null;
    const rows = table.slice(1).map(({ cells, physicalRow }, index): NormalizedSourceRow => {
      const rowNumber = index + 1;
      const raw = { header: sourceHeader, cells, source_position: { sheet_index: lower.endsWith('.xlsx') ? 1 : null, physical_row: physicalRow } };
      if (cells.slice(header.length).some((value) => value?.trim())) {
        throw new TabularFormatError(`Data ${this.kind} baris ${rowNumber} memiliki nilai di luar header.`);
      }
      if (this.kind === 'STOCK') {
        const token = cells[header.indexOf('row_type')]?.trim().toUpperCase() ?? '';
        if (token === 'CONTINUATION' || token === 'SUBTOTAL') {
          const key = cells[header.indexOf('material_code')]?.trim();
          const uom = cells[header.indexOf('uom')]?.trim();
          const totals = ['system_quantity', 'available_quantity'].map((field) => {
            const cell = cells[header.indexOf(field)]?.trim();
            return cell ? cellValue(field, cell, decimalComma) : null;
          });
          if (balanceRow === null || key || uom || totals.some((value) => value !== null &&
              (token === 'CONTINUATION' || !sourceDecimal.safeParse(value).success))) {
            throw new TabularFormatError(`Penanda layout stok baris ${rowNumber} tidak sah.`);
          }
          const row = { row_number: rowNumber, component: 'layout', raw,
            normalized: { row_type: token, balance_row_number: balanceRow } };
          if (token === 'SUBTOTAL') balanceRow = null;
          return row;
        }
        if (token && token !== 'BALANCE') throw new TabularFormatError(`Jenis baris stok ${rowNumber} tidak dikenal.`);
        balanceRow = rowNumber;
      }
      const normalized: Record<string, unknown> = Object.create(null);
      const inspection: Record<string, unknown> = Object.create(null);
      for (const [columnIndex, column] of header.entries()) {
        if (this.kind === 'STOCK' && !stockFields.has(column)) continue;
        const value = cellValue(column, cells[columnIndex] ?? '', decimalComma);
        const inspectionField = this.kind === 'RECEIVING' ? inspectionColumns.get(column) : undefined;
        if (!inspectionField) normalized[column] = value;
        else if (value !== '') inspection[inspectionField] = value;
      }
      if (Object.keys(inspection).length) normalized.inspection = inspection;
      const parsed = normalizedRowSchemas[this.kind].safeParse(normalized);
      if (!parsed.success) {
        const fields = [...new Set(parsed.error.issues.map((issue) => issue.path[0]).filter((field) => typeof field === 'string'))];
        const problem = fields.length > 0 ? `periksa ${fields.join(', ')}` : 'periksa kolom tambahan atau kombinasi nilai yang diwajibkan';
        throw new TabularFormatError(`Data ${this.kind} pada baris fisik ${physicalRow} tidak valid, ${problem}.`);
      }
      return { row_number: rowNumber, component, raw, normalized: parsed.data };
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
