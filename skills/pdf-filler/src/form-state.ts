/**
 * Form state simulator — represents a live PDF form's field state.
 * Mirrors the client-side form field management in PdfViewer.
 */

import type { F1040Field } from '../ground-truth/irs-1040-field-map';
import type { FieldMeta } from './validator';

export interface FormState {
  fieldMap: Map<string, FieldMeta>;
  values: Map<string, string | boolean>;
}

/**
 * Build a FormState from ground truth fields.
 */
export function buildFormState(groundTruth: F1040Field[]): FormState {
  const fieldMap = new Map<string, FieldMeta>();
  const values = new Map<string, string | boolean>();

  for (const gt of groundTruth) {
    const meta: FieldMeta = {
      name: gt.name,
      type: gt.type === 'dropdown' ? 'dropdown' : gt.type,
      readOnly: false,
      maxLength: gt.maxLength,
    };
    fieldMap.set(gt.name, meta);
    // Initialize with empty value
    values.set(gt.name, gt.type === 'checkbox' ? false : '');
  }

  return { fieldMap, values };
}

/**
 * Apply validated fields to the form state (simulates SSE -> client).
 */
export function applyFields(
  state: FormState,
  validFields: Record<string, string | boolean>,
): void {
  for (const [name, value] of Object.entries(validFields)) {
    state.values.set(name, value);
  }
}

/**
 * Get a field's current value.
 */
export function getFieldValue(
  state: FormState,
  fieldName: string,
): string | boolean | undefined {
  return state.values.get(fieldName);
}

/**
 * Extract a short field name from a full AcroForm path.
 * "topmostSubform[0].Page1[0].f1_14[0]" -> "f1_14"
 */
export function shortName(fullName: string): string {
  const match = fullName.match(/\.(f\d+_\d+|c\d+_\d+)\[/);
  return match ? match[1] : fullName;
}

/**
 * Find a field by short name pattern.
 */
export function findField(
  state: FormState,
  pattern: string,
): string | undefined {
  for (const name of state.fieldMap.keys()) {
    if (name.includes(pattern)) return name;
  }
  return undefined;
}
