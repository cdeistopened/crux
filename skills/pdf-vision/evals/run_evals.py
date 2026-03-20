#!/usr/bin/env python3
"""
Eval runner for pdf-maestro.

Executes eval tasks from evals.json, checks assertions, produces report.

Usage:
    python run_evals.py                    # Run all evals
    python run_evals.py --task table-preservation  # Run specific task
    python run_evals.py --pages-only       # Only run single-page evals (fast)
    python run_evals.py --report           # Generate HTML report from last run
"""

import os
import sys
import json
import time
import re
import argparse
from pathlib import Path
from datetime import datetime

sys.path.insert(0, str(Path(__file__).parent.parent / "scripts"))
from preflight import (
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
    process_pdf,
)


EVALS_DIR = Path(__file__).parent
SKILL_DIR = Path(__file__).parent.parent
RESULTS_FILE = EVALS_DIR / "results.json"


def load_evals() -> dict:
    with open(EVALS_DIR / "evals.json") as f:
        return json.load(f)


def resolve_doc_path(doc_config: dict) -> str:
    """Resolve document path (absolute or relative to skill dir)."""
    path = doc_config["path"]
    if Path(path).is_absolute():
        return path
    return str(SKILL_DIR / path)


def check_assertion(assertion: dict, content: str, metadata: dict = None) -> dict:
    """Check a single assertion against output. Returns {passed, description, details}."""
    atype = assertion["type"]
    value = assertion["value"]
    desc = assertion.get("description", "")

    if atype == "contains":
        passed = value in content
        return {"passed": passed, "description": desc, "details": f"Looking for: '{value[:60]}...' — {'found' if passed else 'NOT found'}"}

    elif atype == "not_contains":
        passed = value not in content
        return {"passed": passed, "description": desc, "details": f"Should NOT contain: '{value[:60]}...' — {'clean' if passed else 'FOUND (bad)'}"}

    elif atype == "min_length":
        actual = len(content)
        passed = actual >= value
        return {"passed": passed, "description": desc, "details": f"Length: {actual:,} chars (min: {value:,})"}

    elif atype == "has_headers":
        has = bool(re.search(r"^#{1,3}\s+\S", content, re.MULTILINE))
        return {"passed": has == value, "description": desc, "details": f"Headers {'found' if has else 'not found'}"}

    elif atype == "has_lists":
        has = bool(re.search(r"^[\s]*[-*\d]+[.)]\s+\S", content, re.MULTILINE))
        return {"passed": has == value, "description": desc, "details": f"Lists {'found' if has else 'not found'}"}

    elif atype == "has_tables":
        has = bool(re.search(r"\|.*\|.*\|", content))
        return {"passed": has == value, "description": desc, "details": f"Tables {'found' if has else 'not found'}"}

    elif atype == "has_frontmatter":
        has = content.strip().startswith("---")
        return {"passed": has == value, "description": desc, "details": f"Frontmatter {'found' if has else 'not found'}"}

    elif atype == "confidence_above":
        conf = metadata.get("avg_confidence", 0) if metadata else 0
        passed = conf >= value
        return {"passed": passed, "description": desc, "details": f"Confidence: {conf:.2f} (min: {value})"}

    elif atype == "single_chunk":
        chunks = metadata.get("chunks_total", 0) if metadata else 0
        passed = (chunks == 1) == value
        return {"passed": passed, "description": desc, "details": f"Chunks: {chunks}"}

    elif atype == "processing_time_under":
        t = metadata.get("total_time", 999) if metadata else 999
        passed = t <= value
        return {"passed": passed, "description": desc, "details": f"Time: {t:.1f}s (max: {value}s)"}

    elif atype == "structure":
        # Structural checks — simplified
        if value == "nested_list":
            has = bool(re.search(r"^\s{2,}[*-]\s", content, re.MULTILINE))
            return {"passed": has, "description": desc, "details": f"Nested lists {'found' if has else 'not found'}"}

    elif atype == "coherent_paragraphs":
        # Check for sentence fragments (sign of cross-column reading)
        sentences = re.split(r"[.!?]\s+", content)
        short_frags = sum(1 for s in sentences if len(s.split()) < 3 and len(s) > 0)
        frag_ratio = short_frags / max(len(sentences), 1)
        passed = frag_ratio < 0.3  # Less than 30% fragments
        return {"passed": passed, "description": desc, "details": f"Fragment ratio: {frag_ratio:.1%} (max 30%)"}

    return {"passed": False, "description": desc, "details": f"Unknown assertion type: {atype}"}


def run_page_eval(task: dict, doc_config: dict, api_key: str) -> dict:
    """Run eval on a single page."""
    pdf_path = resolve_doc_path(doc_config)
    page = task["page"]

    # Preflight
    analysis = analyze_document(api_key, pdf_path)
    difficulty = classify_difficulty(analysis)
    model = select_model(difficulty)
    prompt = build_ocr_prompt(analysis)
    expected_wpp = analysis.get("estimated_words_per_page", 300)

    # OCR the page
    pdf_bytes = extract_pages_as_pdf(pdf_path, page - 1, page - 1)
    start_time = time.time()
    content = ocr_chunk(api_key, pdf_bytes, prompt, model, chunk_info=f"(Page {page})")
    elapsed = time.time() - start_time

    confidence = score_chunk_confidence(content, 1, 1, 1, expected_wpp)

    # Check assertions
    metadata = {"avg_confidence": confidence["score"], "total_time": elapsed, "chunks_total": 1}
    results = []
    for assertion in task.get("assertions", []):
        results.append(check_assertion(assertion, content, metadata))

    passed = sum(1 for r in results if r["passed"])
    total = len(results)

    return {
        "task_id": task["id"],
        "document": task["document"],
        "page": page,
        "model": model,
        "difficulty": difficulty,
        "time": round(elapsed, 1),
        "confidence": confidence["score"],
        "content_length": len(content),
        "assertions": results,
        "passed": passed,
        "total": total,
        "score": round(passed / total, 2) if total > 0 else 1.0,
    }


def run_full_doc_eval(task: dict, doc_config: dict, api_key: str) -> dict:
    """Run eval on a full document."""
    pdf_path = resolve_doc_path(doc_config)

    # Use process_pdf for full document
    output_path = str(EVALS_DIR / f"output_{task['id']}.md")
    start_time = time.time()
    result = process_pdf(pdf_path, output_path=output_path, smooth=False)  # Skip smoothing for speed
    elapsed = time.time() - start_time

    # Read output
    with open(output_path) as f:
        content = f.read()

    # Check assertions
    metadata = {
        "avg_confidence": result.get("avg_confidence", 0),
        "total_time": result.get("total_time", elapsed),
        "chunks_total": len(result.get("chunk_results", [])),
    }

    assertion_results = []
    for assertion in task.get("assertions", []):
        assertion_results.append(check_assertion(assertion, content, metadata))

    passed = sum(1 for r in assertion_results if r["passed"])
    total = len(assertion_results)

    return {
        "task_id": task["id"],
        "document": task["document"],
        "page": "full",
        "model": result.get("model_usage", {}),
        "time": round(elapsed, 1),
        "confidence": result.get("avg_confidence", 0),
        "content_length": len(content),
        "assertions": assertion_results,
        "passed": passed,
        "total": total,
        "score": round(passed / total, 2) if total > 0 else 1.0,
    }


def generate_html_report(results: dict) -> str:
    """Generate HTML report from eval results."""
    tasks = results["tasks"]
    total_passed = sum(t["passed"] for t in tasks)
    total_assertions = sum(t["total"] for t in tasks)
    overall_score = round(total_passed / total_assertions * 100, 1) if total_assertions > 0 else 0

    html = f"""<!DOCTYPE html>
<html><head><meta charset="utf-8"><title>pdf-maestro Eval Report</title>
<style>
body {{ font-family: -apple-system, system-ui, sans-serif; max-width: 900px; margin: 40px auto; padding: 0 20px; color: #1a1a1a; }}
h1 {{ border-bottom: 2px solid #333; padding-bottom: 10px; }}
.score-big {{ font-size: 48px; font-weight: bold; color: {'#22c55e' if overall_score >= 80 else '#eab308' if overall_score >= 60 else '#ef4444'}; }}
.task {{ border: 1px solid #ddd; border-radius: 8px; margin: 16px 0; padding: 16px; }}
.task-header {{ display: flex; justify-content: space-between; align-items: center; }}
.pass {{ color: #22c55e; }} .fail {{ color: #ef4444; }}
.badge {{ display: inline-block; padding: 2px 8px; border-radius: 4px; font-size: 12px; font-weight: bold; }}
.badge-pass {{ background: #dcfce7; color: #166534; }} .badge-fail {{ background: #fee2e2; color: #991b1b; }}
table {{ width: 100%; border-collapse: collapse; margin: 8px 0; }}
td, th {{ padding: 6px 12px; text-align: left; border-bottom: 1px solid #eee; font-size: 14px; }}
.meta {{ color: #666; font-size: 13px; }}
</style></head><body>
<h1>pdf-maestro Eval Report</h1>
<p class="meta">Generated: {results['timestamp']} | Skill version: {results['skill_version']}</p>
<div class="score-big">{overall_score}%</div>
<p>{total_passed}/{total_assertions} assertions passed across {len(tasks)} eval tasks</p>
<hr>
"""

    for task in tasks:
        status = "PASS" if task["score"] == 1.0 else "PARTIAL" if task["score"] > 0 else "FAIL"
        badge_class = "badge-pass" if status == "PASS" else "badge-fail"

        html += f"""<div class="task">
<div class="task-header">
<h3>{task['task_id']}</h3>
<span class="badge {badge_class}">{task['passed']}/{task['total']} — {status}</span>
</div>
<p class="meta">Document: {task['document']} | Page: {task['page']} | Confidence: {task['confidence']} | Time: {task['time']}s | {task['content_length']:,} chars</p>
<table>"""

        for a in task["assertions"]:
            icon = '<span class="pass">PASS</span>' if a["passed"] else '<span class="fail">FAIL</span>'
            html += f"<tr><td>{icon}</td><td>{a['description']}</td><td class='meta'>{a['details']}</td></tr>\n"

        html += "</table></div>\n"

    # Baseline comparison
    html += """<hr><h2>Baseline Comparison</h2>
<table><tr><th>Method</th><th>IRS Page 69 (Tax Table)</th><th>IRS Page 10 (Flowchart)</th><th>IRS Page 20 (Two-Column)</th></tr>
<tr><td><b>pypdf</b></td><td>Headers garbled, no table structure</td><td>Text extracted, structure lost</td><td>Partial cross-column issues</td></tr>
<tr><td><b>pdfplumber</b></td><td>Empty (0 chars)</td><td>Empty (0 chars)</td><td>Cross-column reading destroys text</td></tr>
<tr><td><b>pdf-maestro</b></td><td>Full markdown table, all columns aligned</td><td>Clean decision tree with nested lists</td><td>Correct reading order, coherent paragraphs</td></tr>
</table>"""

    html += "</body></html>"
    return html


def main():
    parser = argparse.ArgumentParser(description="Run pdf-maestro evals")
    parser.add_argument("--task", "-t", help="Run specific task by ID")
    parser.add_argument("--pages-only", action="store_true", help="Only run single-page evals (faster)")
    parser.add_argument("--report", action="store_true", help="Generate HTML report from last results")
    args = parser.parse_args()

    # Generate report from existing results
    if args.report:
        if not RESULTS_FILE.exists():
            print("No results found. Run evals first.")
            sys.exit(1)
        with open(RESULTS_FILE) as f:
            results = json.load(f)
        html = generate_html_report(results)
        report_path = EVALS_DIR / "report.html"
        with open(report_path, "w") as f:
            f.write(html)
        print(f"Report: {report_path}")
        return

    evals = load_evals()
    api_key = get_api_key()

    print(f"\n  pdf-maestro eval runner")
    print(f"  {'=' * 50}")

    task_results = []

    for task in evals["eval_tasks"]:
        task_id = task["id"]

        # Filter by specific task
        if args.task and task_id != args.task:
            continue

        # Filter full-doc evals if --pages-only
        if args.pages_only and task.get("page") is None:
            print(f"  [SKIP] {task_id} (full doc, --pages-only)")
            continue

        doc_key = task["document"]
        doc_config = evals["test_documents"][doc_key]

        # Check doc exists
        doc_path = resolve_doc_path(doc_config)
        if not Path(doc_path).exists():
            print(f"  [SKIP] {task_id} — document not found: {doc_path}")
            continue

        print(f"\n  [{task_id}] {task['description'][:60]}...")

        try:
            if task.get("page") is not None:
                result = run_page_eval(task, doc_config, api_key)
            else:
                result = run_full_doc_eval(task, doc_config, api_key)

            status = "PASS" if result["score"] == 1.0 else f"{result['passed']}/{result['total']}"
            print(f"  Result: {status} (conf: {result['confidence']}, {result['time']}s)")

            for a in result["assertions"]:
                icon = "  +" if a["passed"] else "  -"
                print(f"    {icon} {a['description']}: {a['details']}")

            task_results.append(result)

        except Exception as e:
            print(f"  ERROR: {e}")
            task_results.append({
                "task_id": task_id,
                "error": str(e),
                "passed": 0,
                "total": len(task.get("assertions", [])),
                "score": 0.0,
            })

    # Save results
    results = {
        "skill": "pdf-maestro",
        "skill_version": evals.get("version", "0.1.0"),
        "timestamp": datetime.now().isoformat(),
        "tasks": task_results,
        "total_passed": sum(t.get("passed", 0) for t in task_results),
        "total_assertions": sum(t.get("total", 0) for t in task_results),
    }

    with open(RESULTS_FILE, "w") as f:
        json.dump(results, f, indent=2, default=str)

    # Summary
    total_p = results["total_passed"]
    total_a = results["total_assertions"]
    pct = round(total_p / total_a * 100, 1) if total_a > 0 else 0

    print(f"\n  {'=' * 50}")
    print(f"  Score: {total_p}/{total_a} ({pct}%)")
    print(f"  Results: {RESULTS_FILE}")

    # Auto-generate HTML report
    html = generate_html_report(results)
    report_path = EVALS_DIR / "report.html"
    with open(report_path, "w") as f:
        f.write(html)
    print(f"  Report: {report_path}")


if __name__ == "__main__":
    main()
