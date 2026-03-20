# OCR Guide

## Purpose

`pdf-maestro` is designed for PDFs where visual understanding matters more than raw coordinate extraction.

## Reader Strategy

- `adaptive-ensemble` (default)
- `parallel-ensemble`
- `fallback`

Default reader set:

1. `google-native-pdf`
2. `mistral-ocr-pdf`
3. `local-pdf-text`

Gemini is the OCR anchor and reconciliation model. Mistral is the parallel OCR companion on hard PDFs. The local reader is cheaper and useful for already-digital PDFs, but it is not OCR.

## Recommended Execution Pattern

1. Start with `--mode text` if the user first wants to inspect extraction quality.
2. Switch to `--mode json --type auto` when they want typed output.
3. If the PDF is clearly a known class, force the type (`invoice`, `contract`, `report`) to reduce classification noise.

## API Keys

- Preferred: `GEMINI_API_KEY`
- Supported alternative: `GOOGLE_API_KEY`
- Required for the parallel OCR path: `MISTRAL_API_KEY`

## Execution Pattern

- Easy digital PDFs should use the lightweight path.
- Scanned, degraded, or low-density PDFs should trigger Gemini + Mistral in parallel.
- Reconcile the two OCR outputs into one canonical transcript before classification or structured extraction.
- Use the local text reader only for already-digital PDFs or as a deterministic fallback when OCR is unnecessary.

## Output Discipline

- Use OCR/text mode when the user needs readable text or markdown-like output.
- Use structured mode when they need fields and automation-ready JSON.
- Treat low-confidence pages or fields as review candidates, not as ground truth.
