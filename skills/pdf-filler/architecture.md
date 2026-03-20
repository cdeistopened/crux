# Architecture & File Map

Complete file map and data flow for the PDF form filling system.

## File Map

### Client — Components
| File | Purpose |
|------|---------|
| `src/components/pdf/PdfViewer.jsx` | Main PDF viewer, renders pages, handles form field interactions, receives SSE fill events |
| `src/components/pdf/PdfToolbar.jsx` | Toolbar with zoom, page nav, export, analyze-form button |
| `src/components/pdf/PdfPage.jsx` | Single page renderer (canvas + annotation layer + form widget layer) |
| `src/components/pdf/PdfPageList.jsx` | Scrollable page list with virtualization |
| `src/components/pdf/PdfAnnotationToolbar.jsx` | Drawing/stamp/signature annotation tools |
| `src/components/pdf/SignatureModal.jsx` | Signature capture modal |

### Client — Hooks
| File | Purpose |
|------|---------|
| `src/hooks/usePdfDocument.js` | Loads PDF via pdfjs-dist, manages document lifecycle |
| `src/hooks/usePdfFormFields.js` | Extracts AcroForm fields + spatial labels (radial search) |
| `src/hooks/usePdfFormTemplates.js` | Stores/loads vision-analyzed templates from IndexedDB |
| `src/hooks/usePdfFormAnalysis.js` | Triggers Gemini analysis, manages SSE progress stream |
| `src/hooks/usePdfAnnotations.js` | Manages drawing/stamp annotations per page |
| `src/hooks/usePdfViewport.js` | Zoom, scroll, page visibility tracking |

### Client — Utils
| File | Purpose |
|------|---------|
| `src/utils/scanlineAccumulator.js` | Radial spatial label extraction + scanline context |
| `src/utils/formFieldsCsv.js` | CSV generation/parsing for form field maps (13 columns) |
| `src/utils/pdfExport.js` | Export flattened PDF with form values + annotations via pdf-lib |

### Client — AI Services
| File | Purpose |
|------|---------|
| `src/services/ai/brain.js` | `buildSystemPrompt()` — constructs system prompt with form field context |
| `src/services/ai/tools.js` | Tool definitions including `fill_form_fields` |
| `src/components/AIChatPanel.jsx` | Chat UI, sends PDF form context with messages |

### Server
| File | Purpose |
|------|---------|
| `server/src/routes/ai.ts` | All AI endpoints: chat (streaming/non-streaming), analyze-form |
| — `buildPdfFormSystemPrompt()` | Server-side form prompt builder (CSV or XML format) |
| — `executeNativeTool()` case `fill_form_fields` | Server-side validation + SSE emit |
| — `POST /analyze-form` | Gemini vision analysis endpoint (SSE progress stream) |

### Self-Contained Modules (no server dependency)
| File | Purpose |
|------|---------|
| `ground-truth/irs-1040-field-map.ts` | 36 field definitions: name, type, page, section, semanticType, format, maxLength, testValue |
| `src/validator.ts` | Server-side validation engine (5 rules: unknown, read-only, checkbox bool, dropdown options, text) |
| `src/form-state.ts` | Form state simulator: `buildFormState()`, `applyFields()`, `getFieldValue()`, `shortName()`, `findField()` |
| `src/eval-runner.ts` | Eval runner: `loadEvalSuite()`, `runAssertion()`, `parseUserIntent()` (NLP → field values) |
| `scripts/live-fill.ts` | End-to-end: prompt → parse intent → validate → apply state → fill JSON output |
| `scripts/flat-pdf-fill.py` | Content stream scanner + FreeText annotation filler with floor/ceiling detection |

### Self-Contained Tests (115 tests, 686 assertions)
| File | Purpose |
|------|---------|
| `__tests__/ground-truth.test.ts` | 27 tests: field uniqueness, required properties, section coverage, type/format consistency |
| `__tests__/validator.test.ts` | 25 tests: unknown fields, read-only, checkbox booleans, dropdown options, summary format |
| `__tests__/form-state.test.ts` | 17 tests: initialization, apply, get, shortName, findField |
| `__tests__/e2e-scenarios.test.ts` | 46 tests: all 6 eval scenarios, filing status mutual exclusion matrix, SSN format variations |

### Server Tests (requires StickyApp server)
| File | Purpose |
|------|---------|
| `server/src/__tests__/pdf-1040-e2e.test.ts` | 54 E2E tests filling real IRS f1040.pdf |
| `server/src/__tests__/pdf-1040-prompt-tdd.test.ts` | 32 prompt-driven TDD tests for AI fill correctness |
| `server/src/__tests__/irs-1040-field-map.ts` | Ground truth: all 199 field names, types, descriptions, test values |

## Data Flow

### 1. PDF Opens
```
User opens PDF file
  -> usePdfDocument loads via pdfjs-dist
  -> usePdfFormFields extracts AcroForm fields
  -> scanlineAccumulator assigns spatial labels (radial search)
  -> usePdfFormTemplates checks IndexedDB for cached vision template
  -> PdfViewer renders pages with form widget overlays
```

### 2. Optional: Vision Analysis
```
User clicks "Analyze Form" in toolbar
  -> usePdfFormAnalysis injects FIELD_ID tags via pdf-lib
  -> POST /api/ai/analyze-form (SSE stream)
  -> Gemini analyzes each page (90s timeout per page)
  -> Server streams progress events
  -> Client accumulates identified fields
  -> Template saved to IndexedDB via usePdfFormTemplates
```

### 3. AI Chat Form Filling
```
User sends message in AIChatPanel
  -> Client reads form fields via pdfViewerRef.current.getFormFields()
  -> Payload includes: isPdfForm=true, formFields[], formTemplate (if exists)
  -> Server detects PDF form mode
  -> buildPdfFormSystemPrompt() constructs prompt with CSV or XML field map
  -> Claude receives fill_form_fields tool + web research tools
  -> Claude calls fill_form_fields({ fields: {...}, reason: "..." })
  -> executeNativeTool validates all values
  -> SSE emits validated fields to client
  -> PdfViewer applies values to form widgets
  -> Tool result (success/errors) sent back to Claude for error recovery
```

### 4. Export
```
User clicks Export in toolbar
  -> exportFlattenedPdf(fileId, annotations, stageRefs, fieldValues)
  -> pdf-lib loads original PDF
  -> Writes form field values into AcroForm fields
  -> Overlays annotation PNGs on pages
  -> Flattens form (removes interactivity)
  -> Downloads as new PDF
```

### 5. Flat PDF Filling (No AcroForm Fields)
```
Flat PDF (e.g., W-9 with no fillable fields)
  -> scan_content_stream(): parse `re` operator for rectangles, `q cm m l S Q` for lines
  -> classify_rectangles(): 8×8=checkbox, 14.4×24=digit box, other=border
  -> group_digit_boxes(): detect dash separators by gaps >10pt (3-2-4=SSN, 2-7=EIN)
  -> extract_text_positions(): visitor pattern for label (x, y) coordinates
  -> find_floor(): from label y, scan DOWN through h_lines to nearest underline
  -> make_freetext_annotation(): build /AP appearance stream with /Helv font
  -> pypdf writer.write() -> output PDF with visible annotations
```

**Critical detail — line segment real positions**:
Lines in PDF content streams are drawn at local `(0,0)` with transforms providing real coordinates:
```
q 1 0 0 1 TX TY cm    ← TX, TY = real position
0 0 m                  ← start at (TX+0, TY+0)
DX DY l                ← end at (TX+DX, TY+DY)
S                      ← stroke
Q                      ← restore
```
Naive parsing (just `m`/`l`) gives all y=0. Must extract TX/TY from the enclosing `cm` transform.

## Key Libraries

| Library | Role | Side |
|---------|------|------|
| `pdfjs-dist` | PDF rendering, text extraction, AcroForm reading | Client |
| `pdf-lib` | PDF manipulation, field value writing, form flattening, FIELD_ID injection | Client + Export |
| `pypdf` | Flat PDF: content stream parsing, FreeText annotations with /AP streams | Scripts (Python) |
| `@anthropic-ai/sdk` | Claude AI chat + tool use | Server |
| `@google/generative-ai` | Gemini vision analysis | Server |

## Environment Variables

| Variable | Purpose |
|----------|---------|
| `ANTHROPIC_API_KEY` | Claude API access |
| `GEMINI_API_KEY` | Gemini vision analysis |
| `GEMINI_MODEL` | Gemini model (default: `gemini-2.5-flash`) |
| `GEMINI_MAX_TOKENS_PASS1` | Max tokens for first analysis pass (default: 32768) |
| `GEMINI_MAX_TOKENS_PASS2` | Max tokens for follow-up passes (default: 16384) |
