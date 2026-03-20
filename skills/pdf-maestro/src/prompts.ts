import { type BuiltInDocumentType, type ClassifiedDocumentType } from './types.js';

export function buildPdfReadPrompt(fileName: string): string {
  return `Read this PDF and convert it into clean structured text.

Rules:
- Preserve headings, dates, totals, signatures, references, and table content.
- Keep the original reading order.
- For tables, keep each row on its own line.
- Skip obvious repeated headers, footers, and page numbers when they add no meaning.
- Do not add commentary or interpretation.
- If a region is unreadable, say so explicitly instead of guessing.

Filename: ${fileName}`;
}

export function buildReadReconciliationPrompt(params: {
  fileName: string;
  primaryReaderLabel: string;
  primaryText: string;
  secondaryReaderLabel: string;
  secondaryText: string;
}): string {
  const { fileName, primaryReaderLabel, primaryText, secondaryReaderLabel, secondaryText } = params;

  return `You are reconciling two OCR outputs for the same PDF.

Return a single corrected plain-text transcript of the document.

Rules:
- Preserve headings, dates, totals, references, signatures, and table rows.
- Prefer content that appears in both OCR outputs.
- When outputs disagree, choose the version that is more complete, better formed, and more numerically consistent.
- Do not add commentary, explanations, or invented text.
- Keep reading order stable.
- If a section is unreadable in both outputs, say "[unreadable]" instead of guessing.

Filename: ${fileName}

OCR output A (${primaryReaderLabel}):
"""${primaryText}"""

OCR output B (${secondaryReaderLabel}):
"""${secondaryText}"""`;
}

export function buildClassificationPrompt(fileName: string, text: string): string {
  return `Classify the following PDF text into exactly one document type.

Allowed types:
- invoice
- contract
- report
- correspondence
- form
- unknown

Return:
- documentType
- confidence (0 to 1)
- rationale
- signals (3 to 5 short bullets)

Focus on the content itself, not just the filename.

Filename: ${fileName}

Document text:
"""${text}"""`;
}

const EXTRACTION_GUIDANCE: Record<BuiltInDocumentType, string> = {
  invoice: `You are extracting an invoice.

Prioritize:
- supplier and customer names
- invoice number, invoice date, due date
- currency, subtotal, VAT, total
- payment reference, PO/reference
- line items with quantities and totals

If a value is missing or ambiguous, return null.`,
  contract: `You are extracting a contract or agreement.

Prioritize:
- title and parties
- effective date and termination date
- governing law
- renewal terms
- commercial terms
- key obligations and material risks

If a value is missing or ambiguous, return null.`,
  report: `You are extracting a report or memo.

Prioritize:
- title, authors, and report date
- executive summary
- key findings
- recommendations
- numeric metrics with units

If a value is missing or ambiguous, return null.`,
  generic: `You are extracting a general-purpose structured summary.

Prioritize:
- title
- concise summary
- key facts
- dates
- monetary amounts
- named entities

If a value is missing or ambiguous, return null.`
};

export function buildExtractionPrompt(params: {
  type: BuiltInDocumentType;
  classifiedAs: ClassifiedDocumentType;
  fileName: string;
  text: string;
  additionalInstructions?: string;
}): string {
  const { type, classifiedAs, fileName, text, additionalInstructions } = params;
  const instructionBlock = additionalInstructions?.trim()
    ? `\nAdditional instructions:\n${additionalInstructions.trim()}\n`
    : '';

  return `${EXTRACTION_GUIDANCE[type]}

Return only data grounded in the document text.
Also return confidence metadata:
- confidence.overall: 0 to 1
- confidence.perField: top-level field names only
- confidence.warnings: concrete extraction risks

Normalized extraction type: ${type}
Classifier output: ${classifiedAs}
Filename: ${fileName}${instructionBlock}
Document text:
"""${text}"""`;
}
