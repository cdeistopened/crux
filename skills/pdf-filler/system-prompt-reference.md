# System Prompt Construction Reference

How the PDF form filling system prompt is built, with the exact logic from both client-side (`brain.js:buildSystemPrompt`) and server-side (`ai.ts:buildPdfFormSystemPrompt`).

## Two Prompt Paths

### 1. Client-side (Direct Anthropic API)
Built by `buildSystemPrompt()` in `src/services/ai/brain.js`. Appends form field context to the general document editing prompt. Includes both editing tools AND `fill_form_fields`.

### 2. Server-side (Streaming via /api/ai/chat)
Built by `buildPdfFormSystemPrompt()` in `server/src/routes/ai.ts`. Dedicated PDF form prompt that EXCLUDES document editing tools — only `fill_form_fields` + web/document research tools.

## Prompt Structure

### Server-Side PDF Form Prompt

```
Base: "You are a helpful AI assistant... The user has a fillable PDF form open: '{name}'"
  + "Your job is to help fill out this form using fill_form_fields."
  + "You do NOT have document editing tools."

IF vision-analyzed template exists:
  + CSV field table with all 13 columns
  + Column reference guide
  + Filling instructions (format rules, validation, error recovery)

ELSE (heuristic only):
  + Optional template fields (if previously learned)
  + XML field list with spatial labels
  + Field Lookup Index
  + Text Search Index
  + Step-by-step field navigation guide
  + Line number offset warning
  + Filling & validation instructions
```

### Detection Logic

PDF form mode is activated when:
- `currentDocument.isPdfForm === true`
- `currentDocument.formFields.length > 0`

Server checks at:
- Streaming path: `ai.ts:~4971` (`isPdfFormMode`)
- Non-streaming path: `ai.ts:~4274` (`isPdfFormModeNonStream`)

Client checks at send time via `pdfViewerRef.current.getFormFields()`.

## CSV Format (Vision-Analyzed)

13 columns total — multiple description columns, one value column:

```csv
field_name,type,page,line,description,section,semantic_type,format,calculation,dependencies,value,options,status
f1_14,text,1,Your first name,Your first name and middle initial,Identification,name,,,,John,, empty
f1_16,text,1,SSN,Your social security number,Identification,ssn,9 digits no dashes,,,123456789,,empty
```

Key design: The CSV is self-documenting. AI reads description/semantic_type/format columns to understand what each field IS, then writes to the value column.

## XML Format (Heuristic Fallback)

Used when no Gemini vision analysis has been performed:

```xml
<field index="0" name="f1_14" type="text" status="empty" page="1">
  <primary-label>Your first name and middle initial</primary-label>
  <label-above>Filing Status</label-above>
  <label-left>Your first name</label-left>
  <nearby-text>Your first name [left, closest] | Last name [right, near]</nearby-text>
  <field-right>f1_15</field-right>
  <max-length>25</max-length>
</field>
```

Includes additional navigation indices:
- **Field Lookup Index**: line/label -> field_name mapping
- **Text Search Index**: visible text -> nearby fields with directional proximity

## Tool Definition

The `fill_form_fields` tool provided to Claude:

```json
{
  "name": "fill_form_fields",
  "description": "Fill one or more fields in the active PDF form...",
  "input_schema": {
    "type": "object",
    "properties": {
      "fields": {
        "type": "object",
        "description": "Map of field_name to value"
      },
      "reason": {
        "type": "string",
        "description": "Brief explanation of what is being filled"
      }
    },
    "required": ["fields"]
  }
}
```
