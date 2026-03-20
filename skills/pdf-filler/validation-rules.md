# Validation Rules

Server-side validation applied to every `fill_form_fields` tool call before values reach the client.

**File:** `server/src/routes/ai.ts`, `executeNativeTool()` case `'fill_form_fields'`

## Validation Flow

```
AI calls fill_form_fields({ fields: { "f1_14": "John", "c1_1": "yes" } })
                    |
        Server receives tool call
                    |
        For each field in fields:
            1. Does field name exist in form? -> unknownFields[]
            2. Is field read-only? -> validationErrors[]
            3. Is checkbox value boolean? -> validationErrors[]
            4. Is dropdown value in options? -> validationErrors[]
            5. All checks pass -> validFields{}
                    |
        SSE emit validated fields only
                    |
        Return summary to AI with errors
```

## Validation Rules

### 1. Unknown Field Names
```
IF fieldName NOT IN formFieldMap AND formFields.length > 0:
  -> Add to unknownFields[]
  -> "WARNING: field name(s) not found in the form"
```
The AI should double-check the `field_name` column in the CSV.

### 2. Read-Only Fields
```
IF fieldMeta.readOnly === true:
  -> Add to validationErrors[]
  -> "Field '{name}' is read-only and cannot be changed"
```

### 3. Checkbox Values
```
IF fieldMeta.type === 'checkbox':
  IF value NOT IN [true, 'true', false, 'false']:
    -> Add to validationErrors[]
    -> "Field '{name}' is a checkbox - use true or false, got '{value}'"
```

### 4. Dropdown/Listbox Options
```
IF fieldMeta.type IN ['dropdown', 'listbox'] AND fieldMeta.options.length > 0:
  optionValues = options.map(o => o.exportValue || o.displayValue || o)
  IF String(value) NOT IN optionValues:
    -> Add to validationErrors[]
    -> "Field '{name}' is a {type} - value '{value}' is not in allowed options: [{options}]"
```

### 5. Text Fields
Text fields currently have no server-side format validation (maxLength is enforced by the PDF viewer widget). The AI is expected to respect format hints from the CSV (`format` column) and field constraints (`maxLen`).

## Response Format

The tool returns a structured response to the AI:

```
Successfully filled 15 field(s): f1_14, f1_15, f1_16, f1_20, f1_21, f1_22, f1_23, f1_24, and 7 more.
WARNING: 2 field name(s) not found in the form: f1_999, bad_name. Check the field_name column in the CSV for exact names.
VALIDATION ERRORS (1 field(s) skipped):
Field "c1_1" is a checkbox - use true or false, got "yes".
```

Key behavior:
- **Valid fields ARE applied** even when some fields fail validation
- The AI receives specific error messages to retry failed fields
- Unknown field names suggest checking the CSV field_name column

## SSE Event

Validated fields are emitted to the client via SSE:

```json
{
  "type": "fill_form_fields",
  "fields": { "f1_14": "John", "f1_15": "Doe" },
  "reason": "Filling identification fields with user-provided name"
}
```

The PdfViewer component receives this event and applies values to the rendered form widgets in real time.
