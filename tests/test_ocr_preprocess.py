"""Unit tests for OCR preprocessing helpers & ocr.py fallback ordering/safety."""

from __future__ import annotations

import math
from unittest.mock import patch

from PIL import Image, ImageDraw, ImageFont
import pytest

from pdfpack_common.coordinates import CoordinateTransform
from pdfpack_worker.tasks import ocr as ocr_mod
from pdfpack_worker.tasks.preprocess import (
    InverseTransform,
    deskew_image,
    estimate_skew_angle,
    median_denoise,
    sauvola_binarize,
)


def test_inverse_transform_identity_and_map_rect():
    tf = InverseTransform.identity()
    assert tf.is_identity
    assert tf.apply(12.5, 34.0) == (12.5, 34.0)
    assert tf.map_rect(10.2, 20.8, 30.1, 40.9) == (10, 20, 31, 41)
    assert tf.map_rect(float("nan"), 1.0, 5.0, float("inf")) == (5, 1, 5, 1)


def test_inverse_transform_composition_order():
    scale_back = InverseTransform(a=0.5, d=0.5)
    shift_back = InverseTransform(e=10.0, f=20.0)
    composed = InverseTransform.compose(scale_back, shift_back)
    assert composed.apply(4.0, 6.0) == (7.0, 13.0)


def test_estimate_skew_positive_negative_and_guards():
    blank = Image.new("L", (300, 200), 255)
    assert estimate_skew_angle(blank) is None
    assert estimate_skew_angle(Image.new("L", (40, 40), 255)) is None

    with pytest.raises(ValueError, match="step_deg"):
        estimate_skew_angle(blank, step_deg=0.0)
    with pytest.raises(ValueError, match="max_angle_deg"):
        estimate_skew_angle(blank, max_angle_deg=-1.0)

    base = Image.new("L", (600, 400), 255)
    draw = ImageDraw.Draw(base)
    for y in range(60, 360, 40):
        draw.rectangle([50, y, 550, y + 6], fill=0)

    assert estimate_skew_angle(base) is None

    skewed_pos = base.rotate(-2.5, resample=Image.Resampling.BILINEAR, fillcolor=255)
    est_pos = estimate_skew_angle(skewed_pos)
    assert est_pos is not None and abs(est_pos - 2.5) <= 0.6

    skewed_neg = base.rotate(2.5, resample=Image.Resampling.BILINEAR, fillcolor=255)
    est_neg = estimate_skew_angle(skewed_neg)
    assert est_neg is not None and abs(est_neg + 2.5) <= 0.6


def test_deskew_inverse_maps_off_center_and_roundtrips_ink():
    w, h = 400, 200
    base = Image.new("L", (w, h), 255)
    ImageDraw.Draw(base).rectangle([100, 90, 200, 110], fill=0)
    skewed = base.rotate(-3.0, resample=Image.Resampling.BILINEAR, fillcolor=255)
    straightened, inv = deskew_image(skewed, 3.0)
    assert straightened.size == (w, h)
    rx, ry = inv.apply(300.0, 100.0)
    assert math.isclose(rx, 200.0 + 100.0 * math.cos(math.radians(3.0)), abs_tol=1e-6)
    assert math.isclose(ry, 100.0 + 100.0 * math.sin(math.radians(3.0)), abs_tol=1e-6)


def test_sauvola_binarize_defaults_uneven_lighting_and_guards():
    with pytest.raises(ValueError, match="r"):
        sauvola_binarize(Image.new("L", (20, 20), 200), r=0.0)
    with pytest.raises(ValueError, match="window"):
        sauvola_binarize(Image.new("L", (20, 20), 200), window=0)

    empty = Image.new("L", (0, 0))
    assert sauvola_binarize(empty).size == (0, 0)

    # RGB input converts cleanly
    rgb = Image.new("RGB", (60, 40), (220, 220, 220))
    ImageDraw.Draw(rgb).rectangle([10, 16, 50, 20], fill=(30, 30, 30))
    assert sauvola_binarize(rgb).mode == "L"

    # Uneven lighting with default calibrated parameters (window=15, k=0.25, dilate_ink=False)
    h, w = 120, 400
    buf = bytearray(w * h)
    for y in range(h):
        for x in range(w):
            v = 90.0 + (155.0 * x / (w - 1))
            if 34 <= y < 38 and (40 <= x < 180 or 240 <= x < 360):
                v -= 70.0
            buf[y * w + x] = max(0, min(255, int(v)))
    img = Image.frombytes("L", (w, h), bytes(buf))
    binary = sauvola_binarize(img)
    bpx = binary.tobytes()
    assert set(bpx).issubset({0, 255})

    def _mean_box(x0: int, y0: int, x1: int, y1: int) -> float:
        vals = [bpx[y * w + x] for y in range(y0, y1) for x in range(x0, x1)]
        return sum(vals) / len(vals)

    assert _mean_box(60, 34, 160, 38) < 30
    assert _mean_box(260, 34, 340, 38) < 30
    assert _mean_box(60, 80, 160, 100) > 225
    assert _mean_box(260, 80, 340, 100) > 225


def test_median_denoise_preserves_size_and_removes_salt_pepper():
    w, h = 60, 60
    buf = bytearray([255] * (w * h))
    buf[10 * w + 10] = 0
    buf[30 * w + 30] = 0
    img = Image.frombytes("L", (w, h), bytes(buf))
    cleaned = median_denoise(img)
    assert cleaned.size == img.size
    cpx = cleaned.tobytes()
    assert cpx[10 * w + 10] == 255
    assert cpx[30 * w + 30] == 255


def test_sauvola_preserves_rendered_tag_shape():
    img = Image.new("L", (240, 80), 220)
    ImageDraw.Draw(img).text((20, 25), "PT-001A", fill=40, font=ImageFont.load_default())
    out = sauvola_binarize(img)
    px = out.tobytes()
    ink_ratio = sum(1 for v in px if v == 0) / len(px)
    assert 0.005 < ink_ratio < 0.35


def test_ocr_fallback_defaults_skip_sauvola_and_replace_higher_conf(monkeypatch):
    monkeypatch.delenv("OCR_ENABLE_SAUVOLA_FALLBACK", raising=False)
    monkeypatch.delenv("OCR_ENABLE_DESKEW", raising=False)

    calls: list[int] = []
    confs_seq = [40.0, 75.0, 50.0]

    def _fake_ocr(cur_img, timeout_sec=45, dpi=None, use_osd=False):
        idx = len(calls)
        calls.append(idx)
        cf = confs_seq[min(idx, len(confs_seq) - 1)]
        return {
            "text": ["PT-101A"],
            "conf": [cf],
            "left": [20],
            "top": [20],
            "width": [50],
            "height": [12],
        }

    out: list[dict] = []
    tf = CoordinateTransform(page_width_points=200, page_height_points=200, rotation_degrees=0, dpi=200)
    img = Image.new("L", (200, 200), 255)
    with patch.object(ocr_mod, "run_fast_ocr_dict", side_effect=_fake_ocr), patch.object(
        ocr_mod, "sauvola_binarize", side_effect=AssertionError("Sauvola must not run by default")
    ):
        ocr_mod.TiledOCREngine._extract_image_words(
            img=img,
            angle=0,
            transform=tf,
            tile_offset_x=0,
            tile_offset_y=0,
            out_regions=out,
            enable_line_thinning=True,
        )

    # Pass 1 + autocontrast + MaxFilter(3) = 3 passes; Sauvola skipped by default
    assert len(calls) == 3
    # Higher confidence from autocontrast replaced entry in place (no duplicate)
    assert len(out) == 1
    assert out[0]["confidence"] == 75.0


def test_ocr_fallback_runs_maxfilter_before_opt_in_sauvola(monkeypatch):
    monkeypatch.setenv("OCR_ENABLE_SAUVOLA_FALLBACK", "true")
    monkeypatch.setenv("OCR_ENABLE_DESKEW", "false")

    order: list[str] = []
    orig_sauvola = ocr_mod.sauvola_binarize

    def _track_sauvola(img):
        order.append("sauvola")
        return orig_sauvola(img)

    def _fake_ocr(cur_img, timeout_sec=45, dpi=None, use_osd=False):
        order.append("ocr")
        return {"text": ["X"], "conf": [50.0], "left": [10], "top": [10], "width": [10], "height": [10]}

    out: list[dict] = []
    tf = CoordinateTransform(page_width_points=100, page_height_points=100, rotation_degrees=0, dpi=200)
    img = Image.new("L", (100, 100), 255)
    with patch.object(ocr_mod, "run_fast_ocr_dict", side_effect=_fake_ocr), patch.object(
        ocr_mod, "sauvola_binarize", side_effect=_track_sauvola
    ):
        ocr_mod.TiledOCREngine._extract_image_words(
            img=img,
            angle=0,
            transform=tf,
            tile_offset_x=0,
            tile_offset_y=0,
            out_regions=out,
            enable_line_thinning=True,
        )

    # Order must be: pass1 ocr, autocontrast ocr, MaxFilter(3) ocr, THEN sauvola + ocr
    assert order == ["ocr", "ocr", "ocr", "sauvola", "ocr"]


def test_ocr_fallback_upscale_1_5x_maps_bbox_and_respects_size_guard(monkeypatch):
    monkeypatch.setenv("OCR_ENABLE_UPSCALE_FALLBACK", "true")
    monkeypatch.setenv("OCR_ENABLE_SAUVOLA_FALLBACK", "false")
    monkeypatch.setenv("OCR_ENABLE_DESKEW", "false")

    seen_sizes: list[tuple[int, int]] = []
    seen_dpis: list[int | None] = []

    def _fake_ocr(cur_img, timeout_sec=45, dpi=None, use_osd=False):
        seen_sizes.append(cur_img.size)
        seen_dpis.append(dpi)
        if cur_img.size == (300, 300):
            # Upscaled 1.5x coords: (30, 60, 90, 30) -> (20, 40, 60, 20) in 200x200 input
            return {
                "text": ["CAB-2"],
                "conf": [82.0],
                "left": [30],
                "top": [60],
                "width": [90],
                "height": [30],
            }
        return {"text": [], "conf": [], "left": [], "top": [], "width": [], "height": []}

    out: list[dict] = []
    tf = CoordinateTransform(page_width_points=200, page_height_points=200, rotation_degrees=0, dpi=200)
    img = Image.new("L", (200, 200), 255)
    with patch.object(ocr_mod, "run_fast_ocr_dict", side_effect=_fake_ocr):
        ocr_mod.TiledOCREngine._extract_image_words(
            img=img,
            angle=0,
            transform=tf,
            tile_offset_x=0,
            tile_offset_y=0,
            out_regions=out,
            enable_line_thinning=True,
            dpi=200,
        )

    assert seen_sizes == [(200, 200), (200, 200), (200, 200), (300, 300)]
    assert seen_dpis == [200, 200, 200, 300]
    assert len(out) == 1
    assert out[0]["raw_text"] == "CAB-2"
    bb = out[0]["bbox"]
    assert (bb.x, bb.y, bb.width, bb.height) == pytest.approx(
        (20.0 * 72 / 200, 200.0 - (40.0 + 20.0) * 72 / 200, 60.0 * 72 / 200, 20.0 * 72 / 200),
        abs=0.5,
    )

    # Size guard: images > 3600px on longest side skip 1.5x upscale
    large_sizes: list[tuple[int, int]] = []

    def _fake_large_ocr(cur_img, timeout_sec=45, dpi=None, use_osd=False):
        large_sizes.append(cur_img.size)
        return {"text": [], "conf": [], "left": [], "top": [], "width": [], "height": []}

    large_img = Image.new("L", (3601, 100), 255)
    with patch.object(ocr_mod, "run_fast_ocr_dict", side_effect=_fake_large_ocr):
        ocr_mod.TiledOCREngine._extract_image_words(
            img=large_img,
            angle=0,
            transform=tf,
            tile_offset_x=0,
            tile_offset_y=0,
            out_regions=[],
            enable_line_thinning=True,
            dpi=200,
        )

    assert large_sizes == [(3601, 100), (3601, 100), (3601, 100)]


def test_run_ocr_passes_runs_auto_complement_for_standard_pages():
    """Standard non-drawing, non-OSD pages run a complementary PSM.AUTO pass."""
    from uuid import uuid4
    seen_psms: list[str | None] = []

    def _fake_ocr(cur_img, timeout_sec=45, dpi=None, use_osd=False, psm=None):
        seen_psms.append(psm)
        return {
            "text": ["word"] * 30,
            "conf": [90.0] * 30,
            "left": [10 * i for i in range(30)],
            "top": [20] * 30,
            "width": [30] * 30,
            "height": [12] * 30,
        }

    tf = CoordinateTransform(page_width_points=200, page_height_points=200, rotation_degrees=0, dpi=200)
    img = Image.new("L", (200, 200), 255)
    img.putpixel((0, 0), 0)
    with patch.object(ocr_mod, "run_fast_ocr_dict", side_effect=_fake_ocr):
        ocr_mod.TiledOCREngine._run_ocr_passes(
            img=img,
            transform=tf,
            document_id=uuid4(),
            page_id=uuid4(),
            tile_offset_x=0,
            tile_offset_y=0,
            out_regions=[],
            is_engineering_drawing=False,
            use_osd=False,
        )

    assert set(seen_psms) == {None, "auto"}


def test_extract_image_words_splits_glued_camelcase_tokens():
    """Glued CamelCase OCR tokens like 'BrookeTinkess' and 'SeriesB1J' emit split sub-tokens."""
    def _fake_ocr(cur_img, timeout_sec=45, dpi=None, use_osd=False):
        return {
            "text": ["BrookeTinkess", "SeriesB1J"],
            "conf": [91.0, 88.0],
            "left": [10, 10],
            "top": [10, 40],
            "width": [140, 90],
            "height": [16, 16],
        }

    out: list[dict] = []
    tf = CoordinateTransform(page_width_points=300, page_height_points=300, rotation_degrees=0, dpi=200)
    img = Image.new("L", (300, 300), 255)
    with patch.object(ocr_mod, "run_fast_ocr_dict", side_effect=_fake_ocr):
        ocr_mod.TiledOCREngine._extract_image_words(
            img=img,
            angle=0,
            transform=tf,
            tile_offset_x=0,
            tile_offset_y=0,
            out_regions=out,
            enable_line_thinning=False,
        )

    texts = [r["raw_text"] for r in out]
    assert "BrookeTinkess" in texts
    assert "Brooke" in texts
    assert "Tinkess" in texts
    assert "SeriesB1J" in texts
    assert "Series" in texts
    assert "B1J" in texts
