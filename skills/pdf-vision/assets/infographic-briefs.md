# pdf-vision Infographic Briefs

5 infographics for the Sundial Skillathon submission site. Generate with nano-banana-image-generator using editorial-infographic style (Vox/risograph aesthetic).

---

## 1. The Zero Problem

**Concept:** Bar chart showing 4 PDF tools on a scanned document. Three return zero. One returns structured markdown.

**Data:**
| Tool | Words Extracted |
|------|----------------|
| pymupdf | 0 |
| pypdf | 0 |
| pdfplumber | 0 |
| pdf-vision | 278 |

**Prompt:**

```
Create a bold editorial infographic comparing PDF extraction tools on a scanned document.

CONCEPT: A horizontal bar chart titled "THE ZERO PROBLEM" showing four tools tested on a 170-page scanned India government tender. Three tools (pymupdf, pypdf, pdfplumber) show zero-length bars with "0 words" labels. The fourth (pdf-vision) shows a full-width green bar labeled "278 words, structured markdown, 2.6s". The visual tension between three failures and one success tells the whole story.

STYLE: Risograph/screen-print aesthetic. Bold color blocks on textured cream/kraft paper. Visible halftone dots, ink grain, slight print misregistration. Think indie design poster, not corporate chart.

COMPOSITION: Horizontal layout. Title large at top left. Four horizontal bars stacked vertically. Tool names left-aligned in bold mono. The three zero bars should be tiny red stubs. The pdf-vision bar extends fully in green. Below the chart: small italic text "India Government Tender, 170 pages, scanned PDF"

COLORS: Deep navy for text and tool labels. Red/coral for the zero bars. Green/teal for the pdf-vision bar. Warm cream background with paper grain.

TYPOGRAPHY: Bold heavy sans-serif title. Monospace tool names. Clear data labels.

AVOID: 3D effects, gradients, corporate styling, clip art, perfect geometry. No logos.

FORMAT: 16:9
```

---

## 2. DeepRead Summarizes, We Extract

**Concept:** Side-by-side comparison showing a legal document page. Left side: 20 words (summarized). Right side: 482 words (verbatim). The left panel is nearly empty. The right panel is dense with text.

**Data:**
- DeepRead (page 12, Legal RFP): "Numbered clauses (2 through 11) containing warranty and representation provisions." = 20 words
- pdf-vision (same page): Full clause text with numbering, dollar amounts, sub-sections = 482 words

**Prompt:**

```
Create a bold editorial infographic comparing two OCR approaches on a legal document.

CONCEPT: Split composition titled "SUMMARIZES vs EXTRACTS". Left panel labeled "DeepRead" shows a nearly empty document page with just one short sentence floating in white space: "Numbered clauses containing warranty provisions." Right panel labeled "pdf-vision" shows the same page dense with structured legal text — clause numbers (8.1, 8.2, 8.3), dollar amounts ($2,000,000), sub-sections. The visual density contrast is the message. Small callout numbers: "20 words" on left, "482 words" on right.

STYLE: Risograph/screen-print aesthetic. Bold color blocks on textured cream/kraft paper. The two panels should feel like torn pages from different documents. Visible ink texture and paper grain.

COMPOSITION: Vertical split. Title across top. Left panel larger empty space with red accent. Right panel dense with green/teal accent. Stats below each panel. Footer: "Legal RFP, Page 12 — Warranty Provisions"

COLORS: Red/coral for the DeepRead panel border. Green/teal for the pdf-vision panel border. Navy for text. Cream background.

TYPOGRAPHY: Bold title. The document text should be legible but doesn't need to be real — the density pattern matters more than readability. Monospace for numbers.

AVOID: Screenshots, UI chrome, corporate styling, perfect rectangles. Make it feel printed, not digital.

FORMAT: 16:9
```

---

## 3. Latin Manuscript Model Shootout

**Concept:** Three vertical bars showing character count from the same 10 Latin manuscript pages processed by 3 different Gemini models. The 3.1 bar towers over the others at 4x height.

**Data:**
| Model | Chars | Cost |
|-------|-------|------|
| Gemini 2.5 Flash Lite | 48K | $0.01 |
| Gemini 3.0 Flash | 50K | $0.04 |
| Gemini 3.1 Flash Lite | 214K | $0.02 |

**Prompt:**

```
Create a bold editorial infographic comparing three AI models on a Latin manuscript.

CONCEPT: Vertical bar chart titled "THE MODEL SHOOTOUT" with subtitle "Same 10 pages. St. Hildegard's Scivias, 12th century Latin." Three bars side by side. Left two bars (Gemini 2.5 Flash Lite and Gemini 3.0 Flash) are short — roughly equal height at ~50K chars. The rightmost bar (Gemini 3.1 Flash Lite) towers at 4x the height — 214K chars. Each bar has a price tag hanging from it: $0.01, $0.04, $0.02. The punchline: the tallest bar is also the cheapest per character.

STYLE: Risograph/screen-print aesthetic. The bars should feel like thick ink blocks with visible texture. Background looks like aged parchment or kraft paper. Numbers feel stamped or letterpress-printed.

COMPOSITION: Three bars centered. Model names below each bar in mono. Character counts inside or above each bar. Price tags dangling like physical tags. A callout arrow or burst on the right bar: "4x more content, half the price"

COLORS: Muted blue/indigo for the two shorter bars. Bright teal/green for the tall bar. Burnt orange for the price tags. Warm parchment background.

TYPOGRAPHY: Bold sans-serif title. Monospace for model names and numbers. The callout should feel hand-written or stamped.

AVOID: Corporate chart styling, gridlines, axes, legends. Pure data storytelling, not a spreadsheet.

FORMAT: 1:1 square
```

---

## 4. The Pipeline (How pdf-vision Works)

**Concept:** A 6-step flow diagram showing the pipeline stages, each with an icon and one-line description. Flows left to right or top to bottom like a process poster.

**Steps:**
1. Preflight ($0.005) — Sample 8 pages, detect document type
2. Route — Clean → cheap model, everything else → capable model
3. Chunk — Adaptive sizing based on density
4. OCR — Vision model reads pages as images
5. Score — Confidence 0.0-1.0 per chunk, flag low scores
6. Smooth — Fix broken sentences at boundaries

**Prompt:**

```
Create a bold editorial infographic showing a 6-step document processing pipeline.

CONCEPT: A process flow titled "HOW PDF-VISION WORKS" showing 6 stages connected by thick arrows. Each stage is a bold colored block with a number, name, and one-line description. The flow goes left-to-right in two rows (3+3) or top-to-bottom. Stages: (1) PREFLIGHT - sample pages, detect layout ($0.005), (2) ROUTE - cheap model or capable model, (3) CHUNK - adaptive page grouping, (4) OCR - vision model reads images, (5) SCORE - confidence per chunk, (6) SMOOTH - fix boundary artifacts. The first stage and last stage should feel like bookends.

STYLE: Risograph/screen-print aesthetic. Each stage block has a different shade but same texture — like a set of screen-printed cards laid out on kraft paper. Thick connecting arrows feel hand-drawn. Numbers are large and bold inside circles.

COMPOSITION: 2 rows of 3 stages, or single horizontal row with wrapping. Generous spacing. Title at top. Each block same size. Arrows thick and playful, not rigid.

COLORS: 6 shades from the same palette — navy, teal, green, orange, blue, indigo. All on warm cream/kraft background. Numbers in white or reversed out of color blocks.

TYPOGRAPHY: Bold numbers (1-6) large inside circles. Stage names in heavy sans-serif. Descriptions in lighter weight below.

AVOID: Flowchart software look, corporate process diagrams, thin lines, shadow effects. Should feel like a hand-printed process poster.

FORMAT: 16:9
```

---

## 5. The Eval Scorecard

**Concept:** A report card or scorecard layout showing test results across 6 document types. 25/26 passing. Big bold number at top, individual scores below.

**Data:**
| Test | Document | Score |
|------|----------|-------|
| Tax table (6 cols, 180+ rows) | IRS 1040 p69 | 7/7 |
| Flowchart decision tree | IRS 1040 p10 | 6/6 |
| Two-column reading order | IRS 1040 p20 | 3/3 |
| Full legal RFP (25p) | Legal Ops RFP | 4/4 |
| Short doc efficiency (6p) | Stargate RFP | 3/3 |
| Government RFI (42p) | DOE AI Infra | 2/3 |

**Prompt:**

```
Create a bold editorial infographic styled as an exam scorecard or report card.

CONCEPT: A "report card" titled "EVAL SCORECARD" with a giant "96.2%" or "25/26" prominently displayed. Below it, six test rows showing document types and their scores. Five rows have green checkmarks or filled circles (all passing). One row (Government RFI) has an amber/orange partial mark (2/3). Each row shows: test name, document type, and score fraction. The overall feel is confident but honest — one imperfect score acknowledged.

STYLE: Risograph/screen-print on kraft paper. The scorecard should feel like a stamped or letterpress-printed report card — not a digital table. Scores feel hand-stamped. Checkmarks feel hand-drawn.

COMPOSITION: Giant score (25/26 or 96.2%) top center, massive and bold. Below: six horizontal rows, each a "grade strip" with test name left, score right. Green fill for passing, orange for partial. Footer note: "The one miss: image-heavy pages caused hallucination. Fixed with anti-fabrication prompt."

COLORS: Deep navy for text and borders. Green/teal fills for passing scores. Orange/amber for the partial. Red would be for failures (none). Warm cream/kraft background.

TYPOGRAPHY: Giant bold number at top (96.2%). Medium sans-serif for test names. Mono for score fractions (7/7, 6/6, etc.).

AVOID: Star ratings, letter grades, corporate table styling. Should feel hand-stamped, not generated.

FORMAT: 1:1 square
```

---

## Generation Notes

- Use `--model flash` (Nano Banana 2 / gemini-3.1-flash-image-preview) for all
- Use `--aspect 16:9` for wide infographics (1, 2, 4) and `--aspect 1:1` for square (3, 5)
- Generate 2 variations of each, pick best
- Save to `/tmp/skillathon/site/images/`
- After selection, run through image_optimizer.py with `--use thumbnail` preset for web
