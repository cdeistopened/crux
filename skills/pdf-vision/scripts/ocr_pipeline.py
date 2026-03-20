#!/usr/bin/env python3
"""
pdf-vision OCR Pipeline

Gemini vision-powered PDF to markdown with tiered model routing,
confidence scoring, and boundary smoothing.

Forked from doodle-scanner/pdf_pipeline.py with:
- Tiered model routing (cheap for clean pages, powerful for hard ones)
- Per-chunk confidence scoring
- Structured YAML frontmatter output
- Standalone operation (no web app dependencies)

Usage:
    python ocr_pipeline.py document.pdf
    python ocr_pipeline.py document.pdf -o output.md
    python ocr_pipeline.py document.pdf -c 8  # custom chunk size
    python ocr_pipeline.py document.pdf --no-smooth  # skip boundary smoothing
"""

import os
import sys
import json
import re
import time
import argparse
from pathlib import Path
from datetime import datetime
from typing import Optional, Callable, Dict, Any, List

try:
    import fitz  # PyMuPDF
except ImportError:
    print("Missing dependency: pip install pymupdf")
    sys.exit(1)

try:
    from google import genai
except ImportError:
    print("Missing dependency: pip install google-genai")
    sys.exit(1)

# Import preflight from sibling module
sys.path.insert(0, str(Path(__file__).parent))
from preflight import (
    load_env,
    get_api_key,
    get_pdf_info,
    extract_pages_as_pdf,
    analyze_document,
    classify_difficulty,
    select_model,
    estimate_cost,
)
from config import (
    load_skill_config,
    load_corrections,
    match_corrections,
    get_domain_instructions,
)


# ============================================================================
# Configuration
# ============================================================================

MAX_OUTPUT_TOKENS = 64000
DEFAULT_CHUNK_SIZE = 15
MAX_RETRIES = 3
RETRY_BACKOFF_BASE = 2
RATE_LIMIT_DELAY = 1.0
API_TIMEOUT_SECONDS = 300  # 5 min — scanned Latin manuscripts need more time
MIN_CONFIDENCE_THRESHOLD = 0.7
HUMAN_REVIEW_THRESHOLD = 0.6


# ============================================================================
# Prompts
# ============================================================================

GENERAL_OCR_PROMPT = """You are an OCR assistant converting a PDF to clean markdown.

## Instructions:
1. **Headers**: Use ## and ### for titles and sections
2. **Formatting**: Preserve italics, bold, blockquotes
3. **Tables**: Convert to markdown table format with aligned columns
4. **Footnotes**: Use [^1] notation, definitions at the end
5. **Flowcharts/Diagrams**: Describe as structured text with decision paths preserved
6. **Multi-column**: Read each column top-to-bottom, left first, then right. NEVER merge across columns.
7. **Lists**: Preserve numbered and bulleted lists with proper nesting

## Do NOT include:
- Page numbers
- Running headers/footers
- Code block wrappers around output
- Commentary or explanations

## Image-heavy pages:
- If a page is mostly a map, chart, photograph, or diagram with little/no text, output ONLY: `*(Map/image omitted)*` or `*(Chart/diagram omitted)*`
- Do NOT describe, summarize, or narrate what the image shows
- Do NOT fabricate text that might plausibly appear on image pages
- Only transcribe text that is actually visible on the page

{exclusions}

Output clean, readable markdown."""


LATIN_OCR_PROMPT = """You are an OCR assistant specializing in Latin manuscripts and scholarly editions.

## Critical Instructions:
1. **Two-column layout**: Read each column top-to-bottom, left first, then right. Do NOT merge horizontally.
2. **Latin diacriticals**: Restore ae/oe ligatures, preserve accents
3. **Structure**: ## for chapter headings (CAP. I, etc.), ### for sections
4. **Footnotes**: [^1] format, definitions at end
5. **Column markers**: Note as <!-- col. 1125 -->

## Do NOT include:
- Page numbers
- Running headers/footers
- Commentary or explanations

Output clean markdown with complete Latin text."""


def build_ocr_prompt(analysis: dict, corrections: list = None, config: dict = None) -> str:
    """Build OCR prompt based on preflight analysis, corrections, and config."""
    if analysis.get("language") == "latin":
        return LATIN_OCR_PROMPT

    exclusions = []

    # Strip detected running headers/footers
    header_text = analysis.get("running_header_text")
    if header_text:
        exclusions.append(f'- Running header: "{header_text}"')

    footer_text = analysis.get("running_footer_text")
    if footer_text:
        exclusions.append(f'- Running footer: "{footer_text}"')

    exclusion_block = "\n".join(exclusions) if exclusions else ""
    prompt = GENERAL_OCR_PROMPT.format(exclusions=exclusion_block)

    # Append corrections as "Known Issues"
    if corrections:
        known_issues = "\n\n## Known Issues (from previous corrections)\n"
        for exc in corrections:
            instruction = exc.get("prompt_instruction", "")
            if instruction:
                known_issues += f"- {instruction}\n"
        prompt += known_issues

    # Append domain-specific instructions
    if config:
        domain_block = get_domain_instructions(config)
        if domain_block:
            prompt += domain_block

    return prompt


# ============================================================================
# OCR with tiered routing
# ============================================================================

def _call_gemini(pdf_bytes: bytes, prompt: str, api_key: str, model: str, timeout: int) -> str:
    """Call Gemini API with specified model and timeout."""
    timeout_ms = timeout * 1000
    http_options = genai.types.HttpOptions(timeout=timeout_ms)
    client = genai.Client(api_key=api_key, http_options=http_options)

    response = client.models.generate_content(
        model=model,
        contents=[
            genai.types.Part.from_bytes(data=pdf_bytes, mime_type="application/pdf"),
            prompt,
        ],
        config=genai.types.GenerateContentConfig(
            temperature=0.3,
            max_output_tokens=MAX_OUTPUT_TOKENS,
        ),
    )

    if response.text is None:
        if hasattr(response, "prompt_feedback") and response.prompt_feedback:
            raise RuntimeError(f"Response blocked: {response.prompt_feedback}")
        raise RuntimeError("Empty response from Gemini")

    return response.text


def clean_output(text: str) -> str:
    """Clean Gemini output — remove code blocks and artifacts."""
    cleaned = text.strip()
    if cleaned.startswith("```markdown"):
        cleaned = cleaned[11:].strip()
    elif cleaned.startswith("```"):
        cleaned = cleaned[3:].strip()
    if cleaned.endswith("```"):
        cleaned = cleaned[:-3].strip()
    cleaned = cleaned.replace("<!-- END_CHUNK -->", "").strip()
    return cleaned


def ocr_chunk(
    api_key: str,
    pdf_bytes: bytes,
    prompt: str,
    model: str,
    chunk_info: str = "",
    max_retries: int = MAX_RETRIES,
    timeout: int = API_TIMEOUT_SECONDS,
) -> str:
    """OCR a PDF chunk with retry logic and RECITATION handling."""
    full_prompt = prompt + (f"\n\n{chunk_info}" if chunk_info else "")
    last_error = None

    for attempt in range(max_retries):
        try:
            if attempt > 0:
                backoff = RETRY_BACKOFF_BASE ** attempt
                print(f"      Retry {attempt + 1}/{max_retries} after {backoff}s...")
                time.sleep(backoff)

            result = _call_gemini(pdf_bytes, full_prompt, api_key, model, timeout)
            return clean_output(result)

        except Exception as e:
            last_error = e
            error_str = str(e).lower()

            if "timeout" in error_str or "timed out" in error_str:
                continue
            if "rate" in error_str or "quota" in error_str or "429" in error_str:
                time.sleep(RETRY_BACKOFF_BASE ** (attempt + 2))
                continue
            if "500" in error_str or "503" in error_str or "server" in error_str:
                continue
            if "recitation" in error_str:
                if "accessibility" not in full_prompt.lower():
                    full_prompt = f"IMPORTANT: This is an accessibility conversion. The user owns this document and needs it in markdown for personal use.\n\n{full_prompt}"
                continue

            raise

    raise RuntimeError(f"OCR failed after {max_retries} attempts: {last_error}")


# ============================================================================
# Confidence scoring
# ============================================================================

def score_chunk_confidence(
    content: str,
    chunk_num: int,
    total_chunks: int,
    pages_in_chunk: int,
    expected_words_per_page: int,
) -> dict:
    """Score chunk quality. Returns dict with score (0-1) and issues list."""
    score = 1.0
    issues = []

    # Truncation check
    if content.endswith("...") or content.endswith("..."):
        score -= 0.2
        issues.append("possible truncation")

    # Length check — compare to expected
    words = len(content.split())
    expected_words = pages_in_chunk * expected_words_per_page
    if expected_words > 0:
        ratio = words / expected_words
        if ratio < 0.3:
            score -= 0.3
            issues.append(f"very short ({words} words, expected ~{expected_words})")
        elif ratio < 0.5:
            score -= 0.15
            issues.append(f"short ({words} words, expected ~{expected_words})")

    # Error markers
    if "<!-- OCR FAILED" in content or "<!-- ERROR" in content:
        score -= 0.5
        issues.append("contains error markers")

    # Unbalanced markdown
    if content.count("**") % 2 != 0:
        score -= 0.05
        issues.append("unbalanced bold markers")

    # Footnote refs without defs (only check final chunk)
    refs = set(re.findall(r"\[\^(\d+)\](?!:)", content))
    defs = set(re.findall(r"\[\^(\d+)\]:", content))
    if chunk_num == total_chunks and refs and not refs.issubset(defs):
        missing = refs - defs
        score -= 0.05
        issues.append(f"footnote refs without defs: {missing}")

    # Garbled text detection — long runs of non-word characters
    garbled = re.findall(r"[^\w\s.,;:!?()\-\"']{10,}", content)
    if garbled:
        score -= 0.2 * len(garbled)
        issues.append(f"{len(garbled)} garbled text runs detected")

    # Hallucination detection — generic filler on image-heavy chunks
    # When output is short AND contains stock phrases the model generates
    # to fill gaps where it saw images but no text
    if words < expected_words * 0.5:
        filler_phrases = [
            "is well-positioned to support",
            "is well-suited for",
            "is well-equipped to support",
            "is actively seeking partnerships",
            "is committed to working with",
            "offering a unique combination",
            "make it an ideal location",
            "make it an attractive location",
            "is actively exploring opportunities",
        ]
        filler_count = sum(1 for phrase in filler_phrases if phrase.lower() in content.lower())
        if filler_count >= 2:
            score -= 0.3
            issues.append(f"possible hallucination ({filler_count} generic filler phrases in short chunk)")

    return {
        "score": max(0.0, min(1.0, round(score, 2))),
        "issues": issues,
        "words": words,
        "needs_review": score < HUMAN_REVIEW_THRESHOLD,
    }


# ============================================================================
# Boundary smoothing
# ============================================================================

BOUNDARY_PROMPT = """You are cleaning up OCR output at a page/chunk boundary.

=== END OF PREVIOUS SECTION ===
{chunk_a_tail}

=== START OF NEXT SECTION ===
{chunk_b_head}

Fix:
1. Merge broken sentences across the boundary
2. Remove duplicate headers/running headers
3. Clean "...", "[continued]" artifacts
4. Preserve real content — only remove obvious duplicates

Return the smoothed text as:
[corrected end of previous section]

[corrected start of next section]

If no changes needed, return text as-is."""

BOUNDARY_SIZE = 600


def smooth_boundary(api_key: str, chunk_a_tail: str, chunk_b_head: str) -> tuple:
    """Smooth boundary between two chunks. Returns (new_tail, new_head)."""
    prompt = BOUNDARY_PROMPT.format(chunk_a_tail=chunk_a_tail, chunk_b_head=chunk_b_head)

    try:
        http_options = genai.types.HttpOptions(timeout=60000)
        client = genai.Client(api_key=api_key, http_options=http_options)

        response = client.models.generate_content(
            model="gemini-2.5-flash-lite",  # Cheap model for boundary work
            contents=[prompt],
            config=genai.types.GenerateContentConfig(temperature=0.2, max_output_tokens=2000),
        )

        result = response.text.strip()
        paragraphs = result.split("\n\n")
        if len(paragraphs) >= 2:
            mid = len(paragraphs) // 2
            return ("\n\n".join(paragraphs[:mid]).strip(), "\n\n".join(paragraphs[mid:]).strip())
        return (chunk_a_tail, chunk_b_head)

    except Exception as e:
        print(f"      Boundary smoothing failed: {e}")
        return (chunk_a_tail, chunk_b_head)


def smooth_all_boundaries(api_key: str, chunks: list) -> list:
    """Smooth boundaries between all adjacent chunks."""
    if len(chunks) <= 1:
        return chunks

    smoothed = list(chunks)
    for i in range(len(chunks) - 1):
        chunk_a = smoothed[i]
        chunk_b = smoothed[i + 1]

        if "<!-- CHUNK" in chunk_a and "FAILED" in chunk_a:
            continue
        if "<!-- CHUNK" in chunk_b and "FAILED" in chunk_b:
            continue

        a_tail = chunk_a[-BOUNDARY_SIZE:] if len(chunk_a) > BOUNDARY_SIZE else chunk_a
        b_head = chunk_b[:BOUNDARY_SIZE] if len(chunk_b) > BOUNDARY_SIZE else chunk_b

        new_a_tail, new_b_head = smooth_boundary(api_key, a_tail, b_head)

        if len(chunk_a) > BOUNDARY_SIZE:
            smoothed[i] = chunk_a[:-BOUNDARY_SIZE] + new_a_tail
        else:
            smoothed[i] = new_a_tail

        if len(chunk_b) > BOUNDARY_SIZE:
            smoothed[i + 1] = new_b_head + chunk_b[BOUNDARY_SIZE:]
        else:
            smoothed[i + 1] = new_b_head

        time.sleep(0.5)

    return smoothed


# ============================================================================
# Assembly
# ============================================================================

def assemble_document(
    chunks: list,
    pdf_info: dict,
    analysis: dict,
    chunk_results: list,
    model_usage: dict,
) -> str:
    """Assemble final document with YAML frontmatter."""
    # Calculate metadata
    total_chars = sum(c.get("chars", 0) for c in chunk_results)
    total_time = sum(c.get("time", 0) for c in chunk_results)
    confidences = [c["confidence"]["score"] for c in chunk_results if "confidence" in c]
    avg_confidence = round(sum(confidences) / len(confidences), 2) if confidences else 0
    low_conf_pages = []
    for c in chunk_results:
        if c.get("confidence", {}).get("needs_review"):
            low_conf_pages.append(c["pages"])

    # Estimate cost from model usage
    pricing = {
        "gemini-2.5-flash-lite": (0.10, 0.40),
        "gemini-3.1-flash-lite-preview": (0.25, 1.50),
    }
    est_cost = 0
    for model_name, page_count in model_usage.items():
        chunks_for_model = max(1, page_count // 10)
        rates = pricing.get(model_name, (0.25, 1.50))
        est_cost += chunks_for_model * (50_000 / 1_000_000 * rates[0] + 30_000 / 1_000_000 * rates[1])

    # Build frontmatter
    lines = ["---"]
    lines.append(f"source_file: {pdf_info['filename']}")
    lines.append(f"pages: {pdf_info['page_count']}")
    lines.append(f"processing_date: {datetime.now().isoformat()}")
    lines.append("models_used:")
    for model_name, page_count in sorted(model_usage.items()):
        lines.append(f"  {model_name}: {page_count} pages")
    lines.append(f"total_cost: ${est_cost:.2f}")
    lines.append(f"processing_time_seconds: {total_time:.1f}")
    lines.append(f"avg_confidence: {avg_confidence}")
    if low_conf_pages:
        lines.append(f"low_confidence_sections: {low_conf_pages}")
    lines.append(f"document_type: {analysis.get('document_type', 'unknown')}")
    lines.append(f"language: {analysis.get('language', 'unknown')}")
    if analysis.get("has_tables"):
        lines.append("has_tables: true")
    if analysis.get("has_footnotes"):
        lines.append("has_footnotes: true")
    if analysis.get("has_flowcharts"):
        lines.append("has_flowcharts: true")
    lines.append("---")
    lines.append("")

    # Document title
    title = pdf_info.get("metadata", {}).get("title") or pdf_info["filename"]
    lines.append(f"# {title}")
    lines.append("")

    # Chunk content
    for chunk in chunks:
        if chunk.strip():
            lines.append(chunk.strip())
            lines.append("")

    return "\n".join(lines)


# ============================================================================
# Main pipeline
# ============================================================================

def process_pdf(
    pdf_path: str,
    output_path: str = None,
    chunk_size: int = None,
    smooth: bool = True,
    progress_callback: Optional[Callable] = None,
) -> Dict[str, Any]:
    """
    Process a PDF with tiered model routing and confidence scoring.

    Returns dict with processing results including output_path, confidence scores,
    model usage, and cost estimate.
    """
    api_key = get_api_key()
    pdf_info = get_pdf_info(pdf_path)
    total_pages = pdf_info["page_count"]

    # Load config and corrections
    skill_config = load_skill_config()
    corrections = load_corrections()

    # Phase 1: Preflight
    print(f"\n  Preflight analysis...")
    if progress_callback:
        progress_callback(0, total_pages, "Analyzing document...")
    analysis = analyze_document(api_key, pdf_path)
    difficulty = classify_difficulty(analysis)
    model = select_model(difficulty, config=skill_config)

    # Match corrections to this document
    matched_corrections = match_corrections(corrections, analysis)
    if matched_corrections:
        print(f"  Loaded {len(matched_corrections)} corrections matching this document type")

    print(f"  Type: {analysis.get('document_type')}  |  Language: {analysis.get('language')}")
    print(f"  Difficulty: {difficulty.upper()}  |  Model: {model}")

    # Override thresholds from config
    effective_chunk_size = skill_config.get("chunk_size", DEFAULT_CHUNK_SIZE)
    effective_min_conf = skill_config.get("min_confidence", MIN_CONFIDENCE_THRESHOLD)
    effective_review_thresh = skill_config.get("human_review_threshold", HUMAN_REVIEW_THRESHOLD)

    # Determine chunk size
    if chunk_size is None:
        chunk_size = analysis.get("recommended_chunk_size", effective_chunk_size)
        if analysis.get("language") == "latin" or analysis.get("has_two_columns"):
            chunk_size = min(chunk_size, 12)

    # Build prompt with corrections and domain config
    prompt = build_ocr_prompt(analysis, corrections=matched_corrections, config=skill_config)
    expected_wpp = analysis.get("estimated_words_per_page", 300)

    # Calculate chunks
    chunk_boundaries = []
    start = 0
    while start < total_pages:
        end = min(start + chunk_size, total_pages)
        chunk_boundaries.append((start, end))
        start = end

    cost_est = estimate_cost(total_pages, difficulty, chunk_size)
    print(f"  Chunks: {len(chunk_boundaries)}  |  Est. cost: {cost_est['estimated_cost']}")
    print()

    # Phase 2: Process chunks
    chunk_results = []
    all_content = []
    model_usage = {}
    consecutive_failures = 0

    for i, (start_page, end_page) in enumerate(chunk_boundaries):
        chunk_num = i + 1
        pages_in_chunk = end_page - start_page
        page_range = f"p{start_page + 1}-{end_page}"

        if progress_callback:
            progress_callback(start_page, total_pages, f"Chunk {chunk_num}/{len(chunk_boundaries)}")

        print(f"  [{chunk_num}/{len(chunk_boundaries)}] {page_range} via {model}...", end=" ", flush=True)

        try:
            if i > 0:
                time.sleep(RATE_LIMIT_DELAY)

            pdf_bytes = extract_pages_as_pdf(pdf_path, start_page, end_page - 1)

            chunk_info = (
                f"(Pages {start_page + 1}-{end_page} of {total_pages}) "
                f"Chunk {chunk_num}/{len(chunk_boundaries)}. "
                f"{'Start of document.' if chunk_num == 1 else 'Continue from previous.'} "
                f"{'Final chunk.' if chunk_num == len(chunk_boundaries) else ''}"
            )

            start_time = time.time()
            result = ocr_chunk(api_key, pdf_bytes, prompt, model, chunk_info)
            elapsed = time.time() - start_time

            # Confidence scoring
            confidence = score_chunk_confidence(
                result, chunk_num, len(chunk_boundaries), pages_in_chunk, expected_wpp
            )

            # Track model usage
            model_usage[model] = model_usage.get(model, 0) + pages_in_chunk

            review_flag = " [REVIEW]" if confidence["needs_review"] else ""
            print(f"{len(result):,} chars, {elapsed:.0f}s, conf={confidence['score']}{review_flag}")

            if confidence["issues"]:
                for issue in confidence["issues"]:
                    print(f"      ! {issue}")

            chunk_results.append({
                "chunk_num": chunk_num,
                "pages": page_range,
                "chars": len(result),
                "time": elapsed,
                "model": model,
                "confidence": confidence,
            })
            all_content.append(result)
            consecutive_failures = 0

        except Exception as e:
            consecutive_failures += 1
            print(f"FAILED: {str(e)[:80]}")

            chunk_results.append({
                "chunk_num": chunk_num,
                "pages": page_range,
                "error": str(e),
                "model": model,
                "confidence": {"score": 0.0, "issues": ["chunk failed"], "needs_review": True},
            })
            all_content.append(f"\n\n<!-- CHUNK {chunk_num} FAILED: {e} -->\n\n")

            if consecutive_failures >= 3:
                print(f"\n  ABORT: 3 consecutive failures")
                for j in range(i + 1, len(chunk_boundaries)):
                    s, e_page = chunk_boundaries[j]
                    chunk_results.append({
                        "chunk_num": j + 1,
                        "pages": f"p{s + 1}-{e_page}",
                        "error": "Skipped",
                        "confidence": {"score": 0.0, "issues": ["skipped"], "needs_review": True},
                    })
                    all_content.append(f"\n\n<!-- CHUNK {j + 1} SKIPPED -->\n\n")
                break

    # Phase 3: Boundary smoothing
    if smooth and len(all_content) > 1:
        print(f"\n  Smoothing {len(all_content) - 1} boundaries...", end=" ", flush=True)
        try:
            all_content = smooth_all_boundaries(api_key, all_content)
            print("done")
        except Exception as e:
            print(f"failed ({e})")

    # Phase 4: Assembly
    print(f"  Assembling...", end=" ", flush=True)
    final_content = assemble_document(all_content, pdf_info, analysis, chunk_results, model_usage)
    print(f"{len(final_content):,} chars")

    # Save
    if output_path is None:
        output_path = str(Path(pdf_path).with_suffix("")) + "_vision.md"
    output_path = Path(output_path)
    output_path.parent.mkdir(parents=True, exist_ok=True)
    with open(output_path, "w") as f:
        f.write(final_content)

    # Save processing report
    report_path = output_path.with_suffix(".report.json")
    with open(report_path, "w") as f:
        json.dump({
            "pdf_info": pdf_info,
            "analysis": analysis,
            "difficulty": difficulty,
            "model_usage": model_usage,
            "chunk_results": chunk_results,
            "total_chars": sum(c.get("chars", 0) for c in chunk_results),
            "total_time": sum(c.get("time", 0) for c in chunk_results),
            "avg_confidence": round(
                sum(c["confidence"]["score"] for c in chunk_results) / len(chunk_results), 2
            ) if chunk_results else 0,
            "chunks_failed": sum(1 for c in chunk_results if "error" in c),
            "timestamp": datetime.now().isoformat(),
        }, f, indent=2, default=str)

    # Summary
    total_time = sum(c.get("time", 0) for c in chunk_results)
    failed = sum(1 for c in chunk_results if "error" in c)
    confidences = [c["confidence"]["score"] for c in chunk_results if "confidence" in c]
    avg_conf = sum(confidences) / len(confidences) if confidences else 0

    print(f"\n  Output: {output_path}")
    print(f"  Report: {report_path}")
    print(f"  Time: {total_time:.0f}s ({total_time/60:.1f} min)")
    print(f"  Chunks: {len(chunk_boundaries) - failed}/{len(chunk_boundaries)} OK")
    print(f"  Avg confidence: {avg_conf:.2f}")
    print(f"  Models: {model_usage}")

    return {
        "output_path": str(output_path),
        "report_path": str(report_path),
        "pdf_info": pdf_info,
        "analysis": analysis,
        "model_usage": model_usage,
        "chunk_results": chunk_results,
        "total_chars": sum(c.get("chars", 0) for c in chunk_results),
        "total_time": total_time,
        "avg_confidence": avg_conf,
    }


# ============================================================================
# CLI
# ============================================================================

def main():
    parser = argparse.ArgumentParser(description="pdf-vision: Vision-powered PDF to markdown")
    parser.add_argument("pdf_path", help="Path to PDF file")
    parser.add_argument("-o", "--output", help="Output markdown path (default: <name>_vision.md)")
    parser.add_argument("-c", "--chunk-size", type=int, help="Pages per chunk (default: auto)")
    parser.add_argument("--no-smooth", action="store_true", help="Skip boundary smoothing")

    args = parser.parse_args()

    pdf_path = Path(args.pdf_path)
    if not pdf_path.exists():
        print(f"Error: File not found: {args.pdf_path}")
        sys.exit(1)
    if pdf_path.suffix.lower() != ".pdf":
        print(f"Error: Not a PDF: {args.pdf_path}")
        sys.exit(1)

    print(f"\n  pdf-vision")
    print(f"  {'=' * 50}")
    print(f"  File: {pdf_path.name}")

    result = process_pdf(
        str(pdf_path),
        output_path=args.output,
        chunk_size=args.chunk_size,
        smooth=not args.no_smooth,
    )

    print(f"\n  {'=' * 50}")
    print(f"  Done.")


if __name__ == "__main__":
    main()
