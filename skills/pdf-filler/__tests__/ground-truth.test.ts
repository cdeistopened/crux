/**
 * TDD: Ground Truth Integrity Tests
 *
 * Validates that the IRS 1040 ground truth field map is complete,
 * consistent, and follows all naming/typing conventions.
 */

import { describe, test, expect } from 'bun:test';
import {
  PAGE1_FILING_STATUS,
  PAGE1_HEADER,
  PAGE1_IDENTITY,
  PAGE1_CHECKBOXES,
  PAGE1_DEPENDENTS,
  type F1040Field,
} from '../ground-truth/irs-1040-field-map';

const ALL_FIELDS: F1040Field[] = [
  ...PAGE1_FILING_STATUS,
  ...PAGE1_HEADER,
  ...PAGE1_IDENTITY,
  ...PAGE1_CHECKBOXES,
  ...PAGE1_DEPENDENTS,
];

describe('Ground Truth: Field Map Integrity', () => {
  test('total field count matches expected', () => {
    expect(ALL_FIELDS.length).toBe(36);
  });

  test('no duplicate field names', () => {
    const names = ALL_FIELDS.map((f) => f.name);
    const unique = new Set(names);
    expect(unique.size).toBe(names.length);
  });

  test('all fields have required properties', () => {
    for (const f of ALL_FIELDS) {
      expect(f.name).toBeTruthy();
      expect(f.type).toBeTruthy();
      expect(typeof f.page).toBe('number');
      expect(f.description).toBeTruthy();
      expect(f.section).toBeTruthy();
      expect(f.semanticType).toBeTruthy();
      expect(f.testValue).toBeDefined();
    }
  });

  test('all fields are on page 1', () => {
    for (const f of ALL_FIELDS) {
      expect(f.page).toBe(1);
    }
  });

  test('field types are valid', () => {
    const validTypes = ['text', 'checkbox', 'dropdown'];
    for (const f of ALL_FIELDS) {
      expect(validTypes).toContain(f.type);
    }
  });
});

describe('Ground Truth: Filing Status Fields', () => {
  test('has exactly 5 filing status checkboxes', () => {
    expect(PAGE1_FILING_STATUS.length).toBe(5);
  });

  test('all filing status fields are checkboxes', () => {
    for (const f of PAGE1_FILING_STATUS) {
      expect(f.type).toBe('checkbox');
      expect(f.section).toBe('Filing Status');
    }
  });

  test('filing status fields have checkedValue', () => {
    for (const f of PAGE1_FILING_STATUS) {
      expect(f.checkedValue).toBeTruthy();
    }
  });

  test('filing status testValues are valid booleans', () => {
    for (const f of PAGE1_FILING_STATUS) {
      expect(['true', 'false']).toContain(f.testValue);
    }
  });

  test('exactly one filing status is checked in test data', () => {
    const checked = PAGE1_FILING_STATUS.filter((f) => f.testValue === 'true');
    expect(checked.length).toBe(1);
    expect(checked[0].description).toBe('Single');
  });

  test('filing status fields follow c1_N naming', () => {
    for (const f of PAGE1_FILING_STATUS) {
      expect(f.name).toMatch(/c1_\d+/);
    }
  });
});

describe('Ground Truth: Identity Fields', () => {
  test('has first name, last name, and SSN', () => {
    const descriptions = PAGE1_IDENTITY.map((f) => f.description.toLowerCase());
    expect(descriptions.some((d) => d.includes('first name'))).toBe(true);
    expect(descriptions.some((d) => d.includes('last name') && !d.includes('spouse'))).toBe(true);
    expect(descriptions.some((d) => d.includes('social security'))).toBe(true);
  });

  test('SSN fields have maxLength=9', () => {
    const ssnFields = PAGE1_IDENTITY.filter((f) => f.semanticType === 'ssn');
    expect(ssnFields.length).toBeGreaterThanOrEqual(1);
    for (const f of ssnFields) {
      expect(f.maxLength).toBe(9);
    }
  });

  test('SSN format is "9 digits no dashes"', () => {
    const ssnFields = PAGE1_IDENTITY.filter((f) => f.semanticType === 'ssn');
    for (const f of ssnFields) {
      expect(f.format).toBe('9 digits no dashes');
    }
  });

  test('SSN test values are 9 digits or empty', () => {
    const ssnFields = PAGE1_IDENTITY.filter((f) => f.semanticType === 'ssn');
    for (const f of ssnFields) {
      if (f.testValue) {
        expect(f.testValue).toMatch(/^\d{9}$/);
      }
    }
  });

  test('address fields have correct semantic types', () => {
    const addressFields = PAGE1_IDENTITY.filter((f) => f.section === 'Address');
    const semanticTypes = addressFields.map((f) => f.semanticType);
    expect(semanticTypes).toContain('address');
    expect(semanticTypes).toContain('city');
    expect(semanticTypes).toContain('state');
    expect(semanticTypes).toContain('zip');
  });

  test('state field has maxLength=2', () => {
    const stateField = PAGE1_IDENTITY.find((f) => f.semanticType === 'state');
    expect(stateField).toBeTruthy();
    expect(stateField!.maxLength).toBe(2);
  });

  test('identity text fields follow f1_N naming', () => {
    const textFields = PAGE1_IDENTITY.filter((f) => f.type === 'text');
    for (const f of textFields) {
      expect(f.name).toMatch(/f1_\d+/);
    }
  });
});

describe('Ground Truth: Checkboxes', () => {
  test('all checkbox fields have boolean semanticType', () => {
    const allCheckboxes = [...PAGE1_FILING_STATUS, ...PAGE1_CHECKBOXES].filter(
      (f) => f.type === 'checkbox',
    );
    for (const f of allCheckboxes) {
      expect(f.semanticType).toBe('boolean');
    }
  });

  test('all checkbox testValues are "true" or "false"', () => {
    const allCheckboxes = ALL_FIELDS.filter((f) => f.type === 'checkbox');
    for (const f of allCheckboxes) {
      expect(['true', 'false']).toContain(f.testValue);
    }
  });

  test('standard deduction and age/blindness checkboxes exist', () => {
    const sections = PAGE1_CHECKBOXES.map((f) => f.section);
    expect(sections).toContain('Standard Deduction');
    expect(sections).toContain('Age/Blindness');
  });
});

describe('Ground Truth: Dependents', () => {
  test('has at least 2 dependent rows', () => {
    const row1 = PAGE1_DEPENDENTS.filter((f) => f.name.includes('Row1'));
    const row2 = PAGE1_DEPENDENTS.filter((f) => f.name.includes('Row2'));
    expect(row1.length).toBeGreaterThan(0);
    expect(row2.length).toBeGreaterThan(0);
  });

  test('each dependent row has first name, last name, SSN, relationship', () => {
    const row1Descriptions = PAGE1_DEPENDENTS
      .filter((f) => f.name.includes('Row1'))
      .map((f) => f.description.toLowerCase());
    expect(row1Descriptions.some((d) => d.includes('first name'))).toBe(true);
    expect(row1Descriptions.some((d) => d.includes('last name'))).toBe(true);
    expect(row1Descriptions.some((d) => d.includes('social security'))).toBe(true);
    expect(row1Descriptions.some((d) => d.includes('relationship'))).toBe(true);
  });

  test('dependent SSN fields have maxLength=9', () => {
    const depSsn = PAGE1_DEPENDENTS.filter((f) => f.semanticType === 'ssn');
    for (const f of depSsn) {
      expect(f.maxLength).toBe(9);
    }
  });

  test('dependent fields are in Dependents section', () => {
    for (const f of PAGE1_DEPENDENTS) {
      expect(f.section).toBe('Dependents');
    }
  });
});

describe('Ground Truth: Section Coverage', () => {
  test('all expected sections are represented', () => {
    const sections = new Set(ALL_FIELDS.map((f) => f.section));
    expect(sections.has('Filing Status')).toBe(true);
    expect(sections.has('Identification')).toBe(true);
    expect(sections.has('Address')).toBe(true);
    expect(sections.has('Standard Deduction')).toBe(true);
    expect(sections.has('Age/Blindness')).toBe(true);
    expect(sections.has('Dependents')).toBe(true);
  });

  test('semantic types are from the allowed set', () => {
    const allowed = [
      'currency', 'ssn', 'ein', 'date', 'name', 'address', 'city',
      'state', 'zip', 'phone', 'email', 'percent', 'integer', 'decimal',
      'boolean', 'enum', 'text',
    ];
    for (const f of ALL_FIELDS) {
      expect(allowed).toContain(f.semanticType);
    }
  });
});
