#!/usr/bin/env python3
"""
visualize-fields.py — TDD tool that shows exactly what the AI sees.

For any PDF (fillable or flat), detects all available fields and renders
a visual overlay showing:
  - RED boxes: AcroForm fillable fields (with field_id labels)
  - BLUE boxes: detected checkboxes (from content stream geometry)
  - GREEN boxes: detected digit input boxes (SSN/EIN)
  - ORANGE lines: detected floor lines (underlines where text sits)
  - PURPLE labels: text labels with floor assignments

Outputs a PNG image per page with all overlays drawn.

Usage:
    python3 visualize-fields.py --input=form.pdf --output-dir=/tmp/field-viz/
    python3 visualize-fields.py --input=form.pdf --output-dir=/tmp/field-viz/ --page=1
"""

import argparse
import json
import math
import os
import re
import sys
from collections import defaultdict

try:
    import pypdf
    from pypdf import PdfReader
except ImportError:
    print("ERROR: pypdf required. Install with: pip install pypdf")
    sys.exit(1)

try:
    from PIL import Image, ImageDraw, ImageFont
except ImportError:
    print("ERROR: Pillow required. Install with: pip install Pillow")
    sys.exit(1)

# ── Content stream scanning (from flat-pdf-fill.py) ──────────────────────

def scan_content_stream(page):
    """Extract geometric primitives from PDF content stream."""
    content = page.get_contents()
    if content is None:
        return {"rectangles": [], "h_lines": [], "v_lines": []}

    data = content.get_data().decode('latin-1')

    # Rectangles: x y w h re
    raw_rects = re.findall(r'([\d.]+)\s+([\d.]+)\s+([\d.]+)\s+([\d.]+)\s+re', data)
    rectangles = [
        {"x": float(x), "y": float(y), "w": float(w), "h": float(h)}
        for x, y, w, h in raw_rects
        if float(w) > 0 and float(h) > 0
    ]

    # Line segments with cm transforms: q 1 0 0 1 TX TY cm ... m ... l ... S Q
    pattern = re.compile(
        r'q\s+1\s+0\s+0\s+1\s+([\d.]+)\s+([\d.]+)\s+cm\s+'
        r'([\d.]+)\s+([\d.]+)\s+m\s+'
        r'([\d.]+)\s+([\d.]+)\s+l\s+'
        r'S\s+Q',
        re.MULTILINE
    )

    h_lines = []
    v_lines = []
    for tx, ty, mx, my, lx, ly in pattern.findall(data):
        tx, ty = float(tx), float(ty)
        x1, y1 = tx + float(mx), ty + float(my)
        x2, y2 = tx + float(lx), ty + float(ly)
        if abs(y1 - y2) < 0.5:
            h_lines.append({"y": y1, "x1": min(x1, x2), "x2": max(x1, x2), "len": abs(x2 - x1)})
        elif abs(x1 - x2) < 0.5:
            v_lines.append({"x": x1, "y1": min(y1, y2), "y2": max(y1, y2), "len": abs(y2 - y1)})

    h_lines.sort(key=lambda l: -l["y"])
    return {"rectangles": rectangles, "h_lines": h_lines, "v_lines": v_lines}


def classify_rectangles(rectangles):
    """Classify by size: checkbox, digit box, other."""
    checkboxes, digit_boxes, other = [], [], []
    for r in rectangles:
        w, h = r["w"], r["h"]
        if abs(w - 8) < 2 and abs(h - 8) < 2:
            checkboxes.append(r)
        elif abs(w - 14.4) < 3 and abs(h - 24) < 3:
            digit_boxes.append(r)
        else:
            other.append(r)
    checkboxes.sort(key=lambda r: (-r["y"], r["x"]))
    digit_boxes.sort(key=lambda r: (-r["y"], r["x"]))
    return {"checkboxes": checkboxes, "digit_boxes": digit_boxes, "other": other}


def find_floor(h_lines, x, y, x_tolerance=50, max_drop=40):
    """From (x, y), scan down to find nearest horizontal line (underline)."""
    candidates = [
        l for l in h_lines
        if l["y"] < y and (y - l["y"]) < max_drop
        and l["x1"] - x_tolerance <= x <= l["x2"] + x_tolerance
    ]
    return max(candidates, key=lambda l: l["y"]) if candidates else None


def extract_text_positions(page):
    """Extract all text positions via visitor pattern."""
    positions = []
    def visitor(text, cm, tm, font_dict, font_size):
        if text and text.strip():
            positions.append({"x": tm[4], "y": tm[5], "text": text.strip()[:60]})
    page.extract_text(visitor_text=visitor)
    return positions


# ── AcroForm field extraction ─────────────────────────────────────────────

def get_acroform_fields(reader, page_index):
    """Extract AcroForm fields for a specific page."""
    fields = []
    page = reader.pages[page_index]
    if "/Annots" not in page:
        return fields

    for annot_ref in page["/Annots"]:
        annot = annot_ref.get_object()
        subtype = annot.get("/Subtype")
        if subtype != "/Widget":
            continue

        rect = annot.get("/Rect")
        if not rect:
            continue

        # Get field name
        field_name = None
        obj = annot
        parts = []
        while obj:
            t = obj.get("/T")
            if t:
                parts.append(str(t))
            obj = obj.get("/Parent")
        if parts:
            field_name = ".".join(reversed(parts))

        # Get field type
        ft = None
        obj = annot
        while obj and not ft:
            ft = obj.get("/FT")
            obj = obj.get("/Parent")

        field_type = "unknown"
        if ft == "/Tx":
            field_type = "text"
        elif ft == "/Btn":
            field_type = "checkbox"
        elif ft == "/Ch":
            field_type = "choice"

        fields.append({
            "name": field_name or "unnamed",
            "type": field_type,
            "rect": [float(r) for r in rect],
        })

    return fields


# ── PDF to image conversion ───────────────────────────────────────────────

def pdf_page_to_image(pdf_path, page_index, dpi=150):
    """Convert a PDF page to a PIL Image using pdf2image or sips fallback."""
    try:
        from pdf2image import convert_from_path
        images = convert_from_path(pdf_path, first_page=page_index + 1,
                                    last_page=page_index + 1, dpi=dpi)
        return images[0]
    except ImportError:
        pass

    # Fallback: use macOS sips + Preview rendering
    import subprocess
    import tempfile

    # Use Quartz/CoreGraphics via Python or sips
    # Actually use the `convert` or `pdftoppm` if available
    try:
        with tempfile.TemporaryDirectory() as tmpdir:
            out_path = os.path.join(tmpdir, "page.png")
            subprocess.run([
                "pdftoppm", "-png", "-f", str(page_index + 1),
                "-l", str(page_index + 1), "-r", str(dpi),
                "-singlefile", pdf_path, os.path.join(tmpdir, "page")
            ], check=True, capture_output=True)
            return Image.open(out_path)
    except (FileNotFoundError, subprocess.CalledProcessError):
        pass

    # Last resort: create a blank white image at the right dimensions
    reader = PdfReader(pdf_path)
    page = reader.pages[page_index]
    w = float(page.mediabox.width) * dpi / 72
    h = float(page.mediabox.height) * dpi / 72
    img = Image.new("RGB", (int(w), int(h)), "white")
    return img


# ── Coordinate transforms ────────────────────────────────────────────────

def pdf_to_image_coords(pdf_x, pdf_y, pdf_w, pdf_h, img_w, img_h):
    """Convert PDF coordinates (origin bottom-left) to image (origin top-left)."""
    scale_x = img_w / pdf_w
    scale_y = img_h / pdf_h
    ix = pdf_x * scale_x
    iy = (pdf_h - pdf_y) * scale_y  # flip Y
    return ix, iy


def pdf_rect_to_image(rect, pdf_w, pdf_h, img_w, img_h):
    """Convert PDF rect [x1, y1, x2, y2] to image coords [left, top, right, bottom]."""
    x1, y1, x2, y2 = rect
    ix1, iy1 = pdf_to_image_coords(x1, y2, pdf_w, pdf_h, img_w, img_h)  # top-left
    ix2, iy2 = pdf_to_image_coords(x2, y1, pdf_w, pdf_h, img_w, img_h)  # bottom-right
    return [min(ix1, ix2), min(iy1, iy2), max(ix1, ix2), max(iy1, iy2)]


# ── Main visualization ───────────────────────────────────────────────────

def visualize_page(pdf_path, page_index, output_path, dpi=150):
    """Generate a visualization image for one PDF page."""
    reader = PdfReader(pdf_path)
    page = reader.pages[page_index]
    pdf_w = float(page.mediabox.width)
    pdf_h = float(page.mediabox.height)

    # Render page to image
    img = pdf_page_to_image(pdf_path, page_index, dpi)
    img_w, img_h = img.size

    # Create overlay
    overlay = Image.new("RGBA", (img_w, img_h), (0, 0, 0, 0))
    draw = ImageDraw.Draw(overlay)

    # Try to get a font for labels
    try:
        font = ImageFont.truetype("/System/Library/Fonts/Helvetica.ttc", size=11)
        font_small = ImageFont.truetype("/System/Library/Fonts/Helvetica.ttc", size=9)
    except (OSError, IOError):
        font = ImageFont.load_default()
        font_small = font

    stats = {"acroform": 0, "checkboxes": 0, "digit_boxes": 0, "h_lines": 0, "labels": 0}

    # ── 1. AcroForm fields (RED) ──
    acro_fields = get_acroform_fields(reader, page_index)
    for field in acro_fields:
        rect = pdf_rect_to_image(field["rect"], pdf_w, pdf_h, img_w, img_h)
        draw.rectangle(rect, outline=(255, 0, 0, 200), width=2)
        # Label
        short = field["name"].split(".")[-1] if "." in field["name"] else field["name"]
        label = f"{short} ({field['type']})"
        draw.text((rect[0], rect[1] - 12), label, fill=(255, 0, 0, 255), font=font_small)
        stats["acroform"] += 1

    # ── 2. Content stream geometry ──
    geo = scan_content_stream(page)
    classified = classify_rectangles(geo["rectangles"])

    # Checkboxes (BLUE)
    for i, cb in enumerate(classified["checkboxes"]):
        r = [cb["x"], cb["y"], cb["x"] + cb["w"], cb["y"] + cb["h"]]
        ir = pdf_rect_to_image(r, pdf_w, pdf_h, img_w, img_h)
        draw.rectangle(ir, outline=(0, 100, 255, 200), width=2)
        draw.text((ir[2] + 2, ir[1]), f"CB[{i}]", fill=(0, 100, 255, 255), font=font_small)
        stats["checkboxes"] += 1

    # Digit boxes (GREEN)
    for i, db in enumerate(classified["digit_boxes"]):
        r = [db["x"], db["y"], db["x"] + db["w"], db["y"] + db["h"]]
        ir = pdf_rect_to_image(r, pdf_w, pdf_h, img_w, img_h)
        draw.rectangle(ir, outline=(0, 180, 0, 200), width=2)
        stats["digit_boxes"] += 1

    # Group digit boxes to show patterns
    from collections import defaultdict as dd
    digit_rows = dd(list)
    for db in classified["digit_boxes"]:
        y_key = round(db["y"] / 5) * 5
        digit_rows[y_key].append(db)
    for y_key, boxes in digit_rows.items():
        boxes.sort(key=lambda b: b["x"])
        segments = []
        seg = [boxes[0]]
        for j in range(1, len(boxes)):
            gap = boxes[j]["x"] - (boxes[j-1]["x"] + boxes[j-1]["w"])
            if gap > 10:
                segments.append(seg)
                seg = [boxes[j]]
            else:
                seg.append(boxes[j])
        segments.append(seg)
        pattern = "-".join(str(len(s)) for s in segments)
        # Label the group
        first_box = boxes[0]
        r = [first_box["x"], first_box["y"] + first_box["h"] + 2,
             first_box["x"] + 80, first_box["y"] + first_box["h"] + 2]
        ir = pdf_rect_to_image(r, pdf_w, pdf_h, img_w, img_h)
        pattern_label = f"DIGITS: {pattern}"
        if pattern == "3-2-4":
            pattern_label += " (SSN)"
        elif pattern == "2-7":
            pattern_label += " (EIN)"
        draw.text((ir[0], ir[1]), pattern_label, fill=(0, 180, 0, 255), font=font_small)

    # Horizontal lines / floors (ORANGE)
    for hl in geo["h_lines"]:
        if hl["len"] > 20:  # skip tiny lines
            p1 = pdf_to_image_coords(hl["x1"], hl["y"], pdf_w, pdf_h, img_w, img_h)
            p2 = pdf_to_image_coords(hl["x2"], hl["y"], pdf_w, pdf_h, img_w, img_h)
            draw.line([p1, p2], fill=(255, 140, 0, 150), width=2)
            stats["h_lines"] += 1

    # ── 3. Text labels with floor assignments (PURPLE) ──
    text_positions = extract_text_positions(page)
    # Only show key form labels, not all text
    form_keywords = ['name', 'address', 'city', 'account', 'exempt', 'requester',
                     'sign', 'date', 'number', 'business', 'social', 'employer',
                     'filing', 'status', 'income', 'tax', 'dependent', 'spouse']
    for tp in text_positions:
        if any(kw in tp["text"].lower() for kw in form_keywords):
            floor = find_floor(geo["h_lines"], tp["x"], tp["y"])
            pos = pdf_to_image_coords(tp["x"], tp["y"], pdf_w, pdf_h, img_w, img_h)
            floor_label = f" →floor={floor['y']:.0f}" if floor else ""
            draw.text((pos[0], pos[1] - 2), f"⌊{tp['text'][:30]}{floor_label}",
                      fill=(140, 0, 200, 200), font=font_small)
            stats["labels"] += 1

            # Draw a line from label to its floor
            if floor:
                floor_pos = pdf_to_image_coords(tp["x"], floor["y"], pdf_w, pdf_h, img_w, img_h)
                draw.line([pos, floor_pos], fill=(140, 0, 200, 80), width=1)

    # Composite overlay onto image
    img = img.convert("RGBA")
    img = Image.alpha_composite(img, overlay)
    img = img.convert("RGB")
    img.save(output_path)

    return stats


def main():
    parser = argparse.ArgumentParser(description="Visualize all detectable PDF form fields")
    parser.add_argument("--input", required=True, help="Input PDF path")
    parser.add_argument("--output-dir", required=True, help="Output directory for visualization PNGs")
    parser.add_argument("--page", type=int, help="Single page to visualize (1-indexed)")
    parser.add_argument("--dpi", type=int, default=150, help="Render DPI (default 150)")
    args = parser.parse_args()

    os.makedirs(args.output_dir, exist_ok=True)

    reader = PdfReader(args.input)
    total_pages = len(reader.pages)

    if args.page:
        pages = [args.page - 1]
    else:
        pages = range(total_pages)

    print(f"PDF: {args.input} ({total_pages} pages)")
    print(f"Legend: RED=AcroForm | BLUE=checkbox | GREEN=digit box | ORANGE=floor line | PURPLE=label+floor")
    print()

    total_stats = defaultdict(int)
    for page_idx in pages:
        basename = os.path.splitext(os.path.basename(args.input))[0]
        output_path = os.path.join(args.output_dir, f"{basename}_p{page_idx + 1}_fields.png")
        stats = visualize_page(args.input, page_idx, output_path, args.dpi)
        print(f"  Page {page_idx + 1}: {output_path}")
        for k, v in stats.items():
            print(f"    {k}: {v}")
            total_stats[k] += v
        print()

    print(f"TOTAL across {len(list(pages))} page(s):")
    for k, v in total_stats.items():
        print(f"  {k}: {v}")


if __name__ == "__main__":
    main()
