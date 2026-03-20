# PDF-Filler-Skill

A Claude Code skill for intelligent PDF form filling that goes beyond Anthropic's base `pdf` skill. Handles **both** fillable PDFs (AcroForm) and flat PDFs (no fields — annotation-based). Built for and by Praiseworthy Apps' "SunLove App" real-time browser-based form filling pipeline. Join our Team! www.praiseworthyapps.com for more info.

## What Makes This Better Than the Base PDF Skill

The [Anthropic `pdf` skill](https://github.com/anthropics/skills/tree/main/skills/pdf) uses Python scripts for offline batch processing: extract fields -> manually analyze images -> create JSON -> fill. 5 steps, all manual. It also can't handle flat PDFs at all.

This skill replaces that with a **real-time AI pipeline** plus a **flat PDF geometry scanner**:

| Capability | Anthropic `pdf` Skill | This Skill |
|-----------|----------------------|------------|
| Field extraction | pypdf (Python, offline) | pdfjs-dist (browser, instant) |
| Field identification | Manual image analysis | 3-layer auto: radial + scanline + Gemini vision |
| Dense form accuracy | Coordinate estimation | Radial identity immune to widget Y-offset |
| **Flat PDF support** | **Not supported** | **Content stream scanning + floor detection + FreeText annotations** |
| Form filling | Manual JSON creation | Conversational AI with `fill_form_fields` tool |
| Validation | Script checks field IDs exist | Server validates types, options, read-only, formats |
| Error recovery | Re-run script | AI auto-retries with corrected values |
| Output | Batch file | SSE streaming, live UI updates |
| Calculated fields | Not supported | Dependency-aware with formulas |
| Ground truth testing | None | 115 tests, 686 assertions across 4 test suites |
| Form type intelligence | None | IRS-specific page descriptions + priors |

## Architecture

```
[pdfjs-dist] -> [Radial Identity] -> [Scanline Context] -> [Gemini Vision]
                        |                    |                     |
                        v                    v                     v
                  [CSV/XML Prompt] -> [Claude AI] -> [fill_form_fields]
                                                          |
                                                     [Server Validates]
                                                          |
                                                     [SSE -> Client]
                                                          |
                                                     [pdf-lib Export]
```

## Skill Structure

```
PDF-Filler-Skill/
  SKILL.md                      -- Main skill prompt (YAML frontmatter + instructions)
  architecture.md               -- File map, data flow, library roles
  field-extraction-guide.md     -- Radial identity, bbox scoring, scanline accumulator
  system-prompt-reference.md    -- How CSV/XML prompts are built
  validation-rules.md           -- Server-side validation rules (5 rules)
  README.md                     -- This file
  ground-truth/
    irs-1040-field-map.ts       -- 36 field definitions: name, type, section, semanticType, format
  src/
    validator.ts                -- Server-side validation engine
    form-state.ts               -- Form state simulator (buildFormState, applyFields, getFieldValue)
    eval-runner.ts              -- Eval assertion runner + NLP intent parser
  scripts/
    verify-field-map.ts         -- Validate extraction against ground truth
    diagnose-field.ts           -- Debug a specific field mapping issue
    dump-field-context.ts       -- Dump all spatial context as JSON
    eval-fill-accuracy.ts       -- Automated fill accuracy evaluation
    live-fill.ts                -- Full pipeline: prompt → intent → validate → fill JSON
    flat-pdf-fill.py            -- Flat PDF scanner + FreeText annotation filler
  __tests__/
    ground-truth.test.ts        -- 27 tests: field map integrity
    validator.test.ts           -- 25 tests: all 5 validation rules
    form-state.test.ts          -- 17 tests: state management
    e2e-scenarios.test.ts       -- 46 tests: 6 eval scenarios + filing status matrix
  evals/
    evals.json                  -- Eval scenarios with assertions (6 scenarios, 25+ assertions)
  docs/
    flat-pdf-filling-guide.md   -- Flat PDF geometry scanning + annotation technique
```

## Usage

### As a Claude Code command

```bash
# Already installed at .claude/commands/pdf-filler.md
# Invoke with:
/pdf-filler [your request]
```

### Running scripts

```bash
# From project root:
bun run PDF-Filler-Skill/scripts/verify-field-map.ts --form=1040
bun run PDF-Filler-Skill/scripts/diagnose-field.ts --field="f1_47" --csv=fields.csv
bun run PDF-Filler-Skill/scripts/eval-fill-accuracy.ts --form=1040 --scenario=basic --list
```

### Running self-contained tests (115 tests)

```bash
# All tests
cd PDF-Filler-Skill && bun test

# Individual suites
bun test __tests__/ground-truth.test.ts     # Field map integrity
bun test __tests__/validator.test.ts         # Validation rules
bun test __tests__/form-state.test.ts        # State management
bun test __tests__/e2e-scenarios.test.ts     # Full pipeline scenarios
```

### Flat PDF scanning

```bash
# Scan a flat PDF to discover form structure
python3 scripts/flat-pdf-fill.py --input=form.pdf --scan-only

# Fill from a JSON data file
python3 scripts/flat-pdf-fill.py --input=form.pdf --output=filled.pdf --data=fill-data.json
```

### Running E2E tests (requires server)

```bash
bun test server/src/__tests__/pdf-1040-e2e.test.ts
bun test server/src/__tests__/pdf-1040-prompt-tdd.test.ts
```

## Adding Support for New Forms

1. Create ground truth: `server/src/__tests__/{form}-field-map.ts`
2. Add page descriptions: `FORM_PAGE_DESCRIPTIONS` in `server/src/routes/ai.ts`
3. Add eval scenarios: `evals/evals.json`
4. Run verification: `bun run PDF-Filler-Skill/scripts/verify-field-map.ts --form={name}`
5. Run accuracy eval: `bun run PDF-Filler-Skill/scripts/eval-fill-accuracy.ts --form={name}`

## Key Design Decisions

- **Radial over scanline**: On dense forms (IRS 1040 income section), form widget Y-offset (~0.008 normalized) exceeds half the row spacing (~0.015). Radial identity is immune to this because each field searches independently. Scanline still provides reading-order context and section detection.

- **Two prompt paths**: Vision-analyzed forms get compact CSV (13 columns, self-documenting). Heuristic-only forms get verbose XML with Text Search Index and Field Lookup Index for manual navigation.

- **Server-side validation**: Every `fill_form_fields` call is validated before values reach the client. Invalid values are rejected with specific error messages. Valid values in the same batch ARE applied. This lets the AI iterate on failures without losing progress.

- **FIELD_ID injection**: Instead of making Gemini guess from images, we inject unique IDs (F001, F002...) directly into the PDF's text layer via pdf-lib. Gemini reads the text — no vision guessing needed. Even a cheap model maps "F001 next to 'First name'" correctly.

- **Ground truth driven**: The `irs-1040-field-map.ts` file contains every field's exact name, type, page, description, section, and test value. Eval scripts compare pipeline output against this truth. Zero tolerance for mapping errors on tax forms.

- **Flat PDF via geometry scanning**: When a PDF has no AcroForm fields (like the W-9), we parse the content stream for drawing primitives (`re` for rectangles, `q cm m l S Q` for lines with transforms). Rectangles are classified by size: 8×8=checkbox, 14.4×24=digit box, gaps between digit boxes=dash separators (pattern 3-2-4=SSN, 2-7=EIN). Floor detection scans downward from each text label to find the nearest horizontal line (underline), and text is placed ON the floor line. FreeText annotations require manual `/AP` appearance streams with font resources to render — without `/AP`, they're invisible.

- **Two filling modes**: AcroForm fields use `fill_form_fields` tool calls with server-side validation and SSE streaming. Flat PDFs use FreeText annotations with pypdf, positioned by content stream geometry. Both modes produce valid, printable PDFs.
