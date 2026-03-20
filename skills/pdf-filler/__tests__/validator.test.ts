/**
 * TDD: Validation Engine Tests
 *
 * Tests the server-side validation logic for fill_form_fields tool calls.
 * Covers all 5 validation rules from validation-rules.md.
 */

import { describe, test, expect } from 'bun:test';
import { validateFillFormFields, type FieldMeta } from '../src/validator';

function makeFieldMap(fields: FieldMeta[]): Map<string, FieldMeta> {
  return new Map(fields.map((f) => [f.name, f]));
}

const BASIC_FIELDS: FieldMeta[] = [
  { name: 'f1_14', type: 'text', maxLength: 25 },
  { name: 'f1_15', type: 'text', maxLength: 35 },
  { name: 'f1_16', type: 'text', maxLength: 9 },
  { name: 'c1_1', type: 'checkbox' },
  { name: 'c1_2', type: 'checkbox' },
  { name: 'd1_1', type: 'dropdown', options: ['IL', 'CA', 'NY', 'TX'] },
  { name: 'ro_1', type: 'text', readOnly: true },
];

describe('Validator: Rule 1 — Unknown Field Names', () => {
  test('rejects unknown field names', () => {
    const fieldMap = makeFieldMap(BASIC_FIELDS);
    const result = validateFillFormFields({ fake_field: 'test' }, fieldMap);
    expect(result.unknownFields).toContain('fake_field');
    expect(Object.keys(result.validFields)).toHaveLength(0);
  });

  test('multiple unknown fields reported', () => {
    const fieldMap = makeFieldMap(BASIC_FIELDS);
    const result = validateFillFormFields(
      { fake1: 'a', fake2: 'b', f1_14: 'John' },
      fieldMap,
    );
    expect(result.unknownFields).toHaveLength(2);
    expect(result.validFields['f1_14']).toBe('John');
  });

  test('summary mentions unknown fields', () => {
    const fieldMap = makeFieldMap(BASIC_FIELDS);
    const result = validateFillFormFields({ bad_name: 'x' }, fieldMap);
    expect(result.summary).toContain('WARNING');
    expect(result.summary).toContain('bad_name');
    expect(result.summary).toContain('not found in the form');
  });

  test('empty form field map allows all fields through', () => {
    const fieldMap = new Map<string, FieldMeta>();
    const result = validateFillFormFields({ anything: 'goes' }, fieldMap);
    expect(result.unknownFields).toHaveLength(0);
    expect(result.validFields['anything']).toBe('goes');
  });
});

describe('Validator: Rule 2 — Read-Only Fields', () => {
  test('rejects read-only fields', () => {
    const fieldMap = makeFieldMap(BASIC_FIELDS);
    const result = validateFillFormFields({ ro_1: 'trying to edit' }, fieldMap);
    expect(result.validationErrors).toHaveLength(1);
    expect(result.validationErrors[0].field).toBe('ro_1');
    expect(result.validationErrors[0].message).toContain('read-only');
  });

  test('read-only rejection does not block other fields', () => {
    const fieldMap = makeFieldMap(BASIC_FIELDS);
    const result = validateFillFormFields(
      { ro_1: 'no', f1_14: 'John' },
      fieldMap,
    );
    expect(result.validationErrors).toHaveLength(1);
    expect(result.validFields['f1_14']).toBe('John');
  });
});

describe('Validator: Rule 3 — Checkbox Values', () => {
  test('accepts boolean true', () => {
    const fieldMap = makeFieldMap(BASIC_FIELDS);
    const result = validateFillFormFields({ c1_1: true }, fieldMap);
    expect(result.validFields['c1_1']).toBe(true);
    expect(result.validationErrors).toHaveLength(0);
  });

  test('accepts boolean false', () => {
    const fieldMap = makeFieldMap(BASIC_FIELDS);
    const result = validateFillFormFields({ c1_1: false }, fieldMap);
    expect(result.validFields['c1_1']).toBe(false);
  });

  test('accepts string "true"', () => {
    const fieldMap = makeFieldMap(BASIC_FIELDS);
    const result = validateFillFormFields({ c1_1: 'true' }, fieldMap);
    expect(result.validFields['c1_1']).toBe('true');
  });

  test('accepts string "false"', () => {
    const fieldMap = makeFieldMap(BASIC_FIELDS);
    const result = validateFillFormFields({ c1_1: 'false' }, fieldMap);
    expect(result.validFields['c1_1']).toBe('false');
  });

  test('rejects "yes" for checkbox', () => {
    const fieldMap = makeFieldMap(BASIC_FIELDS);
    const result = validateFillFormFields({ c1_1: 'yes' }, fieldMap);
    expect(result.validationErrors).toHaveLength(1);
    expect(result.validationErrors[0].message).toContain('checkbox');
    expect(result.validationErrors[0].message).toContain("got 'yes'");
  });

  test('rejects "On" for checkbox', () => {
    const fieldMap = makeFieldMap(BASIC_FIELDS);
    const result = validateFillFormFields({ c1_1: 'On' }, fieldMap);
    expect(result.validationErrors).toHaveLength(1);
  });

  test('rejects "X" for checkbox', () => {
    const fieldMap = makeFieldMap(BASIC_FIELDS);
    const result = validateFillFormFields({ c1_1: 'X' }, fieldMap);
    expect(result.validationErrors).toHaveLength(1);
  });

  test('rejects numeric 1 for checkbox', () => {
    const fieldMap = makeFieldMap(BASIC_FIELDS);
    const result = validateFillFormFields({ c1_1: '1' }, fieldMap);
    expect(result.validationErrors).toHaveLength(1);
  });
});

describe('Validator: Rule 4 — Dropdown/Listbox Options', () => {
  test('accepts valid dropdown option', () => {
    const fieldMap = makeFieldMap(BASIC_FIELDS);
    const result = validateFillFormFields({ d1_1: 'IL' }, fieldMap);
    expect(result.validFields['d1_1']).toBe('IL');
  });

  test('rejects invalid dropdown option', () => {
    const fieldMap = makeFieldMap(BASIC_FIELDS);
    const result = validateFillFormFields({ d1_1: 'ZZ' }, fieldMap);
    expect(result.validationErrors).toHaveLength(1);
    expect(result.validationErrors[0].message).toContain('not in allowed options');
    expect(result.validationErrors[0].message).toContain('ZZ');
  });

  test('dropdown with object options (exportValue)', () => {
    const fieldMap = makeFieldMap([
      {
        name: 'status',
        type: 'dropdown',
        options: [
          { exportValue: 'S', displayValue: 'Single' },
          { exportValue: 'M', displayValue: 'Married' },
        ],
      },
    ]);
    const result = validateFillFormFields({ status: 'S' }, fieldMap);
    expect(result.validFields['status']).toBe('S');
  });

  test('rejects display value when only export values allowed', () => {
    const fieldMap = makeFieldMap([
      {
        name: 'status',
        type: 'dropdown',
        options: [
          { exportValue: 'S', displayValue: 'Single' },
        ],
      },
    ]);
    const result = validateFillFormFields({ status: 'Single' }, fieldMap);
    expect(result.validationErrors).toHaveLength(1);
  });

  test('listbox validation same as dropdown', () => {
    const fieldMap = makeFieldMap([
      { name: 'multi', type: 'listbox', options: ['A', 'B', 'C'] },
    ]);
    const valid = validateFillFormFields({ multi: 'B' }, fieldMap);
    expect(valid.validFields['multi']).toBe('B');

    const invalid = validateFillFormFields({ multi: 'D' }, fieldMap);
    expect(invalid.validationErrors).toHaveLength(1);
  });
});

describe('Validator: Rule 5 — Text Fields (no server validation)', () => {
  test('accepts any string for text fields', () => {
    const fieldMap = makeFieldMap(BASIC_FIELDS);
    const result = validateFillFormFields({ f1_14: 'John' }, fieldMap);
    expect(result.validFields['f1_14']).toBe('John');
  });

  test('accepts long strings (maxLength enforced by client)', () => {
    const fieldMap = makeFieldMap(BASIC_FIELDS);
    const result = validateFillFormFields(
      { f1_14: 'A'.repeat(100) },
      fieldMap,
    );
    expect(result.validFields['f1_14']).toBe('A'.repeat(100));
  });

  test('accepts SSN with dashes (format enforced by client)', () => {
    const fieldMap = makeFieldMap(BASIC_FIELDS);
    const result = validateFillFormFields({ f1_16: '123-45-6789' }, fieldMap);
    expect(result.validFields['f1_16']).toBe('123-45-6789');
  });
});

describe('Validator: Mixed Batch Behavior', () => {
  test('valid fields applied even when some fail', () => {
    const fieldMap = makeFieldMap(BASIC_FIELDS);
    const result = validateFillFormFields(
      {
        f1_14: 'John',         // valid
        f1_15: 'Doe',          // valid
        c1_1: 'yes',           // invalid (checkbox)
        fake_field: 'x',       // unknown
        ro_1: 'edit',          // read-only
      },
      fieldMap,
    );
    expect(Object.keys(result.validFields)).toHaveLength(2);
    expect(result.validFields['f1_14']).toBe('John');
    expect(result.validFields['f1_15']).toBe('Doe');
    expect(result.unknownFields).toHaveLength(1);
    expect(result.validationErrors).toHaveLength(2);
  });

  test('summary includes all categories', () => {
    const fieldMap = makeFieldMap(BASIC_FIELDS);
    const result = validateFillFormFields(
      {
        f1_14: 'John',
        c1_1: 'yes',
        bad: 'x',
      },
      fieldMap,
    );
    expect(result.summary).toContain('Successfully filled 1');
    expect(result.summary).toContain('WARNING');
    expect(result.summary).toContain('VALIDATION ERRORS');
  });

  test('empty fields input returns empty result', () => {
    const fieldMap = makeFieldMap(BASIC_FIELDS);
    const result = validateFillFormFields({}, fieldMap);
    expect(Object.keys(result.validFields)).toHaveLength(0);
    expect(result.unknownFields).toHaveLength(0);
    expect(result.validationErrors).toHaveLength(0);
  });
});
