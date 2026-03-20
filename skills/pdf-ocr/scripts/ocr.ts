#!/usr/bin/env bun
/**
 * PDF OCR — PDF files → Gemini OCR → clean markdown
 *
 * Usage:
 *   bun run pdf-ocr/scripts/ocr.ts --file document.pdf [--output dir]
 *   bun run pdf-ocr/scripts/ocr.ts --dir /path/to/pdfs/ [--output dir]
 *   bun run pdf-ocr/scripts/ocr.ts --file document.pdf --analyze
 */

import { parseArgs } from "util";
import { readFileSync, writeFileSync, readdirSync } from "fs";
import { join, basename } from "path";
import { PDFDocument } from "pdf-lib";
import { generate, cleanOutput } from "../../shared/ai";
import { ensureOutputDir, slugify, frontmatter, fmtDate } from "../../shared/config";

// --- Config ---

const MAX_REQUEST_SIZE_MB = 20;
const PAGES_PER_CHUNK = 10;

// --- Prompts ---

const OCR_PROMPT = `Convert this PDF document to clean Markdown.

## Instructions:
- Preserve ALL text exactly as it appears
- Auto-detect and handle: tables, multi-column layouts, footnotes, images
- For multi-column text: read left column first, then right column
- Convert tables to Markdown format with | separators
- Format footnotes using [^1] notation
- Use proper heading levels (# for title, ## for sections, ### for subsections)
- Preserve paragraph structure and document flow
- For images: describe briefly as [Image: description]
- Do NOT include page numbers or recurring headers/footers
- Do NOT wrap output in code blocks
- Do NOT add commentary

Output clean, readable Markdown.`;

const ocrChunkPrompt = (chunk: number, total: number) =>
  `Convert this PDF section to clean Markdown.

This is part ${chunk} of ${total} from a larger document.
${chunk > 1 ? "Continue from where the previous section ended.\n" : ""}
## Instructions:
- Preserve ALL text exactly as it appears
- Auto-detect and handle: tables, multi-column layouts, footnotes, images
- For multi-column text: read left column first, then right column
- Convert tables to Markdown format with | separators
- Format footnotes using [^1] notation
- Use proper heading levels
- Preserve paragraph structure
- For images: describe briefly as [Image: description]
- Do NOT include page numbers or recurring headers/footers
- Do NOT wrap output in code blocks
- Do NOT add commentary

Output clean, readable Markdown.`;

// --- PDF Processing ---

async function extractPageRange(
  pdfBytes: Uint8Array,
  startPage: number,
  endPage: number
): Promise<Uint8Array> {
  const src = await PDFDocument.load(pdfBytes);
  const doc = await PDFDocument.create();
  const indices: number[] = [];
  for (let i = startPage; i <= endPage && i < src.getPageCount(); i++) {
    indices.push(i);
  }
  const pages = await doc.copyPages(src, indices);
  pages.forEach((p) => doc.addPage(p));
  return doc.save();
}

interface OCRResult {
  content: string;
  pageCount: number;
  fileSizeMB: number;
  chunks: number;
  timeMs: number;
}

async function processPDF(filePath: string): Promise<OCRResult> {
  const startTime = Date.now();
  const pdfBytes = new Uint8Array(readFileSync(filePath));
  const fileSizeMB = pdfBytes.length / (1024 * 1024);

  const pdfDoc = await PDFDocument.load(pdfBytes);
  const totalPages = pdfDoc.getPageCount();

  console.log(`  ${totalPages} pages, ${fileSizeMB.toFixed(1)} MB`);

  const needsChunking = fileSizeMB > MAX_REQUEST_SIZE_MB || totalPages > PAGES_PER_CHUNK;
  const numChunks = needsChunking ? Math.ceil(totalPages / PAGES_PER_CHUNK) : 1;

  let fullContent = "";

  if (!needsChunking) {
    console.log(`  Processing (single-shot)...`);
    const base64 = Buffer.from(pdfBytes).toString("base64");
    fullContent = cleanOutput(
      await generate({
        parts: [
          { inlineData: { mimeType: "application/pdf", data: base64 } },
          { text: OCR_PROMPT },
        ],
      })
    );
  } else {
    console.log(`  Processing ${numChunks} chunks...`);
    const chunks: string[] = [];

    for (let i = 0; i < numChunks; i++) {
      const startPage = i * PAGES_PER_CHUNK;
      const endPage = Math.min(startPage + PAGES_PER_CHUNK - 1, totalPages - 1);
      console.log(`    Chunk ${i + 1}/${numChunks} (pages ${startPage + 1}-${endPage + 1})...`);

      try {
        const chunkBytes = await extractPageRange(pdfBytes, startPage, endPage);
        const base64 = Buffer.from(chunkBytes).toString("base64");
        const chunkContent = cleanOutput(
          await generate({
            parts: [
              { inlineData: { mimeType: "application/pdf", data: base64 } },
              { text: ocrChunkPrompt(i + 1, numChunks) },
            ],
          })
        );
        chunks.push(chunkContent);
        console.log(`    ✓ Chunk ${i + 1} (${chunkContent.length} chars)`);
      } catch (e: any) {
        console.error(`    ✗ Chunk ${i + 1} failed: ${e.message}`);
        chunks.push(`\n\n[ERROR: Pages ${startPage + 1}-${endPage + 1} failed: ${e.message}]\n\n`);
      }
    }

    fullContent = chunks.join("\n\n---\n\n");
  }

  return {
    content: fullContent,
    pageCount: totalPages,
    fileSizeMB: Math.round(fileSizeMB * 100) / 100,
    chunks: numChunks,
    timeMs: Date.now() - startTime,
  };
}

// --- Analysis ---

async function analyzePDF(filePath: string) {
  const pdfBytes = new Uint8Array(readFileSync(filePath));
  const pdfDoc = await PDFDocument.load(pdfBytes);
  const pageCount = pdfDoc.getPageCount();
  const fileSizeMB = pdfBytes.length / (1024 * 1024);
  const estTokens = pageCount * 650;
  const estCost = estTokens * 0.0001 / 1000;
  const chunks = Math.ceil(pageCount / PAGES_PER_CHUNK);
  const estTime = pageCount * 2;

  console.log(`
Analysis: ${basename(filePath)}
  Pages:      ${pageCount}
  Size:       ${fileSizeMB.toFixed(1)} MB
  Est tokens: ${estTokens.toLocaleString()}
  Est cost:   $${estCost.toFixed(4)}
  Chunks:     ${chunks}
  Est time:   ~${estTime}s
`);
}

// --- Main ---

async function main() {
  const { values } = parseArgs({
    args: Bun.argv.slice(2),
    options: {
      file: { type: "string" },
      dir: { type: "string" },
      output: { type: "string" },
      analyze: { type: "boolean", default: false },
    },
    strict: true,
  });

  if (!values.file && !values.dir) {
    console.log(`Usage:
  bun run pdf-ocr/scripts/ocr.ts --file document.pdf
  bun run pdf-ocr/scripts/ocr.ts --dir /path/to/pdfs/
  bun run pdf-ocr/scripts/ocr.ts --file document.pdf --analyze

Options:
  --analyze  Show cost estimate without processing
  --output   Output directory (default: output/ocr/)`);
    process.exit(1);
  }

  let files: string[] = [];
  if (values.file) {
    files = [values.file];
  } else if (values.dir) {
    files = readdirSync(values.dir)
      .filter((f) => f.toLowerCase().endsWith(".pdf"))
      .map((f) => join(values.dir!, f));
    console.log(`Found ${files.length} PDFs in ${values.dir}`);
  }

  if (values.analyze) {
    for (const f of files) await analyzePDF(f);
    return;
  }

  const outDir = ensureOutputDir(values.output || "ocr");
  console.log(`\nProcessing ${files.length} PDF(s)...\n`);

  for (const [i, filePath] of files.entries()) {
    const name = basename(filePath, ".pdf");
    if (files.length > 1) console.log(`[${i + 1}/${files.length}] ${name}`);
    else console.log(`Processing: ${name}`);

    try {
      const result = await processPDF(filePath);

      const filename = `${slugify(name)}-ocr-${fmtDate(new Date())}.md`;
      const md = frontmatter({
        title: name.replace(/[-_]/g, " "),
        source: basename(filePath),
        pages: result.pageCount,
        chunks: result.chunks,
        size_mb: result.fileSizeMB,
        processed: fmtDate(new Date()),
        processing_time: `${(result.timeMs / 1000).toFixed(1)}s`,
        type: "pdf-ocr",
      }) + result.content;

      const outPath = join(outDir, filename);
      writeFileSync(outPath, md);
      console.log(`  ✓ Saved: ${outPath} (${(result.timeMs / 1000).toFixed(1)}s)\n`);
    } catch (e: any) {
      console.error(`  ✗ Failed: ${e.message}\n`);
    }
  }
  console.log("Done.");
}

main().catch((e) => {
  console.error("Fatal:", e.message);
  process.exit(1);
});
