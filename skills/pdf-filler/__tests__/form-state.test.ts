/**
 * TDD: Form State Simulator Tests
 *
 * Tests the form state management that mirrors PdfViewer's client-side state.
 */

import { describe, test, expect } from 'bun:test';
import {
  PAGE1_FILING_STATUS,
  PAGE1_IDENTITY,
  PAGE1_DEPENDENTS,
} from '../ground-truth/irs-1040-field-map';
import {
  buildFormState,
  applyFields,
  getFieldValue,
  shortName,
  findField,
} from '../src/form-state';

describe('Form State: Initialization', () => {
  test('builds field map from ground truth', () => {
    const state = buildFormState(PAGE1_FILING_STATUS);
    expect(state.fieldMap.size).toBe(5);
  });

  test('checkbox fields initialize to false', () => {
    const state = buildFormState(PAGE1_FILING_STATUS);
    for (const [, value] of state.values) {
      expect(value).toBe(false);
    }
  });

  test('text fields initialize to empty string', () => {
    const state = buildFormState(PAGE1_IDENTITY);
    for (const field of PAGE1_IDENTITY) {
      expect(state.values.get(field.name)).toBe('');
    }
  });

  test('preserves field metadata', () => {
    const state = buildFormState(PAGE1_IDENTITY);
    const ssnField = state.fieldMap.get('topmostSubform[0].Page1[0].f1_16[0]');
    expect(ssnField).toBeTruthy();
    expect(ssnField!.type).toBe('text');
    expect(ssnField!.maxLength).toBe(9);
  });
});

describe('Form State: Field Application', () => {
  test('applies single field value', () => {
    const state = buildFormState(PAGE1_IDENTITY);
    applyFields(state, {
      'topmostSubform[0].Page1[0].f1_14[0]': 'John',
    });
    expect(getFieldValue(state, 'topmostSubform[0].Page1[0].f1_14[0]')).toBe('John');
  });

  test('applies multiple fields at once', () => {
    const state = buildFormState(PAGE1_IDENTITY);
    applyFields(state, {
      'topmostSubform[0].Page1[0].f1_14[0]': 'John',
      'topmostSubform[0].Page1[0].f1_15[0]': 'Doe',
    });
    expect(getFieldValue(state, 'topmostSubform[0].Page1[0].f1_14[0]')).toBe('John');
    expect(getFieldValue(state, 'topmostSubform[0].Page1[0].f1_15[0]')).toBe('Doe');
  });

  test('overwrites existing values', () => {
    const state = buildFormState(PAGE1_IDENTITY);
    applyFields(state, { 'topmostSubform[0].Page1[0].f1_14[0]': 'John' });
    applyFields(state, { 'topmostSubform[0].Page1[0].f1_14[0]': 'Jane' });
    expect(getFieldValue(state, 'topmostSubform[0].Page1[0].f1_14[0]')).toBe('Jane');
  });

  test('applies boolean values for checkboxes', () => {
    const state = buildFormState(PAGE1_FILING_STATUS);
    applyFields(state, { 'topmostSubform[0].Page1[0].c1_1[0]': true });
    expect(getFieldValue(state, 'topmostSubform[0].Page1[0].c1_1[0]')).toBe(true);
  });

  test('unset fields return initial value', () => {
    const state = buildFormState(PAGE1_IDENTITY);
    expect(getFieldValue(state, 'topmostSubform[0].Page1[0].f1_14[0]')).toBe('');
  });

  test('unknown fields return undefined', () => {
    const state = buildFormState(PAGE1_IDENTITY);
    expect(getFieldValue(state, 'nonexistent')).toBeUndefined();
  });
});

describe('Form State: Utility Functions', () => {
  test('shortName extracts field identifier', () => {
    expect(shortName('topmostSubform[0].Page1[0].f1_14[0]')).toBe('f1_14');
    expect(shortName('topmostSubform[0].Page1[0].c1_1[0]')).toBe('c1_1');
    expect(shortName('topmostSubform[0].Page1[0].Table_Dependents[0].Row1[0].f1_31[0]')).toBe('f1_31');
  });

  test('shortName handles non-matching patterns', () => {
    expect(shortName('simple_name')).toBe('simple_name');
  });

  test('findField locates by partial name', () => {
    const state = buildFormState(PAGE1_IDENTITY);
    const found = findField(state, 'f1_14');
    expect(found).toBe('topmostSubform[0].Page1[0].f1_14[0]');
  });

  test('findField returns undefined for missing fields', () => {
    const state = buildFormState(PAGE1_IDENTITY);
    expect(findField(state, 'f99_99')).toBeUndefined();
  });

  test('findField works with dependent table fields', () => {
    const state = buildFormState(PAGE1_DEPENDENTS);
    const found = findField(state, 'f1_31');
    expect(found).toContain('Table_Dependents');
    expect(found).toContain('Row1');
  });
});

describe('Form State: Incremental Fill (Simulates Multiple Tool Calls)', () => {
  test('sequential fills accumulate', () => {
    const state = buildFormState([...PAGE1_IDENTITY, ...PAGE1_FILING_STATUS]);

    // First fill: identity
    applyFields(state, {
      'topmostSubform[0].Page1[0].f1_14[0]': 'John',
      'topmostSubform[0].Page1[0].f1_15[0]': 'Doe',
    });

    // Second fill: filing status
    applyFields(state, {
      'topmostSubform[0].Page1[0].c1_1[0]': true,
    });

    // All three are set
    expect(getFieldValue(state, 'topmostSubform[0].Page1[0].f1_14[0]')).toBe('John');
    expect(getFieldValue(state, 'topmostSubform[0].Page1[0].f1_15[0]')).toBe('Doe');
    expect(getFieldValue(state, 'topmostSubform[0].Page1[0].c1_1[0]')).toBe(true);
  });

  test('error recovery: second attempt only retries failed fields', () => {
    const state = buildFormState([...PAGE1_IDENTITY, ...PAGE1_FILING_STATUS]);

    // First batch: text succeeds, checkbox fails validation
    applyFields(state, {
      'topmostSubform[0].Page1[0].f1_14[0]': 'John',
    });
    // (checkbox validation failed, not applied)

    // Second batch: only checkbox
    applyFields(state, {
      'topmostSubform[0].Page1[0].c1_1[0]': true,
    });

    // John wasn't overwritten
    expect(getFieldValue(state, 'topmostSubform[0].Page1[0].f1_14[0]')).toBe('John');
    expect(getFieldValue(state, 'topmostSubform[0].Page1[0].c1_1[0]')).toBe(true);
  });
});
