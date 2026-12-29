import { PDFArray, PDFDict, PDFDocument, PDFName, PDFStream, type PDFObject } from 'pdf-lib';
import sharp from 'sharp';
import { MAX_EVIDENCE_BYTES, type EvidenceMime } from './evidence-policy.js';

const MAX_IMAGE_PIXELS = 16_000_000;
const disallowedPdfFeatures = new Set([
  'AA', 'JavaScript', 'JS', 'Launch', 'SubmitForm', 'ImportData', 'RichMedia', 'EmbeddedFiles',
  'EmbeddedFile', 'XFA', '3D', 'Movie', 'Sound', 'Rendition',
]);

function allowedPdfObjects(document: PDFDocument): boolean {
  const pending: PDFObject[] = document.context.enumerateIndirectObjects().map(([, object]) => object);
  const visited = new Set<PDFObject>();
  while (pending.length > 0) {
    const object = pending.pop()!;
    if (visited.has(object)) continue;
    visited.add(object);
    if (object instanceof PDFStream) pending.push(object.dict);
    if (object instanceof PDFArray) pending.push(...object.asArray());
    if (object instanceof PDFDict) {
      for (const [key, value] of object.entries()) {
        if (disallowedPdfFeatures.has(key.decodeText())) return false;
        pending.push(value);
      }
    }
    if (object instanceof PDFName && disallowedPdfFeatures.has(object.decodeText())) return false;
  }
  return true;
}

/** Pemeriksaan struktur UJI; pemanggil tetap wajib melakukan otorisasi dan pembatasan stream. */
export async function validateEvidenceStructure(content: Uint8Array, mime: EvidenceMime): Promise<boolean> {
  if (content.byteLength === 0 || content.byteLength > MAX_EVIDENCE_BYTES) return false;
  try {
    if (mime === 'application/pdf') {
      if (Buffer.from(content.subarray(0, 5)).toString('ascii') !== '%PDF-') return false;
      const document = await PDFDocument.load(content, { throwOnInvalidObject: true, updateMetadata: false });
      return document.getPageCount() > 0 && allowedPdfObjects(document);
    }
    const image = sharp(content, { failOn: 'warning', limitInputPixels: MAX_IMAGE_PIXELS });
    const metadata = await image.metadata();
    const format = mime === 'image/jpeg' ? 'jpeg' : 'png';
    if (metadata.format !== format || !metadata.width || !metadata.height) return false;
    await image.raw().toBuffer();
    return true;
  } catch {
    return false;
  }
}
