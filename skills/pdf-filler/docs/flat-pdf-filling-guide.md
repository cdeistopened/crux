# Flat PDF Filling Guide

How to fill a non-fillable (flat) PDF with text annotations — and get coordinates right the first time.

## The Problem

Many PDFs (like IRS W-9) have **no AcroForm fields**. They're just static drawings. You can't use `fill_form_fields` — you have to draw text on top at exact pixel coordinates.

## The Solution: Content Stream Scanning

Every PDF page is a sequence of drawing commands. The form's visual structure — lines, boxes, labels — is all encoded as geometric primitives. We parse these to find where to place text.

### Step 1: Scan the Content Stream

```python
import re
content = page.get_contents().get_data().decode('latin-1')

# Find all rectangles: x y w h re
rects = re.findall(r'([\d.]+)\s+([\d.]+)\s+([\d.]+)\s+([\d.]+)\s+re', content)
```

This gives you every rectangle on the page — checkboxes, digit input boxes, section borders, etc.

### Step 2: Classify by Size

Rectangle dimensions tell you what kind of form element it is:

| Size (w × h) | Element Type | Example |
|---|---|---|
| 8 × 8 | Checkbox | Filing status, entity type |
| 14.4 × 24 | Digit input box | SSN, EIN digits |
| 36 × 12 | Section marker | Part I, Part II labels |
| Large (w > 100) | Section header/border | "Social security number" header |

```python
for r in rectangles:
    if abs(r.w - 8) < 1 and abs(r.h - 8) < 1:
        # Checkbox
    elif abs(r.w - 14.4) < 2 and abs(r.h - 24) < 2:
        # Digit box
```

### Step 3: Detect Digit Grouping (Dash Separators)

SSN boxes appear in groups of 9 with gaps where dashes go:

```
[417.6] [432.0] [446.4]  gap  [475.2] [489.6]  gap  [518.4] [532.8] [547.2] [561.6]
   5       5       1      -      2       1       -      2       8       9       3
```

Gaps > 10pt between consecutive boxes = dash separator. The pattern `3-2-4` = SSN, `2-7` = EIN.

### Step 4: Extract Text Label Positions

```python
def visitor(text, cm, tm, fontDict, fontSize):
    x, y = tm[4], tm[5]
    # Now you know exactly where each label sits

page.extract_text(visitor_text=visitor)
```

Key labels and their Y-coordinates give you the form layout:

```
y=688.0  "Name of entity/individual..."     ← Line 1 label
y=652.0  "Business name/disregarded..."     ← Line 2 label
y=603.7  Checkboxes (detected by rectangles) ← Line 3a
y=592.5  "Exempt payee code (if any)"       ← Line 4 label
y=508.0  "Address (number, street...)"      ← Line 5 label
y=484.0  "City, state, and ZIP code"        ← Line 6 label
y=460.0  "List account number(s)..."        ← Line 7 label
```

### Step 5: Detect Line Segments with Transforms

**This is the step most parsers get wrong.** Lines in PDF content streams are drawn at local `(0,0)`. The real position comes from the `cm` (concat matrix) transform in the enclosing `q`/`Q` graphics state pair:

```
q 1 0 0 1 543.35 587.97 cm    ← real position: tx=543.35, ty=587.97
0 0 m                          ← local start (0,0) → real (543.35, 587.97)
32.9 0 l                       ← local end (32.9, 0) → real (576.25, 587.97)
S                              ← stroke the line
Q                              ← restore graphics state
```

Parse with this regex to get all line segments with their real coordinates:
```python
pattern = re.compile(
    r'q\s+1\s+0\s+0\s+1\s+([\d.]+)\s+([\d.]+)\s+cm\s+'
    r'([\d.]+)\s+([\d.]+)\s+m\s+'
    r'([\d.]+)\s+([\d.]+)\s+l\s+'
    r'S\s+Q', re.MULTILINE)

for tx, ty, mx, my, lx, ly in pattern.findall(content):
    real_x1, real_y1 = float(tx)+float(mx), float(ty)+float(my)
    real_x2, real_y2 = float(tx)+float(lx), float(ty)+float(ly)
```

If you skip the `cm` transform, every line appears at y=0. This is why naive parsers fail.

### Step 6: Find the Floor (Underline Detection)

**Don't guess coordinates. Detect the floor.**

From each text label, scan downward through horizontal lines to find the underline where text should sit:

```python
def find_floor(h_lines, x, y, x_tolerance=50, max_drop=40):
    candidates = [
        l for l in h_lines
        if l["y"] < y                                      # below the label
        and (y - l["y"]) < max_drop                        # within range
        and l["x1"] - x_tolerance <= x <= l["x2"] + x_tolerance  # overlaps horizontally
    ]
    return max(candidates, key=lambda l: l["y"]) if candidates else None
```

Results on the W-9:
```
"Exempt payee code (if any)"  y=592.5  →  floor=589.0  (underline at y=589)
"Exemption from Foreign..."   y=574.4  →  floor=552.0  (underline at y=552)
"Address (number, street...)" y=508.0  →  floor=492.0
"City, state, and ZIP code"   y=484.0  →  floor=468.0
"List account number(s)..."   y=460.0  →  floor=444.0
"Signature of"                y=204.4  →  floor=192.0
```

**Place text with annotation rect bottom AT the floor y-coordinate.** The text renders upward from there, sitting on the line exactly where a human would write.

For fields in the right sidebar (exempt codes), the underline is a short segment at the right edge of the form. The floor detection finds it automatically — text goes at the floor y, shifted to x where the underline starts.

### Step 6: Build Annotations with Appearance Streams

**This is the critical part most people get wrong.** pypdf's `FreeText()` helper creates annotations *without* appearance streams (`/AP`). Many PDF viewers won't render them.

You must manually build the `/AP` dictionary:

```python
from pypdf.generic import (
    DictionaryObject, DecodedStreamObject, NameObject,
    FloatObject, NumberObject, TextStringObject, ArrayObject
)

# 1. Build the appearance stream (a mini PDF content stream)
ap_content = f"BT\n/Helv {font_size} Tf\n0 g\n2 {offset} Td\n({text}) Tj\nET"

ap_stream = DecodedStreamObject()
ap_stream.set_data(ap_content.encode('latin-1'))
ap_stream["/Type"] = "/XObject"
ap_stream["/Subtype"] = "/Form"
ap_stream["/BBox"] = [0, 0, width, height]
ap_stream["/Resources"] = {"Font": {"Helv": <Helvetica font object>}}

# 2. Attach it to the annotation
annot["/AP"] = {"/N": ap_stream}   # /N = Normal appearance
annot["/DA"] = f"/Helv {font_size} Tf 0 g"  # Default appearance string
annot["/F"] = 4  # Print flag — ensures it prints
annot["/BS"] = {"/W": 0}  # Border width 0 — no visible border
```

Without `/AP`: annotation exists in the file but is invisible.
With `/AP`: renders in every PDF viewer (Preview, Chrome, Acrobat, etc).

## Quick Reference: W-9 Coordinates

| Field | X | Y | Font Size | Notes |
|---|---|---|---|---|
| Line 1 (Name) | 73 | 665 | 12 | |
| Line 2 (Business) | 73 | 637 | 11 | |
| Line 3a (Checkbox) | 74 | 604 | 7 | Place "X" in 8×8 box |
| Exempt payee code | 555 | 583 | 10 | Right sidebar |
| FATCA code | 555 | 545 | 10 | Right sidebar |
| Line 5 (Address) | 73 | 492 | 11 | |
| Line 6 (City/ZIP) | 73 | 470 | 11 | |
| Requester name | 395 | 492 | 9 | Optional right column |
| Requester addr | 395 | 480 | 8 | Optional right column |
| Line 7 (Account) | 73 | 444 | 11 | |
| SSN digits | box_x+1.5 | 398 | 14 | 9 boxes at y=396 |
| EIN digits | box_x+1.5 | 350 | 14 | 9 boxes at y=348 |
| Signature | 150 | 195 | 11 | |
| Date | 470 | 195 | 11 | |

## The Full Pipeline

```
1. Scan content stream  →  find all rectangles (re) + line segments (q cm m l S Q)
2. Classify rectangles  →  8×8=checkbox, 14.4×24=digit box, other=border
3. Group digit boxes    →  detect dash separators by gaps (3-2-4=SSN, 2-7=EIN)
4. Extract text labels  →  visitor pattern for exact (x, y) of every label
5. Resolve line transforms → parse cm matrices to get real-world line positions
6. Find floors          →  for each label, scan DOWN to nearest horizontal line
7. Place text ON floor  →  annotation rect bottom = floor y (text sits on underline)
8. Build /AP streams    →  appearance stream + /Helv font in /Resources
9. Write PDF            →  pypdf writer.write()
```

## Usage

```bash
# Scan only — see what the form looks like
python3 flat-pdf-fill.py --input=form.pdf --scan-only

# Fill from data file
python3 flat-pdf-fill.py --input=form.pdf --output=filled.pdf --data=fill-data.json
```

## Common Pitfalls

1. **No appearance stream** → annotations invisible in most viewers
2. **Wrong Y direction** → PDF Y=0 is bottom of page, not top
3. **Font not declared** → must register /Helv in the AP stream's /Resources
4. **Missing /F flag** → annotation won't print (set /F = 4)
5. **Border width > 0** → ugly boxes around your text (set /BS /W = 0)
