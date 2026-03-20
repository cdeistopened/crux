# Field Extraction Guide

How StickyApp extracts and labels PDF form fields to give AI the context it needs to fill them accurately.

## The Problem

PDF AcroForm fields have cryptic names like `f1_14`, `topmostSubform[0].Page1[0].f1_14[0]`, or `Checkbox12`. These names tell the AI nothing about what the field is for. The AI needs to know that `f1_14` means "Your first name and middle initial" on line 1 of the IRS 1040.

## Three Matching Strategies (Layered)

The system uses three complementary strategies to match labels to fields, each filling gaps the others miss:

1. **Heuristic directional search** (`usePdfFormFields.js`) — First pass. Finds closest text left/above/right/below using distance + bbox band overlap scoring.
2. **Radial identity** (`scanlineAccumulator.js`) — Second pass. Each field independently casts rays in 4 directions, clusters text fragments into lines, picks the best line per direction. Cross-validated with bbox adjacency scoring.
3. **Gemini vision analysis** (server-side) — Optional third pass. Sends the actual PDF to Gemini which reads the text layer directly for semantic field descriptions.

## Extraction Pipelines

### Pipeline 1: Radial Spatial Label Extraction (Client-Side)

**File:** `src/utils/scanlineAccumulator.js`
**Hook:** `src/hooks/usePdfFormFields.js`

Runs automatically when a PDF form is opened. Extracts AcroForm fields via pdfjs-dist and assigns human-readable labels using spatial proximity analysis.

#### How It Works

1. **AcroForm extraction**: `pdfDoc.getFieldObjects()` returns all form fields with metadata (name, type, value, options, maxLength)

2. **Text content extraction**: For each page, `page.getTextContent()` returns every text fragment with exact coordinates

3. **Radial identity search**: Each field independently searches outward in 4 cardinal directions to find its labels:
   - **LEFT ray**: Searches leftward within a Y band (`RADIAL_Y_BAND = 0.025` of page height) for the closest text. This is usually the field's primary label.
   - **ABOVE ray**: Searches upward within an X band (2x field width) for column headers or section labels.
   - **RIGHT ray**: Searches rightward for units, suffixes, or adjacent labels.
   - **BELOW ray**: Searches downward for footnotes or sub-labels.

4. **Fragment concatenation**: pdfjs splits labels into tiny pieces ("Your", " first", " name"). The radial search collects ALL fragments within `LINE_CLUSTER_TOLERANCE = 0.004` of the same Y coordinate and concatenates them.

5. **Line number extraction**: Regex patterns detect form line numbers (e.g., "1a", "25d", "Step 2") from nearby text.

#### Why Radial Instead of Scanline

On dense forms like the IRS 1040 income section:
- Form widgets sit ~0.008 above their text labels in normalized Y coordinates
- This offset is >50% of row spacing (~0.015) on dense forms
- Global sort-based matching (scanline) consistently picks the WRONG row
- Radial search: each field finds its OWN labels independently, immune to global sort corruption

#### Bounding Box Intersection Cross-Validation

After radial ray casting finds candidates, each result is cross-validated against a bounding box adjacency score (inspired by Anthropic's PDF skill coordinate-locator approach):

```
bboxAdjacencyScore(fieldRect, textRect, direction) =
  bandOverlapRatio * proximityScore
```

- **bandOverlapRatio**: What fraction of the perpendicular dimension overlaps (e.g., for LEFT text, how much vertical band overlap with the field)
- **proximityScore**: Exponential decay from edge-to-edge gap distance (`exp(-gap * 10)`)

When bbox scoring finds a different label than radial with score > 0.5, the bbox result wins. This handles:
- Wide labels where the right edge perfectly abuts the field's left edge but the center is far away
- Dense rows where two labels are equidistant by center but one has 80% band overlap and the other 20%

The same `intervalOverlap` scoring is also used in the first-pass heuristic functions (`findLabelLeft`, `findLabelAbove`, `findLabelBelow`) to break ties between candidate labels.

#### Output

Each field gets enriched metadata:
```js
{
  name: "f1_14",
  type: "text",
  value: "",
  pageIndex: 0,
  position: "left",
  maxLen: 25,
  primaryLabel: "Your first name and middle initial",
  labelAbove: "Filing Status",
  labelLeft: "Your first name",
  labelRight: "Last name",
  labelBelow: null,
  nearbyText: [
    "Your first name [left, closest]",
    "Last name [right, near]",
    "Filing Status [above, near]"
  ],
  fieldAbove: "c1_1",
  fieldBelow: "f1_20",
  fieldLeft: null,
  fieldRight: "f1_15",
  lineNumber: null
}
```

### Pipeline 2: Gemini Vision Analysis (Server-Side)

**Endpoint:** `POST /api/ai/analyze-form`
**File:** `server/src/routes/ai.ts` (line ~6743)

Optional but dramatically improves accuracy. Sends the actual PDF to Gemini which reads the text layer directly.

#### How It Works

1. **Field ID injection**: Client injects `FIELD_ID` tags into form fields via pdf-lib so Gemini can map visual positions to AcroForm names

2. **Per-page analysis**: Each page is sent to Gemini with a prompt asking it to identify every field's:
   - `description`: Human-readable purpose
   - `section`: Form section grouping
   - `lineNumber`: Form line label (e.g., "1a")
   - `semanticType`: Data meaning (currency, ssn, date, name, address, etc.)
   - `format`: Expected value pattern ("$#,###.##", "###-##-####")
   - `calculation`: Formula for derived fields
   - `dependencies`: Other fields this one depends on

3. **Multi-pass accumulation**: If first pass misses fields, follow-up passes target remaining unidentified fields

4. **JSON repair**: Gemini responses are parsed with fallbacks — truncated JSON gets repaired, regex extraction recovers individual field objects

#### Output

A `formTemplate` object stored in IndexedDB:
```js
{
  name: "Form 1040 (2024)",
  description: "U.S. Individual Income Tax Return",
  visionAnalyzed: true,
  fieldCount: 199,
  fields: {
    "f1_14": {
      description: "Your first name and middle initial",
      section: "Identification",
      lineNumber: "Your first name",
      semanticType: "name",
      format: "",
      calculation: "",
      dependencies: []
    },
    "f1_16": {
      description: "Your social security number",
      section: "Identification",
      lineNumber: "SSN",
      semanticType: "ssn",
      format: "9 digits no dashes",
      calculation: "",
      dependencies: []
    }
  }
}
```

## How the Two Pipelines Combine

The system prompt builder (`buildPdfFormSystemPrompt`) checks:

```
IF formTemplate.visionAnalyzed && formTemplate.fields:
  -> Use CSV format (compact, 13 columns, self-documenting)
ELSE:
  -> Use XML format (verbose, includes spatial search indices)
```

The CSV format merges both pipelines: AcroForm metadata (name, type, value, options) from Pipeline 1 + semantic descriptions from Pipeline 2.

## Key Constants

| Constant | Value | Purpose |
|----------|-------|---------|
| `ROW_TOLERANCE` | 0.008 | Y tolerance for same-row detection |
| `RADIAL_MAX_DIST` | 0.20 | Maximum search radius (20% of page) |
| `RADIAL_Y_BAND` | 0.025 | Y band for LEFT/RIGHT ray |
| `LINE_CLUSTER_TOLERANCE` | 0.004 | Y tolerance for text fragment clustering |
| `ABOVE_BELOW_X_BAND` | 2.0 | X band multiplier for ABOVE/BELOW search |
