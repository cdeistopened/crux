import { type AiRuntime, HumanMessage } from '../ai/runtime.js';
import { type ModelConfig } from '../ai/types.js';
import { buildPdfReadPrompt } from '../prompts.js';
import { type NormalizedDocument, type PdfReader, type ReadResult } from '../types.js';
import { clampConfidence, cleanExtractedText, inferWarningFlags } from '../utils/document.js';

export class GoogleNativePdfReader implements PdfReader {
  public readonly id = 'google-native-pdf' as const;
  public readonly label = 'Google native PDF reader';

  public constructor(
    private readonly runtime: AiRuntime,
    private readonly config: ModelConfig
  ) {}

  public async read(document: NormalizedDocument): Promise<ReadResult> {
    const prompt = buildPdfReadPrompt(document.fileName);
    const input = [
      new HumanMessage({
        content: [
          { type: 'text', text: prompt },
          { type: 'media', mimeType: document.mimeType, data: document.base64 }
        ]
      })
    ];

    const text = cleanExtractedText(await this.runtime.runCompletion(input, this.config));

    if (!text) {
      throw new Error('Google reader returned empty text.');
    }

    const warnings = inferWarningFlags(text, document.pageCountHint);
    const confidence = clampConfidence(0.92 - warnings.length * 0.08);

    return {
      text,
      tier: 1,
      readerId: this.id,
      readerLabel: this.label,
      model: `${this.config.provider}/${this.config.model}`,
      confidence,
      ...(document.pageCountHint === undefined ? {} : { pageCount: document.pageCountHint }),
      warnings
    };
  }
}
