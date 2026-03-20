#!/usr/bin/env node

import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { basename, dirname, resolve } from 'node:path';
import { parseArgs } from 'node:util';

import { parsePdf, readPdf, type BuiltInDocumentType } from '../src/index.js';

type OutputMode = 'json' | 'text';
type ParseType = BuiltInDocumentType | 'auto' | 'generic';

function printUsage(): void {
  console.log(`Usage:
  npm run parse -- --file /path/to/document.pdf [--type auto] [--mode json] [--output ./out.json]

Options:
  --file        Path to a PDF file
  --type        auto | invoice | contract | report | generic
  --mode        json | text
  --output      Optional file path for output
  --redact-pii  Redact emails and phone numbers in sanitized text
  --help        Show this message
`);
}

function readGoogleApiKey(): string | undefined {
  return process.env.GEMINI_API_KEY ?? process.env.GOOGLE_API_KEY;
}

function assertParseType(value: string): asserts value is ParseType {
  if (!['auto', 'invoice', 'contract', 'report', 'generic'].includes(value)) {
    throw new Error(`Unsupported --type value: ${value}`);
  }
}

function assertOutputMode(value: string): asserts value is OutputMode {
  if (!['json', 'text'].includes(value)) {
    throw new Error(`Unsupported --mode value: ${value}`);
  }
}

async function writeOutputIfNeeded(outputPath: string | undefined, content: string): Promise<void> {
  if (!outputPath) {
    console.log(content);
    return;
  }

  const absolute = resolve(outputPath);
  await mkdir(dirname(absolute), { recursive: true });
  await writeFile(absolute, content, 'utf8');
  console.log(`Saved output to ${absolute}`);
}

const { values, positionals } = parseArgs({
  options: {
    file: { type: 'string' },
    type: { type: 'string', default: 'auto' },
    mode: { type: 'string', default: 'json' },
    output: { type: 'string' },
    'redact-pii': { type: 'boolean', default: false },
    help: { type: 'boolean', default: false }
  },
  strict: true,
  allowPositionals: true
});

const positionalFile = positionals[0];

if (values.help) {
  printUsage();
  process.exit(0);
}

const resolvedFile = values.file ?? positionalFile;

if (!resolvedFile) {
  printUsage();
  process.exit(1);
}

assertParseType(values.type);
assertOutputMode(values.mode);

const filePath = resolve(resolvedFile);
const fileName = basename(filePath);
const data = await readFile(filePath);
const googleApiKey = readGoogleApiKey();
const mistralApiKey = process.env.MISTRAL_API_KEY;
const providerKeys = {
  ...(googleApiKey === undefined ? {} : { googleApiKey }),
  ...(mistralApiKey === undefined ? {} : { mistralApiKey })
};

if (values.mode === 'text') {
  const result = await readPdf(
    { data, fileName },
    {
      providerKeys,
      sanitize: {
        offensive: true,
        redactPii: values['redact-pii']
      }
    }
  );

  await writeOutputIfNeeded(values.output, result.sanitizedText);
  process.exit(0);
}

const result = await parsePdf(
  { data, fileName },
  {
    type: values.type === 'generic' ? 'generic' : values.type,
    providerKeys,
    sanitize: {
      offensive: true,
      redactPii: values['redact-pii']
    }
  }
);

await writeOutputIfNeeded(values.output, JSON.stringify(result, null, 2));
