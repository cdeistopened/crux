import { HumanMessage } from '@langchain/core/messages';
import { type z } from 'zod';

import { runCompletion, runExtractionWithRetry } from './extract.js';
import { setAIProviderKeys, type AIProviderKeys, type ModelInput } from './model.js';
import { type ModelConfig } from './types.js';

export interface AiRuntime {
  setProviderKeys?(keys: AIProviderKeys): void;
  runCompletion(input: ModelInput, config: ModelConfig): Promise<string>;
  runExtraction<T extends z.ZodTypeAny>(
    input: ModelInput,
    schema: T,
    config: ModelConfig,
    options?: { maxRetries?: number; retryDelayMs?: number }
  ): Promise<z.infer<T>>;
}

export class LangChainAiRuntime implements AiRuntime {
  public setProviderKeys(keys: AIProviderKeys): void {
    setAIProviderKeys(keys);
  }

  public async runCompletion(input: ModelInput, config: ModelConfig): Promise<string> {
    return runCompletion(input, config);
  }

  public async runExtraction<T extends z.ZodTypeAny>(
    input: ModelInput,
    schema: T,
    config: ModelConfig,
    options: { maxRetries?: number; retryDelayMs?: number } = {}
  ): Promise<z.infer<T>> {
    return runExtractionWithRetry(input, schema, config, options.maxRetries, options.retryDelayMs);
  }
}

export { HumanMessage };
