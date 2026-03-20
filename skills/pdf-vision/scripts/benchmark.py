#!/usr/bin/env python3
"""
Benchmark pdf-maestro against specific problem pages.

Extracts individual pages, runs them through the pipeline,
and saves results for side-by-side comparison.

Usage:
    python benchmark.py /tmp/irs-1040-instructions.pdf --pages 10 20 69
    python benchmark.py document.pdf --pages 1 5 10 --model gemini-3-flash-preview
"""

import os
import sys
import json
import time
import argparse
from pathlib import Path
from datetime import datetime

sys.path.insert(0, str(Path(__file__).parent))
from preflight import (
    load_env,
    get_api_key,
    get_pdf_info,
    extract_pages_as_pdf,
    analyze_document,
    classify_difficulty,
    select_model,
)
from ocr_pipeline import (
    ocr_chunk,
    build_ocr_prompt,
    score_chunk_confidence,
    clean_output,
)

try:
    import fitz
except ImportError:
    print("Missing: pip install pymupdf")
    sys.exit(1)

try:
    from google import genai
except ImportError:
    print("Missing: pip install google-genai")
    sys.exit(1)


# Also benchmark with pypdf/pdfplumber for comparison
def extract_text_pypdf(pdf_path: str, page_num: int) -> str:
    """Extract text from a single page using pypdf (baseline)."""
    try:
        from pypdf import PdfReader
        reader = PdfReader(pdf_path)
        if page_num - 1 < len(reader.pages):
            return reader.pages[page_num - 1].extract_text() or "[empty]"
    except ImportError:
        return "[pypdf not installed]"
    except Exception as e:
        return f"[pypdf error: {e}]"
    return "[page out of range]"


def extract_text_pdfplumber(pdf_path: str, page_num: int) -> str:
    """Extract text from a single page using pdfplumber (baseline)."""
    try:
        import pdfplumber
        with pdfplumber.open(pdf_path) as pdf:
            if page_num - 1 < len(pdf.pages):
                return pdf.pages[page_num - 1].extract_text() or "[empty]"
    except ImportError:
        return "[pdfplumber not installed]"
    except Exception as e:
        return f"[pdfplumber error: {e}]"
    return "[page out of range]"


def benchmark_page(
    api_key: str,
    pdf_path: str,
    page_num: int,
    prompt: str,
    model: str,
    expected_wpp: int,
) -> dict:
    """Benchmark a single page across all methods."""
    result = {"page": page_num, "model": model}

    # 1. pypdf baseline
    result["pypdf"] = extract_text_pypdf(pdf_path, page_num)

    # 2. pdfplumber baseline
    result["pdfplumber"] = extract_text_pdfplumber(pdf_path, page_num)

    # 3. pdf-maestro (Gemini vision)
    try:
        pdf_bytes = extract_pages_as_pdf(pdf_path, page_num - 1, page_num - 1)
        start_time = time.time()
        maestro_text = ocr_chunk(
            api_key, pdf_bytes, prompt, model,
            chunk_info=f"(Single page {page_num})"
        )
        elapsed = time.time() - start_time

        confidence = score_chunk_confidence(maestro_text, 1, 1, 1, expected_wpp)

        result["maestro"] = maestro_text
        result["maestro_time"] = round(elapsed, 1)
        result["maestro_confidence"] = confidence
    except Exception as e:
        result["maestro"] = f"[FAILED: {e}]"
        result["maestro_time"] = 0
        result["maestro_confidence"] = {"score": 0, "issues": [str(e)]}

    return result


def main():
    parser = argparse.ArgumentParser(description="Benchmark pdf-maestro on specific pages")
    parser.add_argument("pdf_path", help="Path to PDF")
    parser.add_argument("--pages", "-p", nargs="+", type=int, required=True, help="Page numbers to benchmark")
    parser.add_argument("--model", "-m", help="Override model (default: auto from preflight)")
    parser.add_argument("--output", "-o", help="Output directory (default: ../demo-outputs/)")

    args = parser.parse_args()

    pdf_path = Path(args.pdf_path)
    if not pdf_path.exists():
        print(f"Error: {pdf_path} not found")
        sys.exit(1)

    api_key = get_api_key()
    pdf_info = get_pdf_info(str(pdf_path))

    print(f"\n  pdf-maestro benchmark")
    print(f"  {'=' * 50}")
    print(f"  File: {pdf_info['filename']}  ({pdf_info['page_count']} pages)")
    print(f"  Pages to benchmark: {args.pages}")

    # Preflight
    print(f"\n  Running preflight...")
    analysis = analyze_document(api_key, str(pdf_path))
    difficulty = classify_difficulty(analysis)
    model = args.model or select_model(difficulty)
    prompt = build_ocr_prompt(analysis)
    expected_wpp = analysis.get("estimated_words_per_page", 300)

    print(f"  Difficulty: {difficulty}  |  Model: {model}")

    # Output directory
    output_dir = Path(args.output) if args.output else Path(__file__).parent.parent.parent / "demo-outputs"
    output_dir.mkdir(parents=True, exist_ok=True)

    # Benchmark each page
    results = []
    for page_num in args.pages:
        print(f"\n  --- Page {page_num} ---")

        result = benchmark_page(api_key, str(pdf_path), page_num, prompt, model, expected_wpp)
        results.append(result)

        # Save individual page outputs
        for method in ("pypdf", "pdfplumber", "maestro"):
            text = result.get(method, "[not available]")
            out_file = output_dir / f"irs-page-{page_num}-{method}.md"
            with open(out_file, "w") as f:
                if method == "maestro":
                    conf = result.get("maestro_confidence", {})
                    f.write(f"<!-- pdf-maestro | model: {model} | confidence: {conf.get('score', '?')} | time: {result.get('maestro_time', '?')}s -->\n\n")
                else:
                    f.write(f"<!-- {method} baseline -->\n\n")
                f.write(text)
            print(f"  Saved: {out_file.name}")

        # Print comparison summary
        pypdf_len = len(result.get("pypdf", ""))
        plumber_len = len(result.get("pdfplumber", ""))
        maestro_len = len(result.get("maestro", ""))
        conf = result.get("maestro_confidence", {}).get("score", "?")

        print(f"\n  Page {page_num} comparison:")
        print(f"    pypdf:      {pypdf_len:,} chars")
        print(f"    pdfplumber: {plumber_len:,} chars")
        print(f"    maestro:    {maestro_len:,} chars  (conf: {conf}, {result.get('maestro_time', '?')}s)")

    # Save full benchmark report
    report = {
        "pdf": pdf_info["filename"],
        "pages_benchmarked": args.pages,
        "model": model,
        "difficulty": difficulty,
        "analysis": analysis,
        "timestamp": datetime.now().isoformat(),
        "results": [
            {
                "page": r["page"],
                "pypdf_chars": len(r.get("pypdf", "")),
                "pdfplumber_chars": len(r.get("pdfplumber", "")),
                "maestro_chars": len(r.get("maestro", "")),
                "maestro_time": r.get("maestro_time"),
                "maestro_confidence": r.get("maestro_confidence"),
            }
            for r in results
        ],
    }

    report_path = output_dir / "benchmark-report.json"
    with open(report_path, "w") as f:
        json.dump(report, f, indent=2, default=str)

    print(f"\n  {'=' * 50}")
    print(f"  Benchmark complete. Report: {report_path}")
    print(f"  Outputs: {output_dir}/")


if __name__ == "__main__":
    main()
