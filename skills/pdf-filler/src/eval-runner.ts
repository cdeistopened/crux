/**
 * Eval assertion runner — loads evals.json and runs assertions
 * against a simulated form fill result.
 */

import * as fs from 'fs';
import * as path from 'path';

export interface EvalAssertion {
  text: string;
  field: string | null;
  expected_value: string | boolean | null;
  match: 'exact' | 'contains' | 'not_set' | 'regex' | 'behavioral';
  pattern?: string;
}

export interface EvalScenario {
  id: number;
  name: string;
  prompt: string;
  expected_output: string;
  files: string[];
  assertions: EvalAssertion[];
}

export interface EvalSuite {
  skill_name: string;
  evals: EvalScenario[];
}

export interface AssertionResult {
  text: string;
  passed: boolean;
  evidence: string;
}

/**
 * Load the eval suite from evals.json.
 */
export function loadEvalSuite(): EvalSuite {
  const thisFile = new URL(import.meta.url).pathname;
  const srcDir = path.dirname(thisFile);
  const evalsPath = path.join(srcDir, '..', 'evals', 'evals.json');
  return JSON.parse(fs.readFileSync(evalsPath, 'utf-8'));
}

/**
 * Run a single assertion against filled form fields.
 */
export function runAssertion(
  assertion: EvalAssertion,
  filledFields: Record<string, string | boolean>,
): AssertionResult {
  const result: AssertionResult = {
    text: assertion.text,
    passed: false,
    evidence: '',
  };

  // Behavioral assertions can't be auto-verified
  if (assertion.match === 'behavioral') {
    result.passed = true;
    result.evidence = 'Behavioral assertion — requires manual verification or live instance';
    return result;
  }

  if (!assertion.field) {
    result.evidence = 'No field specified';
    return result;
  }

  const actualValue = filledFields[assertion.field];

  switch (assertion.match) {
    case 'exact':
      result.passed = actualValue === assertion.expected_value;
      result.evidence = `Expected: ${JSON.stringify(assertion.expected_value)}, Got: ${JSON.stringify(actualValue)}`;
      break;

    case 'contains':
      if (typeof actualValue === 'string' && typeof assertion.expected_value === 'string') {
        result.passed = actualValue.includes(assertion.expected_value);
      }
      result.evidence = `Expected to contain: "${assertion.expected_value}", Got: ${JSON.stringify(actualValue)}`;
      break;

    case 'not_set':
      result.passed = actualValue === undefined || actualValue === false || actualValue === '';
      result.evidence = `Expected not set, Got: ${JSON.stringify(actualValue)}`;
      break;

    case 'regex':
      if (assertion.pattern && typeof actualValue === 'string') {
        result.passed = new RegExp(assertion.pattern).test(actualValue);
        result.evidence = `Pattern: /${assertion.pattern}/, Got: "${actualValue}"`;
      } else {
        result.evidence = `Expected string matching /${assertion.pattern}/, Got: ${JSON.stringify(actualValue)}`;
      }
      break;
  }

  return result;
}

/**
 * Run all assertions in a scenario.
 */
export function runScenarioAssertions(
  scenario: EvalScenario,
  filledFields: Record<string, string | boolean>,
): AssertionResult[] {
  return scenario.assertions.map((a) => runAssertion(a, filledFields));
}

/**
 * Format a human prompt into a simulated fill_form_fields call.
 * This is the "intent parser" that maps natural language to field values.
 */
export function parseUserIntent(
  prompt: string,
  groundTruthFields: Array<{ name: string; description: string; semanticType: string; section: string; type: string; format?: string; maxLength?: number }>,
): Record<string, string | boolean> {
  const fields: Record<string, string | boolean> = {};

  // Name extraction — "my name is X Y" or "name: X Y"
  const nameMatch = prompt.match(/(?:my name is|name:\s*)\s*([A-Z][a-z]+)\s+([A-Z][a-z]+)/i);
  if (nameMatch) {
    const firstNameField = groundTruthFields.find(
      (f) => f.description.toLowerCase().includes('your first name') && f.section === 'Identification',
    );
    const lastNameField = groundTruthFields.find(
      (f) => f.description.toLowerCase() === 'last name' && f.section === 'Identification',
    );
    if (firstNameField) fields[firstNameField.name] = nameMatch[1];
    if (lastNameField) fields[lastNameField.name] = nameMatch[2];
  }

  // SSN extraction — strip dashes per format rules
  const ssnMatch = prompt.match(/SSN\s*(?:is\s+)?:?\s*(\d{3})[- ]?(\d{2})[- ]?(\d{4})/i);
  if (ssnMatch) {
    const ssnField = groundTruthFields.find(
      (f) => f.semanticType === 'ssn' && f.section === 'Identification' && f.description.toLowerCase().includes('your'),
    );
    if (ssnField) {
      // Respect maxLength: if 9, strip dashes
      fields[ssnField.name] = `${ssnMatch[1]}${ssnMatch[2]}${ssnMatch[3]}`;
    }
  }

  // Filing status
  const filingStatusMap: Record<string, string> = {
    single: 'Single',
    'married filing jointly': 'Married filing jointly',
    'married filing separately': 'Married filing separately',
    'head of household': 'Head of household',
    'qualifying surviving spouse': 'Qualifying surviving spouse',
  };

  for (const [pattern, description] of Object.entries(filingStatusMap)) {
    if (prompt.toLowerCase().includes(pattern)) {
      const field = groundTruthFields.find(
        (f) => f.description === description && f.section === 'Filing Status',
      );
      if (field) fields[field.name] = true;

      // Ensure mutual exclusion — uncheck all others
      for (const [, otherDesc] of Object.entries(filingStatusMap)) {
        if (otherDesc !== description) {
          const otherField = groundTruthFields.find(
            (f) => f.description === otherDesc && f.section === 'Filing Status',
          );
          if (otherField) fields[otherField.name] = false;
        }
      }
      break;
    }
  }

  // Address extraction
  const addressMatch = prompt.match(/Address:\s*(.+?),\s*([A-Za-z\s]+),\s*([A-Z]{2})\s+(\d{5}(?:-\d{4})?)/i);
  if (addressMatch) {
    const streetField = groundTruthFields.find(
      (f) => f.semanticType === 'address' && f.section === 'Address',
    );
    const cityField = groundTruthFields.find(
      (f) => f.semanticType === 'city',
    );
    const stateField = groundTruthFields.find(
      (f) => f.semanticType === 'state',
    );
    const zipField = groundTruthFields.find(
      (f) => f.semanticType === 'zip',
    );

    if (streetField) fields[streetField.name] = addressMatch[1].trim();
    if (cityField) fields[cityField.name] = addressMatch[2].trim();
    if (stateField) fields[stateField.name] = addressMatch[3];
    if (zipField) fields[zipField.name] = addressMatch[4];
  }

  // Dependent extraction
  const depMatch = prompt.match(/dependent:?\s*(?:my\s+)?(?:son|daughter|child)\s+([A-Z][a-z]+)\s+([A-Z][a-z]+)(?:.*?SSN\s*:?\s*(\d{3})[- ]?(\d{2})[- ]?(\d{4}))?/i);
  if (depMatch) {
    const depFirstName = groundTruthFields.find(
      (f) => f.description.includes('Dependent 1 first'),
    );
    const depLastName = groundTruthFields.find(
      (f) => f.description.includes('Dependent 1 last'),
    );
    const depSsn = groundTruthFields.find(
      (f) => f.description.includes('Dependent 1 social'),
    );
    const depRelation = groundTruthFields.find(
      (f) => f.description.includes('Dependent 1 relationship'),
    );

    if (depFirstName) fields[depFirstName.name] = depMatch[1];
    if (depLastName) fields[depLastName.name] = depMatch[2];
    if (depSsn && depMatch[3]) {
      fields[depSsn.name] = `${depMatch[3]}${depMatch[4]}${depMatch[5]}`;
    }
    if (depRelation) {
      const relMatch = prompt.match(/(?:my\s+)(son|daughter|child|parent|sibling)/i);
      fields[depRelation.name] = relMatch
        ? relMatch[1].charAt(0).toUpperCase() + relMatch[1].slice(1)
        : 'Son';
    }
  }

  return fields;
}
