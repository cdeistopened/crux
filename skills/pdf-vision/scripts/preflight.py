#!/usr/bin/env python3
"""
Preflight Analysis — Analyze a PDF before OCR processing.

Sends first N pages to Gemini to detect document structure, layout,
language, and other features that configure the OCR pipeline.

Usage:
    python preflight.py document.pdf
    python preflight.py document.pdf --pages 10
    python preflight.py document.pdf --json  # machine-readable output
"""

import os
import sys
import json
import re
import argparse
from pathlib import Path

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


# Model for preflight (cheap, fast — we're just analyzing structure)
PREFLIGHT_MODEL = "gemini-2.5-flash-lite"


def load_env():
    """Load environment variables from .env files."""
    env_paths = [
        Path(__file__).parent.parent / ".env",
        Path(__file__).parent.parent.parent / ".env",
        Path.cwd() / ".env",
        Path.home() / ".env",
    ]
    for env_path in env_paths:
        if env_path.exists():
            with open(env_path) as f:
                for line in f:
                    line = line.strip()
                    if line and not line.startswith("#") and "=" in line:
                        key, value = line.split("=", 1)
                        os.environ[key.strip()] = value.strip()
            break


def get_api_key() -> str:
    load_env()
    api_key = os.environ.get("GEMINI_API_KEY") or os.environ.get("VITE_GEMINI_API_KEY")
    if not api_key:
        print("Error: GEMINI_API_KEY not found in environment")
        sys.exit(1)
    return api_key


def extract_pages_as_pdf(input_path: str, start_page: int, end_page: int) -> bytes:
    """Extract a range of pages from PDF and return as PDF bytes."""
    doc = fitz.open(input_path)
    end_page = min(end_page, len(doc) - 1)
    new_doc = fitz.open()
    new_doc.insert_pdf(doc, from_page=start_page, to_page=end_page)
    pdf_bytes = new_doc.tobytes()
    new_doc.close()
    doc.close()
    return pdf_bytes


def extract_scattered_pages_as_pdf(input_path: str, page_indices: list) -> bytes:
    """Extract non-contiguous pages from PDF and return as PDF bytes."""
    doc = fitz.open(input_path)
    new_doc = fitz.open()
    for idx in page_indices:
        if 0 <= idx < len(doc):
            new_doc.insert_pdf(doc, from_page=idx, to_page=idx)
    pdf_bytes = new_doc.tobytes()
    new_doc.close()
    doc.close()
    return pdf_bytes


def get_pdf_info(pdf_path: str) -> dict:
    """Get basic information about a PDF."""
    doc = fitz.open(pdf_path)
    info = {
        "path": pdf_path,
        "filename": Path(pdf_path).name,
        "page_count": len(doc),
        "file_size_mb": round(os.path.getsize(pdf_path) / (1024 * 1024), 2),
        "metadata": doc.metadata,
    }
    doc.close()
    return info


ANALYSIS_PROMPT = """Analyze this PDF sample and provide a JSON analysis:

{
  "document_type": "book|article|manuscript|newsletter|form|legal|academic|other",
  "language": "english|latin|german|french|spanish|mixed|other",
  "is_scanned": true/false,
  "scan_quality": "clean|good|degraded|poor",
  "has_two_columns": true/false,
  "has_three_columns": true/false,
  "has_tables": true/false,
  "table_complexity": "simple|complex|nested",
  "has_footnotes": true/false,
  "footnote_style": "numbered|symbols|none",
  "has_flowcharts": true/false,
  "has_images": true/false,
  "has_headers_footers": true/false,
  "running_header_text": "exact text of running header if present, or null",
  "running_footer_text": "exact text of running footer if present, or null",
  "has_page_numbers": true/false,
  "page_number_position": "top-left|top-center|top-right|bottom-left|bottom-center|bottom-right|none",
  "has_chapter_titles": true/false,
  "has_handwriting": true/false,
  "has_math_equations": true/false,
  "estimated_words_per_page": number,
  "text_density": "sparse|normal|dense",
  "recommended_chunk_size": number,
  "difficulty": "clean|standard|hard|critical",
  "special_features": ["list", "of", "features"],
  "notes": "any special observations"
}

IMPORTANT:
- "difficulty" should reflect how hard this document is to OCR accurately:
  - "clean" = digital text, single column, no special elements
  - "standard" = digital with tables, multi-column, or footnotes
  - "hard" = scanned, degraded, complex layouts, flowcharts
  - "critical" = handwritten, severely degraded, overlapping elements
- For running_header_text, provide the EXACT repeated text at the top of pages
- Be precise about language detection
- Only return valid JSON, no other text."""


def analyze_document(api_key: str, pdf_path: str, sample_pages: int = 8) -> dict:
    """Analyze document by sampling beginning, middle, and end pages."""
    doc = fitz.open(pdf_path)
    total = len(doc)
    doc.close()

    if total <= sample_pages:
        # Short doc — just send the whole thing
        pdf_bytes = extract_pages_as_pdf(pdf_path, 0, total - 1)
    else:
        # Sample: first 3, middle 3, last 2
        first = [0, 1, 2]
        mid_start = total // 2 - 1
        middle = [mid_start, mid_start + 1, mid_start + 2]
        last = [total - 2, total - 1]
        pages = sorted(set(first + middle + last))
        pdf_bytes = extract_scattered_pages_as_pdf(pdf_path, pages)

    timeout_ms = 60 * 1000
    http_options = genai.types.HttpOptions(timeout=timeout_ms)
    client = genai.Client(api_key=api_key, http_options=http_options)

    try:
        response = client.models.generate_content(
            model=PREFLIGHT_MODEL,
            contents=[
                genai.types.Part.from_bytes(data=pdf_bytes, mime_type="application/pdf"),
                ANALYSIS_PROMPT,
            ],
            config=genai.types.GenerateContentConfig(
                temperature=0.2,
                max_output_tokens=2000,
            ),
        )

        result = response.text.strip()

        # Remove code block wrappers if present
        if result.startswith("```json"):
            result = result[7:]
        elif result.startswith("```"):
            result = result[3:]
        if result.endswith("```"):
            result = result[:-3]
        result = result.strip()

        if result.startswith("{"):
            parsed = json.loads(result)
            if parsed.get("recommended_chunk_size", 0) > 20:
                parsed["recommended_chunk_size"] = 15
            return parsed

        match = re.search(r"\{[\s\S]*\}", result)
        if match:
            parsed = json.loads(match.group(0))
            # Cap chunk size — Gemini sometimes recommends absurdly large values
            if parsed.get("recommended_chunk_size", 0) > 20:
                parsed["recommended_chunk_size"] = 15
            return parsed

    except Exception as e:
        print(f"  Warning: Analysis failed ({e}), using defaults", file=sys.stderr)

    return _defaults()


def _defaults() -> dict:
    return {
        "document_type": "other",
        "language": "english",
        "is_scanned": False,
        "scan_quality": "clean",
        "has_two_columns": False,
        "has_three_columns": False,
        "has_tables": False,
        "has_footnotes": False,
        "has_flowcharts": False,
        "has_images": False,
        "has_handwriting": False,
        "has_math_equations": False,
        "estimated_words_per_page": 300,
        "text_density": "normal",
        "recommended_chunk_size": 15,
        "difficulty": "standard",
        "special_features": [],
        "notes": "Analysis failed, using defaults",
    }


def classify_difficulty(analysis: dict) -> str:
    """Determine document difficulty from analysis. Returns: clean|standard|hard|critical."""
    # Start with Gemini's assessment if provided
    difficulty = analysis.get("difficulty", "standard")
    if difficulty not in ("clean", "standard", "hard", "critical"):
        difficulty = "standard"

    # Override: upgrade difficulty based on feature combinations
    # Gemini often underestimates scanned docs
    if analysis.get("has_handwriting"):
        return "critical"
    if analysis.get("scan_quality") in ("degraded", "poor"):
        return "hard"
    if analysis.get("is_scanned") and analysis.get("has_two_columns"):
        difficulty = max(difficulty, "hard", key=["clean", "standard", "hard", "critical"].index)
    if analysis.get("is_scanned") and analysis.get("has_tables"):
        difficulty = max(difficulty, "hard", key=["clean", "standard", "hard", "critical"].index)
    if analysis.get("has_flowcharts"):
        difficulty = max(difficulty, "hard", key=["clean", "standard", "hard", "critical"].index)

    return difficulty


def select_model(difficulty: str, config: dict = None) -> str:
    """Select Gemini model based on difficulty tier. Config overrides defaults.

    Two-tier routing: 2.5-flash-lite for clean digital docs,
    3.1-flash-lite for everything else. 3.1 is newer, more capable,
    and extracts more complete content (including footnotes) than 3.0.
    """
    models = {
        "clean": "gemini-2.5-flash-lite",
        "standard": "gemini-3.1-flash-lite-preview",
        "hard": "gemini-3.1-flash-lite-preview",
        "critical": "gemini-3.1-flash-lite-preview",
    }
    if config and "models" in config:
        models.update(config["models"])
    return models.get(difficulty, "gemini-3.1-flash-lite-preview")


def estimate_cost(page_count: int, difficulty: str, chunk_size: int = 10) -> dict:
    """Estimate processing cost."""
    # Rough estimates: ~50K input tokens + ~30K output tokens per chunk
    chunks = (page_count + chunk_size - 1) // chunk_size
    input_tokens_per_chunk = 50_000
    output_tokens_per_chunk = 30_000

    pricing = {
        "clean": (0.10, 0.40),
        "standard": (0.25, 1.50),
        "hard": (0.25, 1.50),
        "critical": (0.25, 1.50),
    }
    input_rate, output_rate = pricing.get(difficulty, (0.25, 1.50))

    input_cost = (chunks * input_tokens_per_chunk / 1_000_000) * input_rate
    output_cost = (chunks * output_tokens_per_chunk / 1_000_000) * output_rate
    total = input_cost + output_cost

    return {
        "estimated_chunks": chunks,
        "model": select_model(difficulty),
        "difficulty": difficulty,
        "estimated_cost": f"${total:.2f}",
        "estimated_time_minutes": round(chunks * 0.5, 1),  # ~30s per chunk avg
    }


def main():
    parser = argparse.ArgumentParser(description="Preflight PDF analysis")
    parser.add_argument("pdf_path", help="Path to PDF file")
    parser.add_argument("--pages", "-p", type=int, default=5, help="Sample pages to analyze (default: 5)")
    parser.add_argument("--json", "-j", action="store_true", help="Output raw JSON only")
    args = parser.parse_args()

    pdf_path = Path(args.pdf_path)
    if not pdf_path.exists():
        print(f"Error: File not found: {args.pdf_path}")
        sys.exit(1)

    api_key = get_api_key()
    pdf_info = get_pdf_info(str(pdf_path))
    analysis = analyze_document(api_key, str(pdf_path), args.pages)
    difficulty = classify_difficulty(analysis)
    cost = estimate_cost(pdf_info["page_count"], difficulty, analysis.get("recommended_chunk_size", 10))

    result = {
        "pdf_info": pdf_info,
        "analysis": analysis,
        "routing": {
            "difficulty": difficulty,
            "model": select_model(difficulty),
        },
        "estimate": cost,
    }

    if args.json:
        print(json.dumps(result, indent=2, default=str))
    else:
        print(f"\n  Document: {pdf_info['filename']}")
        print(f"  Pages: {pdf_info['page_count']}  |  Size: {pdf_info['file_size_mb']} MB")
        print(f"\n  Type: {analysis.get('document_type', 'unknown')}")
        print(f"  Language: {analysis.get('language', 'unknown')}")
        print(f"  Scanned: {analysis.get('is_scanned', False)}  |  Quality: {analysis.get('scan_quality', 'n/a')}")
        print(f"  Columns: {'2-col' if analysis.get('has_two_columns') else '3-col' if analysis.get('has_three_columns') else 'single'}")
        print(f"  Tables: {analysis.get('has_tables', False)}  |  Footnotes: {analysis.get('has_footnotes', False)}")
        print(f"  Flowcharts: {analysis.get('has_flowcharts', False)}  |  Handwriting: {analysis.get('has_handwriting', False)}")
        print(f"  Density: {analysis.get('text_density', 'normal')}  |  ~{analysis.get('estimated_words_per_page', '?')} words/page")
        print(f"\n  Difficulty: {difficulty.upper()}")
        print(f"  Model: {select_model(difficulty)}")
        print(f"  Chunks: {cost['estimated_chunks']}  |  Est. cost: {cost['estimated_cost']}  |  Est. time: {cost['estimated_time_minutes']} min")

        if analysis.get("notes"):
            print(f"\n  Notes: {analysis['notes']}")
        if analysis.get("special_features"):
            print(f"  Features: {', '.join(analysis['special_features'])}")


if __name__ == "__main__":
    main()
