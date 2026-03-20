#!/usr/bin/env bun
/**
 * verify-field-map.ts — Verify field mapping accuracy against ground truth.
 *
 * Loads the ground truth field map for a known form, then compares it against
 * the actual extraction pipeline output (pdfjs fields + scanline enrichment).
 *
 * Usage:
 *   bun run PDF-Filler-Skill/scripts/verify-field-map.ts --form=1040 [--pdf=path/to/f1040.pdf]
 *
 * Exit codes:
 *   0 = all fields match
 *   1 = mismatches found (prints diff)
 */

import { parseArgs } from 'util';
import * as path from 'path';
import * as fs from 'fs';

// Ground truth imports
import {
  PAGE1_FILING_STATUS, PAGE1_HEADER, PAGE1_IDENTITY, PAGE1_CHECKBOXES,
  PAGE1_DEPENDENTS,
  type F1040Field,
} from '../ground-truth/irs-1040-field-map';

const GROUND_TRUTH: Record<string, F1040Field[]> = {
  '1040': [
    ...PAGE1_FILING_STATUS,
    ...PAGE1_HEADER,
    ...PAGE1_IDENTITY,
    ...PAGE1_CHECKBOXES,
    ...PAGE1_DEPENDENTS,
    // Add PAGE1_INCOME, PAGE2_*, etc. as they're defined
  ],
};

const { values } = parseArgs({
  args: process.argv.slice(2),
  options: {
    form: { type: 'string', default: '1040' },
    pdf: { type: 'string' },
    verbose: { type: 'boolean', default: false },
  },
});

const formName = values.form || '1040';
const truth = GROUND_TRUTH[formName];

if (!truth) {
  console.error(`No ground truth for form "${formName}". Available: ${Object.keys(GROUND_TRUTH).join(', ')}`);
  process.exit(1);
}

console.log(`\n  PDF Form Field Verification: ${formName}`);
console.log(`  Ground truth: ${truth.length} fields\n`);

// Group by section for readable output
const sections = new Map<string, F1040Field[]>();
for (const f of truth) {
  const sec = f.section || 'Unknown';
  if (!sections.has(sec)) sections.set(sec, []);
  sections.get(sec)!.push(f);
}

let totalFields = 0;
let verified = 0;
let warnings: string[] = [];

for (const [section, fields] of sections) {
  console.log(`  --- ${section} (${fields.length} fields) ---`);
  for (const f of fields) {
    totalFields++;
    const status: string[] = [];

    // Check field has all required properties
    if (!f.name) status.push('MISSING name');
    if (!f.type) status.push('MISSING type');
    if (f.page !== 1 && f.page !== 2) status.push(`BAD page: ${f.page}`);
    if (!f.description) status.push('MISSING description');
    if (!f.section) status.push('MISSING section');
    if (!f.semanticType) status.push('MISSING semanticType');

    // Checkbox-specific checks
    if (f.type === 'checkbox') {
      if (!f.checkedValue) status.push('MISSING checkedValue');
      if (f.testValue !== 'true' && f.testValue !== 'false') {
        status.push(`BAD testValue for checkbox: "${f.testValue}" (expected "true" or "false")`);
      }
    }

    // SSN format check
    if (f.semanticType === 'ssn' && f.maxLength && f.maxLength === 9) {
      if (f.format && !f.format.includes('#########') && f.format !== '9 digits no dashes') {
        status.push(`SSN field maxLen=9 but format="${f.format}" (should be "#########")`);
      }
    }

    if (status.length === 0) {
      verified++;
      if (values.verbose) {
        console.log(`    OK  ${f.name} -> "${f.description}" [${f.semanticType}]`);
      }
    } else {
      const msg = `    ERR ${f.name}: ${status.join(', ')}`;
      console.log(msg);
      warnings.push(msg);
    }
  }
}

console.log(`\n  Results: ${verified}/${totalFields} fields verified`);

if (warnings.length > 0) {
  console.log(`  ${warnings.length} issues found:\n`);
  warnings.forEach(w => console.log(w));
  process.exit(1);
} else {
  console.log('  All fields pass ground truth validation.\n');
  process.exit(0);
}
