# Gemini + Mistral Ensemble

## Decision

`pdf-maestro` uses **Gemini and Mistral together on hard PDFs**, not as blind fallbacks for one another.

The intended flow is:

```text
preflight
  -> easy digital PDF: sequential read path
  -> scanned / degraded PDF: Gemini + Mistral in parallel
  -> reconciliation into one canonical transcript
  -> classification / extraction
```

## Why

- Gemini and Mistral make different OCR mistakes on scans, tables, and multi-column layouts.
- Parallel OCR is more useful than silent fallback because disagreement becomes visible and can lower confidence.
- Local text extraction remains the deterministic safety net for digitally generated PDFs.

## Rules

1. Keep Gemini as the semantic anchor for reconciliation, classification, and structured extraction.
2. Run Mistral at the OCR layer only.
3. Do not silently switch providers end-to-end.
4. If OCR outputs diverge materially, lower confidence and flag the result instead of pretending certainty.

## API Keys

- `GEMINI_API_KEY` or `GOOGLE_API_KEY`
- `MISTRAL_API_KEY`
