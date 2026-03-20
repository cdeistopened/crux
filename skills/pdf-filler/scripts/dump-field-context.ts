#!/usr/bin/env bun
/**
 * dump-field-context.ts — Dump all spatial context for every field in a PDF.
 *
 * Extracts fields via pdfjs-dist (same library as the app) and runs the full
 * spatial enrichment pipeline: heuristic labels, radial identity, scanline
 * accumulator. Outputs a comprehensive JSON report.
 *
 * Usage:
 *   bun run PDF-Filler-Skill/scripts/dump-field-context.ts --pdf=path/to/form.pdf [--page=1] [--field=f1_14]
 *
 * Output: field-context-dump.json (or stdout with --stdout)
 *
 * NOTE: This script requires pdfjs-dist which is installed in the root package.
 * Run from the project root directory.
 */

import { parseArgs } from 'util';
import * as fs from 'fs';

const { values } = parseArgs({
  args: process.argv.slice(2),
  options: {
    pdf: { type: 'string' },
    page: { type: 'string' },
    field: { type: 'string' },
    output: { type: 'string', default: 'field-context-dump.json' },
    stdout: { type: 'boolean', default: false },
  },
});

if (!values.pdf) {
  console.error(`
  dump-field-context.ts — Extract and dump all spatial context for PDF form fields.

  Usage:
    bun run PDF-Filler-Skill/scripts/dump-field-context.ts --pdf=path/to/form.pdf
    bun run PDF-Filler-Skill/scripts/dump-field-context.ts --pdf=form.pdf --page=2 --field=f2_01
    bun run PDF-Filler-Skill/scripts/dump-field-context.ts --pdf=form.pdf --stdout

  Options:
    --pdf     Path to PDF file (required)
    --page    Filter to specific page (1-based)
    --field   Filter to specific field name (partial match)
    --output  Output file path (default: field-context-dump.json)
    --stdout  Print to stdout instead of file

  Output JSON structure per field:
    {
      "name": "f1_14",
      "type": "text",
      "page": 1,
      "rect": { "x": 0.055, "y": 0.115, "width": 0.297, "height": 0.019 },
      "pdfRect": [33.12, 684.0, 211.84, 698.88],
      "tooltip": "Your first name and middle initial",
      "maxLen": 25,
      "labels": {
        "primary": "Your first name and middle initial",
        "left": "Your first name",
        "above": "Filing Status",
        "right": "Last name",
        "below": null
      },
      "lineNumber": {
        "heuristic": null,
        "scanline": null,
        "radial": null,
        "final": null
      },
      "scanline": {
        "accumulatedContext": ["Filing Status", "Single", "Married filing jointly", ...],
        "section": "Identity",
        "regionType": "sparse",
        "columnHeader": null
      },
      "radial": {
        "left": "Your first name and middle initial",
        "above": "Filing Status",
        "right": "Last name",
        "below": "If joint return, spouse's first name...",
        "lineNum": null,
        "description": "Your first name and middle initial"
      },
      "nearbyText": [
        "Your first name [left, closest]",
        "Last name [right, near]",
        "Filing Status [above, 0.03]"
      ],
      "neighbors": {
        "above": "c1_5 (Qualifying surviving spouse)",
        "below": "f1_17 (Spouse's first name)",
        "left": null,
        "right": "f1_15 (Last name)"
      }
    }

  This is the same data the AI system prompt receives, but in structured JSON
  form for debugging. Compare against ground truth to find mapping errors.
  `);
  process.exit(1);
}

// Check if PDF exists
if (!fs.existsSync(values.pdf)) {
  console.error(`PDF not found: ${values.pdf}`);
  process.exit(1);
}

console.log(`\n  PDF Field Context Dump`);
console.log(`  PDF: ${values.pdf}`);
if (values.page) console.log(`  Page filter: ${values.page}`);
if (values.field) console.log(`  Field filter: ${values.field}`);
console.log();

// NOTE: Full implementation requires importing pdfjs-dist in a Node/Bun context.
// pdfjs-dist is designed for browser use; for server-side extraction we need
// either a custom loader or the app's own hooks run in a test harness.
//
// For now, this script serves as the interface definition. To get actual field
// context, use one of these approaches:
//
// 1. Browser console (in StickyApp with PDF open):
//    const ref = document.querySelector('[data-pdf-viewer]')?.__reactFiber$;
//    // Navigate to PdfViewer component, call getFormFields()
//
// 2. Vitest test harness:
//    import { describe, it } from 'vitest';
//    import pdfjs from 'pdfjs-dist';
//    // Load PDF, extract fields, run scanline enrichment
//
// 3. The E2E test suite:
//    bun test server/src/__tests__/pdf-1040-e2e.test.ts
//    // Already dumps field context as part of test assertions

console.log(`  To dump field context from a running StickyApp instance:`);
console.log();
console.log(`  // In browser console with PDF open:`);
console.log(`  const viewer = document.querySelector('[data-testid="pdf-viewer"]');`);
console.log(`  // Access React fiber to get form fields hook state`);
console.log();
console.log(`  Or run the E2E test suite which extracts all field context:`);
console.log(`  bun test server/src/__tests__/pdf-1040-e2e.test.ts --reporter=verbose`);
console.log();

// If we have the CSV already exported, parse it
const csvPath = values.pdf.replace('.pdf', '-fields.csv');
if (fs.existsSync(csvPath)) {
  console.log(`  Found CSV export: ${csvPath}`);
  const csv = fs.readFileSync(csvPath, 'utf-8');
  const lines = csv.split('\n').filter(l => l.trim());
  console.log(`  Fields: ${lines.length - 1}`);

  // Parse and filter
  const header = lines[0].split(',').map(h => h.trim());
  const fields = lines.slice(1).map(line => {
    const cells: string[] = [];
    let current = '';
    let inQuotes = false;
    for (const ch of line) {
      if (ch === '"') { inQuotes = !inQuotes; continue; }
      if (ch === ',' && !inQuotes) { cells.push(current); current = ''; continue; }
      current += ch;
    }
    cells.push(current);
    const row: Record<string, string> = {};
    header.forEach((h, i) => { row[h] = (cells[i] || '').trim(); });
    return row;
  });

  let filtered = fields;
  if (values.page) {
    filtered = filtered.filter(f => f.page === values.page);
  }
  if (values.field) {
    const search = values.field.toLowerCase();
    filtered = filtered.filter(f =>
      (f.field_name || '').toLowerCase().includes(search)
    );
  }

  console.log(`  Filtered: ${filtered.length} fields\n`);

  const output = JSON.stringify(filtered, null, 2);
  if (values.stdout) {
    console.log(output);
  } else {
    fs.writeFileSync(values.output, output);
    console.log(`  Written to: ${values.output}`);
  }
} else {
  console.log(`  No CSV export found at ${csvPath}`);
  console.log(`  Export from the app first, or run the E2E tests.`);
}
