import { type z } from 'zod';

import { type AIProviderKeys, type ModelInput } from './ai/model.js';
import { type AiRuntime } from './ai/runtime.js';
import { type ModelConfig } from './ai/types.js';

export type BinaryInput = Buffer | Uint8Array | ArrayBuffer;

export type BuiltInDocumentType = 'invoice' | 'contract' | 'report' | 'generic';
export type ReadStrategy = 'fallback' | 'parallel-ensemble' | 'adaptive-ensemble';

export type ClassifiedDocumentType =
  | BuiltInDocumentType
  | 'correspondence'
  | 'form'
  | 'unknown';

export type ReaderId = 'google-native-pdf' | 'mistral-ocr-pdf' | 'local-pdf-text';

export interface ParseInput {
  data: BinaryInput;
  mimeType?: string;
  fileName?: string;
  externalId?: string;
  metadata?: Record<string, unknown>;
}

export interface NormalizedDocument {
  data: Buffer;
  base64: string;
  mimeType: string;
  fileName: string;
  externalId?: string;
  metadata: Record<string, unknown>;
  sha256: string;
  sizeBytes: number;
  pageCountHint?: number;
  localTextHint?: string;
}

export interface ReadResult {
  text: string;
  tier: number;
  readerId: string;
  readerLabel: string;
  model?: string;
  strategy?: ReadStrategy;
  sourceReaderIds?: string[];
  confidence: number;
  pageCount?: number;
  language?: string;
  warnings: string[];
}

export interface ReaderAttempt {
  readerId: string;
  readerLabel: string;
  durationMs: number;
  succeeded: boolean;
  confidence?: number;
  errorMessage?: string;
}

export interface ClassificationResult {
  documentType: ClassifiedDocumentType;
  confidence: number;
  rationale: string;
  signals: string[];
}

export interface ExtractionConfidence {
  overall: number;
  perField: Record<string, number>;
  flags: string[];
  requiresReview: boolean;
  modelConfidence: number;
  readerConfidence: number;
}

export interface ParsedDocument<TData> {
  data: TData;
  classification: ClassificationResult;
  confidence: ExtractionConfidence;
  rawText: string;
  sanitizedText: string;
  metadata: {
    documentHash: string;
    mimeType: string;
    fileName: string;
    externalId?: string;
    sizeBytes: number;
    pageCount?: number;
    reader: Pick<ReadResult, 'readerId' | 'readerLabel' | 'tier' | 'model' | 'strategy' | 'sourceReaderIds'>;
    preflight?: {
      strategyUsed: ReadStrategy;
      reason: string;
    };
    attempts: ReaderAttempt[];
    stageDurationsMs: Record<string, number>;
    totalDurationMs: number;
  };
}

export interface ReadPdfOutput {
  rawText: string;
  sanitizedText: string;
  metadata: {
    documentHash: string;
    mimeType: string;
    fileName: string;
    externalId?: string;
    sizeBytes: number;
    pageCount?: number;
    reader: Pick<ReadResult, 'readerId' | 'readerLabel' | 'tier' | 'model' | 'strategy' | 'sourceReaderIds'>;
    preflight?: {
      strategyUsed: ReadStrategy;
      reason: string;
    };
    attempts: ReaderAttempt[];
    stageDurationsMs: Record<string, number>;
    totalDurationMs: number;
  };
}

export interface PipelineCache {
  get<T>(key: string): Promise<T | undefined>;
  set<T>(key: string, value: T): Promise<void>;
}

export interface PdfReader {
  id: ReaderId | (string & {});
  label: string;
  read(document: NormalizedDocument): Promise<ReadResult>;
}

export interface PipelineModelConfigs {
  googleRead: ModelConfig;
  mistralRead: ModelConfig;
  reconcile: ModelConfig;
  classify: ModelConfig;
  extract: ModelConfig;
}

export interface SanitizeOptions {
  offensive?: boolean;
  redactPii?: boolean;
}

export interface ParsePdfOptions<TSchema extends z.ZodTypeAny = z.ZodTypeAny> {
  type?: BuiltInDocumentType | 'auto' | 'custom';
  schema?: TSchema;
  prompt?: string;
  aiRuntime?: AiRuntime;
  providerKeys?: AIProviderKeys;
  cache?: PipelineCache;
  readers?: PdfReader[];
  readerIds?: ReaderId[];
  readStrategy?: ReadStrategy;
  modelConfigs?: Partial<PipelineModelConfigs>;
  sanitize?: SanitizeOptions;
  reviewThreshold?: number;
  maxRetries?: number;
  retryDelayMs?: number;
  classificationChars?: number;
  extractionChars?: number;
}

export interface ReadPdfOptions {
  aiRuntime?: AiRuntime;
  providerKeys?: AIProviderKeys;
  cache?: PipelineCache;
  readers?: PdfReader[];
  readerIds?: ReaderId[];
  readStrategy?: ReadStrategy;
  modelConfigs?: Partial<PipelineModelConfigs>;
  sanitize?: SanitizeOptions;
}

export interface ExtractionEnvelope<TData> {
  data: TData;
  confidence: {
    overall: number;
    perField: Record<string, number>;
    warnings: string[];
  };
}

export interface ExtractorInput<TSchema extends z.ZodTypeAny> {
  runtime: AiRuntime;
  input: ModelInput;
  schema: TSchema;
  config: ModelConfig;
  maxRetries: number;
  retryDelayMs: number;
}
