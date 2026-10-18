"""
PDFpack Golden Corpus Generator
Generates reproducible synthetic test documents matching Docs/Architecture.md:
- Digital specs with native vector text
- Mixed pages with embedded line codes
- Large format A0/A1 drawings (tiling test)
- Lookalike confusion test cases (PT O01A vs PT 001A)
"""

import os
from pathlib import Path
import fitz  # PyMuPDF
from PIL import Image, ImageDraw, ImageFont


CORPUS_DIR = Path(__file__).parent / "corpus"
CORPUS_DIR.mkdir(parents=True, exist_ok=True)


def create_digital_sample_pdf() -> Path:
    """Creates a multi-page digital PDF with embedded native fonts and industrial tags."""
    pdf_path = CORPUS_DIR / "digital_sample.pdf"
    doc = fitz.open()

    # Page 1: Datasheet with Suction Transmitter
    p1 = doc.new_page(width=612, height=792)  # Letter
    p1.insert_text(
        (50, 70),
        "FACILITY SPECIFICATION: HYDROCARBON PROCESSING UNIT 4B",
        fontsize=14,
    )
    p1.insert_text(
        (50, 120),
        "SUCTION LINE TRANSMITTER [PT-001A] SPEC CLASS 300 FLANGED",
        fontsize=11,
    )
    p1.insert_text(
        (50, 150),
        "RELATED ADJACENT BYPASS TRANSMITTER [PT-001AB] - DO NOT CONFLATE",
        fontsize=10,
    )
    p1.insert_text(
        (50, 180),
        "SUB-ASSEMBLY TRANSMITTER [PT-001A-1] AUXILIARY TAP",
        fontsize=10,
    )
    p1.insert_text(
        (50, 210),
        "PRIMARY HEADER TRANSMITTER [10-PT-001A] INLET SECTION",
        fontsize=10,
    )

    # Page 2: Instrument Index
    p2 = doc.new_page(width=612, height=792)
    p2.insert_text((50, 70), "INSTRUMENT INDEX & VALVE SCHEDULE", fontsize=14)
    p2.insert_text(
        (50, 120),
        "TAG NUMBER       SERVICE DESCRIPTION         PID REF",
        fontsize=10,
    )
    p2.insert_text(
        (50, 140),
        "10-FV-102B       FEEDWATER CONTROL VALVE     PID-4001",
        fontsize=10,
    )
    p2.insert_text(
        (50, 160),
        "TIC-4001         COLUMN TEMPERATURE IND      PID-4002",
        fontsize=10,
    )
    p2.insert_text(
        (50, 180),
        "PT 001A          SUCTION TRANSMITTER         PID-04B",
        fontsize=10,
    )

    # Page 3: Calibration Certificate
    p3 = doc.new_page(width=612, height=792)
    p3.insert_text((50, 70), "CALIBRATION CERTIFICATE - TRANSMITTER PT_001A", fontsize=14)
    p3.insert_text((50, 120), "SERIAL NUMBER: SN-98234-AX", fontsize=10)
    p3.insert_text((50, 140), "CALIBRATION RANGE: 0 - 25.0 BAR GAUGE", fontsize=10)
    p3.insert_text((50, 160), "ACCEPTED BY INSPECTION AUTHORITY: PASSED", fontsize=10)

    doc.save(str(pdf_path))
    doc.close()
    return pdf_path


def create_scanned_ocr_sample_pdf() -> Path:
    """Creates a scanned raster PDF with rendered text to test OCR and character confusion."""
    pdf_path = CORPUS_DIR / "scanned_sample.pdf"
    img_w, img_h = 2480, 3508  # A4 at 300 DPI

    img = Image.new("RGB", (img_w, img_h), color=(255, 255, 255))
    draw = ImageDraw.Draw(img)

    # Draw border simulating scanned document
    draw.rectangle([100, 100, img_w - 100, img_h - 100], outline=(180, 180, 180), width=3)

    # Draw heading and tags
    # Notice: we introduce intentional lookalike confusion 'PT O01A' on line 3
    draw.text((200, 300), "VENDOR DATA SHEET - SCAN REPRODUCTION", fill=(20, 20, 20))
    draw.text((200, 600), "FIELD TAG: PT 001A", fill=(10, 10, 10))
    draw.text((200, 800), "WIRING DIAGRAM CAB-2: PT O01A TO PLC RACK 3", fill=(10, 10, 10))
    draw.text((200, 1000), "CONTROL LOOP 10-FV-102B ELEVATION 14.2M", fill=(10, 10, 10))

    img_path = CORPUS_DIR / "temp_scan.png"
    img.save(str(img_path), "PNG")

    doc = fitz.open()
    # A4 standard points: 595.3 x 841.9
    page = doc.new_page(width=595.3, height=841.9)
    page.insert_image(page.rect, filename=str(img_path))
    doc.save(str(pdf_path))
    doc.close()

    if img_path.exists():
        img_path.unlink()

    return pdf_path


def create_large_a0_drawing_pdf() -> Path:
    """Creates an A0 Large-Format Engineering P&ID Drawing (33.1 x 46.8 inches = 2384 x 3370 points)."""
    pdf_path = CORPUS_DIR / "a0_drawing_sample.pdf"
    doc = fitz.open()

    # ISO A0 dimensions: 841 x 1189 mm -> 2383.94 x 3370.39 points
    p_a0 = doc.new_page(width=2383.94, height=3370.39)

    # Draw drawing title block at bottom right
    p_a0.draw_rect(
        fitz.Rect(1800, 3000, 2300, 3300),
        color=(0, 0, 0),
        width=2,
    )
    p_a0.insert_text(
        (1820, 3050),
        "PROJECT: OFFSHORE PLATFORM PIPING & INSTRUMENTATION DIAGRAM",
        fontsize=16,
    )
    p_a0.insert_text(
        (1820, 3080),
        "DRAWING NO: PID-HPU-04-B-REV3",
        fontsize=14,
    )

    # Draw piping runs and tags across the drawing
    p_a0.insert_text(
        (450, 800),
        "LINE: 10\"-C30-PT-001A-CS SUCTION",
        fontsize=12,
    )
    p_a0.insert_text(
        (1200, 1400),
        "LINE: 6\"-C30-10-FV-102B-SS BYPASS",
        fontsize=12,
    )

    doc.save(str(pdf_path))
    doc.close()
    return pdf_path


if __name__ == "__main__":
    p1 = create_digital_sample_pdf()
    print(f"Generated: {p1}")
    p2 = create_scanned_ocr_sample_pdf()
    print(f"Generated: {p2}")
    p3 = create_large_a0_drawing_pdf()
    print(f"Generated: {p3}")
