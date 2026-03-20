#!/usr/bin/env python3
"""
Config loader — Parse SKILL.md for ~~value~~ customization points
and load/match continual learning corrections.
"""

import re
import json
from pathlib import Path
from typing import Optional


SKILL_MD = Path(__file__).parent.parent / "SKILL.md"
CORRECTIONS_DIR = Path.home() / ".pdf-vision"
CORRECTIONS_FILE = CORRECTIONS_DIR / "corrections.json"

# Sections to parse for ~~ values (avoid the table in "How It Works")
CUSTOMIZATION_SECTIONS = {"Customization Points", "Domain Presets"}


def load_skill_config(skill_md_path: Optional[str] = None) -> dict:
    """Parse SKILL.md for ~~value~~ customization points.

    Returns dict with:
        models: {clean, standard, hard, critical}
        chunk_size: int
        min_confidence: float
        human_review_threshold: float
        boundary_smoothing: bool
        domains: {legal: {enabled, instructions}, ...}
    """
    path = Path(skill_md_path) if skill_md_path else SKILL_MD
    if not path.exists():
        return _defaults()

    text = path.read_text()
    config = _defaults()

    # Find only Customization Points and Domain Presets sections
    current_section = None
    for line in text.split("\n"):
        # Track which ## section we're in
        header_match = re.match(r"^##\s+(.+)", line)
        if header_match:
            current_section = header_match.group(1).strip()
            continue

        if current_section not in CUSTOMIZATION_SECTIONS:
            continue

        # Parse ~~value~~ patterns
        match = re.match(r"^[-*]?\s*(.+?):\s*~~(.+?)~~", line)
        if not match:
            continue

        key, value = match.group(1).strip(), match.group(2).strip()

        # Model mappings
        if "model" in key.lower():
            if "clean" in key.lower():
                config["models"]["clean"] = value
            elif "all other" in key.lower() or "default" in key.lower():
                config["models"]["standard"] = value
                config["models"]["hard"] = value
                config["models"]["critical"] = value
            elif "standard" in key.lower():
                config["models"]["standard"] = value
            elif "hard" in key.lower():
                config["models"]["hard"] = value
            elif "critical" in key.lower():
                config["models"]["critical"] = value
        # Thresholds
        elif "chunk size" in key.lower():
            num = re.search(r"(\d+)", value)
            if num:
                config["chunk_size"] = int(num.group(1))
        elif "min confidence" in key.lower() or "confidence threshold" in key.lower():
            num = re.search(r"([\d.]+)", value)
            if num:
                config["min_confidence"] = float(num.group(1))
        elif "human review" in key.lower() or "review below" in key.lower():
            num = re.search(r"([\d.]+)", value)
            if num:
                config["human_review_threshold"] = float(num.group(1))
        elif "boundary" in key.lower() or "smoothing" in key.lower():
            config["boundary_smoothing"] = value.lower() in ("enabled", "true", "yes", "on")
        # Domain presets
        elif current_section == "Domain Presets":
            domain_name = key.split(":")[0].strip().lower() if ":" in key else key.lower()
            enabled = value.lower() in ("enabled", "true", "yes", "on")
            # Extract instructions from the rest of the line after ~~value~~
            instructions_match = re.search(r"~~.+?~~\s*[—-]\s*(.+)", line)
            instructions = instructions_match.group(1).strip() if instructions_match else ""
            config["domains"][domain_name] = {"enabled": enabled, "instructions": instructions}

    return config


def _defaults() -> dict:
    return {
        "models": {
            "clean": "gemini-2.5-flash-lite",
            "standard": "gemini-3.1-flash-lite-preview",
            "hard": "gemini-3.1-flash-lite-preview",
            "critical": "gemini-3.1-flash-lite-preview",
        },
        "chunk_size": 15,
        "min_confidence": 0.7,
        "human_review_threshold": 0.6,
        "boundary_smoothing": True,
        "domains": {},
    }


def load_corrections(path: Optional[str] = None) -> list:
    """Load corrections from ~/.pdf-vision/corrections.json."""
    corrections_path = Path(path) if path else CORRECTIONS_FILE
    if not corrections_path.exists():
        return []
    try:
        with open(corrections_path) as f:
            return json.load(f)
    except (json.JSONDecodeError, IOError):
        return []


def save_corrections(corrections: list, path: Optional[str] = None):
    """Save corrections to ~/.pdf-vision/corrections.json."""
    corrections_path = Path(path) if path else CORRECTIONS_FILE
    corrections_path.parent.mkdir(parents=True, exist_ok=True)
    with open(corrections_path, "w") as f:
        json.dump(corrections, f, indent=2)


def match_corrections(corrections: list, analysis: dict) -> list:
    """Filter corrections matching document features. Cap at 10."""
    if not corrections:
        return []

    doc_type = analysis.get("document_type", "").lower()
    features = set()
    if analysis.get("has_tables"):
        features.add("tables")
    if analysis.get("has_two_columns"):
        features.add("two-column")
    if analysis.get("has_footnotes"):
        features.add("footnotes")
    if analysis.get("has_flowcharts"):
        features.add("flowcharts")
    if analysis.get("is_scanned"):
        features.add("scanned")
    if analysis.get("has_handwriting"):
        features.add("handwriting")

    matched = []
    for exc in corrections:
        # Match on document_type AND at least one layout feature
        exc_type = exc.get("document_type", "").lower()
        exc_features = set(exc.get("layout_features", []))

        type_match = not exc_type or exc_type == "any" or exc_type in doc_type or doc_type in exc_type
        feature_match = not exc_features or "any" in exc_features or bool(exc_features & features)

        if type_match and feature_match:
            matched.append(exc)

    # Sort by times_applied (most used first), cap at 10
    matched.sort(key=lambda x: x.get("times_applied", 0), reverse=True)
    return matched[:10]


def get_domain_instructions(config: dict) -> str:
    """Get prompt additions for enabled domains."""
    instructions = []
    for domain, settings in config.get("domains", {}).items():
        if settings.get("enabled") and settings.get("instructions"):
            instructions.append(f"- **{domain.title()}**: {settings['instructions']}")

    if not instructions:
        return ""

    return "\n\n## Domain-Specific Instructions\n" + "\n".join(instructions)
