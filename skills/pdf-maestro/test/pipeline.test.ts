import { describe, expect, it } from 'vitest';
import { z } from 'zod';

import {
  MemoryPipelineCache,
  parsePdf,
  readPdf,
  type AiRuntime,
  type ModelConfig,
  type ModelInput,
  type NormalizedDocument,
  type PdfReader
} from '../src/index.js';

class FailingReader implements PdfReader {
  public readonly id = 'failing-reader';
  public readonly label = 'Failing reader';

  public async read(_document: NormalizedDocument): Promise<never> {
    throw new Error('boom');
  }
}

class SuccessReader implements PdfReader {
  public readonly id: string;
  public readonly label: string;

  public constructor(
    private readonly text: string,
    private readonly confidence = 0.91,
    id = 'success-reader',
    label = 'Success reader'
  ) {
    this.id = id;
    this.label = label;
  }

  public async read(_document: NormalizedDocument) {
    return {
      text: this.text,
      tier: 2,
      readerId: this.id,
      readerLabel: this.label,
      confidence: this.confidence,
      pageCount: 1,
      warnings: []
    };
  }
}

class StubRuntime implements AiRuntime {
  public async runCompletion(_input: ModelInput, _config: ModelConfig): Promise<string> {
    const prompt = String(_input);

    if (prompt.includes('You are reconciling two OCR outputs')) {
      return `Invoice INV-1
Supplier: Example Supplier
Customer: Client Co
VAT 21
Total 121`;
    }

    return '';
  }

  public async runExtraction<TSchema extends z.ZodTypeAny>(
    input: ModelInput,
    _schema: TSchema,
    _config: ModelConfig
  ): Promise<z.infer<TSchema>> {
    const prompt = String(input);

    if (prompt.includes('Classify the following PDF text')) {
      return {
        documentType: 'invoice',
        confidence: 0.96,
        rationale: 'The text contains explicit invoice markers.',
        signals: ['invoice number', 'supplier', 'VAT']
      } as z.infer<TSchema>;
    }

    return {
      data: {
        documentType: prompt.includes('custom schema') ? 'invoice' : 'invoice',
        supplierName: 'Example Supplier',
        customerName: 'Client Co',
        invoiceNumber: 'INV-1',
        invoiceDate: '2026-03-01',
        dueDate: '2026-03-10',
        currency: 'EUR',
        subtotal: 100,
        vatAmount: 21,
        totalAmount: 121,
        purchaseOrderNumber: null,
        paymentReference: null,
        lineItems: [],
        notes: []
      },
      confidence: {
        overall: prompt.includes('low confidence extraction') ? 0.45 : 0.93,
        perField: {
          invoiceNumber: 0.98,
          totalAmount: 0.97
        },
        warnings: prompt.includes('low confidence extraction') ? ['manual-review suggested'] : []
      }
    } as z.infer<TSchema>;
  }
}

describe('parsePdf', () => {
  it('falls back across readers and returns the successful attempt', async () => {
    const result = await parsePdf(
      {
        data: Buffer.from('%PDF-mock%'),
        fileName: 'fallback.pdf'
      },
      {
        type: 'invoice',
        aiRuntime: new StubRuntime(),
        readers: [new FailingReader(), new SuccessReader('Invoice INV-1 VAT 21 Total 121')],
        cache: new MemoryPipelineCache()
      }
    );

    expect(result.data.invoiceNumber).toBe('INV-1');
    expect(result.metadata.reader.readerId).toBe('success-reader');
    expect(result.metadata.attempts).toHaveLength(2);
    expect(result.metadata.attempts[0]?.succeeded).toBe(false);
    expect(result.metadata.attempts[1]?.succeeded).toBe(true);
  });

  it('classifies automatically when type is auto', async () => {
    const result = await parsePdf(
      {
        data: Buffer.from('%PDF-mock%'),
        fileName: 'auto.pdf'
      },
      {
        type: 'auto',
        aiRuntime: new StubRuntime(),
        readers: [new SuccessReader('Invoice INV-1 VAT 21 Total 121')],
        cache: new MemoryPipelineCache()
      }
    );

    expect(result.classification.documentType).toBe('invoice');
    expect(result.classification.confidence).toBeGreaterThan(0.9);
  });

  it('supports OCR/text-only reads without structured extraction', async () => {
    const result = await readPdf(
      {
        data: Buffer.from('%PDF-mock%'),
        fileName: 'text-only.pdf'
      },
      {
        readers: [new SuccessReader('Reach me at hello@example.com')],
        cache: new MemoryPipelineCache(),
        sanitize: { redactPii: true }
      }
    );

    expect(result.metadata.reader.readerId).toBe('success-reader');
    expect(result.sanitizedText).toContain('[redacted-email]');
    expect(result.metadata.preflight?.strategyUsed).toBe('fallback');
  });

  it('sanitizes text and flags low-confidence outputs for review', async () => {
    const result = await parsePdf(
      {
        data: Buffer.from('%PDF-mock%'),
        fileName: 'review.pdf'
      },
      {
        type: 'custom',
        prompt: 'low confidence extraction',
        schema: z.object({
          documentType: z.literal('invoice'),
          supplierName: z.string(),
          customerName: z.string(),
          invoiceNumber: z.string(),
          invoiceDate: z.string(),
          dueDate: z.string(),
          currency: z.string(),
          subtotal: z.number(),
          vatAmount: z.number(),
          totalAmount: z.number(),
          purchaseOrderNumber: z.null(),
          paymentReference: z.null(),
          lineItems: z.array(z.unknown()),
          notes: z.array(z.string())
        }),
        aiRuntime: new StubRuntime(),
        readers: [new SuccessReader('Contact me at a@b.com you worthless garbage')],
        cache: new MemoryPipelineCache(),
        sanitize: { offensive: true, redactPii: true },
        reviewThreshold: 0.8
      }
    );

    expect(result.sanitizedText).toContain('[redacted-email]');
    expect(result.sanitizedText).not.toContain('worthless');
    expect(result.confidence.requiresReview).toBe(true);
    expect(result.confidence.flags).toContain('low_overall_confidence');
  });

  it('reconciles parallel OCR outputs when ensemble mode is enabled', async () => {
    const result = await parsePdf(
      {
        data: Buffer.from('%PDF-mock%'),
        fileName: 'ensemble.pdf'
      },
      {
        type: 'invoice',
        aiRuntime: new StubRuntime(),
        readers: [
          new SuccessReader(
            'Invoice INV-1 Supplier Example Supplier Customer Client Co Total 121',
            0.91,
            'gemini-reader',
            'Gemini reader'
          ),
          new SuccessReader(
            'Invoice INV-I Supplier Example Supplier Customer Client Co VAT 21 Total 121',
            0.88,
            'mistral-reader',
            'Mistral reader'
          )
        ],
        readStrategy: 'parallel-ensemble',
        cache: new MemoryPipelineCache()
      }
    );

    expect(result.rawText).toContain('VAT 21');
    expect(result.metadata.reader.strategy).toBe('parallel-ensemble');
    expect(result.metadata.reader.sourceReaderIds).toHaveLength(2);
    expect(result.metadata.attempts).toHaveLength(2);
  });
});
