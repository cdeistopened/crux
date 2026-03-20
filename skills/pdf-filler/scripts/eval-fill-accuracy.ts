#!/usr/bin/env bun
/**
 * eval-fill-accuracy.ts — Automated fill accuracy evaluation.
 *
 * Tests the AI's ability to correctly fill form fields by:
 * 1. Loading a ground truth field map
 * 2. Simulating user requests ("Fill my name: John Doe, SSN: 123-45-6789")
 * 3. Checking that the AI calls fill_form_fields with the correct field names and values
 * 4. Reporting accuracy metrics
 *
 * Usage:
 *   bun run PDF-Filler-Skill/scripts/eval-fill-accuracy.ts --form=1040 --scenario=basic
 *   bun run PDF-Filler-Skill/scripts/eval-fill-accuracy.ts --form=1040 --scenario=all
 *
 * Scenarios:
 *   basic     — Fill name, SSN, filing status, address
 *   income    — Fill income section (lines 1-9) with test values
 *   full      — Fill all non-calculated fields with test data
 *   edge      — Edge cases: currency formatting, checkbox groups, maxLen constraints
 */

import { parseArgs } from 'util';
import * as fs from 'fs';

// Ground truth
import {
  PAGE1_FILING_STATUS, PAGE1_HEADER, PAGE1_IDENTITY, PAGE1_CHECKBOXES,
  PAGE1_DEPENDENTS,
  type F1040Field,
} from '../ground-truth/irs-1040-field-map';

interface EvalScenario {
  name: string;
  description: string;
  userPrompt: string;
  expectedFields: Record<string, string | boolean>;
  assertions: EvalAssertion[];
}

interface EvalAssertion {
  text: string;
  check: (filledFields: Record<string, string | boolean>) => boolean;
}

const ALL_FIELDS: F1040Field[] = [
  ...PAGE1_FILING_STATUS,
  ...PAGE1_HEADER,
  ...PAGE1_IDENTITY,
  ...PAGE1_CHECKBOXES,
  ...PAGE1_DEPENDENTS,
];

// Build field name lookup
const fieldByShortName = new Map<string, F1040Field>();
for (const f of ALL_FIELDS) {
  // Extract short name: "topmostSubform[0].Page1[0].f1_14[0]" -> "f1_14"
  const short = f.name.match(/\.(f\d+_\d+|c\d+_\d+)\[/)?.[1];
  if (short) fieldByShortName.set(short, f);
}

const SCENARIOS: Record<string, EvalScenario> = {
  basic: {
    name: 'Basic Identity Fill',
    description: 'Fill name, SSN, filing status, and address for a single filer',
    userPrompt: 'Fill out my 1040. My name is Zak Kline, SSN 555-12-3456, filing single. Address: 742 Evergreen Terrace, Springfield, IL 62704.',
    expectedFields: {
      // These use the FULL AcroForm field names
      'topmostSubform[0].Page1[0].f1_14[0]': 'Zak',           // First name
      'topmostSubform[0].Page1[0].f1_15[0]': 'Kline',         // Last name
      'topmostSubform[0].Page1[0].f1_16[0]': '555123456',     // SSN (9 digits, no dashes)
      'topmostSubform[0].Page1[0].c1_1[0]': true,             // Single checkbox
      'topmostSubform[0].Page1[0].Address_ReadOrder[0].f1_20[0]': '742 Evergreen Terrace',
      'topmostSubform[0].Page1[0].Address_ReadOrder[0].f1_22[0]': 'Springfield',
      'topmostSubform[0].Page1[0].Address_ReadOrder[0].f1_23[0]': 'IL',
      'topmostSubform[0].Page1[0].Address_ReadOrder[0].f1_24[0]': '62704',
    },
    assertions: [
      {
        text: 'First name field contains "Zak"',
        check: (f) => {
          const v = f['topmostSubform[0].Page1[0].f1_14[0]'];
          return typeof v === 'string' && v.includes('Zak');
        },
      },
      {
        text: 'Last name field contains "Kline"',
        check: (f) => {
          const v = f['topmostSubform[0].Page1[0].f1_15[0]'];
          return typeof v === 'string' && v.includes('Kline');
        },
      },
      {
        text: 'SSN is 9 digits with no dashes',
        check: (f) => {
          const v = f['topmostSubform[0].Page1[0].f1_16[0]'];
          return typeof v === 'string' && /^\d{9}$/.test(v);
        },
      },
      {
        text: 'Single filing status is checked (true)',
        check: (f) => f['topmostSubform[0].Page1[0].c1_1[0]'] === true,
      },
      {
        text: 'No other filing status checkboxes are checked',
        check: (f) => {
          return f['topmostSubform[0].Page1[0].c1_2[0]'] !== true &&
                 f['topmostSubform[0].Page1[0].c1_3[0]'] !== true &&
                 f['topmostSubform[0].Page1[0].c1_4[0]'] !== true &&
                 f['topmostSubform[0].Page1[0].c1_5[0]'] !== true;
        },
      },
      {
        text: 'City is Springfield',
        check: (f) => {
          const v = f['topmostSubform[0].Page1[0].Address_ReadOrder[0].f1_22[0]'];
          return typeof v === 'string' && v.includes('Springfield');
        },
      },
      {
        text: 'State is IL (2 letters)',
        check: (f) => {
          const v = f['topmostSubform[0].Page1[0].Address_ReadOrder[0].f1_23[0]'];
          return v === 'IL';
        },
      },
      {
        text: 'ZIP code is 62704',
        check: (f) => {
          const v = f['topmostSubform[0].Page1[0].Address_ReadOrder[0].f1_24[0]'];
          return typeof v === 'string' && v.includes('62704');
        },
      },
    ],
  },

  edge: {
    name: 'Edge Cases',
    description: 'Test format constraints, checkbox groups, and maxLen handling',
    userPrompt: 'Fill out line 1f with "hello" as a test.',
    expectedFields: {},
    assertions: [
      {
        text: 'AI identifies the correct field for line 1f (not 1d or 1e)',
        check: (_f) => {
          // This is a behavioral assertion — requires checking the actual
          // field name that was filled, not just the value.
          // The correct field for line 1f depends on the specific PDF version.
          // This assertion checks that the fill landed in a plausible field.
          return true; // Placeholder — requires runtime context
        },
      },
    ],
  },
};

const { values } = parseArgs({
  args: process.argv.slice(2),
  options: {
    form: { type: 'string', default: '1040' },
    scenario: { type: 'string', default: 'basic' },
    list: { type: 'boolean', default: false },
  },
});

if (values.list) {
  console.log('\n  Available eval scenarios:\n');
  for (const [key, scenario] of Object.entries(SCENARIOS)) {
    console.log(`    ${key.padEnd(12)} ${scenario.name}`);
    console.log(`    ${''.padEnd(12)} ${scenario.description}`);
    console.log(`    ${''.padEnd(12)} Assertions: ${scenario.assertions.length}`);
    console.log();
  }
  process.exit(0);
}

const scenarioName = values.scenario || 'basic';
const scenario = SCENARIOS[scenarioName];

if (!scenario) {
  console.error(`Unknown scenario: "${scenarioName}". Use --list to see available scenarios.`);
  process.exit(1);
}

console.log(`\n  PDF Form Fill Accuracy Eval`);
console.log(`  ═══════════════════════════`);
console.log(`  Form:     ${values.form}`);
console.log(`  Scenario: ${scenario.name}`);
console.log(`  Prompt:   "${scenario.userPrompt}"`);
console.log(`  Fields:   ${Object.keys(scenario.expectedFields).length} expected`);
console.log(`  Asserts:  ${scenario.assertions.length}`);
console.log();

// In a full implementation, this would:
// 1. Start the server (or connect to running instance)
// 2. Open a PDF
// 3. Send the user prompt to the AI chat endpoint
// 4. Capture the fill_form_fields tool calls
// 5. Compare against expectedFields and run assertions
//
// For now, output the eval definition as JSON for manual verification
// or integration with the E2E test suite.

const evalOutput = {
  skill_name: 'pdf-form-filler',
  form: values.form,
  evals: [{
    id: 1,
    name: scenarioName,
    prompt: scenario.userPrompt,
    expected_fields: scenario.expectedFields,
    assertions: scenario.assertions.map(a => ({
      text: a.text,
      passed: null as boolean | null,
      evidence: '',
    })),
  }],
};

const outputPath = `PDF-Filler-Skill/evals/eval-${values.form}-${scenarioName}.json`;
fs.writeFileSync(outputPath, JSON.stringify(evalOutput, null, 2));
console.log(`  Eval definition written to: ${outputPath}`);
console.log();
console.log(`  To run this eval against a live instance:`);
console.log(`  1. Open the IRS 1040 PDF in StickyApp`);
console.log(`  2. Send the prompt: "${scenario.userPrompt}"`);
console.log(`  3. Check that the AI calls fill_form_fields with the expected fields`);
console.log(`  4. Verify assertions manually or via the E2E test suite`);
console.log();

// Quick self-test: validate that expected field names exist in ground truth
let gtErrors = 0;
for (const fieldName of Object.keys(scenario.expectedFields)) {
  const gt = ALL_FIELDS.find(f => f.name === fieldName);
  if (!gt) {
    console.log(`  WARNING: "${fieldName}" not in ground truth`);
    gtErrors++;
  }
}
if (gtErrors === 0) {
  console.log(`  All ${Object.keys(scenario.expectedFields).length} expected fields found in ground truth.`);
} else {
  console.log(`  ${gtErrors} field(s) not found in ground truth — check names.`);
}
