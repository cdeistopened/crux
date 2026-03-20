import { z } from 'zod';

import { getModel, type ModelInput } from './model.js';
import { type ModelConfig } from './types.js';

function isOptionalLike(schema: z.ZodTypeAny): boolean {
  return schema instanceof z.ZodOptional || schema instanceof z.ZodDefault;
}

function toPromptSchema(schema: z.ZodTypeAny): unknown {
  if (schema instanceof z.ZodDefault) {
    return toPromptSchema(schema._def.innerType);
  }

  if (schema instanceof z.ZodOptional) {
    return toPromptSchema(schema.unwrap());
  }

  if (schema instanceof z.ZodNullable) {
    return {
      anyOf: [toPromptSchema(schema.unwrap()), { type: 'null' }]
    };
  }

  if (schema instanceof z.ZodString) {
    return { type: 'string' };
  }

  if (schema instanceof z.ZodNumber) {
    return { type: 'number' };
  }

  if (schema instanceof z.ZodBoolean) {
    return { type: 'boolean' };
  }

  if (schema instanceof z.ZodEnum) {
    return { type: 'string', enum: schema.options };
  }

  if (schema instanceof z.ZodLiteral) {
    return { const: schema._def.value };
  }

  if (schema instanceof z.ZodArray) {
    return {
      type: 'array',
      items: toPromptSchema(schema.element)
    };
  }

  if (schema instanceof z.ZodRecord) {
    return {
      type: 'object',
      additionalProperties: toPromptSchema(schema._def.valueType)
    };
  }

  if (schema instanceof z.ZodObject) {
    const shape = schema.shape as Record<string, z.ZodTypeAny>;
    const properties: Record<string, unknown> = {};
    const required: string[] = [];

    for (const [key, value] of Object.entries(shape)) {
      properties[key] = toPromptSchema(value);

      if (!isOptionalLike(value)) {
        required.push(key);
      }
    }

    return {
      type: 'object',
      properties,
      required,
      additionalProperties: false
    };
  }

  return { type: 'string' };
}

function buildGoogleExtractionPrompt(input: string, schema: z.ZodTypeAny): string {
  return `${input}

Return only valid JSON.
- Do not wrap the JSON in markdown fences.
- Do not add commentary before or after the JSON.
- Use null when a nullable field is unknown.

Target JSON schema:
${JSON.stringify(toPromptSchema(schema), null, 2)}`;
}

function extractJsonObject(text: string): string {
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i);

  if (fenced?.[1]) {
    return fenced[1].trim();
  }

  const firstBrace = text.indexOf('{');
  const lastBrace = text.lastIndexOf('}');

  if (firstBrace === -1 || lastBrace === -1 || lastBrace < firstBrace) {
    throw new Error('Model did not return a JSON object.');
  }

  return text.slice(firstBrace, lastBrace + 1);
}

export async function runExtraction<T extends z.ZodTypeAny>(
  input: ModelInput,
  schema: T,
  config: ModelConfig
): Promise<z.infer<T>> {
  if (config.provider === 'google' && typeof input === 'string') {
    const completion = await runCompletion(buildGoogleExtractionPrompt(input, schema), config);
    const parsed = JSON.parse(extractJsonObject(completion));

    return schema.parse(parsed);
  }

  return getModel(config).withStructuredOutput(schema).invoke(input) as Promise<z.infer<T>>;
}

export async function runExtractionWithRetry<T extends z.ZodTypeAny>(
  input: ModelInput,
  schema: T,
  config: ModelConfig,
  maxRetries = 3,
  retryDelayMs = 1_000
): Promise<z.infer<T>> {
  let lastError: Error | null = null;

  for (let attempt = 1; attempt <= maxRetries; attempt += 1) {
    try {
      return await runExtraction(input, schema, config);
    } catch (error) {
      lastError = error instanceof Error ? error : new Error(String(error));

      if (attempt < maxRetries) {
        await new Promise((resolve) => setTimeout(resolve, retryDelayMs * attempt));
      }
    }
  }

  throw lastError ?? new Error('Extraction failed after all retries.');
}

export async function runCompletion(input: ModelInput, config: ModelConfig): Promise<string> {
  const raw: unknown = await getModel(config).invoke(input);

  if (typeof raw === 'object' && raw !== null && 'content' in raw) {
    const content = raw.content;

    return typeof content === 'string' ? content : JSON.stringify(content);
  }

  return String(raw);
}
