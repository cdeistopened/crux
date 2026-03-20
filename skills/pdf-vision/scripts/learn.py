#!/usr/bin/env python3
"""
Continual Learning — Diff original vs corrected output, extract exceptions via Gemini.

Usage:
    python learn.py <original.md> <corrected.md>
    python learn.py <original.md> <corrected.md> --dry-run  # preview without saving

The skill gets smarter every time you correct its output.
"""

import sys
import json
import difflib
import argparse
from pathlib import Path
from datetime import datetime

sys.path.insert(0, str(Path(__file__).parent))
from preflight import load_env, get_api_key
from config import load_corrections, save_corrections

try:
    from google import genai
except ImportError:
    print("Missing dependency: pip install google-genai")
    sys.exit(1)


EXTRACTION_PROMPT = """You are analyzing a diff between OCR output and a human-corrected version.
Extract the correction patterns as structured exceptions that can be applied to future documents.

Here is the diff (unified format):
```
{diff}
```

For each distinct correction pattern, produce a JSON object:

```json
[
  {
    "pattern": "Short name for the error pattern",
    "description": "What went wrong and how to fix it",
    "document_type": "government-form|legal|academic|book|other|any",
    "layout_features": ["tables", "two-column", "footnotes", "flowcharts", "scanned"],
    "prompt_instruction": "Exact instruction to add to future OCR prompts to prevent this error"
  }
]
```

## Examples

### Example 1: Table header merged with data
Diff shows "At least 3,000" instead of separate header "At least" and data "3,000":
```json
[{
  "pattern": "table-header-merge",
  "description": "Table column headers merged with first data row",
  "document_type": "any",
  "layout_features": ["tables"],
  "prompt_instruction": "Separate table headers from data rows with a markdown header separator (|---|). Never merge header text with the first data value."
}]
```

### Example 2: Cross-column reading
Diff shows text fragments from wrong column:
```json
[{
  "pattern": "cross-column-bleed",
  "description": "Text from right column bled into left column paragraph",
  "document_type": "any",
  "layout_features": ["two-column"],
  "prompt_instruction": "Read each column completely top-to-bottom before moving to the next column. Never merge text across column boundaries mid-sentence."
}]
```

Rules:
- Only extract REAL patterns from the diff, not hypothetical ones
- prompt_instruction should be actionable and specific
- layout_features should only include relevant features
- Return valid JSON array only, no other text
"""


def compute_diff(original: str, corrected: str) -> str:
    """Compute unified diff between original and corrected."""
    orig_lines = original.splitlines(keepends=True)
    corr_lines = corrected.splitlines(keepends=True)

    diff = difflib.unified_diff(
        orig_lines, corr_lines,
        fromfile="original.md", tofile="corrected.md",
        n=3,
    )
    return "".join(diff)


def extract_exceptions(api_key: str, diff_text: str) -> list:
    """Send diff to Gemini to extract exception patterns."""
    if not diff_text.strip():
        print("  No differences found between files.")
        return []

    prompt = EXTRACTION_PROMPT.replace("{diff}", diff_text[:8000])

    http_options = genai.types.HttpOptions(timeout=60000)
    client = genai.Client(api_key=api_key, http_options=http_options)

    response = client.models.generate_content(
        model="gemini-2.5-flash-lite",
        contents=[prompt],
        config=genai.types.GenerateContentConfig(temperature=0.2, max_output_tokens=4000),
    )

    result = response.text.strip()

    # Parse JSON from response
    if result.startswith("```json"):
        result = result[7:]
    elif result.startswith("```"):
        result = result[3:]
    if result.endswith("```"):
        result = result[:-3]
    result = result.strip()

    try:
        return json.loads(result)
    except json.JSONDecodeError:
        # Try to find JSON array in response
        import re
        match = re.search(r"\[[\s\S]*\]", result)
        if match:
            return json.loads(match.group(0))
        print(f"  Warning: Could not parse Gemini response as JSON")
        return []


def main():
    parser = argparse.ArgumentParser(description="Learn from corrections to improve future OCR")
    parser.add_argument("original", help="Path to original pdf-vision output")
    parser.add_argument("corrected", help="Path to human-corrected version")
    parser.add_argument("--dry-run", action="store_true", help="Preview without saving")
    args = parser.parse_args()

    orig_path = Path(args.original)
    corr_path = Path(args.corrected)

    if not orig_path.exists():
        print(f"Error: File not found: {args.original}")
        sys.exit(1)
    if not corr_path.exists():
        print(f"Error: File not found: {args.corrected}")
        sys.exit(1)

    print(f"\n  pdf-vision learn")
    print(f"  {'=' * 50}")
    print(f"  Original:  {orig_path.name}")
    print(f"  Corrected: {corr_path.name}")

    # Compute diff
    original = orig_path.read_text()
    corrected = corr_path.read_text()
    diff_text = compute_diff(original, corrected)

    diff_lines = [l for l in diff_text.split("\n") if l.startswith("+") or l.startswith("-")]
    print(f"  Changes:   {len(diff_lines)} lines differ")

    if not diff_text.strip():
        print("\n  No differences found. Nothing to learn.")
        return

    # Extract exceptions via Gemini
    print(f"\n  Extracting patterns via Gemini...", end=" ", flush=True)
    api_key = get_api_key()
    exceptions = extract_exceptions(api_key, diff_text)
    print(f"{len(exceptions)} patterns found")

    if not exceptions:
        print("  No actionable patterns extracted.")
        return

    # Display extracted patterns
    for i, exc in enumerate(exceptions, 1):
        print(f"\n  [{i}] {exc.get('pattern', 'unnamed')}")
        print(f"      {exc.get('description', '')[:80]}")
        print(f"      Instruction: {exc.get('prompt_instruction', '')[:80]}")

    if args.dry_run:
        print(f"\n  [DRY RUN] Would save {len(exceptions)} patterns. Run without --dry-run to save.")
        return

    # Load existing corrections, add new ones
    existing = load_corrections()
    next_id = len(existing) + 1

    for exc in exceptions:
        exc["id"] = f"exc-{next_id:03d}"
        exc["source_diff"] = f"{orig_path.name} → {corr_path.name}"
        exc["created"] = datetime.now().isoformat()
        exc["times_applied"] = 0
        next_id += 1

    existing.extend(exceptions)
    save_corrections(existing)

    print(f"\n  Saved {len(exceptions)} new patterns ({len(existing)} total)")
    print(f"  File: {Path.home() / '.pdf-vision' / 'corrections.json'}")


if __name__ == "__main__":
    main()
