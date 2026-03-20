# pdf-vision Learnings

## Learning Loop Results (Hildegard Physica Test)

Ran learn.py on a corrected Migne Latin manuscript page. 6 patterns extracted, 7 matched on re-run.

**What improved:** Bold column markers (B, C, D) that were incorrectly rendered as `**B**` inline — the model dropped them entirely on the corrected run rather than misformatting them. Partial win.

**What didn't change:** Title capitalization (`DE GANPHORA` stayed all-caps). The correction tried to force title case, but Gemini correctly preserved what the scanned page actually shows — Migne uses all-caps chapter headings. The correction was wrong, not the model. Lesson: corrections must match source truth, not editorial preference.

**Takeaway:** Continual learning works for *structural* patterns (bold vs footnote markers, formatting rules) but not for *content* changes that contradict what the model sees on the page. This is actually the right behavior.

---

## Honest Assessment: Is Preflight Necessary?

### What It Does
- Sends first N pages to Gemini flash-lite (~$0.005)
- Returns: document_type, language, column layout, footnotes, scan quality, difficulty
- Used to: select model tier, set chunk size, build prompt

### The Problem
**Preflight only samples the first 5 pages by default.** For Hildegard, those were 3 English intro pages + 2 blank-looking scanned pages. It completely missed:
- Two-column Latin layout (starts page ~8)
- Footnotes (throughout)
- The real difficulty level

It classified the doc as `standard` when it's clearly `hard`. We had to manually override to `gemini-3-flash-preview`.

### Fix: Sample from Multiple Points (IMPLEMENTED)
Preflight now samples beginning (3), middle (3), and end (2) — not just the start. A 123-page Latin manuscript with an English preface will always fool a first-5-pages sample.

**Before fix (Hildegard):** language=mixed, has_two_columns=false, has_footnotes=false
**After fix (Hildegard):** language=latin, has_two_columns=true, has_footnotes=true, running_header="S. HILDEGARDIS"

### Verdict
**Preflight IS valuable** — it correctly detected two-column, footnotes, and Latin when given deeper pages (sample_pages=15). The bug is the sampling strategy, not the concept. Cost is trivial ($0.005). The alternative — always using the most expensive model — costs 20x more on clean docs.

---

## Two-Tier Model Routing (Simplified from Four)

### Evolution
Started with 4 tiers (clean/standard/hard/critical) mapping to 3 different Gemini models. After testing all 3 models on the same 10 Latin manuscript pages, simplified to 2 tiers:

| Tier | Model | Cost/1M (in/out) |
|------|-------|-----------------|
| Clean digital | gemini-2.5-flash-lite | $0.10 / $0.40 |
| Everything else | gemini-3.1-flash-lite-preview | $0.25 / $1.50 |

### Key Finding
**Gemini 3.1 Flash Lite > 3.0 Flash Preview on every metric:**
- 4x more content extracted (214K vs 50K chars on same pages)
- Half the cost ($0.25/M vs $0.50/M input)
- Captures footnote bodies that 3.0 skips entirely
- Handles Latin, Greek characters, editorial apparatus, column markers

### Document-Level vs Chunk-Level
Routing is document-level (one model for the whole doc). Most real documents are homogeneous. Mixed docs (English preface → Latin body) are the exception. Per-chunk routing would double API calls for marginal benefit.

---

## Demo Screenshots Worth Capturing

1. **IRS Tax Table (page 69):** pypdf garbles headers, pdfplumber returns empty, pdf-vision gets clean markdown table. The original benchmark comparison.

2. **India Tender (page 2):** pymupdf = 0 words, pdf-vision = 278 words structured markdown. The "wow" moment.

3. **DeepRead summarization bug:** Page 12 of Legal RFP — DeepRead returns "Numbered clauses (2 through 11) containing warranty provisions" (20 words). pdf-vision returns the actual clause text (482 words). Killer finding.

4. **Learning loop:** Side-by-side of corrections.json before/after learn.py, showing patterns extracted from a single correction.

5. **Config customization:** Edit `~~disabled~~` to `~~enabled~~` for Legal domain in SKILL.md, show the domain instructions appearing in the prompt.

---

## Latin Manuscript Observations

The Hildegard Physica test revealed patterns specific to Migne/Patrologia Latina editions:

1. **Column markers** (`<!-- col. 1125 -->`) — Migne column numbers are the standard citation system for patristic texts. pdf-vision preserves them correctly.

2. **German vernacular glosses** — Words like *olemechte*, *gegicht*, *gelsucht* appear in italics within Latin text. These are Middle High German terms Hildegard used. OCR handles them well with `*word*` italic notation.

3. **Editorial apparatus** — `[add. ed.]`, `[des. in ed.]`, `[om. ed.]` — critical apparatus notes indicating what the modern editor added, deleted, or omitted. Correctly preserved.

4. **Footnote style** — Migne uses numbered footnotes for botanical identifications (`[^1]: Dryobalanops Camphora`). pdf-vision correctly renders these.

5. **Two-column with running headers** — Standard Migne layout. The LATIN_OCR_PROMPT in ocr_pipeline.py handles this correctly when the language is detected as Latin.

6. **ALL-CAPS chapter headings** — `CAP. XL. — DE GANPHORA` is faithful to the source. Don't "correct" this to title case.

---

## Government Tender Edge Cases (India Tender, 170 pages)

Tested 8 representative pages across the document. Key findings:

### What Works Well
- **Checklist forms** (p140): Tables with `Yes/No/NA` columns, blank fields (`____`), cross-references (`ITB-clause 9.2`) all extracted perfectly
- **Body text** (p30, p60, p100): Dense legal prose with numbered clauses preserved correctly at 400-530 words/page, confidence 1.0
- **Cover pages** (p1, p5): Short pages correctly identified as sparse — titles, org names, tender numbers extracted

### Edge Cases Found
1. **Blank/separator pages** (p15): 1 word returned. These are intentionally blank pages in the tender. Could auto-detect and skip.
2. **Running headers/footers**: Preflight correctly detected "Procurement of GOODS" (header) and "Procuring Organisation" (footer) — these get stripped from output.
3. **Form blanks**: `Bidder's Name_________________________` preserved with underscores. Useful for downstream form-filling tools.
4. **Checkbox columns**: `Yes/ No/ NA` column headers in markdown tables. Future: could normalize to `[X]/[ ]/N/A`.
5. **Mixed density**: Cover pages have ~20 words, body has ~500 words. Confidence scorer correctly flags sparse pages but doesn't false-alarm on intentionally sparse covers.

### Government Domain Preset (Updated)
When enabled, adds to prompt:
- Preserve form field blanks (`____`)
- Extract checkbox states (`[X]/[ ]`)
- Keep cross-references (`ITB-clause 9.2`)
- Preserve tender numbering

---

## Critical Finding: Image-Page Hallucination (Government RFI)

### The Bug
When chunk 2 (pages 13-24) of the DOE AI Infrastructure RFI was processed, the model encountered ~8 pages of full-page maps/satellite images with only ~4 pages of actual text (Paducah, Portsmouth, Brookhaven, Fermi appendices).

Instead of marking image pages as `*(Map/image omitted)*`, the model **fabricated plausible-sounding lab descriptions** for Appendices 7-10 that don't exist in the source document. The hallucinated text reads like generic DOE boilerplate:

> "Idaho National Laboratory is uniquely positioned to support large-scale AI data center deployment..."
> "Savannah River Site is well-suited for large-scale AI data center deployment..."

Meanwhile the REAL appendix entries (NETL, NREL, Oak Ridge, PNNL, PPPL, LANL) appear later in chunks 3-4 with specific details (acreage, MW capacity, transmission line voltages).

### Evidence
- Chunk 2: 672 words extracted vs 4,200 expected (confidence 0.70)
- The model fabricated entries with **wrong lab names**: output says "Appendix 7. Idaho National Laboratory" but the real Appendix 7 is NETL. Says "Appendix 8. Savannah River Site" but real Appendix 8 is NREL. Says "Appendix 10. Los Alamos" but real Appendix 10 is PNNL.
- The hallucinated block (output lines 251-279) contains zero specific numbers or measurements — all generic boilerplate
- The real block (lines 281+) contains dozens of specific figures (137 acres, 57 acres, 562 acres, 500KV, etc.)
- Pages 13-24 are ~67% full-page maps/satellite images with only 4 pages of text (Paducah, Portsmouth, Brookhaven, Fermi). The model skipped the real text and fabricated future appendix entries instead.

### Fixes Applied
1. **Anti-hallucination prompt instruction**: "If a page is mostly a map/chart/photograph, output ONLY `*(Map/image omitted)*`. Do NOT describe, summarize, or narrate what the image shows. Do NOT fabricate text."
2. **Hallucination detection in confidence scorer**: When a chunk is short AND contains 2+ generic filler phrases ("is well-positioned to support", "is well-suited for", "make it an ideal location"), flag as "possible hallucination" and reduce confidence by 0.3.

### Implications
This is the **most dangerous failure mode** — it passes casual review because the content sounds plausible. Only caught by comparing against the source PDF. The confidence scorer previously gave 0.70 (below threshold but not flagged for review). With the hallucination detector, the same chunk would score ~0.40 and trigger human review.

---

### Difficulty Classification (Resolved)
The India tender was initially classified as `standard` instead of `hard` because scanned + two-column wasn't upgraded. Fixed: `classify_difficulty` now upgrades scanned + two-column to `hard`. With the simplified 2-tier routing, both `standard` and `hard` use the same model (3.1 Flash Lite), so this mainly affects cost estimation and reporting.
