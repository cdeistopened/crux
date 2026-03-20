# Structured Extraction

## Built-In Types

`pdf-maestro` ships with four built-in document types:

- `invoice`
- `contract`
- `report`
- `generic`

Use `--type auto` when the document family is not obvious. Use an explicit type when you already know the class.

## JSON Mode

Run:

```bash
npm run parse -- --file ./document.pdf --type auto --output ./output/result.json
```

The output includes:

- `data` — typed extracted fields
- `classification` — detected document class
- `confidence` — overall and per-field confidence
- `metadata` — reader choice, attempts, preflight strategy, timing

## Text Mode

Run:

```bash
npm run parse -- --file ./document.pdf --mode text --output ./output/result.txt
```

Use this when the user wants readable OCR output or when you want to inspect extraction quality before forcing a schema.

## Integrating in Code

The implementation lives in `src/`. Import `parsePdf` for structured extraction and `readPdf` for OCR/text-only reads.

Reader metadata now includes:

- `metadata.reader.strategy`
- `metadata.reader.sourceReaderIds`
- `metadata.preflight.strategyUsed`
- `metadata.preflight.reason`
