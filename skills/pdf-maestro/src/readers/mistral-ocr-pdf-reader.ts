import { cleanExtractedText, clampConfidence, inferWarningFlags } from '../utils/document.js';
import { type AIProviderKeys } from '../ai/model.js';
import { type ModelConfig } from '../ai/types.js';
import { type NormalizedDocument, type PdfReader, type ReadResult } from '../types.js';

interface MistralOcrResponsePage {
  index?: number;
  markdown?: string;
}

interface MistralOcrResponse {
  pages?: MistralOcrResponsePage[];
}

export class MistralOcrPdfReader implements PdfReader {
  public readonly id = 'mistral-ocr-pdf' as const;
  public readonly label = 'Mistral OCR PDF reader';

  public constructor(
    private readonly config: ModelConfig,
    private readonly providerKeys?: Pick<AIProviderKeys, 'mistralApiKey'>
  ) {}

  public async read(document: NormalizedDocument): Promise<ReadResult> {
    const apiKey = this.providerKeys?.mistralApiKey ?? process.env.MISTRAL_API_KEY;

    if (!apiKey) {
      throw new Error('Mistral reader requires MISTRAL_API_KEY or providerKeys.mistralApiKey.');
    }

    const response = await fetch('https://api.mistral.ai/v1/ocr', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        model: this.config.model,
        document: {
          type: 'document_url',
          document_url: `data:${document.mimeType};base64,${document.base64}`
        },
        include_image_base64: false
      })
    });

    if (!response.ok) {
      const details = await response.text();
      throw new Error(`Mistral OCR request failed (${response.status}): ${details}`);
    }

    const payload = (await response.json()) as MistralOcrResponse;
    const pages = payload.pages ?? [];
    const text = cleanExtractedText(
      pages
        .map((page, index) => {
          const markdown = cleanExtractedText(page.markdown ?? '');

          if (!markdown) {
            return '';
          }

          return `# Page ${page.index ?? index + 1}\n${markdown}`;
        })
        .filter(Boolean)
        .join('\n\n')
    );

    if (!text) {
      throw new Error('Mistral OCR reader returned empty text.');
    }

    const pageCount = pages.length > 0 ? pages.length : document.pageCountHint;
    const warnings = inferWarningFlags(text, pageCount);
    const confidence = clampConfidence(0.89 - warnings.length * 0.08);

    return {
      text,
      tier: 2,
      readerId: this.id,
      readerLabel: this.label,
      model: `${this.config.provider}/${this.config.model}`,
      confidence,
      ...(pageCount === undefined ? {} : { pageCount }),
      warnings
    };
  }
}
