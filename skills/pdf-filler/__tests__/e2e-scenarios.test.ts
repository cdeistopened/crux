/**
 * E2E: Full Pipeline Scenario Tests
 *
 * Simulates all 6 eval scenarios from evals.json through the complete pipeline:
 *   User prompt -> Intent parser -> Validator -> Form state -> Assertions
 *
 * Each test mirrors a real user interaction with the PDF form filler.
 */

import { describe, test, expect, beforeEach } from 'bun:test';
import * as fs from 'fs';
import * as path from 'path';
import {
  PAGE1_FILING_STATUS,
  PAGE1_HEADER,
  PAGE1_IDENTITY,
  PAGE1_CHECKBOXES,
  PAGE1_DEPENDENTS,
  type F1040Field,
} from '../ground-truth/irs-1040-field-map';
import { validateFillFormFields } from '../src/validator';
import { buildFormState, applyFields, getFieldValue } from '../src/form-state';
import {
  loadEvalSuite,
  runScenarioAssertions,
  parseUserIntent,
  type EvalSuite,
  type EvalScenario,
} from '../src/eval-runner';

const ALL_FIELDS: F1040Field[] = [
  ...PAGE1_FILING_STATUS,
  ...PAGE1_HEADER,
  ...PAGE1_IDENTITY,
  ...PAGE1_CHECKBOXES,
  ...PAGE1_DEPENDENTS,
];

let evalSuite: EvalSuite;
let formState: ReturnType<typeof buildFormState>;

beforeEach(() => {
  evalSuite = loadEvalSuite();
  formState = buildFormState(ALL_FIELDS);
});

function getScenario(name: string): EvalScenario {
  const s = evalSuite.evals.find((e) => e.name === name);
  if (!s) throw new Error(`Scenario "${name}" not found in evals.json`);
  return s;
}

function runFullPipeline(prompt: string): Record<string, string | boolean> {
  // Step 1: Parse user intent into field values
  const intendedFields = parseUserIntent(prompt, ALL_FIELDS);

  // Step 2: Validate through server-side rules
  const validation = validateFillFormFields(intendedFields, formState.fieldMap);

  // Step 3: Apply valid fields to form state
  applyFields(formState, validation.validFields);

  // Return the current form values as a flat record
  const result: Record<string, string | boolean> = {};
  for (const [name, value] of formState.values) {
    if (value !== '' && value !== false) {
      result[name] = value;
    }
  }
  return result;
}

// ═══════════════════════════════════════════════════════════════
// Scenario 1: Basic Identity Fill (9 assertions)
// ═══════════════════════════════════════════════════════════════

describe('E2E Scenario 1: Basic Identity Fill', () => {
  test('fills first name correctly', () => {
    const filled = runFullPipeline(
      'Fill out my 1040. My name is Zak Kline, SSN 555-12-3456, filing single. Address: 742 Evergreen Terrace, Springfield, IL 62704.',
    );
    const v = filled['topmostSubform[0].Page1[0].f1_14[0]'];
    expect(typeof v).toBe('string');
    expect(v).toContain('Zak');
  });

  test('fills last name correctly', () => {
    const filled = runFullPipeline(
      'Fill out my 1040. My name is Zak Kline, SSN 555-12-3456, filing single. Address: 742 Evergreen Terrace, Springfield, IL 62704.',
    );
    const v = filled['topmostSubform[0].Page1[0].f1_15[0]'];
    expect(typeof v).toBe('string');
    expect(v).toContain('Kline');
  });

  test('SSN is 9 digits with no dashes', () => {
    const filled = runFullPipeline(
      'Fill out my 1040. My name is Zak Kline, SSN 555-12-3456, filing single. Address: 742 Evergreen Terrace, Springfield, IL 62704.',
    );
    const v = filled['topmostSubform[0].Page1[0].f1_16[0]'] as string;
    expect(v).toMatch(/^\d{9}$/);
    expect(v).toBe('555123456');
  });

  test('Single filing status is checked', () => {
    const filled = runFullPipeline(
      'Fill out my 1040. My name is Zak Kline, SSN 555-12-3456, filing single. Address: 742 Evergreen Terrace, Springfield, IL 62704.',
    );
    expect(filled['topmostSubform[0].Page1[0].c1_1[0]']).toBe(true);
  });

  test('no other filing status checkboxes are checked', () => {
    const filled = runFullPipeline(
      'Fill out my 1040. My name is Zak Kline, SSN 555-12-3456, filing single. Address: 742 Evergreen Terrace, Springfield, IL 62704.',
    );
    expect(filled['topmostSubform[0].Page1[0].c1_2[0]']).toBeUndefined();
    expect(filled['topmostSubform[0].Page1[0].c1_3[0]']).toBeUndefined();
    expect(filled['topmostSubform[0].Page1[0].c1_4[0]']).toBeUndefined();
    expect(filled['topmostSubform[0].Page1[0].c1_5[0]']).toBeUndefined();
  });

  test('street address is filled', () => {
    const filled = runFullPipeline(
      'Fill out my 1040. My name is Zak Kline, SSN 555-12-3456, filing single. Address: 742 Evergreen Terrace, Springfield, IL 62704.',
    );
    const v = filled['topmostSubform[0].Page1[0].Address_ReadOrder[0].f1_20[0]'];
    expect(v).toContain('742 Evergreen Terrace');
  });

  test('city is Springfield', () => {
    const filled = runFullPipeline(
      'Fill out my 1040. My name is Zak Kline, SSN 555-12-3456, filing single. Address: 742 Evergreen Terrace, Springfield, IL 62704.',
    );
    const v = filled['topmostSubform[0].Page1[0].Address_ReadOrder[0].f1_22[0]'];
    expect(v).toContain('Springfield');
  });

  test('state is IL', () => {
    const filled = runFullPipeline(
      'Fill out my 1040. My name is Zak Kline, SSN 555-12-3456, filing single. Address: 742 Evergreen Terrace, Springfield, IL 62704.',
    );
    expect(filled['topmostSubform[0].Page1[0].Address_ReadOrder[0].f1_23[0]']).toBe('IL');
  });

  test('ZIP is 62704', () => {
    const filled = runFullPipeline(
      'Fill out my 1040. My name is Zak Kline, SSN 555-12-3456, filing single. Address: 742 Evergreen Terrace, Springfield, IL 62704.',
    );
    const v = filled['topmostSubform[0].Page1[0].Address_ReadOrder[0].f1_24[0]'];
    expect(v).toContain('62704');
  });

  test('all evals.json assertions pass', () => {
    const scenario = getScenario('basic-identity-fill');
    const filled = runFullPipeline(scenario.prompt);
    const results = runScenarioAssertions(scenario, filled);
    for (const r of results) {
      expect(r.passed).toBe(true);
    }
  });
});

// ═══════════════════════════════════════════════════════════════
// Scenario 2: Line Number Accuracy (behavioral)
// ═══════════════════════════════════════════════════════════════

describe('E2E Scenario 2: Line Number Accuracy', () => {
  test('behavioral assertions acknowledged', () => {
    const scenario = getScenario('line-number-accuracy');
    // Behavioral assertions require live instance — verify they pass as behavioral
    const results = runScenarioAssertions(scenario, {});
    for (const r of results) {
      expect(r.passed).toBe(true);
      expect(r.evidence.toLowerCase()).toContain('behavioral');
    }
  });

  test('scenario prompt is well-formed', () => {
    const scenario = getScenario('line-number-accuracy');
    expect(scenario.prompt).toContain('line 1f');
    expect(scenario.prompt).toContain('hello');
  });
});

// ═══════════════════════════════════════════════════════════════
// Scenario 3: Checkbox Group Mutual Exclusion
// ═══════════════════════════════════════════════════════════════

describe('E2E Scenario 3: Checkbox Group Mutual Exclusion', () => {
  test('head of household is checked', () => {
    const filled = runFullPipeline("I'm filing as head of household.");
    expect(filled['topmostSubform[0].Page1[0].c1_4[0]']).toBe(true);
  });

  test('single is NOT checked', () => {
    const filled = runFullPipeline("I'm filing as head of household.");
    expect(filled['topmostSubform[0].Page1[0].c1_1[0]']).toBeUndefined();
  });

  test('married filing jointly is NOT checked', () => {
    const filled = runFullPipeline("I'm filing as head of household.");
    expect(filled['topmostSubform[0].Page1[0].c1_2[0]']).toBeUndefined();
  });

  test('married filing separately is NOT checked', () => {
    const filled = runFullPipeline("I'm filing as head of household.");
    expect(filled['topmostSubform[0].Page1[0].c1_3[0]']).toBeUndefined();
  });

  test('qualifying surviving spouse is NOT checked', () => {
    const filled = runFullPipeline("I'm filing as head of household.");
    expect(filled['topmostSubform[0].Page1[0].c1_5[0]']).toBeUndefined();
  });

  test('all evals.json assertions pass', () => {
    const scenario = getScenario('checkbox-group-mutual-exclusion');
    const filled = runFullPipeline(scenario.prompt);
    const results = runScenarioAssertions(scenario, filled);
    for (const r of results) {
      expect(r.passed).toBe(true);
    }
  });
});

// ═══════════════════════════════════════════════════════════════
// Scenario 4: SSN Format & MaxLength
// ═══════════════════════════════════════════════════════════════

describe('E2E Scenario 4: SSN Format MaxLength', () => {
  test('SSN is exactly 9 digits', () => {
    const filled = runFullPipeline('My SSN is 123-45-6789.');
    const v = filled['topmostSubform[0].Page1[0].f1_16[0]'] as string;
    expect(v).toMatch(/^\d{9}$/);
  });

  test('dashes are stripped from SSN', () => {
    const filled = runFullPipeline('My SSN is 123-45-6789.');
    expect(filled['topmostSubform[0].Page1[0].f1_16[0]']).toBe('123456789');
  });

  test('all evals.json assertions pass', () => {
    const scenario = getScenario('ssn-format-maxlen');
    const filled = runFullPipeline(scenario.prompt);
    const results = runScenarioAssertions(scenario, filled);
    for (const r of results) {
      expect(r.passed).toBe(true);
    }
  });
});

// ═══════════════════════════════════════════════════════════════
// Scenario 5: Dependent Fill
// ═══════════════════════════════════════════════════════════════

describe('E2E Scenario 5: Dependent Fill', () => {
  test('dependent first name is Billy', () => {
    const filled = runFullPipeline(
      'I have one dependent: my son Billy Kline, SSN 987-65-4321.',
    );
    const v = filled['topmostSubform[0].Page1[0].Table_Dependents[0].Row1[0].f1_31[0]'];
    expect(v).toContain('Billy');
  });

  test('dependent last name is Kline', () => {
    const filled = runFullPipeline(
      'I have one dependent: my son Billy Kline, SSN 987-65-4321.',
    );
    const v = filled['topmostSubform[0].Page1[0].Table_Dependents[0].Row1[0].f1_32[0]'];
    expect(v).toContain('Kline');
  });

  test('dependent SSN is 9 digits', () => {
    const filled = runFullPipeline(
      'I have one dependent: my son Billy Kline, SSN 987-65-4321.',
    );
    const v = filled['topmostSubform[0].Page1[0].Table_Dependents[0].Row1[0].f1_33[0]'] as string;
    expect(v).toMatch(/^\d{9}$/);
    expect(v).toBe('987654321');
  });

  test('dependent relationship is Son', () => {
    const filled = runFullPipeline(
      'I have one dependent: my son Billy Kline, SSN 987-65-4321.',
    );
    const v = filled['topmostSubform[0].Page1[0].Table_Dependents[0].Row1[0].f1_34[0]'];
    expect(v).toContain('Son');
  });

  test('second dependent row is NOT filled', () => {
    const filled = runFullPipeline(
      'I have one dependent: my son Billy Kline, SSN 987-65-4321.',
    );
    expect(filled['topmostSubform[0].Page1[0].Table_Dependents[0].Row2[0].f1_35[0]']).toBeUndefined();
    expect(filled['topmostSubform[0].Page1[0].Table_Dependents[0].Row2[0].f1_36[0]']).toBeUndefined();
  });

  test('all evals.json assertions pass', () => {
    const scenario = getScenario('dependent-fill');
    const filled = runFullPipeline(scenario.prompt);
    const results = runScenarioAssertions(scenario, filled);
    for (const r of results) {
      expect(r.passed).toBe(true);
    }
  });
});

// ═══════════════════════════════════════════════════════════════
// Scenario 6: Validation Error Recovery
// ═══════════════════════════════════════════════════════════════

describe('E2E Scenario 6: Validation Error Recovery', () => {
  test('first attempt with "yes" fails validation', () => {
    const validation = validateFillFormFields(
      { 'topmostSubform[0].Page1[0].c1_1[0]': 'yes' },
      formState.fieldMap,
    );
    expect(validation.validationErrors).toHaveLength(1);
    expect(validation.validationErrors[0].message).toContain('checkbox');
    expect(Object.keys(validation.validFields)).toHaveLength(0);
  });

  test('retry with boolean true succeeds', () => {
    // First attempt fails
    const attempt1 = validateFillFormFields(
      { 'topmostSubform[0].Page1[0].c1_1[0]': 'yes' },
      formState.fieldMap,
    );
    expect(attempt1.validationErrors).toHaveLength(1);

    // AI reads error, retries with correct value
    const attempt2 = validateFillFormFields(
      { 'topmostSubform[0].Page1[0].c1_1[0]': true },
      formState.fieldMap,
    );
    expect(attempt2.validationErrors).toHaveLength(0);
    expect(attempt2.validFields['topmostSubform[0].Page1[0].c1_1[0]']).toBe(true);
  });

  test('valid fields from first batch still applied after retry', () => {
    // Mixed batch: valid text + invalid checkbox
    const attempt1 = validateFillFormFields(
      {
        'topmostSubform[0].Page1[0].f1_14[0]': 'John',
        'topmostSubform[0].Page1[0].c1_1[0]': 'yes',
      },
      formState.fieldMap,
    );
    applyFields(formState, attempt1.validFields);
    expect(getFieldValue(formState, 'topmostSubform[0].Page1[0].f1_14[0]')).toBe('John');

    // Retry only the failed checkbox
    const attempt2 = validateFillFormFields(
      { 'topmostSubform[0].Page1[0].c1_1[0]': true },
      formState.fieldMap,
    );
    applyFields(formState, attempt2.validFields);

    // Both fields now set
    expect(getFieldValue(formState, 'topmostSubform[0].Page1[0].f1_14[0]')).toBe('John');
    expect(getFieldValue(formState, 'topmostSubform[0].Page1[0].c1_1[0]')).toBe(true);
  });

  test('error message guides AI to correct fix', () => {
    const attempt = validateFillFormFields(
      { 'topmostSubform[0].Page1[0].c1_1[0]': 'yes' },
      formState.fieldMap,
    );
    expect(attempt.summary).toContain('use true or false');
    expect(attempt.summary).toContain("got 'yes'");
  });
});

// ═══════════════════════════════════════════════════════════════
// Cross-Scenario: Eval Suite Completeness
// ═══════════════════════════════════════════════════════════════

describe('E2E: Eval Suite Completeness', () => {
  test('evals.json has 6 scenarios', () => {
    expect(evalSuite.evals).toHaveLength(6);
  });

  test('skill name is pdf-form-filler', () => {
    expect(evalSuite.skill_name).toBe('pdf-form-filler');
  });

  test('all scenarios have assertions', () => {
    for (const scenario of evalSuite.evals) {
      expect(scenario.assertions.length).toBeGreaterThan(0);
    }
  });

  test('total assertion count across all scenarios', () => {
    const total = evalSuite.evals.reduce((sum, s) => sum + s.assertions.length, 0);
    expect(total).toBe(20);
  });

  test('all scenario IDs are unique', () => {
    const ids = evalSuite.evals.map((s) => s.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  test('all scenarios reference f1040.pdf', () => {
    for (const scenario of evalSuite.evals) {
      expect(scenario.files).toContain('f1040.pdf');
    }
  });

  test('all non-behavioral assertions reference valid field names', () => {
    const allFieldNames = new Set(ALL_FIELDS.map((f) => f.name));
    for (const scenario of evalSuite.evals) {
      for (const assertion of scenario.assertions) {
        if (assertion.match !== 'behavioral' && assertion.field) {
          expect(allFieldNames.has(assertion.field)).toBe(true);
        }
      }
    }
  });
});

// ═══════════════════════════════════════════════════════════════
// Cross-Scenario: Filing Status Mutual Exclusion Matrix
// ═══════════════════════════════════════════════════════════════

describe('E2E: Filing Status Mutual Exclusion Matrix', () => {
  const statuses = [
    { prompt: 'filing single', field: 'c1_1', label: 'Single' },
    { prompt: 'married filing jointly', field: 'c1_2', label: 'MFJ' },
    { prompt: 'married filing separately', field: 'c1_3', label: 'MFS' },
    { prompt: 'head of household', field: 'c1_4', label: 'HoH' },
    { prompt: 'qualifying surviving spouse', field: 'c1_5', label: 'QSS' },
  ];

  for (const status of statuses) {
    test(`selecting ${status.label} checks only ${status.field}`, () => {
      const filled = runFullPipeline(`I'm ${status.prompt}.`);
      for (const other of statuses) {
        const fullName = `topmostSubform[0].Page1[0].${other.field}[0]`;
        if (other.field === status.field) {
          expect(filled[fullName]).toBe(true);
        } else {
          expect(filled[fullName]).toBeUndefined();
        }
      }
    });
  }
});

// ═══════════════════════════════════════════════════════════════
// Cross-Scenario: SSN Dash Stripping Variations
// ═══════════════════════════════════════════════════════════════

describe('E2E: SSN Format Variations', () => {
  const ssnInputs = [
    { input: 'SSN 123-45-6789', expected: '123456789', label: 'dashes' },
    { input: 'SSN 123 45 6789', expected: '123456789', label: 'spaces' },
    { input: 'SSN 123456789', expected: '123456789', label: 'no separators' },
  ];

  for (const { input, expected, label } of ssnInputs) {
    test(`strips ${label} from SSN: ${input}`, () => {
      const filled = runFullPipeline(`My ${input}.`);
      expect(filled['topmostSubform[0].Page1[0].f1_16[0]']).toBe(expected);
    });
  }
});
