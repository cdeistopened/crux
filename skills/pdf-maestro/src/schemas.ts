import { z } from 'zod';

import { type BuiltInDocumentType } from './types.js';

const NullableString = z.string().nullable();
const NullableNumber = z.number().nullable();
const NullableBoolean = z.boolean().nullable();

export const ClassificationSchema = z.object({
  documentType: z.enum([
    'invoice',
    'contract',
    'report',
    'correspondence',
    'form',
    'unknown'
  ]),
  confidence: z.number().min(0).max(1),
  rationale: z.string(),
  signals: z.array(z.string()).default([])
});

export const ModelConfidenceSchema = z.object({
  overall: z.number().min(0).max(1),
  perField: z.record(z.number().min(0).max(1)).default({}),
  warnings: z.array(z.string()).default([])
});

export const InvoiceDataSchema = z.object({
  documentType: z.literal('invoice'),
  supplierName: NullableString,
  customerName: NullableString,
  invoiceNumber: NullableString,
  invoiceDate: NullableString,
  dueDate: NullableString,
  currency: NullableString,
  subtotal: NullableNumber,
  vatAmount: NullableNumber,
  totalAmount: NullableNumber,
  purchaseOrderNumber: NullableString,
  paymentReference: NullableString,
  lineItems: z
    .array(
      z.object({
        description: z.string(),
        quantity: NullableNumber,
        unitPrice: NullableNumber,
        total: NullableNumber,
        vatRate: NullableNumber
      })
    )
    .default([]),
  notes: z.array(z.string()).default([])
});

export const ContractDataSchema = z.object({
  documentType: z.literal('contract'),
  title: NullableString,
  parties: z
    .array(
      z.object({
        name: z.string(),
        role: NullableString
      })
    )
    .default([]),
  effectiveDate: NullableString,
  terminationDate: NullableString,
  autoRenewal: NullableBoolean,
  governingLaw: NullableString,
  commercialTerms: z.array(z.string()).default([]),
  keyObligations: z.array(z.string()).default([]),
  materialRisks: z.array(z.string()).default([])
});

export const ReportDataSchema = z.object({
  documentType: z.literal('report'),
  title: NullableString,
  reportDate: NullableString,
  authors: z.array(z.string()).default([]),
  executiveSummary: NullableString,
  keyFindings: z.array(z.string()).default([]),
  recommendations: z.array(z.string()).default([]),
  metrics: z
    .array(
      z.object({
        label: z.string(),
        value: NullableString,
        unit: NullableString
      })
    )
    .default([])
});

export const GenericDataSchema = z.object({
  documentType: z.literal('generic'),
  title: NullableString,
  summary: NullableString,
  keyFacts: z.array(z.string()).default([]),
  dates: z.array(z.string()).default([]),
  amounts: z
    .array(
      z.object({
        label: z.string(),
        value: NullableNumber,
        currency: NullableString
      })
    )
    .default([]),
  entities: z
    .array(
      z.object({
        name: z.string(),
        type: NullableString
      })
    )
    .default([])
});

export function buildExtractionEnvelopeSchema<T extends z.ZodTypeAny>(dataSchema: T) {
  return z.object({
    data: dataSchema,
    confidence: ModelConfidenceSchema
  });
}

export const BUILT_IN_SCHEMAS = {
  invoice: InvoiceDataSchema,
  contract: ContractDataSchema,
  report: ReportDataSchema,
  generic: GenericDataSchema
} as const satisfies Record<BuiltInDocumentType, z.ZodTypeAny>;

export function resolveBuiltInSchema(type: BuiltInDocumentType): z.ZodTypeAny {
  return BUILT_IN_SCHEMAS[type];
}
