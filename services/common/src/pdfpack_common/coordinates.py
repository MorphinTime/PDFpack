"""
PDFpack Rotational Coordinate Space Projection & Affine Transformation Engine.
Strictly implements docs/Architecture.md Section 3.3.

Translates between:
- Raster pixel space (tiles, full-page scans, Tesseract output, top-left origin)
- PDF User Space (72 DPI points, bottom-left origin, CropBox offsets, rotation angles)
"""

from __future__ import annotations

from typing import List, Tuple, Dict, Any, Optional
from pdfpack_common.models import BoundingBox


class CoordinateTransform:
    """
    Affine transformation engine projecting coordinates between raster pixel space
    and 72-DPI PDF points across arbitrary page rotation angles (0, 90, 180, 270)
    and CropBox origins.
    """

    def __init__(
        self,
        page_width_points: float,
        page_height_points: float,
        rotation_degrees: int = 0,
        dpi: int = 300,
        crop_x: float = 0.0,
        crop_y: float = 0.0,
    ) -> None:
        self.page_width = float(page_width_points)
        self.page_height = float(page_height_points)
        self.rotation = int(rotation_degrees) % 360
        self.dpi = int(dpi)
        self.scale_factor = 72.0 / float(dpi)
        self.crop_x = float(crop_x)
        self.crop_y = float(crop_y)

        if self.rotation not in (0, 90, 180, 270):
            raise ValueError(f"Invalid PDF rotation degrees: {rotation_degrees}. Must be 0, 90, 180, or 270.")

    def point_pixel_to_pdf(self, x_p: float, y_p: float) -> Tuple[float, float]:
        """
        Transforms a single pixel coordinate (x_p, y_p) to PDF point coordinate (X_pdf, Y_pdf).
        Implements:
            [X_pdf, Y_pdf]^T = R(theta) * [s * x_p, s * y_p]^T + T(theta, W, H) + [crop_x, crop_y]^T
        """
        s = self.scale_factor
        sx = s * x_p
        sy = s * y_p

        if self.rotation == 0:
            # R(0) = [[1, 0], [0, -1]], T = [0, H]
            x_pdf = sx + self.crop_x
            y_pdf = -sy + self.page_height + self.crop_y
        elif self.rotation == 90:
            # R(90) = [[0, 1], [1, 0]], T = [0, 0]
            x_pdf = sy + self.crop_x
            y_pdf = sx + self.crop_y
        elif self.rotation == 180:
            # R(180) = [[-1, 0], [0, 1]], T = [W, 0]
            x_pdf = -sx + self.page_width + self.crop_x
            y_pdf = sy + self.crop_y
        elif self.rotation == 270:
            # R(270) = [[0, -1], [-1, 0]], T = [W, H]
            x_pdf = -sy + self.page_width + self.crop_x
            y_pdf = -sx + self.page_height + self.crop_y
        else:
            raise ValueError(f"Unsupported rotation: {self.rotation}")

        return (x_pdf, y_pdf)

    def point_pdf_to_pixel(self, x_pdf: float, y_pdf: float) -> Tuple[float, float]:
        """
        Inverse transformation: PDF point coordinate (X_pdf, Y_pdf) -> pixel coordinate (x_p, y_p).
        """
        s = self.scale_factor
        # Subtract crop offset
        x_rel = x_pdf - self.crop_x
        y_rel = y_pdf - self.crop_y

        if self.rotation == 0:
            # x_pdf = s * x_p  =>  x_p = x_rel / s
            # y_pdf = -s * y_p + H  =>  y_p = (H - y_rel) / s
            x_p = x_rel / s
            y_p = (self.page_height - y_rel) / s
        elif self.rotation == 90:
            # x_pdf = s * y_p  =>  y_p = x_rel / s
            # y_pdf = s * x_p  =>  x_p = y_rel / s
            y_p = x_rel / s
            x_p = y_rel / s
        elif self.rotation == 180:
            # x_pdf = -s * x_p + W  =>  x_p = (W - x_rel) / s
            # y_pdf = s * y_p  =>  y_p = y_rel / s
            x_p = (self.page_width - x_rel) / s
            y_p = y_rel / s
        elif self.rotation == 270:
            # x_pdf = -s * y_p + W  =>  y_p = (W - x_rel) / s
            # y_pdf = -s * x_p + H  =>  x_p = (H - y_rel) / s
            y_p = (self.page_width - x_rel) / s
            x_p = (self.page_height - y_rel) / s
        else:
            raise ValueError(f"Unsupported rotation: {self.rotation}")

        return (x_p, y_p)

    def bbox_pixel_to_pdf(
        self,
        x_p: float,
        y_p: float,
        w_p: float,
        h_p: float,
        tile_offset_x: float = 0.0,
        tile_offset_y: float = 0.0,
    ) -> BoundingBox:
        """
        Converts a pixel bounding box (from a tile or full raster) into a canonical
        PDF BoundingBox in 72-DPI points with bottom-left origin.
        """
        gx = x_p + tile_offset_x
        gy = y_p + tile_offset_y

        # Transform 4 rectangle corners
        corners = [
            (gx, gy),
            (gx + w_p, gy),
            (gx, gy + h_p),
            (gx + w_p, gy + h_p),
        ]

        transformed = [self.point_pixel_to_pdf(cx, cy) for cx, cy in corners]

        x_coords = [p[0] for p in transformed]
        y_coords = [p[1] for p in transformed]

        min_x = min(x_coords)
        max_x = max(x_coords)
        min_y = min(y_coords)
        max_y = max(y_coords)

        return BoundingBox(
            x=round(min_x, 2),
            y=round(min_y, 2),
            width=round(max_x - min_x, 2),
            height=round(max_y - min_y, 2),
        )

    def bbox_pdf_to_pixel(self, bbox: BoundingBox) -> Tuple[float, float, float, float]:
        """
        Converts a canonical PDF BoundingBox into raster pixel coordinates (x, y, w, h)
        with top-left origin.
        """
        corners = [
            (bbox.x, bbox.y),
            (bbox.x + bbox.width, bbox.y),
            (bbox.x, bbox.y + bbox.height),
            (bbox.x + bbox.width, bbox.y + bbox.height),
        ]

        transformed = [self.point_pdf_to_pixel(cx, cy) for cx, cy in corners]

        x_coords = [p[0] for p in transformed]
        y_coords = [p[1] for p in transformed]

        min_x = min(x_coords)
        max_x = max(x_coords)
        min_y = min(y_coords)
        max_y = max(y_coords)

        return (
            round(min_x, 2),
            round(min_y, 2),
            round(max_x - min_x, 2),
            round(max_y - min_y, 2),
        )


def calculate_iou(box1: BoundingBox, box2: BoundingBox) -> float:
    """
    Computes Intersection over Union (IoU) between two bounding boxes.
    Used for spatial deduplication across overlapping tiles (Architecture.md Section 3.3).
    """
    x1_min, y1_min, x1_max, y1_max = box1.to_rect()
    x2_min, y2_min, x2_max, y2_max = box2.to_rect()

    # Determine coordinates of intersection rectangle
    inter_x_min = max(x1_min, x2_min)
    inter_y_min = max(y1_min, y2_min)
    inter_x_max = min(x1_max, x2_max)
    inter_y_max = min(y1_max, y2_max)

    inter_width = max(0.0, inter_x_max - inter_x_min)
    inter_height = max(0.0, inter_y_max - inter_y_min)
    inter_area = inter_width * inter_height

    if inter_area <= 0.0:
        return 0.0

    area1 = box1.width * box1.height
    area2 = box2.width * box2.height
    union_area = area1 + area2 - inter_area

    if union_area <= 0.0:
        return 0.0

    return inter_area / union_area


def calculate_intersection_area(box1: BoundingBox, box2: BoundingBox) -> float:
    """Computes absolute intersection area in pt^2 between two bounding boxes."""
    x1_min, y1_min, x1_max, y1_max = box1.to_rect()
    x2_min, y2_min, x2_max, y2_max = box2.to_rect()

    inter_x_min = max(x1_min, x2_min)
    inter_y_min = max(y1_min, y2_min)
    inter_x_max = min(x1_max, x2_max)
    inter_y_max = min(y1_max, y2_max)

    inter_width = max(0.0, inter_x_max - inter_x_min)
    inter_height = max(0.0, inter_y_max - inter_y_min)
    return inter_width * inter_height


def calculate_intersection_over_min(box1: BoundingBox, box2: BoundingBox) -> float:
    """
    Computes Intersection over Min Area (IoMin):
        inter_area / min(area1, area2)
    Detects spatial containment where a tight word box lies within a multi-line block or table row.
    """
    inter_area = calculate_intersection_area(box1, box2)
    if inter_area <= 0.0:
        return 0.0
    area1 = max(1e-6, box1.width * box1.height)
    area2 = max(1e-6, box2.width * box2.height)
    return inter_area / min(area1, area2)


def calculate_containment_ratio(inner: BoundingBox, outer: BoundingBox) -> float:
    """
    Computes fraction of the inner bounding box contained within the outer box:
        inter_area / area(inner)
    """
    inter_area = calculate_intersection_area(inner, outer)
    if inter_area <= 0.0:
        return 0.0
    inner_area = max(1e-6, inner.width * inner.height)
    return inter_area / inner_area


def deduplicate_spatial_regions(
    regions: List[Dict[str, Any]],
    iou_threshold: float = 0.70,
) -> List[Dict[str, Any]]:
    """
    Merges overlapping bounding boxes with identical or near-identical normalized text
    when IoU > iou_threshold.
    """
    if not regions:
        return []

    # Sort by confidence descending so higher confidence region is preserved
    sorted_regions = sorted(
        regions,
        key=lambda r: (r.get("confidence") or 0.0),
        reverse=True,
    )

    merged: List[Dict[str, Any]] = []
    by_norm: Dict[str, List[BoundingBox]] = {}

    for cand in sorted_regions:
        cand_bbox: BoundingBox = cand["bbox"]
        cand_norm: str = cand["normalized_text"]

        existing_boxes = by_norm.get(cand_norm)
        is_duplicate = False
        if existing_boxes:
            for existing_bbox in existing_boxes:
                if calculate_iou(cand_bbox, existing_bbox) >= iou_threshold:
                    is_duplicate = True
                    break

        if not is_duplicate:
            merged.append(cand)
            if existing_boxes is None:
                by_norm[cand_norm] = [cand_bbox]
            else:
                existing_boxes.append(cand_bbox)

    return merged
