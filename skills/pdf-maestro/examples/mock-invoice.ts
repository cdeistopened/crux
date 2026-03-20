import { z } from 'zod';

import {
  MemoryPipelineCache,
  parsePdf,
  type AiRuntime,
  type ModelConfig,
  type ModelInput,
  type NormalizedDocument,
  type PdfReader
} from '../src/index.js';

class MockReader implements PdfReader {
  public readonly id = 'mock-reader';
  public readonly label = 'Mock OCR reader';

  public async read(_document: NormalizedDocument) {
    return {
      text: `Invoice INV-2026-014
Supplier: Example Supplier
Customer: Example Client
Invoice date: 2026-03-01
Due date: 2026-03-15
Subtotal: 12000
VAT: 2520
Total: 14520`,
      tier: 1,
      readerId: this.id,
      readerLabel: this.label,
      confidence: 0.95,
      pageCount: 1,
      warnings: []
    };
  }
}

class MockRuntime implements AiRuntime {
  public async runCompletion(_input: ModelInput, _config: ModelConfig): Promise<string> {
    return 'not used in this mock';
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
        confidence: 0.97,
        rationale: 'Invoice markers are explicit.',
        signals: ['invoice number', 'supplier/customer labels', 'subtotal/VAT/total']
      } as z.infer<TSchema>;
    }

    return {
      data: {
        documentType: 'invoice',
        supplierName: 'Example Supplier',
        customerName: 'Example Client',
        invoiceNumber: 'INV-2026-014',
        invoiceDate: '2026-03-01',
        dueDate: '2026-03-15',
        currency: 'EUR',
        subtotal: 12000,
        vatAmount: 2520,
        totalAmount: 14520,
        purchaseOrderNumber: null,
        paymentReference: null,
        lineItems: [],
        notes: []
      },
      confidence: {
        overall: 0.94,
        perField: {
          supplierName: 0.95,
          customerName: 0.93,
          invoiceNumber: 0.98,
          totalAmount: 0.97
        },
        warnings: []
      }
    } as z.infer<TSchema>;
  }
}

const result = await parsePdf(
  {
    data: Buffer.from('%PDF-mock%'),
    fileName: 'example-invoice.pdf'
  },
  {
    type: 'auto',
    aiRuntime: new MockRuntime(),
    readers: [new MockReader()],
    cache: new MemoryPipelineCache()
  }
);

console.log(JSON.stringify(result, null, 2));
