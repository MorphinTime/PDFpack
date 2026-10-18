"""
Unit tests for PDFpack Affine Coordinate Transformation Engine.
Verifies Docs/Architecture.md Section 3.3.
"""

import pytest
from pdfpack_common.coordinates import (
    CoordinateTransform,
    calculate_iou,
    deduplicate_spatial_regions,
)
from pdfpack_common.models import BoundingBox


def test_coordinate_transform_0_deg():
    """
    Test 0 degree rotation:
    Standard Letter page (612 x 792 points) at 300 DPI.
    Scale s = 72 / 300 = 0.24.
    """
    transform = CoordinateTransform(
        page_width_points=612.0,
        page_height_points=792.0,
        rotation_degrees=0,
        dpi=300,
        crop_x=0.0,
        crop_y=0.0,
    )

    # Top-left corner of image (0, 0) should map to top-left of PDF page:
    # X_pdf = 0, Y_pdf = 792
    x_pdf, y_pdf = transform.point_pixel_to_pdf(0, 0)
    assert pytest.approx(x_pdf, 0.01) == 0.0
    assert pytest.approx(y_pdf, 0.01) == 792.0

    # Bottom-right corner at 300 DPI: (612/0.24, 792/0.24) = (2550, 3300) pixels
    # should map to (612, 0)
    x_pdf_br, y_pdf_br = transform.point_pixel_to_pdf(2550, 3300)
    assert pytest.approx(x_pdf_br, 0.1) == 612.0
    assert pytest.approx(y_pdf_br, 0.1) == 0.0

    # Round trip test for point
    px, py = transform.point_pdf_to_pixel(x_pdf_br, y_pdf_br)
    assert pytest.approx(px, 0.1) == 2550.0
    assert pytest.approx(py, 0.1) == 3300.0


def test_coordinate_transform_90_deg():
    """Test 90 degree rotation."""
    transform = CoordinateTransform(
        page_width_points=612.0,
        page_height_points=792.0,
        rotation_degrees=90,
        dpi=300,
    )

    # In 90 degree: X_pdf = s * y_p, Y_pdf = s * x_p
    x_pdf, y_pdf = transform.point_pixel_to_pdf(100, 200)
    s = 72.0 / 300.0
    assert pytest.approx(x_pdf, 0.01) == s * 200
    assert pytest.approx(y_pdf, 0.01) == s * 100

    # Round trip
    px, py = transform.point_pdf_to_pixel(x_pdf, y_pdf)
    assert pytest.approx(px, 0.01) == 100.0
    assert pytest.approx(py, 0.01) == 200.0


def test_coordinate_transform_180_deg():
    """Test 180 degree rotation."""
    transform = CoordinateTransform(
        page_width_points=612.0,
        page_height_points=792.0,
        rotation_degrees=180,
        dpi=300,
    )

    x_pdf, y_pdf = transform.point_pixel_to_pdf(100, 200)
    s = 72.0 / 300.0
    assert pytest.approx(x_pdf, 0.01) == -s * 100 + 612.0
    assert pytest.approx(y_pdf, 0.01) == s * 200

    px, py = transform.point_pdf_to_pixel(x_pdf, y_pdf)
    assert pytest.approx(px, 0.01) == 100.0
    assert pytest.approx(py, 0.01) == 200.0


def test_coordinate_transform_270_deg():
    """Test 270 degree rotation."""
    transform = CoordinateTransform(
        page_width_points=612.0,
        page_height_points=792.0,
        rotation_degrees=270,
        dpi=300,
    )

    x_pdf, y_pdf = transform.point_pixel_to_pdf(100, 200)
    s = 72.0 / 300.0
    assert pytest.approx(x_pdf, 0.01) == -s * 200 + 612.0
    assert pytest.approx(y_pdf, 0.01) == -s * 100 + 792.0

    px, py = transform.point_pdf_to_pixel(x_pdf, y_pdf)
    assert pytest.approx(px, 0.01) == 100.0
    assert pytest.approx(py, 0.01) == 200.0


def test_bbox_projection_with_tile_offset():
    """
    Test tile coordinate translation:
    Tile offset (1000, 1500) px, tile bounding box (50, 60, 200, 40) px at 300 DPI.
    """
    transform = CoordinateTransform(
        page_width_points=1000.0,
        page_height_points=1000.0,
        rotation_degrees=0,
        dpi=300,
    )

    bbox = transform.bbox_pixel_to_pdf(
        x_p=50,
        y_p=60,
        w_p=200,
        h_p=40,
        tile_offset_x=1000,
        tile_offset_y=1500,
    )

    s = 72.0 / 300.0  # 0.24
    expected_x = (50 + 1000) * s  # 1050 * 0.24 = 252.0
    expected_w = 200 * s          # 48.0
    expected_h = 40 * s           # 9.6
    # Y is measured from bottom: 1000 - (60 + 1500 + 40) * 0.24
    expected_y = 1000.0 - (1600 * 0.24)  # 1000 - 384 = 616.0

    assert pytest.approx(bbox.x, 0.01) == expected_x
    assert pytest.approx(bbox.y, 0.01) == expected_y
    assert pytest.approx(bbox.width, 0.01) == expected_w
    assert pytest.approx(bbox.height, 0.01) == expected_h


def test_iou_and_spatial_deduplication():
    """
    Verifies IoU computation and spatial deduplication of overlapping tiles.
    """
    box1 = BoundingBox(x=100.0, y=100.0, width=50.0, height=20.0)
    box2 = BoundingBox(x=102.0, y=101.0, width=49.0, height=19.0)  # Very high overlap
    box3 = BoundingBox(x=200.0, y=200.0, width=50.0, height=20.0)  # No overlap

    iou_overlap = calculate_iou(box1, box2)
    assert iou_overlap > 0.85

    iou_disjoint = calculate_iou(box1, box3)
    assert iou_disjoint == 0.0

    regions = [
        {"normalized_text": "PT-001A", "bbox": box1, "confidence": 92.0},
        {"normalized_text": "PT-001A", "bbox": box2, "confidence": 95.0},
        {"normalized_text": "PT-001A", "bbox": box3, "confidence": 88.0},
    ]

    deduped = deduplicate_spatial_regions(regions, iou_threshold=0.70)
    # box1 and box2 should merge into the higher-confidence box2 (confidence 95.0)
    assert len(deduped) == 2
    assert deduped[0]["confidence"] == 95.0
