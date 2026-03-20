import { type BaseMessageLike } from '@langchain/core/messages';
import { ChatGoogleGenerativeAI } from '@langchain/google-genai';
import { type ModelConfig } from './types.js';

export type ModelInput = string | BaseMessageLike[];

export interface ChatModelLike {
  withStructuredOutput(schema: unknown): { invoke(input: ModelInput): Promise<unknown> };
  invoke(input: ModelInput): Promise<unknown>;
}

export interface AIProviderKeys {
  googleApiKey?: string;
  mistralApiKey?: string;
}

let providerKeys: AIProviderKeys = {};

export function setAIProviderKeys(keys: AIProviderKeys): void {
  providerKeys = { ...keys };
}

export function getModel(config: ModelConfig): ChatModelLike {
  const { provider, model, temperature = 0, maxTokens } = config;

  switch (provider) {
    case 'google':
      return new ChatGoogleGenerativeAI({
        model,
        temperature,
        ...(maxTokens === undefined ? {} : { maxOutputTokens: maxTokens }),
        ...(providerKeys.googleApiKey === undefined ? {} : { apiKey: providerKeys.googleApiKey })
      }) as unknown as ChatModelLike;
    default:
      throw new Error(`Unsupported model provider: ${String(provider)}`);
  }
}
