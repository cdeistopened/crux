/**
 * Server-side validation engine for fill_form_fields tool calls.
 * Implements the exact validation rules from validation-rules.md.
 */

export interface FieldMeta {
  name: string;
  type: 'text' | 'checkbox' | 'dropdown' | 'listbox';
  readOnly?: boolean;
  options?: Array<string | { exportValue: string; displayValue: string }>;
  maxLength?: number;
  value?: string | boolean;
}

export interface ValidationResult {
  validFields: Record<string, string | boolean>;
  unknownFields: string[];
  validationErrors: Array<{ field: string; message: string }>;
  summary: string;
}

export function validateFillFormFields(
  fields: Record<string, string | boolean>,
  formFieldMap: Map<string, FieldMeta>,
): ValidationResult {
  const validFields: Record<string, string | boolean> = {};
  const unknownFields: string[] = [];
  const validationErrors: Array<{ field: string; message: string }> = [];

  for (const [fieldName, value] of Object.entries(fields)) {
    const meta = formFieldMap.get(fieldName);

    // Rule 1: Unknown field names
    if (!meta && formFieldMap.size > 0) {
      unknownFields.push(fieldName);
      continue;
    }

    if (!meta) {
      validFields[fieldName] = value;
      continue;
    }

    // Rule 2: Read-only fields
    if (meta.readOnly) {
      validationErrors.push({
        field: fieldName,
        message: `Field '${fieldName}' is read-only and cannot be changed`,
      });
      continue;
    }

    // Rule 3: Checkbox values must be boolean
    if (meta.type === 'checkbox') {
      if (value !== true && value !== false && value !== 'true' && value !== 'false') {
        validationErrors.push({
          field: fieldName,
          message: `Field '${fieldName}' is a checkbox - use true or false, got '${value}'`,
        });
        continue;
      }
    }

    // Rule 4: Dropdown/listbox options
    if ((meta.type === 'dropdown' || meta.type === 'listbox') && meta.options && meta.options.length > 0) {
      const optionValues = meta.options.map((o) =>
        typeof o === 'string' ? o : o.exportValue || o.displayValue,
      );
      if (!optionValues.includes(String(value))) {
        validationErrors.push({
          field: fieldName,
          message: `Field '${fieldName}' is a ${meta.type} - value '${value}' is not in allowed options: [${optionValues.join(', ')}]`,
        });
        continue;
      }
    }

    // All checks pass
    validFields[fieldName] = value;
  }

  // Build summary
  const parts: string[] = [];

  if (Object.keys(validFields).length > 0) {
    const names = Object.keys(validFields);
    const display = names.length > 8
      ? `${names.slice(0, 8).join(', ')}, and ${names.length - 8} more`
      : names.join(', ');
    parts.push(`Successfully filled ${names.length} field(s): ${display}.`);
  }

  if (unknownFields.length > 0) {
    parts.push(
      `WARNING: ${unknownFields.length} field name(s) not found in the form: ${unknownFields.join(', ')}. Check the field_name column in the CSV for exact names.`,
    );
  }

  if (validationErrors.length > 0) {
    parts.push(`VALIDATION ERRORS (${validationErrors.length} field(s) skipped):`);
    for (const err of validationErrors) {
      parts.push(`Field "${err.field}" ${err.message.replace(`Field '${err.field}' `, '')}.`);
    }
  }

  return {
    validFields,
    unknownFields,
    validationErrors,
    summary: parts.join('\n'),
  };
}
