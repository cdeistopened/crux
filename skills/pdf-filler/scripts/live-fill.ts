#!/usr/bin/env bun
/**
 * live-fill.ts — Run the full pipeline and output a fill JSON
 * compatible with the Anthropic PDF skill's fill_fillable_fields.py.
 *
 * Usage:
 *   bun run PDF-Filler-Skill/scripts/live-fill.ts --prompt="..." --fields=/tmp/f1040-fields.json --output=/tmp/fill-values.json
 */

import { parseArgs } from 'util';
import * as fs from 'fs';
import {
  PAGE1_FILING_STATUS,
  PAGE1_HEADER,
  PAGE1_IDENTITY,
  PAGE1_CHECKBOXES,
  PAGE1_DEPENDENTS,
  type F1040Field,
} from '../ground-truth/irs-1040-field-map';
import { validateFillFormFields } from '../src/validator';
import { buildFormState, applyFields } from '../src/form-state';
import { parseUserIntent } from '../src/eval-runner';

const ALL_FIELDS: F1040Field[] = [
  ...PAGE1_FILING_STATUS,
  ...PAGE1_HEADER,
  ...PAGE1_IDENTITY,
  ...PAGE1_CHECKBOXES,
  ...PAGE1_DEPENDENTS,
];

const { values } = parseArgs({
  args: process.argv.slice(2),
  options: {
    prompt: { type: 'string' },
    fields: { type: 'string' },
    output: { type: 'string', default: '/tmp/fill-values.json' },
  },
});

if (!values.prompt) {
  console.error('Usage: live-fill.ts --prompt="Fill my 1040..." --fields=/tmp/f1040-fields.json --output=/tmp/fill-values.json');
  process.exit(1);
}

console.log(`\n  Live PDF Fill Pipeline`);
console.log(`  ══════════════════════`);
console.log(`  Prompt: "${values.prompt}"`);

// Step 1: Parse user intent
const intendedFields = parseUserIntent(values.prompt, ALL_FIELDS);
console.log(`\n  Step 1 — Intent parsed: ${Object.keys(intendedFields).length} fields`);
for (const [name, value] of Object.entries(intendedFields)) {
  const short = name.match(/\.(f\d+_\d+|c\d+_\d+)\[/)?.[1] || name;
  const gt = ALL_FIELDS.find((f) => f.name === name);
  console.log(`    ${short.padEnd(8)} = ${JSON.stringify(value).padEnd(25)} (${gt?.description || 'unknown'})`);
}

// Step 2: Validate
const formState = buildFormState(ALL_FIELDS);
const validation = validateFillFormFields(intendedFields, formState.fieldMap);
console.log(`\n  Step 2 — Validation:`);
console.log(`    Valid:  ${Object.keys(validation.validFields).length}`);
console.log(`    Errors: ${validation.validationErrors.length}`);
console.log(`    Unknown: ${validation.unknownFields.length}`);
if (validation.validationErrors.length > 0) {
  for (const err of validation.validationErrors) {
    console.log(`    ERROR: ${err.message}`);
  }
}

// Step 3: Apply to form state
applyFields(formState, validation.validFields);
console.log(`\n  Step 3 — Form state updated`);

// Step 4: Build fill JSON for fill_fillable_fields.py
// Need to load the real field list to get page numbers and checkbox values
let pdfFields: Array<{ field_id: string; type: string; page: number; checked_value?: string; unchecked_value?: string }> = [];
if (values.fields && fs.existsSync(values.fields)) {
  pdfFields = JSON.parse(fs.readFileSync(values.fields, 'utf-8'));
  console.log(`  Loaded ${pdfFields.length} fields from ${values.fields}`);
}

const fillValues: Array<{ field_id: string; page: number; value: string }> = [];

for (const [fieldName, fieldValue] of formState.values) {
  // Skip empty/default values
  if (fieldValue === '' || fieldValue === false) continue;

  // Find the matching PDF field
  const pdfField = pdfFields.find((f) => f.field_id === fieldName);
  if (!pdfField) continue;

  let outputValue: string;
  if (pdfField.type === 'checkbox') {
    outputValue = fieldValue === true || fieldValue === 'true'
      ? (pdfField.checked_value || '/1')
      : (pdfField.unchecked_value || '/Off');
  } else {
    outputValue = String(fieldValue);
  }

  fillValues.push({
    field_id: fieldName,
    page: pdfField.page,
    value: outputValue,
  });
}

console.log(`\n  Step 4 — Fill output: ${fillValues.length} fields to write`);
for (const fv of fillValues) {
  const short = fv.field_id.match(/\.(f\d+_\d+|c\d+_\d+)\[/)?.[1] || fv.field_id;
  console.log(`    p${fv.page} ${short.padEnd(8)} = "${fv.value}"`);
}

// Write
fs.writeFileSync(values.output, JSON.stringify(fillValues, null, 2));
console.log(`\n  Written to: ${values.output}`);
console.log();
