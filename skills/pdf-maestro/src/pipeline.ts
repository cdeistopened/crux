import { type z } from 'zod';

import { type AiRuntime, LangChainAiRuntime } from './ai/runtime.js';
import { sanitizeAIOutput, redactPII } from './ai/sanitize.js';
import { type AIProviderKeys } from './ai/model.js';
import { type ModelConfig } from './ai/types.js';
import { MemoryPipelineCache } from './cache/memory-cache.js';
import {
  buildClassificationPrompt,
  buildExtractionPrompt,
  buildReadReconciliationPrompt
} from './prompts.js';
import { GoogleNativePdfReader } from './readers/google-native-pdf-reader.js';
import { LocalPdfTextReader } from './readers/local-pdf-text-reader.js';
import { MistralOcrPdfReader } from './readers/mistral-ocr-pdf-reader.js';
import {
  buildExtractionEnvelopeSchema,
  ClassificationSchema,
  resolveBuiltInSchema
} from './schemas.js';
import {
  type BuiltInDocumentType,
  type ClassificationResult,
  type ExtractorInput,
  type ExtractionConfidence,
  type NormalizedDocument,
  type ParseInput,
  type ParsePdfOptions,
  type ParsedDocument,
  type PdfReader,
  type PipelineCache,
  type PipelineModelConfigs,
  type ReaderAttempt,
  type ReaderId,
  type ReadPdfOptions,
  type ReadPdfOutput,
  type ReadResult,
  type ReadStrategy
} from './types.js';
import {
  clampConfidence,
  cleanExtractedText,
  inferWarningFlags,
  normalizeDocumentInput,
  trimForModel,
  tryExtractLocalPdfMetadata
} from './utils/document.js';

const DEFAULT_MODEL_CONFIGS: PipelineModelConfigs = {
  googleRead: {
    provider: 'google',
    model: 'gemini-2.5-flash',
    temperature: 0
  },
  mistralRead: {
    provider: 'mistral',
    model: 'mistral-ocr-latest',
    temperature: 0
  },
  reconcile: {
    provider: 'google',
    model: 'gemini-2.5-flash',
    temperature: 0
  },
  classify: {
    provider: 'google',
    model: 'gemini-2.5-flash',
    temperature: 0
  },
  extract: {
    provider: 'google',
    model: 'gemini-2.5-flash',
    temperature: 0
  }
};

const DEFAULT_READ_STRATEGY: ReadStrategy = 'adaptive-ensemble';

export const DEFAULT_READER_IDS: ReaderId[] = [
  'google-native-pdf',
  'mistral-ocr-pdf',
  'local-pdf-text'
];

interface ReaderRun {
  attempt: ReaderAttempt;
  result?: ReadResult;
}

interface PreflightReadDecision {
  useEnsemble: boolean;
  reason: string;
}

function resolveModelConfigs(overrides?: Partial<PipelineModelConfigs>): PipelineModelConfigs {
  return {
    googleRead: { ...DEFAULT_MODEL_CONFIGS.googleRead, ...overrides?.googleRead },
    mistralRead: { ...DEFAULT_MODEL_CONFIGS.mistralRead, ...overrides?.mistralRead },
    reconcile: { ...DEFAULT_MODEL_CONFIGS.reconcile, ...overrides?.reconcile },
    classify: { ...DEFAULT_MODEL_CONFIGS.classify, ...overrides?.classify },
    extract: { ...DEFAULT_MODEL_CONFIGS.extract, ...overrides?.extract }
  };
}

function buildDefaultReaders(
  readerIds: ReaderId[],
  runtime: AiRuntime,
  configs: PipelineModelConfigs,
  providerKeys?: AIProviderKeys
): PdfReader[] {
  return readerIds.map((readerId) => {
    switch (readerId) {
      case 'google-native-pdf':
        return new GoogleNativePdfReader(runtime, configs.googleRead);
      case 'mistral-ocr-pdf':
        return new MistralOcrPdfReader(configs.mistralRead, providerKeys);
      case 'local-pdf-text':
        return new LocalPdfTextReader();
      default:
        throw new Error(`Unsupported reader id: ${String(readerId)}`);
    }
  });
}

function applySanitizers(text: string, sanitize: ParsePdfOptions['sanitize']): string {
  let sanitized = text;

  if (sanitize?.offensive ?? true) {
    sanitized = sanitizeAIOutput(sanitized);
  }

  if (sanitize?.redactPii) {
    sanitized = redactPII(sanitized);
  }

  return sanitized;
}

function resolveRequestedType<TSchema extends z.ZodTypeAny>(
  options: ParsePdfOptions<TSchema>
): NonNullable<ParsePdfOptions<TSchema>['type']> {
  return options.type ?? 'auto';
}

function resolveExtractionType(
  requestedType: NonNullable<ParsePdfOptions['type']>,
  classification: ClassificationResult
): BuiltInDocumentType {
  if (requestedType === 'custom') {
    return 'generic';
  }

  if (requestedType !== 'auto') {
    return requestedType;
  }

  switch (classification.documentType) {
    case 'invoice':
      return 'invoice';
    case 'contract':
      return 'contract';
    case 'report':
      return 'report';
    default:
      return 'generic';
  }
}

async function runStructuredExtraction<TSchema extends z.ZodTypeAny>(
  params: ExtractorInput<TSchema>
): Promise<z.infer<TSchema>> {
  return params.runtime.runExtraction(params.input, params.schema, params.config, {
    maxRetries: params.maxRetries,
    retryDelayMs: params.retryDelayMs
  });
}

function inferPerFieldConfidence(
  data: unknown,
  modelOverall: number,
  readerConfidence: number
): Record<string, number> {
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    return {};
  }

  const mergedBase = clampConfidence(modelOverall * 0.7 + readerConfidence * 0.3);

  return Object.fromEntries(
    Object.entries(data as Record<string, unknown>).map(([key, value]) => {
      if (value === null) {
        return [key, clampConfidence(mergedBase * 0.5)];
      }

      if (Array.isArray(value) && value.length === 0) {
        return [key, clampConfidence(mergedBase * 0.55)];
      }

      return [key, mergedBase];
    })
  );
}

function mergeConfidence(params: {
  modelConfidence: { overall: number; perField: Record<string, number>; warnings: string[] };
  data: unknown;
  readResult: ReadResult;
  reviewThreshold: number;
}): ExtractionConfidence {
  const perField =
    Object.keys(params.modelConfidence.perField).length > 0
      ? params.modelConfidence.perField
      : inferPerFieldConfidence(params.data, params.modelConfidence.overall, params.readResult.confidence);

  const overall = clampConfidence(
    params.modelConfidence.overall * 0.7 + params.readResult.confidence * 0.3
  );
  const flags = [...new Set([...params.readResult.warnings, ...params.modelConfidence.warnings])];

  if (overall < params.reviewThreshold) {
    flags.push('low_overall_confidence');
  }

  return {
    overall,
    perField,
    flags,
    requiresReview: overall < params.reviewThreshold || flags.length > 0,
    modelConfidence: clampConfidence(params.modelConfidence.overall),
    readerConfidence: clampConfidence(params.readResult.confidence)
  };
}

async function runReader(document: NormalizedDocument, reader: PdfReader): Promise<ReaderRun> {
  const startedAt = Date.now();

  try {
    const result = await reader.read(document);

    return {
      attempt: {
        readerId: reader.id,
        readerLabel: reader.label,
        durationMs: Date.now() - startedAt,
        succeeded: true,
        confidence: result.confidence
      },
      result
    };
  } catch (error) {
    const normalized = error instanceof Error ? error : new Error(String(error));

    return {
      attempt: {
        readerId: reader.id,
        readerLabel: reader.label,
        durationMs: Date.now() - startedAt,
        succeeded: false,
        errorMessage: normalized.message
      }
    };
  }
}

function getReaderScore(result: ReadResult): number {
  const normalizedLength = Math.min(result.text.length / 12_000, 1);
  const warningPenalty = result.warnings.length * 0.05;

  return clampConfidence(result.confidence * 0.8 + normalizedLength * 0.2 - warningPenalty);
}

function tokenizeForAgreement(text: string): Set<string> {
  return new Set(
    text
      .toLowerCase()
      .replace(/[^a-z0-9\s]/gi, ' ')
      .split(/\s+/)
      .filter((token) => token.length >= 3)
  );
}

function computeTextAgreement(left: string, right: string): number {
  const leftTokens = tokenizeForAgreement(left);
  const rightTokens = tokenizeForAgreement(right);

  if (leftTokens.size === 0 || rightTokens.size === 0) {
    return 0;
  }

  let overlap = 0;

  for (const token of leftTokens) {
    if (rightTokens.has(token)) {
      overlap += 1;
    }
  }

  return clampConfidence(overlap / Math.max(leftTokens.size, rightTokens.size));
}

function analyzeReadComplexity(document: NormalizedDocument): PreflightReadDecision {
  if (!document.localTextHint) {
    return {
      useEnsemble: true,
      reason: 'No reliable local text layer was detected.'
    };
  }

  const localWarnings = inferWarningFlags(document.localTextHint, document.pageCountHint);
  const pageCount = Math.max(document.pageCountHint ?? 1, 1);
  const textDensity = document.localTextHint.length / pageCount;
  const replacementRatio =
    (document.localTextHint.match(/\uFFFD/g)?.length ?? 0) /
    Math.max(document.localTextHint.length, 1);

  if (localWarnings.includes('very_short_text')) {
    return {
      useEnsemble: true,
      reason: 'Local extraction is extremely short for this PDF.'
    };
  }

  if (localWarnings.includes('low_text_density') || textDensity < 550) {
    return {
      useEnsemble: true,
      reason: 'Local extraction has low text density and likely missed content.'
    };
  }

  if (replacementRatio > 0.0025) {
    return {
      useEnsemble: true,
      reason: 'Local extraction contains damaged characters and likely OCR noise.'
    };
  }

  return {
    useEnsemble: false,
    reason: 'Local text layer looks strong enough to skip parallel OCR.'
  };
}

function normalizeReadResult(result: ReadResult, strategy: ReadStrategy): ReadResult {
  return {
    ...result,
    strategy,
    ...(result.sourceReaderIds === undefined ? { sourceReaderIds: [result.readerId] } : {})
  };
}

async function readWithFallback(
  document: NormalizedDocument,
  readers: PdfReader[],
  cache: PipelineCache
): Promise<{ result: ReadResult; attempts: ReaderAttempt[] }> {
  const readCacheKey = `read:fallback:${document.sha256}:${readers.map((reader) => reader.id).join('|')}`;
  const cached = await cache.get<{ result: ReadResult; attempts: ReaderAttempt[] }>(readCacheKey);

  if (cached) {
    return cached;
  }

  const attempts: ReaderAttempt[] = [];
  let lastErrorMessage = 'Unknown error';

  for (const reader of readers) {
    const run = await runReader(document, reader);
    attempts.push(run.attempt);

    if (run.result) {
      const payload = {
        result: normalizeReadResult(run.result, 'fallback'),
        attempts
      };
      await cache.set(readCacheKey, payload);

      return payload;
    }

    lastErrorMessage = run.attempt.errorMessage ?? lastErrorMessage;
  }

  throw new Error(`All readers failed: ${lastErrorMessage}`);
}

function partitionReaders(readers: PdfReader[]): { ensembleReaders: PdfReader[]; backupReaders: PdfReader[] } {
  const ensembleReaders = readers.filter((reader) => reader.id !== 'local-pdf-text').slice(0, 2);
  const ensembleIds = new Set(ensembleReaders.map((reader) => reader.id));

  return {
    ensembleReaders,
    backupReaders: readers.filter((reader) => !ensembleIds.has(reader.id))
  };
}

async function reconcileParallelReads(params: {
  document: NormalizedDocument;
  reads: ReadResult[];
  runtime: AiRuntime;
  config: ModelConfig;
}): Promise<ReadResult> {
  const sortedReads = [...params.reads].sort((left, right) => getReaderScore(right) - getReaderScore(left));
  const primary = sortedReads[0];
  const secondary = sortedReads[1];

  if (!primary || !secondary) {
    throw new Error('Parallel reconciliation requires two successful OCR outputs.');
  }

  const agreement = computeTextAgreement(primary.text, secondary.text);
  let mergedText = primary.text;
  let mergedModel = [primary.model, secondary.model].filter(Boolean).join(' + ');

  if (agreement < 0.94) {
    const reconciled = cleanExtractedText(
      await params.runtime.runCompletion(
        buildReadReconciliationPrompt({
          fileName: params.document.fileName,
          primaryReaderLabel: primary.readerLabel,
          primaryText: trimForModel(primary.text, 50_000),
          secondaryReaderLabel: secondary.readerLabel,
          secondaryText: trimForModel(secondary.text, 50_000)
        }),
        params.config
      )
    );

    if (reconciled) {
      mergedText = reconciled;
      mergedModel = `${mergedModel} -> ${params.config.provider}/${params.config.model}`;
    }
  }

  const pageCount = Math.max(primary.pageCount ?? 0, secondary.pageCount ?? 0) || undefined;
  const warnings = [
    ...new Set([
      ...primary.warnings,
      ...secondary.warnings,
      ...(agreement < 0.8 ? ['reader_disagreement'] : [])
    ])
  ];
  const confidence = clampConfidence(
    ((primary.confidence + secondary.confidence) / 2) * 0.78 + agreement * 0.22 - warnings.length * 0.03
  );
  const sourceReaderIds = [...new Set([primary.readerId, secondary.readerId])];

  return {
    text: mergedText,
    tier: Math.min(primary.tier, secondary.tier),
    readerId: sourceReaderIds.join('+'),
    readerLabel: `${primary.readerLabel} + ${secondary.readerLabel}`,
    ...(mergedModel ? { model: mergedModel } : {}),
    strategy: 'parallel-ensemble',
    sourceReaderIds,
    confidence,
    ...(pageCount === undefined ? {} : { pageCount }),
    warnings
  };
}

async function readWithParallelEnsemble(
  document: NormalizedDocument,
  readers: PdfReader[],
  cache: PipelineCache,
  runtime: AiRuntime,
  configs: PipelineModelConfigs
): Promise<{ result: ReadResult; attempts: ReaderAttempt[] }> {
  const { ensembleReaders, backupReaders } = partitionReaders(readers);
  const readCacheKey = `read:parallel-ensemble:${document.sha256}:${readers
    .map((reader) => reader.id)
    .join('|')}:${configs.reconcile.provider}:${configs.reconcile.model}`;
  const cached = await cache.get<{ result: ReadResult; attempts: ReaderAttempt[] }>(readCacheKey);

  if (cached) {
    return cached;
  }

  if (ensembleReaders.length < 2) {
    return readWithFallback(document, readers, cache);
  }

  const parallelRuns = await Promise.all(ensembleReaders.map((reader) => runReader(document, reader)));
  const attempts = parallelRuns.map((run) => run.attempt);
  const successfulReads = parallelRuns.flatMap((run) => (run.result ? [run.result] : []));

  if (successfulReads.length >= 2) {
    const payload = {
      result: await reconcileParallelReads({
        document,
        reads: successfulReads,
        runtime,
        config: configs.reconcile
      }),
      attempts
    };
    await cache.set(readCacheKey, payload);

    return payload;
  }

  if (successfulReads.length === 1) {
    const singleSuccess = successfulReads[0];

    if (!singleSuccess) {
      throw new Error('Expected one successful read result but none was available.');
    }

    const payload = {
      result: normalizeReadResult(
        {
          ...singleSuccess,
          warnings: [...new Set([...singleSuccess.warnings, 'ensemble_peer_unavailable'])]
        },
        'parallel-ensemble'
      ),
      attempts
    };
    await cache.set(readCacheKey, payload);

    return payload;
  }

  let lastErrorMessage = attempts.at(-1)?.errorMessage ?? 'Unknown error';

  for (const reader of backupReaders) {
    const run = await runReader(document, reader);
    attempts.push(run.attempt);

    if (run.result) {
      const payload = {
        result: normalizeReadResult(run.result, 'parallel-ensemble'),
        attempts
      };
      await cache.set(readCacheKey, payload);

      return payload;
    }

    lastErrorMessage = run.attempt.errorMessage ?? lastErrorMessage;
  }

  throw new Error(`All readers failed: ${lastErrorMessage}`);
}

async function readDocument(
  document: NormalizedDocument,
  readers: PdfReader[],
  cache: PipelineCache,
  runtime: AiRuntime,
  configs: PipelineModelConfigs,
  requestedStrategy: ReadStrategy
): Promise<{ result: ReadResult; attempts: ReaderAttempt[]; strategyUsed: ReadStrategy; preflight: PreflightReadDecision }> {
  const preflight = analyzeReadComplexity(document);
  const strategyUsed =
    requestedStrategy === 'adaptive-ensemble'
      ? preflight.useEnsemble
        ? 'parallel-ensemble'
        : 'fallback'
      : requestedStrategy;

  const payload =
    strategyUsed === 'parallel-ensemble'
      ? await readWithParallelEnsemble(document, readers, cache, runtime, configs)
      : await readWithFallback(document, readers, cache);
  const actualStrategy = payload.result.strategy ?? strategyUsed;

  return {
    ...payload,
    strategyUsed: actualStrategy,
    preflight
  };
}

function buildPreparedDocument(input: ParseInput) {
  const normalized = normalizeDocumentInput(input);

  return tryExtractLocalPdfMetadata(normalized.data).then((localMetadata) => ({
    ...normalized,
    ...(localMetadata?.pageCount === undefined ? {} : { pageCountHint: localMetadata.pageCount }),
    ...(localMetadata?.text === undefined ? {} : { localTextHint: localMetadata.text })
  }));
}

export async function readPdf(
  input: ParseInput,
  options: ReadPdfOptions = {}
): Promise<ReadPdfOutput> {
  const pipelineStartedAt = Date.now();
  const stageDurationsMs: Record<string, number> = {};
  const runtime = options.aiRuntime ?? new LangChainAiRuntime();
  const cache = options.cache ?? new MemoryPipelineCache();
  const configs = resolveModelConfigs(options.modelConfigs);

  if (options.providerKeys) {
    runtime.setProviderKeys?.(options.providerKeys);
  }

  const document = await buildPreparedDocument(input);
  const readers =
    options.readers ??
    buildDefaultReaders(
      options.readerIds ?? DEFAULT_READER_IDS,
      runtime,
      configs,
      options.providerKeys
    );

  const readStartedAt = Date.now();
  const { result: readResult, attempts, preflight, strategyUsed } = await readDocument(
    document,
    readers,
    cache,
    runtime,
    configs,
    options.readStrategy ?? DEFAULT_READ_STRATEGY
  );
  stageDurationsMs.preflight = 0;
  stageDurationsMs.read = Date.now() - readStartedAt;

  const sanitizedText = applySanitizers(readResult.text, options.sanitize);

  return {
    rawText: readResult.text,
    sanitizedText,
    metadata: {
      documentHash: document.sha256,
      mimeType: document.mimeType,
      fileName: document.fileName,
      ...(document.externalId === undefined ? {} : { externalId: document.externalId }),
      sizeBytes: document.sizeBytes,
      ...(readResult.pageCount ?? document.pageCountHint) === undefined
        ? {}
        : { pageCount: readResult.pageCount ?? document.pageCountHint },
      reader: {
        readerId: readResult.readerId,
        readerLabel: readResult.readerLabel,
        tier: readResult.tier,
        ...(readResult.model === undefined ? {} : { model: readResult.model }),
        ...(readResult.strategy === undefined ? {} : { strategy: readResult.strategy }),
        ...(readResult.sourceReaderIds === undefined ? {} : { sourceReaderIds: readResult.sourceReaderIds })
      },
      preflight: {
        strategyUsed,
        reason: preflight.reason
      },
      attempts,
      stageDurationsMs,
      totalDurationMs: Date.now() - pipelineStartedAt
    }
  };
}

export async function parsePdf<TSchema extends z.ZodTypeAny = z.ZodTypeAny>(
  input: ParseInput,
  options: ParsePdfOptions<TSchema> = {}
): Promise<ParsedDocument<z.infer<TSchema>>> {
  const pipelineStartedAt = Date.now();
  const stageDurationsMs: Record<string, number> = {};
  const runtime = options.aiRuntime ?? new LangChainAiRuntime();
  const cache = options.cache ?? new MemoryPipelineCache();
  const configs = resolveModelConfigs(options.modelConfigs);
  const requestedType = resolveRequestedType(options);

  if (options.providerKeys) {
    runtime.setProviderKeys?.(options.providerKeys);
  }

  const document = await buildPreparedDocument(input);
  const readers =
    options.readers ??
    buildDefaultReaders(
      options.readerIds ?? DEFAULT_READER_IDS,
      runtime,
      configs,
      options.providerKeys
    );

  const readStartedAt = Date.now();
  const { result: readResult, attempts, preflight, strategyUsed } = await readDocument(
    document,
    readers,
    cache,
    runtime,
    configs,
    options.readStrategy ?? DEFAULT_READ_STRATEGY
  );
  stageDurationsMs.preflight = 0;
  stageDurationsMs.read = Date.now() - readStartedAt;

  const sanitizedText = applySanitizers(readResult.text, options.sanitize);

  const classifyStartedAt = Date.now();
  let classification: ClassificationResult;

  if (requestedType === 'auto') {
    const classificationCacheKey = `classify:${document.sha256}:${configs.classify.provider}:${configs.classify.model}:${options.classificationChars ?? 18_000}`;
    const cached = await cache.get<ClassificationResult>(classificationCacheKey);

    if (cached) {
      classification = cached;
    } else {
      classification = await runStructuredExtraction({
        runtime,
        input: buildClassificationPrompt(
          document.fileName,
          trimForModel(sanitizedText, options.classificationChars ?? 18_000)
        ),
        schema: ClassificationSchema,
        config: configs.classify,
        maxRetries: options.maxRetries ?? 3,
        retryDelayMs: options.retryDelayMs ?? 1_000
      });
      await cache.set(classificationCacheKey, classification);
    }
  } else if (requestedType === 'custom') {
    classification = {
      documentType: 'unknown',
      confidence: 1,
      rationale: 'Custom schema requested explicitly.',
      signals: ['custom-schema']
    };
  } else {
    classification = {
      documentType: requestedType,
      confidence: 1,
      rationale: 'Document type provided explicitly.',
      signals: ['explicit-type']
    };
  }
  stageDurationsMs.classify = Date.now() - classifyStartedAt;

  const extractionType = resolveExtractionType(requestedType, classification);
  const schema =
    requestedType === 'custom'
      ? options.schema
      : (resolveBuiltInSchema(extractionType) as TSchema | undefined);

  if (!schema) {
    throw new Error('A custom Zod schema is required when options.type is "custom".');
  }

  const extractStartedAt = Date.now();
  const prompt =
    requestedType === 'custom'
      ? `${options.prompt?.trim() ?? 'Extract structured data from this PDF.'}

Return only data grounded in the document text.
Also return confidence metadata:
- confidence.overall: 0 to 1
- confidence.perField: top-level field names only
- confidence.warnings: concrete extraction risks

Document text:
"""${trimForModel(sanitizedText, options.extractionChars ?? 60_000)}"""`
      : buildExtractionPrompt({
          type: extractionType,
          classifiedAs: classification.documentType,
          fileName: document.fileName,
          text: trimForModel(sanitizedText, options.extractionChars ?? 60_000),
          ...(options.prompt === undefined ? {} : { additionalInstructions: options.prompt })
        });

  const extraction = await runStructuredExtraction({
    runtime,
    input: prompt,
    schema: buildExtractionEnvelopeSchema(schema),
    config: configs.extract,
    maxRetries: options.maxRetries ?? 3,
    retryDelayMs: options.retryDelayMs ?? 1_000
  });
  stageDurationsMs.extract = Date.now() - extractStartedAt;

  const confidence = mergeConfidence({
    modelConfidence: {
      overall: extraction.confidence.overall,
      perField: extraction.confidence.perField,
      warnings: extraction.confidence.warnings
    },
    data: extraction.data,
    readResult,
    reviewThreshold: options.reviewThreshold ?? 0.72
  });

  return {
    data: extraction.data as z.infer<TSchema>,
    classification,
    confidence,
    rawText: readResult.text,
    sanitizedText,
    metadata: {
      documentHash: document.sha256,
      mimeType: document.mimeType,
      fileName: document.fileName,
      sizeBytes: document.sizeBytes,
      ...(document.externalId === undefined ? {} : { externalId: document.externalId }),
      ...(readResult.pageCount ?? document.pageCountHint) === undefined
        ? {}
        : { pageCount: readResult.pageCount ?? document.pageCountHint },
      reader: {
        readerId: readResult.readerId,
        readerLabel: readResult.readerLabel,
        tier: readResult.tier,
        ...(readResult.model === undefined ? {} : { model: readResult.model }),
        ...(readResult.strategy === undefined ? {} : { strategy: readResult.strategy }),
        ...(readResult.sourceReaderIds === undefined ? {} : { sourceReaderIds: readResult.sourceReaderIds })
      },
      preflight: {
        strategyUsed,
        reason: preflight.reason
      },
      attempts,
      stageDurationsMs,
      totalDurationMs: Date.now() - pipelineStartedAt
    }
  };
}

export const DEFAULT_EXTRACT_MODEL: ModelConfig = DEFAULT_MODEL_CONFIGS.extract;
export type { PipelineModelConfigs };
