import { createHash } from 'node:crypto';

import pdfParse from 'pdf-parse';

import { type BinaryInput, type NormalizedDocument, type ParseInput } from '../types.js';

function toBuffer(input: BinaryInput): Buffer {
  if (Buffer.isBuffer(input)) {
    return input;
  }

  if (input instanceof Uint8Array) {
    return Buffer.from(input);
  }

  return Buffer.from(input);
}

export function normalizeDocumentInput(input: ParseInput): NormalizedDocument {
  const data = toBuffer(input.data);
  const fileName = input.fileName ?? 'document.pdf';
  const mimeType = input.mimeType ?? 'application/pdf';

  if (mimeType !== 'application/pdf') {
    throw new Error(`Unsupported MIME type "${mimeType}". This pipeline currently expects PDFs.`);
  }

  return {
    data,
    base64: data.toString('base64'),
    mimeType,
    fileName,
    metadata: input.metadata ?? {},
    sha256: createHash('sha256').update(data).digest('hex'),
    sizeBytes: data.byteLength,
    ...(input.externalId === undefined ? {} : { externalId: input.externalId })
  };
}

export async function tryExtractLocalPdfMetadata(
  buffer: Buffer
): Promise<{ text: string; pageCount: number } | undefined> {
  try {
    const result = await pdfParse(buffer);

    return {
      text: cleanExtractedText(result.text ?? ''),
      pageCount: result.numpages
    };
  } catch {
    return undefined;
  }
}

export function cleanExtractedText(text: string): string {
  return text
    .replace(/^```(?:markdown|md|text)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .replace(/\r\n/g, '\n')
    .replace(/\f/g, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function trimForModel(text: string, maxChars: number): string {
  if (text.length <= maxChars) {
    return text;
  }

  const headChars = Math.floor(maxChars * 0.7);
  const tailChars = maxChars - headChars;

  return [
    text.slice(0, headChars).trim(),
    '\n\n[... document truncated for model budget ...]\n\n',
    text.slice(-tailChars).trim()
  ].join('');
}

export function clampConfidence(value: number): number {
  return Math.max(0, Math.min(1, Number(value.toFixed(3))));
}

export function inferWarningFlags(text: string, pageCount?: number): string[] {
  const flags: string[] = [];

  if (text.length < 300) {
    flags.push('very_short_text');
  }

  if (pageCount && pageCount > 3 && text.length / pageCount < 350) {
    flags.push('low_text_density');
  }

  if (/unreadable|illegible|unable to read/i.test(text)) {
    flags.push('reader_reported_low_quality');
  }

  return flags;
}
