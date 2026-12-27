"""
PDFpack OCR Preprocessing & Exact Inverse Coordinate Transform.

Algorithms adapted from storytold/pdfcraft (crates/ocr/src/preprocess.rs, MIT License).
Uses NumPy + Pillow when NumPy is installed (production Docker builds pin numpy==2.5.5
in requirements.lock), with exact pure-Python fallbacks for lean local virtualenvs.

Zero-degradation guarantee:
- All preprocessing helpers are opt-in and run strictly inside the low-yield fallback
  path AFTER existing autocontrast and MaxFilter(3) line-thinning passes.
- Deskew carries an exact float64 InverseTransform so word boxes map back to the
  original unrotated raster before PDF point projection.
"""

from __future__ import annotations

from dataclasses import dataclass
import math
from typing import Callable, Optional, Tuple

from PIL import Image, ImageFilter

try:
    import numpy as np
    _HAS_NUMPY = True
except ImportError:  # pragma: no cover - local venvs without numpy
    np = None  # type: ignore[assignment]
    _HAS_NUMPY = False

_MIN_SKEW_SIDE = 64
_MAX_ESTIMATE_SIDE = 1600
_SKEW_RANGE_DEG = 5.0
_SKEW_STEP_DEG = 0.25
_SKEW_MIN_ANGLE_DEG = 0.5
_SKEW_MARGIN_RATIO = 1.05


@dataclass(frozen=True)
class InverseTransform:
    """
    Exact 2D affine map (x, y) -> (a*x + c*y + e, b*x + d*y + f) in float64,
    mapping coordinates from a preprocessed image back to the input raster.
    """

    a: float = 1.0
    b: float = 0.0
    c: float = 0.0
    d: float = 1.0
    e: float = 0.0
    f: float = 0.0

    @classmethod
    def identity(cls) -> "InverseTransform":
        return cls()

    @property
    def is_identity(self) -> bool:
        return (
            self.a == 1.0
            and self.b == 0.0
            and self.c == 0.0
            and self.d == 1.0
            and self.e == 0.0
            and self.f == 0.0
        )

    @classmethod
    def compose(cls, outer: "InverseTransform", inner: "InverseTransform") -> "InverseTransform":
        """Returns outer(inner(p)), matching pipeline order where earlier inverse runs last."""
        return cls(
            a=outer.a * inner.a + outer.c * inner.b,
            b=outer.b * inner.a + outer.d * inner.b,
            c=outer.a * inner.c + outer.c * inner.d,
            d=outer.b * inner.c + outer.d * inner.d,
            e=outer.a * inner.e + outer.c * inner.f + outer.e,
            f=outer.b * inner.e + outer.d * inner.f + outer.f,
        )

    def apply(self, x: float, y: float) -> Tuple[float, float]:
        return (
            self.a * x + self.c * y + self.e,
            self.b * x + self.d * y + self.f,
        )

    def map_rect(self, x0: float, y0: float, x1: float, y1: float) -> Tuple[int, int, int, int]:
        """
        Maps all 4 corners of [x0, y0, x1, y1] back through the inverse affine transform
        and returns outward-rounded integer pixel bounds (left, top, right, bottom).
        Non-finite corners are ignored; if none are finite, returns the input unchanged.
        """
        corners = ((x0, y0), (x1, y0), (x0, y1), (x1, y1))
        lo_x = math.inf
        lo_y = math.inf
        hi_x = -math.inf
        hi_y = -math.inf
        found = False
        for cx, cy in corners:
            if not (math.isfinite(cx) and math.isfinite(cy)):
                continue
            mx, my = self.apply(cx, cy)
            if math.isfinite(mx) and math.isfinite(my):
                found = True
                lo_x = min(lo_x, mx)
                lo_y = min(lo_y, my)
                hi_x = max(hi_x, mx)
                hi_y = max(hi_y, my)
        if not found:
            return (int(x0), int(y0), int(x1), int(y1))
        return (math.floor(lo_x), math.floor(lo_y), math.ceil(hi_x), math.ceil(hi_y))


def median_denoise(img: Image.Image) -> Image.Image:
    """Applies a 3x3 median filter (salt-and-pepper noise removal) preserving size."""
    gray = img if img.mode == "L" else img.convert("L")
    return gray.filter(ImageFilter.MedianFilter(size=3))


def _sauvola_pure(gray_img: Image.Image, half: int, k: float, r: float) -> Image.Image:
    w, h = gray_img.size
    px = gray_img.tobytes()
    stride = w + 1
    sums = [0.0] * (stride * (h + 1))
    sq_sums = [0.0] * (stride * (h + 1))
    for y in range(h):
        row_s = 0.0
        row_sq = 0.0
        row_off = y * w
        s_prev_off = y * stride + 1
        s_cur_off = (y + 1) * stride + 1
        for x in range(w):
            v = float(px[row_off + x])
            row_s += v
            row_sq += v * v
            sums[s_cur_off + x] = sums[s_prev_off + x] + row_s
            sq_sums[s_cur_off + x] = sq_sums[s_prev_off + x] + row_sq

    out = bytearray(w * h)
    for y in range(h):
        y0 = max(0, y - half)
        y1 = min(h, y + half + 1)
        r0 = y0 * stride
        r1 = y1 * stride
        row_off = y * w
        dy = y1 - y0
        for x in range(w):
            x0 = max(0, x - half)
            x1 = min(w, x + half + 1)
            area = float(dy * (x1 - x0))
            ws = sums[r1 + x1] - sums[r0 + x1] - sums[r1 + x0] + sums[r0 + x0]
            wsq = sq_sums[r1 + x1] - sq_sums[r0 + x1] - sq_sums[r1 + x0] + sq_sums[r0 + x0]
            mean = ws / area
            var = max(0.0, (wsq / area) - (mean * mean))
            thresh = mean * (1.0 + k * ((math.sqrt(var) / r) - 1.0))
            out[row_off + x] = 0 if px[row_off + x] <= thresh else 255
    return Image.frombytes("L", (w, h), bytes(out))


def sauvola_binarize(
    img: Image.Image,
    window: int = 15,
    k: float = 0.25,
    r: float = 128.0,
    dilate_ink: bool = False,
) -> Image.Image:
    """
    Adaptive local Sauvola thresholding using O(H*W) integral images (symmetric odd window).
    Defaults (window=15, k=0.25, dilate_ink=False) preserve both thick bars and thin CAD loops
    under uneven lighting without thickening anti-aliased strokes.
    """
    if r <= 0:
        raise ValueError("Sauvola dynamic range 'r' must be positive.")
    if window < 1:
        raise ValueError("Sauvola 'window' must be at least 1.")

    gray_img = img if img.mode == "L" else img.convert("L")
    w, h = gray_img.size
    if h == 0 or w == 0:
        return gray_img

    half = max(1, int(window) // 2)

    if _HAS_NUMPY and np is not None:
        arr = np.asarray(gray_img, dtype=np.float64)
        sums = np.zeros((h + 1, w + 1), dtype=np.float64)
        sq_sums = np.zeros((h + 1, w + 1), dtype=np.float64)
        sums[1:, 1:] = np.cumsum(np.cumsum(arr, axis=0), axis=1)
        sq_sums[1:, 1:] = np.cumsum(np.cumsum(arr * arr, axis=0), axis=1)

        ys = np.arange(h)
        xs = np.arange(w)
        y0 = np.maximum(0, ys - half)
        y1 = np.minimum(h, ys + half + 1)
        x0 = np.maximum(0, xs - half)
        x1 = np.minimum(w, xs + half + 1)

        area = (y1 - y0)[:, None] * (x1 - x0)[None, :]
        win_sum = (
            sums[y1[:, None], x1[None, :]]
            - sums[y0[:, None], x1[None, :]]
            - sums[y1[:, None], x0[None, :]]
            + sums[y0[:, None], x0[None, :]]
        )
        win_sq = (
            sq_sums[y1[:, None], x1[None, :]]
            - sq_sums[y0[:, None], x1[None, :]]
            - sq_sums[y1[:, None], x0[None, :]]
            + sq_sums[y0[:, None], x0[None, :]]
        )

        # Compute in-place where possible to minimize peak memory on large tiles
        mean = win_sum / area
        var = np.maximum(0.0, (win_sq / area) - (mean * mean))
        del win_sum, win_sq, sums, sq_sums
        np.sqrt(var, out=var)
        threshold = mean * (1.0 + k * ((var / r) - 1.0))
        out_arr = np.where(arr <= threshold, 0, 255).astype(np.uint8)
        out_img = Image.fromarray(out_arr, mode="L")
    else:
        out_img = _sauvola_pure(gray_img, half=half, k=k, r=r)

    if dilate_ink and h >= 3 and w >= 3:
        # MinFilter grows dark (0) ink pixels by 1px in the 8-neighborhood
        out_img = out_img.filter(ImageFilter.MinFilter(size=3))
    return out_img


def _sweep_best_skew(
    score_fn: Callable[[float], float],
    max_angle_deg: float,
    step_deg: float,
    min_angle_deg: float,
    margin_ratio: float,
) -> Optional[float]:
    zero_score = score_fn(0.0)
    if zero_score <= 0.0:
        return None
    best_angle = 0.0
    best_score = zero_score
    steps = int(round((2.0 * max_angle_deg) / step_deg))
    for i in range(steps + 1):
        phi = -max_angle_deg + i * step_deg
        if abs(phi) < 1e-9:
            continue
        s = score_fn(phi)
        if s > best_score:
            best_score = s
            best_angle = phi
    if abs(best_angle) < min_angle_deg or best_score < (margin_ratio * zero_score):
        return None
    return round(best_angle, 3)


def _compute_adaptive_ink_threshold(px_bytes: bytes) -> Optional[int]:
    """
    Computes a robust ink threshold using Otsu's method (falling back cleanly to midpoint
    when variance is flat) so shadowed halves of scanned pages do not turn solid black.
    """
    if not px_bytes:
        return None
    hist = [0] * 256
    for v in px_bytes:
        hist[v] += 1
    lo = next((i for i, c in enumerate(hist) if c > 0), 0)
    hi = next((i for i in range(255, -1, -1) if hist[i] > 0), 0)
    if hi - lo < 10:
        return None

    total = len(px_bytes)
    sum_all = sum(i * c for i, c in enumerate(hist))
    sum_bg = 0.0
    w_bg = 0
    best_var = -1.0
    best_t = (lo + hi) // 2
    for t in range(lo, hi):
        w_bg += hist[t]
        if w_bg == 0:
            continue
        w_fg = total - w_bg
        if w_fg == 0:
            break
        sum_bg += t * hist[t]
        m_bg = sum_bg / w_bg
        m_fg = (sum_all - sum_bg) / w_fg
        var_between = float(w_bg) * float(w_fg) * ((m_bg - m_fg) ** 2)
        if var_between > best_var:
            best_var = var_between
            best_t = t
    return best_t


def estimate_skew_angle(
    img: Image.Image,
    *,
    max_angle_deg: float = _SKEW_RANGE_DEG,
    step_deg: float = _SKEW_STEP_DEG,
    min_angle_deg: float = _SKEW_MIN_ANGLE_DEG,
    margin_ratio: float = _SKEW_MARGIN_RATIO,
) -> Optional[float]:
    """
    Estimates text-line skew in degrees (positive = lines slope downhill to the right).
    Returns None when the image is too small, blank, straight (< min_angle_deg), or when
    the best candidate does not beat 0 deg by at least margin_ratio.
    """
    if step_deg <= 0:
        raise ValueError("step_deg must be positive.")
    if max_angle_deg <= 0:
        raise ValueError("max_angle_deg must be positive.")

    gray_img = img if img.mode == "L" else img.convert("L")
    w, h = gray_img.size
    if min(w, h) < _MIN_SKEW_SIDE:
        return None

    max_dim = max(w, h)
    if max_dim > _MAX_ESTIMATE_SIDE:
        scale = _MAX_ESTIMATE_SIDE / float(max_dim)
        work = gray_img.resize(
            (max(1, int(w * scale)), max(1, int(h * scale))),
            Image.Resampling.BILINEAR,
        )
    else:
        work = gray_img

    px_bytes = work.tobytes()
    thresh = _compute_adaptive_ink_threshold(px_bytes)
    if thresh is None:
        return None

    ww, wh = work.size
    cx = ww * 0.5
    max_shift = int(math.ceil(cx * math.tan(math.radians(max_angle_deg)))) + 2
    num_bins = wh + 2 * max_shift + 1

    if _HAS_NUMPY and np is not None:
        arr = np.frombuffer(px_bytes, dtype=np.uint8).reshape((wh, ww))
        ink_ys, ink_xs = np.nonzero(arr < thresh)
        if ink_ys.size == 0:
            return None
        dx = ink_xs.astype(np.float64) - cx
        ys_f = ink_ys.astype(np.float64)

        def _score_np(phi_deg: float) -> float:
            slope = math.tan(math.radians(phi_deg))
            idx = np.rint(ys_f - dx * slope).astype(np.int64) + max_shift
            valid = (idx >= 0) & (idx < num_bins)
            profile = np.bincount(idx[valid], minlength=num_bins).astype(np.float64)
            return float(np.dot(profile, profile))

        return _sweep_best_skew(_score_np, max_angle_deg, step_deg, min_angle_deg, margin_ratio)

    ink_pts = [
        (x, y)
        for y in range(wh)
        for x in range(ww)
        if px_bytes[y * ww + x] < thresh
    ]
    if not ink_pts:
        return None

    def _score_py(phi_deg: float) -> float:
        slope = math.tan(math.radians(phi_deg))
        profile = [0] * num_bins
        for x, y in ink_pts:
            idx = int(round(y - (x - cx) * slope)) + max_shift
            if 0 <= idx < num_bins:
                profile[idx] += 1
        return float(sum(v * v for v in profile))

    return _sweep_best_skew(_score_py, max_angle_deg, step_deg, min_angle_deg, margin_ratio)


def deskew_image(img: Image.Image, angle_deg: float) -> Tuple[Image.Image, InverseTransform]:
    """
    Rotates content by -angle_deg around the image center (white fill = 255) using bilinear
    resampling to preserve smooth thin text strokes, returning the straightened image plus
    the exact dest->src InverseTransform.
    """
    gray_img = img if img.mode == "L" else img.convert("L")
    w, h = gray_img.size
    cx = w * 0.5
    cy = h * 0.5
    phi = math.radians(angle_deg)
    cos_p = math.cos(phi)
    sin_p = math.sin(phi)

    inv = InverseTransform(
        a=cos_p,
        b=sin_p,
        c=-sin_p,
        d=cos_p,
        e=cx - cos_p * cx + sin_p * cy,
        f=cy - sin_p * cx - cos_p * cy,
    )
    rotated = gray_img.transform(
        (w, h),
        Image.Transform.AFFINE,
        (inv.a, inv.c, inv.e, inv.b, inv.d, inv.f),
        resample=Image.Resampling.BILINEAR,
        fillcolor=255,
    )
    return rotated, inv
