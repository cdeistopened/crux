#!/usr/bin/env python3
"""
flat-pdf-fill.py — Fill a flat (non-fillable) PDF using FreeText annotations.

Scans the PDF content stream for geometric primitives (rectangles, lines)
to detect form structure, then places text annotations at the correct positions.

This handles PDFs that have NO AcroForm fields — like the IRS W-9 — by:
1. Scanning content stream for rectangles (re operator) to find checkboxes and digit boxes
2. Classifying rectangles by size (8x8 = checkbox, 14.4x24 = digit input)
3. Placing FreeText annotations with proper appearance streams

Usage:
    python3 flat-pdf-fill.py --input=form.pdf --output=filled.pdf --data=fill-data.json

fill-data.json format:
    [
      {"type": "text", "x": 73, "y": 665, "w": 320, "h": 16, "text": "John Doe", "font_size": 12},
      {"type": "checkbox", "box_index": 0, "text": "X"},
      {"type": "ssn", "digits": "123456789"},
      ...
    ]

Or use --scan-only to just dump detected form structure.
"""

import argparse
import json
import re
import sys
from collections import defaultdict

import pypdf
from pypdf.generic import (
    ArrayObject, DictionaryObject, FloatObject, NameObject,
    NumberObject, TextStringObject, DecodedStreamObject,
)


def scan_content_stream(page):
    """Extract geometric primitives from the PDF content stream.

    Handles transformed coordinates by parsing q/Q graphics state pairs
    with cm translation matrices. Lines drawn at local (0,0) get their
    real position from the enclosing cm transform.
    """
    content = page.get_contents()
    if content is None:
        return {"rectangles": [], "lines": [], "h_lines": [], "v_lines": []}

    data = content.get_data().decode('latin-1')

    # Find all rectangles: x y w h re
    raw_rects = re.findall(r'([\d.]+)\s+([\d.]+)\s+([\d.]+)\s+([\d.]+)\s+re', data)
    rectangles = [
        {"x": float(x), "y": float(y), "w": float(w), "h": float(h)}
        for x, y, w, h in raw_rects
        if float(w) > 0 and float(h) > 0
    ]

    # Find line segments with their cm transforms.
    # Pattern: q 1 0 0 1 TX TY cm \n 0 0 m \n DX DY l \n S \n Q
    # The cm provides the real-world origin; the m/l are local offsets.
    transformed_pattern = re.compile(
        r'q\s+1\s+0\s+0\s+1\s+([\d.]+)\s+([\d.]+)\s+cm\s+'
        r'([\d.]+)\s+([\d.]+)\s+m\s+'
        r'([\d.]+)\s+([\d.]+)\s+l\s+'
        r'S\s+Q',
        re.MULTILINE
    )

    h_lines = []  # horizontal lines (floors/ceilings)
    v_lines = []  # vertical lines (walls)

    for tx, ty, mx, my, lx, ly in transformed_pattern.findall(data):
        tx, ty = float(tx), float(ty)
        mx, my, lx, ly = float(mx), float(my), float(lx), float(ly)
        x1, y1 = tx + mx, ty + my
        x2, y2 = tx + lx, ty + ly

        if abs(y1 - y2) < 0.5:  # horizontal
            h_lines.append({"y": y1, "x1": min(x1, x2), "x2": max(x1, x2),
                            "len": abs(x2 - x1)})
        elif abs(x1 - x2) < 0.5:  # vertical
            v_lines.append({"x": x1, "y1": min(y1, y2), "y2": max(y1, y2),
                            "len": abs(y2 - y1)})

    h_lines.sort(key=lambda l: -l["y"])
    v_lines.sort(key=lambda l: -l["y2"])

    return {"rectangles": rectangles, "h_lines": h_lines, "v_lines": v_lines}


def find_floor(h_lines, x, y, x_tolerance=50, max_drop=40):
    """From a point (x, y), scan downward to find the nearest horizontal line.

    This is the 'floor' — the underline where text should sit.
    Returns the line dict or None.
    """
    candidates = [
        l for l in h_lines
        if l["y"] < y                          # below the point
        and (y - l["y"]) < max_drop             # not too far down
        and l["x1"] - x_tolerance <= x <= l["x2"] + x_tolerance  # overlaps horizontally
    ]
    if not candidates:
        return None
    # Return the nearest (highest y = closest below)
    return max(candidates, key=lambda l: l["y"])


def find_ceiling(h_lines, x, y, x_tolerance=50, max_rise=40):
    """From a point (x, y), scan upward to find the nearest horizontal line.

    This is the 'ceiling' — the line above where text would hit.
    Returns the line dict or None.
    """
    candidates = [
        l for l in h_lines
        if l["y"] > y
        and (l["y"] - y) < max_rise
        and l["x1"] - x_tolerance <= x <= l["x2"] + x_tolerance
    ]
    if not candidates:
        return None
    return min(candidates, key=lambda l: l["y"])


def classify_rectangles(rectangles):
    """Classify rectangles by size into form element types."""
    checkboxes = []
    digit_boxes = []
    other = []

    for r in rectangles:
        w, h = r["w"], r["h"]
        if abs(w - 8) < 1 and abs(h - 8) < 1:
            checkboxes.append(r)
        elif abs(w - 14.4) < 2 and abs(h - 24) < 2:
            digit_boxes.append(r)
        else:
            other.append(r)

    # Sort checkboxes top-to-bottom, left-to-right
    checkboxes.sort(key=lambda r: (-r["y"], r["x"]))
    # Sort digit boxes top-to-bottom, left-to-right
    digit_boxes.sort(key=lambda r: (-r["y"], r["x"]))

    return {
        "checkboxes": checkboxes,
        "digit_boxes": digit_boxes,
        "other": other,
    }


def group_digit_boxes(digit_boxes, y_tolerance=5, x_gap_threshold=10):
    """Group digit boxes into rows and detect dash separators by gaps."""
    if not digit_boxes:
        return []

    # Group by y-coordinate
    rows = defaultdict(list)
    for box in digit_boxes:
        y_key = round(box["y"] / y_tolerance) * y_tolerance
        rows[y_key].append(box)

    groups = []
    for y_key in sorted(rows.keys(), reverse=True):
        row = sorted(rows[y_key], key=lambda b: b["x"])
        # Detect gaps (dash positions)
        segments = []
        current_segment = [row[0]]
        for i in range(1, len(row)):
            gap = row[i]["x"] - (row[i-1]["x"] + row[i-1]["w"])
            if gap > x_gap_threshold:
                segments.append(current_segment)
                current_segment = [row[i]]
            else:
                current_segment.append(row[i])
        segments.append(current_segment)

        groups.append({
            "y": y_key,
            "boxes": row,
            "segments": segments,
            "segment_lengths": [len(s) for s in segments],
        })

    return groups


def extract_text_positions(page, keywords=None):
    """Extract text positions from the page using visitor pattern."""
    positions = []

    def visitor(text, cm, tm, font_dict, font_size):
        if text and text.strip():
            x, y = tm[4], tm[5]
            t = text.strip()
            if keywords is None or any(kw in t.lower() for kw in keywords):
                positions.append({"x": x, "y": y, "text": t[:80]})

    page.extract_text(visitor_text=visitor)
    return positions


def make_freetext_annotation(writer, page, x, y, w, h, text, font_size=11):
    """Create a FreeText annotation with a proper appearance stream."""
    # Build appearance stream
    # Escape special PDF string characters
    escaped = text.replace('\\', '\\\\').replace('(', '\\(').replace(')', '\\)')
    ap_content = (
        f"BT\n/Helv {font_size} Tf\n0 g\n"
        f"2 {h - font_size - 1:.1f} Td\n({escaped}) Tj\nET"
    )

    ap_stream = DecodedStreamObject()
    ap_stream.set_data(ap_content.encode('latin-1'))
    ap_stream[NameObject("/Type")] = NameObject("/XObject")
    ap_stream[NameObject("/Subtype")] = NameObject("/Form")
    ap_stream[NameObject("/BBox")] = ArrayObject([
        FloatObject(0), FloatObject(0), FloatObject(w), FloatObject(h)
    ])

    # Font resource
    font_dict = DictionaryObject()
    font_dict[NameObject("/Type")] = NameObject("/Font")
    font_dict[NameObject("/Subtype")] = NameObject("/Type1")
    font_dict[NameObject("/BaseFont")] = NameObject("/Helvetica")

    fonts = DictionaryObject()
    fonts[NameObject("/Helv")] = writer._add_object(font_dict)

    resources = DictionaryObject()
    resources[NameObject("/Font")] = fonts
    ap_stream[NameObject("/Resources")] = resources

    ap_ref = writer._add_object(ap_stream)

    # Annotation dictionary
    annot = DictionaryObject()
    annot[NameObject("/Type")] = NameObject("/Annot")
    annot[NameObject("/Subtype")] = NameObject("/FreeText")
    annot[NameObject("/Rect")] = ArrayObject([
        FloatObject(x), FloatObject(y), FloatObject(x + w), FloatObject(y + h)
    ])
    annot[NameObject("/Contents")] = TextStringObject(text)
    annot[NameObject("/DA")] = TextStringObject(f"/Helv {font_size} Tf 0 g")
    annot[NameObject("/F")] = NumberObject(4)  # Print flag
    annot[NameObject("/BS")] = DictionaryObject({NameObject("/W"): NumberObject(0)})
    annot[NameObject("/Border")] = ArrayObject([
        NumberObject(0), NumberObject(0), NumberObject(0)
    ])

    ap_dict = DictionaryObject()
    ap_dict[NameObject("/N")] = ap_ref
    annot[NameObject("/AP")] = ap_dict

    annot_ref = writer._add_object(annot)

    if "/Annots" not in page:
        page[NameObject("/Annots")] = ArrayObject()
    page[NameObject("/Annots")].append(annot_ref)


def fill_digits_in_boxes(writer, page, boxes, digits, font_size=14):
    """Place individual digits into detected digit boxes."""
    for box, digit in zip(boxes, digits):
        make_freetext_annotation(
            writer, page,
            x=box["x"] + 1.5,
            y=box["y"] + 2,
            w=11,
            h=20,
            text=digit,
            font_size=font_size,
        )


def fill_checkbox(writer, page, checkbox, mark="X", font_size=7):
    """Place a check mark in a detected checkbox."""
    make_freetext_annotation(
        writer, page,
        x=checkbox["x"] + 0.5,
        y=checkbox["y"],
        w=7,
        h=8,
        text=mark,
        font_size=font_size,
    )


def scan_only(input_path, page_num=0):
    """Scan and print form structure without filling."""
    reader = pypdf.PdfReader(input_path)
    page = reader.pages[page_num]

    mediabox = page.mediabox
    print(f"Page {page_num}: {float(mediabox.width):.1f} x {float(mediabox.height):.1f}")

    geo = scan_content_stream(page)
    classified = classify_rectangles(geo["rectangles"])

    print(f"\nCheckboxes ({len(classified['checkboxes'])}):")
    for i, cb in enumerate(classified["checkboxes"]):
        print(f"  [{i}] x={cb['x']:.1f} y={cb['y']:.1f}")

    digit_groups = group_digit_boxes(classified["digit_boxes"])
    print(f"\nDigit box groups ({len(digit_groups)}):")
    for g in digit_groups:
        segs = "-".join(str(n) for n in g["segment_lengths"])
        print(f"  y={g['y']} boxes={len(g['boxes'])} pattern={segs}")
        for box in g["boxes"]:
            print(f"    x={box['x']:.1f} y={box['y']:.1f} w={box['w']:.1f} h={box['h']:.1f}")

    if classified["other"]:
        print(f"\nOther rectangles ({len(classified['other'])}):")
        for r in classified["other"]:
            print(f"  x={r['x']:.1f} y={r['y']:.1f} w={r['w']:.1f} h={r['h']:.1f}")

    # Horizontal lines (floors/ceilings)
    print(f"\nHorizontal lines ({len(geo['h_lines'])}):")
    for l in geo["h_lines"]:
        print(f"  y={l['y']:.1f}  x={l['x1']:.1f}→{l['x2']:.1f}  len={l['len']:.1f}")

    # Text labels near form elements
    labels = extract_text_positions(page, keywords=[
        'name', 'address', 'city', 'account', 'exempt', 'requester',
        'sign', 'date', 'number', 'business', 'social', 'employer',
    ])
    print(f"\nKey text labels ({len(labels)}):")
    for lbl in sorted(labels, key=lambda l: -l["y"]):
        # For each label, find its floor
        floor = find_floor(geo["h_lines"], lbl["x"], lbl["y"])
        floor_str = f" floor={floor['y']:.1f}" if floor else " floor=none"
        print(f"  y={lbl['y']:.1f} x={lbl['x']:.1f}{floor_str} '{lbl['text']}'")


def fill_from_data(input_path, output_path, data_path, page_num=0):
    """Fill a flat PDF from a JSON data file."""
    reader = pypdf.PdfReader(input_path)
    writer = pypdf.PdfWriter()
    writer.append(reader)

    page = writer.pages[page_num]

    # Scan form structure
    geo = scan_content_stream(reader.pages[page_num])
    classified = classify_rectangles(geo["rectangles"])
    digit_groups = group_digit_boxes(classified["digit_boxes"])

    with open(data_path) as f:
        fill_data = json.load(f)

    for item in fill_data:
        item_type = item.get("type", "text")

        if item_type == "text":
            make_freetext_annotation(
                writer, page,
                x=item["x"], y=item["y"],
                w=item.get("w", 300), h=item.get("h", 14),
                text=item["text"],
                font_size=item.get("font_size", 11),
            )

        elif item_type == "checkbox":
            idx = item.get("box_index", 0)
            if idx < len(classified["checkboxes"]):
                fill_checkbox(writer, page, classified["checkboxes"][idx],
                              mark=item.get("text", "X"))

        elif item_type == "digits":
            group_idx = item.get("group_index", 0)
            if group_idx < len(digit_groups):
                boxes = digit_groups[group_idx]["boxes"]
                fill_digits_in_boxes(writer, page, boxes, item["digits"],
                                     font_size=item.get("font_size", 14))

    writer.write(output_path)
    print(f"Written {output_path}")


def main():
    parser = argparse.ArgumentParser(description="Fill flat PDFs with FreeText annotations")
    parser.add_argument("--input", required=True, help="Input PDF path")
    parser.add_argument("--output", help="Output PDF path")
    parser.add_argument("--data", help="JSON fill data file")
    parser.add_argument("--page", type=int, default=0, help="Page number (0-indexed)")
    parser.add_argument("--scan-only", action="store_true", help="Just scan and print structure")
    args = parser.parse_args()

    if args.scan_only:
        scan_only(args.input, args.page)
    elif args.data and args.output:
        fill_from_data(args.input, args.output, args.data, args.page)
    else:
        parser.print_help()
        sys.exit(1)


if __name__ == "__main__":
    main()
