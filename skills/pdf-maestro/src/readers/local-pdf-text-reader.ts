import { type NormalizedDocument, type PdfReader, type ReadResult } from '../types.js';
import { clampConfidence, inferWarningFlags, tryExtractLocalPdfMetadata } from '../utils/document.js';

export class LocalPdfTextReader implements PdfReader {
  public readonly id = 'local-pdf-text' as const;
  public readonly label = 'Local pdf-parse reader';

  public async read(document: NormalizedDocument): Promise<ReadResult> {
    const local = document.localTextHint
      ? { text: document.localTextHint, pageCount: document.pageCountHint ?? 1 }
      : await tryExtractLocalPdfMetadata(document.data);

    if (!local?.text) {
      throw new Error('Local PDF reader could not extract any text.');
    }

    const warnings = inferWarningFlags(local.text, local.pageCount);
    const confidence = clampConfidence(0.58 - warnings.length * 0.08);

    return {
      text: local.text,
      tier: 3,
      readerId: this.id,
      readerLabel: this.label,
      confidence,
      pageCount: local.pageCount,
      warnings
    };
  }
}
