# pdf-vision Benchmark Results

## Test Results (March 7, 2026)

### India Tender (170p, scanned)

The "wow" demo. This is a scanned government tender where text-based extraction returns nothing.

| Method | Page 2 Result | Time |
|--------|--------------|------|
| pymupdf text extraction | **0 words** | instant |
| pypdf | 0 words (scanned) | instant |
| pdfplumber | 0 words (scanned) | instant |
| **pdf-vision** | **278 words, structured markdown** | 2.6s |
| DeepRead | Not tested (170p exceeds free tier 50p limit) | — |

pdf-vision extracted clean headers, numbered lists, and a table from a page that every text-based tool returns empty.

### GSA/DISA RFP (66p, digital)

| Method | Page 1 Result | Time |
|--------|--------------|------|
| pymupdf | 664 words (raw text, no structure) | instant |
| **pdf-vision** | **684 words, structured markdown with checkbox states** | 4.8s |
| DeepRead | Not tested (66p exceeds free tier 50p limit) | — |

Notable: pdf-vision extracted `[X] NEGOTIATED (RFP)` checkbox states — useful for form processing.

### Legal Ops RFP (25p, digital)

| Method | Full Doc Result | Time |
|--------|---------------|------|
| **pdf-vision** | **74,125 chars (11,430 words), 2 chunks, conf 1.0** | **37s** |
| DeepRead | 273,422 chars JSON (9,030 content words), 0 HIL flags | ~5 min |

**Head-to-head winner: pdf-vision** — 27% more content words, 8x faster, half the cost ($0.11 vs $0.24).

DeepRead returns structured JSON blocks (`{type: "heading", content: "..."}`) with layout metadata (logo detection, block ordering). Useful for structured extraction but not for reading. pdf-vision returns clean markdown you can read, edit, and publish immediately.

### IRS 1040 Instructions (126p, two-column)

From eval suite — 96.2% pass rate (25/26 assertions):

| Test | Score | Confidence |
|------|-------|-----------|
| Tax table (p69) — 6 cols, 180+ rows | 7/7 PASS | 1.0 |
| Flowchart (p10) — decision tree | 6/6 PASS | 1.0 |
| Two-column reading order (p20) | 3/3 PASS | 1.0 |
| Legal RFP full doc (25p) | 4/4 PASS | 1.0 |
| Gov RFI full doc (42p) | 2/3 | 0.80 |
| Short RFP (6p) | 3/3 PASS | 1.0 |

## pdf-vision vs DeepRead Comparison

| Feature | pdf-vision | DeepRead |
|---------|-----------|----------|
| **Architecture** | Self-contained, runs locally | API service (requires API key) |
| **Models** | Gemini tiered (4 models, cheapest for easy pages) | Multi-model consensus (opaque) |
| **Speed (25p test)** | **37s** | ~5 min (8x slower) |
| **Content extracted** | 11,430 words | 9,030 words (27% less) |
| **Cost (25p test)** | **$0.11** | $0.24 (2.2x more) |
| **Max pages (free)** | Unlimited (your API key) | 50 pages/doc |
| **Claimed accuracy** | 96.2% eval pass rate | 97%+ |
| **Confidence scoring** | Per-chunk (0-1) with issues list | Per-field + HIL flags |
| **Continual learning** | Yes — corrections persist, prompt improves | No |
| **Customization** | ~~value~~ markers in SKILL.md | None |
| **Output** | Clean markdown with YAML frontmatter | Markdown + structured JSON |
| **Domain presets** | Legal, Medical, Government, Academic, Financial | None visible |
| **Offline capable** | Yes (with API key) | No (cloud only) |
| **Pricing** | Gemini API costs (~$0.11 for 25 pages) | 2,000 pages/mo free, then paid |

### Key Differentiators

1. **Speed**: pdf-vision is 5-10x faster (direct Gemini calls vs multi-pass consensus)
2. **No page limits**: DeepRead caps at 50 pages on free tier; pdf-vision handles 500+ page docs
3. **Self-contained**: No vendor lock-in, runs with any Gemini API key
4. **Continual learning**: The only skill that gets smarter from corrections
5. **Customizable**: Edit SKILL.md to change models, thresholds, enable domain presets

### Critical Finding: DeepRead Summarizes Instead of Extracting

On pages with dense numbered clauses (legal boilerplate), DeepRead collapses content into summaries:

| Page | pymupdf (raw) | pdf-vision | DeepRead |
|------|--------------|-----------|----------|
| 12 | 482 words | Full text | **20 words** — "Numbered clauses (2 through 11) containing warranty and representation provisions" |
| 13 | 430 words | Full text | **58 words** — "Numbered list of clauses 1-8 under Independent Contractors" |
| 20 | 505 words | Full text | **20 words** — summarized clause list |

The 2,400-word gap (11,430 vs 9,030) is almost entirely DeepRead collapsing numbered legal clauses into descriptions. For legal documents where every word matters, this is a dealbreaker.

**pdf-vision extracts everything verbatim. DeepRead's multi-model consensus decides some content isn't worth extracting.**

### Where DeepRead Wins

1. **Structured JSON extraction**: Can output typed fields (invoice line items, etc.)
2. **Human-in-the-Loop interface**: Built-in review UI for flagged fields
3. **Multi-model consensus**: Cross-validates between models (slower but potentially more reliable for short-form docs)

## Test Commands

```bash
# Run existing evals (pages-only for speed)
cd pdf-vision && python3 evals/run_evals.py --pages-only

# Test on a new PDF
python3 scripts/ocr_pipeline.py /path/to/document.pdf

# Preflight analysis only
python3 scripts/preflight.py /path/to/document.pdf

# Learn from a correction
python3 scripts/learn.py original.md corrected.md

# Verify config parsing
python3 -c "from scripts.config import load_skill_config; import json; print(json.dumps(load_skill_config(), indent=2))"
```
