export type ModelProvider = 'google' | 'mistral';

export type GoogleModel =
  | 'gemini-2.5-pro'
  | 'gemini-2.5-flash'
  | 'gemini-2.5-flash-lite'
  | 'gemini-3.1-flash-lite-preview'
  | 'gemini-3-flash-preview'
  | 'gemini-3.1-pro-preview';

export type MistralModel = 'mistral-ocr-latest' | 'mistral-medium-latest' | 'mistral-large-latest';

export type SupportedModel = GoogleModel | MistralModel | (string & {});

export interface ModelConfig {
  provider: ModelProvider;
  model: SupportedModel;
  temperature?: number;
  maxTokens?: number;
}
