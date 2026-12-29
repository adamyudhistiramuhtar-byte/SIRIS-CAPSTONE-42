import { inflateRawSync } from 'node:zlib';
import { StageError } from './staging-contract.js';

const maxWorkbookXmlBytes = 64 * 1024 * 1024;
const endRecordBytes = 22;

/** Read selected XLSX parts within the same inflation budget as workbook metadata. */
export function readWorkbookEntries(bytes: Buffer, names: ReadonlySet<string>, bytesAlreadyRead = 0): Map<string, Buffer> {
  const lastEndRecord = bytes.length - endRecordBytes;
  const firstEndRecord = Math.max(0, lastEndRecord - 0xffff);
  let end = lastEndRecord;
  for (; end >= firstEndRecord; end--) {
    if (bytes.readUInt32LE(end) === 0x06054b50 &&
        end + endRecordBytes + bytes.readUInt16LE(end + 20) === bytes.length) break;
  }
  if (end < firstEndRecord) throw new StageError('INVALID_FILE');

  const count = bytes.readUInt16LE(end + 10);
  const centralSize = bytes.readUInt32LE(end + 12);
  const centralStart = bytes.readUInt32LE(end + 16);
  if (bytes.readUInt16LE(end + 4) || bytes.readUInt16LE(end + 6) ||
      bytes.readUInt16LE(end + 8) !== count || centralStart + centralSize > end) {
    throw new StageError('INVALID_FILE');
  }

  const entries = new Map<string, Buffer>();
  const centralEnd = centralStart + centralSize;
  let pointer = centralStart;
  let remainingBytes = maxWorkbookXmlBytes - bytesAlreadyRead;
  for (let item = 0; item < count; item++) {
    if (pointer + 46 > centralEnd || bytes.readUInt32LE(pointer) !== 0x02014b50) throw new StageError('INVALID_FILE');
    const flags = bytes.readUInt16LE(pointer + 8);
    const method = bytes.readUInt16LE(pointer + 10);
    const compressedSize = bytes.readUInt32LE(pointer + 20);
    const uncompressedSize = bytes.readUInt32LE(pointer + 24);
    const nameLength = bytes.readUInt16LE(pointer + 28);
    const extraLength = bytes.readUInt16LE(pointer + 30);
    const commentLength = bytes.readUInt16LE(pointer + 32);
    const localOffset = bytes.readUInt32LE(pointer + 42);
    const nameStart = pointer + 46;
    pointer = nameStart + nameLength + extraLength + commentLength;
    if (pointer > centralEnd) throw new StageError('INVALID_FILE');
    const name = bytes.toString('utf8', nameStart, nameStart + nameLength);
    if (!names.has(name)) continue;

    if (entries.has(name) || (flags & 1) || (method !== 0 && method !== 8) || uncompressedSize > remainingBytes ||
        localOffset + 30 > centralStart || bytes.readUInt32LE(localOffset) !== 0x04034b50 ||
        bytes.readUInt16LE(localOffset + 6) !== flags || bytes.readUInt16LE(localOffset + 8) !== method) {
      throw new StageError('INVALID_FILE');
    }
    const localNameLength = bytes.readUInt16LE(localOffset + 26);
    const localExtraLength = bytes.readUInt16LE(localOffset + 28);
    const start = localOffset + 30 + localNameLength + localExtraLength;
    if (start + compressedSize > centralStart ||
        bytes.toString('utf8', localOffset + 30, localOffset + 30 + localNameLength) !== name) {
      throw new StageError('INVALID_FILE');
    }

    const raw = bytes.subarray(start, start + compressedSize);
    let content: Buffer;
    try {
      content = method === 8 ? inflateRawSync(raw, { maxOutputLength: Math.max(1, uncompressedSize) }) : raw;
    } catch {
      throw new StageError('INVALID_FILE');
    }
    if (content.length !== uncompressedSize) throw new StageError('INVALID_FILE');
    remainingBytes -= content.length;
    entries.set(name, content);
  }
  return entries;
}
