---
name: pdf-ocr
description: Convert PDFs to clean markdown using Gemini Flash OCR
version: 0.1.0
tools: [Bash]
---

# PDF OCR

Converts PDF documents to clean markdown using Gemini Flash vision. Handles chunking for large documents.

## When to Use

- User has a PDF to convert to markdown
- Batch processing a directory of PDFs
- Digitizing scanned documents, books, or papers

## Commands

```bash
# OCR a single PDF
bun run pdf-ocr/scripts/ocr.ts --file document.pdf

# Analyze without processing (cost estimate)
bun run pdf-ocr/scripts/ocr.ts --file document.pdf --analyze

# Process all PDFs in a directory
bun run pdf-ocr/scripts/ocr.ts --dir /path/to/pdfs/
```

## Requirements

- `GEMINI_API_KEY` environment variable
- Output goes to `output/ocr/` by default

## How It Works

1. **Small PDFs** (< 20MB, < 10 pages): Sent to Gemini in a single request
2. **Large PDFs**: Automatically chunked into 10-page segments, processed sequentially, then reassembled
3. Each chunk has retry logic (3 attempts with exponential backoff)
4. Failed chunks are marked with [ERROR] placeholders so partial results are preserved

## Output

Markdown with YAML frontmatter (title, pages, chunks, size, processing time). Preserves tables, headings, footnotes, and document structure.

## Cost

~$0.0001 per page (Gemini Flash). A 100-page document costs ~$0.01.
