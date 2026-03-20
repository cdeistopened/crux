# pdf-vision

**Gemini vision-powered PDF → markdown.** Handles scanned docs, multi-column layouts, tables, footnotes, and degraded documents that text-based extraction destroys.

Built for the [Sundial Skillathon](https://sundial.so) by Charlie Deist.

## The Problem

Every PDF extraction tool — pypdf, pdfplumber, Adobe Acrobat, even LLM-powered services like DeepRead — treats PDFs as structured data: coordinates, font metadata, text runs. This works for clean digital PDFs. It fails catastrophically on:

- **Scanned documents** (no text layer at all)
- **Two-column layouts** (text gets read across columns instead of down)
- **Complex tables** (headers garbled, rows merged)
- **Footnotes** (mixed into body text)
- **Degraded scans** (OCR errors compound)

pdf-vision sends the actual rendered PDF pages to Gemini's vision models. It sees documents the way humans do — as images with structure and meaning.

## Results

### The "Wow" Demo: India Tender (170p, scanned)

| Method | Page 2 Output | Time |
|--------|--------------|------|
| pymupdf | **0 words** | instant |
| pypdf | **0 words** | instant |
| pdfplumber | **0 words** | instant |
| **pdf-vision** | **278 words, structured markdown** | 2.6s |

### Head-to-Head vs DeepRead (1,784 installs)

25-page Legal RFP, full document:

| | pdf-vision | DeepRead |
|---|-----------|----------|
| **Time** | **37s** | ~5 min |
| **Words extracted** | **11,430** | 9,030 |
| **Cost** | **$0.11** | $0.24 |
| **Dense legal clauses** | **Verbatim** | Summarized away |

**Critical finding:** DeepRead's multi-model consensus *summarizes* dense numbered clauses instead of extracting them. Page 12 of the Legal RFP: pdf-vision returns 482 words of warranty provisions. DeepRead returns 20 words: "Numbered clauses (2 through 11) containing warranty and representation provisions." For legal documents, this is a dealbreaker.

### Eval Suite: 25/26 Assertions Passing (96.2%)

| Test | Document | Score |
|------|----------|-------|
| Tax table (6 cols, 180+ rows) | IRS 1040 p69 | 7/7 |
| Flowchart decision tree | IRS 1040 p10 | 6/6 |
| Two-column reading order | IRS 1040 p20 | 3/3 |
| Full legal RFP (25p) | Legal Ops RFP | 4/4 |
| Short doc efficiency (6p) | Stargate RFP | 3/3 |
| Government RFI (42p) | DOE AI Infra | 2/3 |

## Architecture

### 1. Preflight Analysis (~$0.005)

Samples 8 pages from beginning, middle, and end of the document. Sends to Gemini flash-lite to detect:
- Document type, language, scan quality
- Column layout (single, two-column, three-column)
- Footnotes, tables, flowcharts, handwriting
- Running headers/footers (exact text, for exclusion)
- Text density and recommended chunk size

**Why sample from multiple points:** A 123-page Latin manuscript with an English preface fools a first-5-pages sample. Our scattered sampling correctly detected: Latin, two-column, footnotes, running header "S. HILDEGARDIS."

### 2. Tiered Model Routing

| Difficulty | Model | Cost/1M tokens |
|-----------|-------|---------------|
| Clean digital | gemini-2.5-flash-lite | $0.10 / $0.40 |
| Everything else | gemini-3.1-flash-lite-preview | $0.25 / $1.50 |

**2.5x cost difference** between tiers. 2.5-flash-lite is fast and cheap for clean digital text. 3.1-flash-lite handles scans, multi-column, Latin, tables — and extracts more complete content (including footnotes the 3.0 models skip).

### 3. Adaptive Chunking

Chunk size based on document density:
- Dense scholarly text: 6-10 pages per chunk
- Standard documents: 12-15 pages
- Short docs (<15 pages): single chunk

Each chunk includes continuation context ("Pages 13-24 of 126. Continue from previous.") for cross-page coherence.

### 4. Per-Chunk Confidence Scoring

Every chunk scored 0.0–1.0 based on:
- Output length vs expected (from preflight word density)
- Truncation detection
- Garbled text runs
- Unbalanced markdown
- Hallucination detection (generic filler phrases in short chunks)

Low-confidence chunks flagged in YAML frontmatter for human review.

### 5. Boundary Smoothing

AI-powered pass between adjacent chunks to:
- Merge sentences broken at chunk boundaries
- Remove duplicate headers
- Clean continuation artifacts

### 6. Assembly

Final markdown with YAML frontmatter:
```yaml
---
source_file: document.pdf
pages: 42
models_used:
  gemini-3.1-flash-lite-preview: 42 pages
total_cost: $0.08
avg_confidence: 0.80
document_type: other
language: english
has_tables: true
---
```

## Three Differentiating Features

### Continual Learning

```bash
# You correct a mistake in the output
python scripts/learn.py original.md corrected.md
# → Extracts patterns, saves to ~/.pdf-vision/corrections.json
# → Next run: matching corrections injected as "Known Issues" in prompt
```

The skill gets smarter from every correction. Tested on a Migne Latin manuscript:
- **Structural patterns** (bold markers misformatted as footnote markers) → correctly learned and applied on re-run
- **Content overrides** (title case vs ALL-CAPS) → correctly ignored when the source shows ALL-CAPS

### SKILL.md Customization

Edit `~~value~~` markers in SKILL.md to change pipeline behavior:

```
OCR Model (clean pages): ~~gemini-2.5-flash-lite~~
Max chunk size: ~~15 pages~~
Min confidence threshold: ~~0.7~~
```

Change `~~gemini-2.5-flash-lite~~` to `~~gemini-3-flash-preview~~` → pipeline uses the new model. No code changes needed.

### Domain Presets

Enable industry-specific prompt instructions:

```
- Legal: ~~enabled~~ — Preserve clause numbering, extract defined terms, never summarize
- Government: ~~enabled~~ — Preserve form blanks, checkbox states, cross-references
- Latin Manuscript: ~~enabled~~ — Column markers, editorial apparatus, ALL-CAPS headings
```

## Honest Learnings

1. **Preflight is worth it** — $0.005 to avoid using a 20x-more-expensive model on clean docs. The bug was sampling strategy (first 5 pages), not the concept. Fixed with scattered sampling.

2. **Document-level routing is good enough** — Per-chunk routing would double API calls. Most real documents are homogeneous. The exception (English preface → Latin body) is rare.

3. **Image-heavy pages can hallucinate** — On a 42-page government RFI with map pages, the model fabricated lab descriptions with wrong names instead of marking pages as image-only. Fixed with anti-fabrication prompt + filler-phrase detector. Minor issue: correct content still appeared in later chunks.

4. **Continual learning works for structure, not content** — Corrections that match visual reality on the page are applied. Corrections that contradict what the model sees are ignored. This is correct behavior.

5. **Scanned + two-column needs the "hard" model** — The cheaper models produce noticeably worse results on degraded scans. Difficulty classifier now upgrades scanned+two-column to "hard" automatically.

## Quick Start

```bash
pip install pymupdf google-genai
export GEMINI_API_KEY=your-key

# Analyze a PDF (no OCR, just document analysis)
python scripts/preflight.py document.pdf

# Convert PDF to markdown
python scripts/ocr_pipeline.py document.pdf

# Convert with custom chunk size
python scripts/ocr_pipeline.py document.pdf -c 8

# Learn from a correction
python scripts/learn.py original.md corrected.md
```

## File Structure

```
pdf-vision/
├── SKILL.md              # Skill definition (Sundial reads this)
├── BENCHMARK.md           # Head-to-head results vs DeepRead
├── LEARNINGS.md           # Honest assessments of design decisions
├── README.md              # This file
├── scripts/
│   ├── ocr_pipeline.py    # Main pipeline (preflight → chunk → OCR → score → smooth → assemble)
│   ├── preflight.py       # Document analysis (scattered sampling, difficulty classification)
│   ├── config.py          # SKILL.md ~~value~~ parser + corrections loader
│   ├── learn.py           # Continual learning CLI (diff → extract patterns → save)
│   └── benchmark.py       # DeepRead comparison runner
├── assets/
│   ├── corrections.json   # Seed file for continual learning
│   └── test-docs/         # 6 test PDFs (India tender, GSA/DISA, NIH, RFI, Legal RFP, Stargate)
└── evals/
    ├── evals.json         # 7 eval tasks, 26 assertions
    ├── results.json       # 25/26 passing (96.2%)
    └── run_evals.py       # Eval runner
```
