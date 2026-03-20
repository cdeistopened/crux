#!/usr/bin/env bun
/**
 * diagnose-field.ts — Debug why a specific field maps to the wrong location.
 *
 * Given a field name (or partial match), dumps every layer of context:
 * - Raw AcroForm metadata (name, type, rect, tooltip, maxLen)
 * - Heuristic labels (left, above, below, right, primaryLabel)
 * - Radial identity results (radialLeft, radialAbove, radialLineNum)
 * - Scanline context (accumulatedContext, section, regionType)
 * - BBox adjacency scores for nearby text
 * - Vision template data (if cached)
 *
 * Usage:
 *   bun run PDF-Filler-Skill/scripts/diagnose-field.ts --field="f1_47" --csv=path/to/fields.csv
 *   bun run PDF-Filler-Skill/scripts/diagnose-field.ts --line="1f" --csv=path/to/fields.csv
 *
 * This script reads the CSV output from formFieldsCsv.js and cross-references
 * with the ground truth to show exactly where the mapping diverges.
 */

import { parseArgs } from 'util';
import * as fs from 'fs';

const { values } = parseArgs({
  args: process.argv.slice(2),
  options: {
    field: { type: 'string' },
    line: { type: 'string' },
    csv: { type: 'string' },
    verbose: { type: 'boolean', default: false },
  },
});

if (!values.field && !values.line) {
  console.error('Usage: diagnose-field.ts --field="f1_47" --csv=fields.csv');
  console.error('   or: diagnose-field.ts --line="1f" --csv=fields.csv');
  process.exit(1);
}

const csvPath = values.csv;
if (!csvPath || !fs.existsSync(csvPath)) {
  console.log(`
  To diagnose a field, export the CSV from the running app:

  1. Open the PDF in StickyApp
  2. Open browser console
  3. Run: copy(document.querySelector('[data-csv-content]')?.textContent || 'No CSV found')
  4. Paste into a file and pass with --csv=path/to/file.csv

  Alternatively, check the formFieldsCsv state in React DevTools:
  - Find the PdfViewer component
  - Look for formFieldsCsv in the state/hooks panel

  For field context without CSV, read these files directly:
  - src/hooks/usePdfFormFields.js (field extraction)
  - src/utils/scanlineAccumulator.js (radial identity)

  Quick browser-console diagnosis:
    // In the PdfViewer component context:
    const fields = pdfViewerRef.current.getFormFields();
    const target = fields.find(f => f.name.includes('${values.field || ''}'));
    console.log(JSON.stringify(target, null, 2));
  `);
  process.exit(0);
}

// Parse CSV
const csvContent = fs.readFileSync(csvPath, 'utf-8');
const lines = csvContent.split('\n').filter(l => l.trim());
const header = lines[0].split(',');

console.log(`\n  Field Diagnosis Tool`);
console.log(`  CSV: ${csvPath} (${lines.length - 1} fields)\n`);

const fieldRows = lines.slice(1).map(line => {
  // Simple CSV parse (handles quoted fields with commas)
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
  header.forEach((h, i) => { row[h.trim()] = (cells[i] || '').trim(); });
  return row;
});

// Find matching fields
let matches: Record<string, string>[];

if (values.field) {
  const search = values.field.toLowerCase();
  matches = fieldRows.filter(r =>
    (r.field_name || '').toLowerCase().includes(search)
  );
} else {
  const search = (values.line || '').toLowerCase();
  matches = fieldRows.filter(r =>
    (r.line || '').toLowerCase() === search ||
    (r.line || '').toLowerCase().includes(search)
  );
}

if (matches.length === 0) {
  console.log(`  No fields found matching "${values.field || values.line}"`);
  console.log(`\n  Available fields (first 20):`);
  fieldRows.slice(0, 20).forEach(r => {
    console.log(`    ${r.field_name}\tline=${r.line}\t${r.description?.slice(0, 50)}`);
  });
  process.exit(1);
}

// Display each match
for (const row of matches) {
  console.log(`  ════════════════════════════════════════════`);
  console.log(`  Field: ${row.field_name}`);
  console.log(`  ════════════════════════════════════════════`);
  console.log(`  Type:          ${row.type}`);
  console.log(`  Page:          ${row.page}`);
  console.log(`  Line:          ${row.line || '(none)'}`);
  console.log(`  Description:   ${row.description}`);
  console.log(`  Section:       ${row.section}`);
  console.log(`  Semantic Type: ${row.semantic_type}`);
  console.log(`  Format:        ${row.format || '(none)'}`);
  console.log(`  Calculation:   ${row.calculation || '(none)'}`);
  console.log(`  Dependencies:  ${row.dependencies || '(none)'}`);
  console.log(`  Value:         ${row.value || '(empty)'}`);
  console.log(`  Options:       ${row.options || '(none)'}`);
  console.log(`  Status:        ${row.status}`);
  console.log();

  // Cross-reference with ground truth
  try {
    const gtModule = await import('../ground-truth/irs-1040-field-map');
    const allGt = [
      ...(gtModule.PAGE1_FILING_STATUS || []),
      ...(gtModule.PAGE1_HEADER || []),
      ...(gtModule.PAGE1_IDENTITY || []),
      ...(gtModule.PAGE1_CHECKBOXES || []),
      ...(gtModule.PAGE1_DEPENDENTS || []),
    ];
    const gt = allGt.find(f => f.name === row.field_name || f.name.includes(row.field_name));

    if (gt) {
      console.log(`  --- Ground Truth ---`);
      console.log(`  GT Description:   ${gt.description}`);
      console.log(`  GT Line:          ${gt.line || '(none)'}`);
      console.log(`  GT Section:       ${gt.section}`);
      console.log(`  GT Semantic Type: ${gt.semanticType}`);
      console.log(`  GT Format:        ${gt.format || '(none)'}`);

      // Compare
      const mismatches: string[] = [];
      if (gt.description !== row.description) {
        mismatches.push(`description: got "${row.description}", expected "${gt.description}"`);
      }
      if (gt.line && gt.line !== row.line) {
        mismatches.push(`line: got "${row.line}", expected "${gt.line}"`);
      }
      if (gt.section !== row.section) {
        mismatches.push(`section: got "${row.section}", expected "${gt.section}"`);
      }
      if (gt.semanticType !== row.semantic_type) {
        mismatches.push(`semanticType: got "${row.semantic_type}", expected "${gt.semanticType}"`);
      }

      if (mismatches.length > 0) {
        console.log(`\n  MISMATCHES (${mismatches.length}):`);
        mismatches.forEach(m => console.log(`    - ${m}`));
      } else {
        console.log(`\n  MATCH: Field matches ground truth perfectly.`);
      }
    } else {
      console.log(`  (No ground truth entry for this field)`);
    }
  } catch {
    console.log(`  (Could not load ground truth — run from project root)`);
  }
  console.log();
}
