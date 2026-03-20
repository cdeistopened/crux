# Edge Cases

## Multi-Column Layouts

Prefer the OCR-capable ensemble path first. Coordinate-based extraction often scrambles reading order on two-column and three-column documents.

## Tables

Tables are often partially recoverable in text mode and more usable in structured mode when the prompt is constrained to a known schema. For financial documents, prefer `--type invoice` or a custom schema in code.

## Scanned PDFs

Scanned documents should be treated as ensemble OCR documents from the start. Do not rely on the local text fallback as the primary path.

## Confidence Flags

The pipeline merges reader confidence and model confidence. If `requiresReview` is `true`, assume at least one of these happened:

- OCR quality was weak
- Gemini and Mistral disagreed materially
- the extraction schema was a poor fit
- the source layout was visually ambiguous

## Practical Rule

For operational workflows, review any result with:

- `confidence.overall < 0.72`
- non-empty `confidence.flags`
- obviously sparse or null-heavy structured output
