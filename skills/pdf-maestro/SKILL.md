---
name: pdf-maestro
description: Use this skill whenever the user wants to parse, OCR, classify, or extract structured data from PDFs, especially scanned PDFs, image-based PDFs, multi-column layouts, tables, invoices, contracts, or reports. The skill uses an adaptive Gemini + Mistral OCR path for hard PDFs, keeps a deterministic local fallback for digital PDFs, and returns confidence-aware output for review.
metadata:
  version: "0.1.0"
  category: "document-processing"
---

# PDF Maestro

Adaptive PDF parsing skill with deterministic scripts and a local TypeScript implementation.

## When to Use It

- The user wants text or structured data out of a PDF.
- The PDF may be scanned, image-based, multi-column, table-heavy, or otherwise visually complex.
- The user needs invoices, contracts, reports, or unknown PDFs turned into typed JSON.
- The user wants confidence flags so low-quality extraction can be reviewed.

## Quick Start

Run these commands from the skill folder:

```bash
npm install
npm run parse -- --file /path/to/document.pdf --type auto --output ./output/result.json
```

For OCR/text-only output:

```bash
npm run parse -- --file /path/to/document.pdf --mode text --output ./output/result.txt
```

## Workflow

1. Install dependencies in this folder.
2. Run `scripts/parse-pdf.ts` through `npm run parse`.
3. Let the pipeline run preflight and choose between:
   - Gemini + Mistral in parallel for scanned or degraded PDFs
   - sequential reading for easy digital PDFs
4. If structured extraction is requested, inspect the confidence flags before trusting the result blindly.

## Command Options

- `--file` — PDF path to parse.
- `--type` — `auto`, `invoice`, `contract`, `report`, or `generic`.
- `--mode` — `json` for structured output, `text` for OCR/read output.
- `--output` — optional output file path.
- `--redact-pii` — redact emails and phone numbers in sanitized text.

## Environment

- `GEMINI_API_KEY` or `GOOGLE_API_KEY` enables the Gemini OCR/reconciliation/extraction path.
- `MISTRAL_API_KEY` enables the parallel OCR reader for hard PDFs.

## References

- Read `references/ocr-guide.md` for the OCR-first execution flow and model routing.
- Read `references/gemini-mistral-ensemble.md` for the ensemble rationale and decision rules.
- Read `references/edge-cases.md` for tables, multi-column layouts, and confidence handling.
- Read `references/structured-extraction.md` for built-in schemas and integration patterns.

## Customization Points

- OCR anchor model: ~~gemini-2.5-flash~~
- Parallel OCR companion: ~~mistral-ocr-latest~~
- Structured extraction model: ~~gemini-2.5-flash~~
- Review threshold: ~~0.72~~
- Read strategy: ~~adaptive-ensemble~~
- Reader set: ~~google-native-pdf, mistral-ocr-pdf, local-pdf-text~~

## Examples

- `examples/mock-invoice.ts` shows a no-network mock flow for local development.
- `evals/evals.json` contains realistic prompts to benchmark the skill behavior.
