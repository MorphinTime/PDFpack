"""
PDFpack Engineering Drawing & Document Revision Comparison Engine.

Algorithms adapted from storytold/pdfcraft (crates/compare/src/lib.rs &
crates/compare/src/similarity.rs, MIT License):
- Patience-anchored Myers O((N+M)*D) word diff with merged per-line bounding boxes.
- Separable 11x11 Gaussian windowed SSIM (BT.601 luma, memory-bounded to 11 rows).

Pure additive module — zero coupling to search, indexing, OCR, or export pipelines.
Works with pure Python stdlib everywhere and automatically accelerates SSIM with
NumPy when installed (production Docker builds pin numpy==2.5.5 in requirements.lock).
"""

from __future__ import annotations

from array import array
from bisect import bisect_left
from collections import deque
from dataclasses import dataclass, field
import math
from typing import Dict, List, Literal, Optional, Sequence, Tuple

try:
    import numpy as np
    _HAS_NUMPY = True
except ImportError:  # pragma: no cover - local venvs without numpy
    np = None  # type: ignore[assignment]
    _HAS_NUMPY = False

DiffKind = Literal["INSERTED", "DELETED", "REPLACED"]

_DIRECT_DIFF_LIMIT = 1500
_MAX_EDIT_DISTANCE = 1000
_MAX_ANCHOR_DEPTH = 8
_SSIM_WINDOW = 11
_SSIM_C1 = (0.01 * 255.0) ** 2
_SSIM_C2 = (0.03 * 255.0) ** 2


@dataclass(frozen=True)
class DiffWord:
    """Single word token in reading order with 1-based page and PDF point rect (x0, y0, x1, y1)."""

    text: str
    page: int
    rect: Tuple[float, float, float, float]


@dataclass(frozen=True)
class DiffSide:
    text: str
    page: int
    last_page: int
    rects: List[Tuple[float, float, float, float]] = field(default_factory=list)
    near: Optional[Tuple[float, float, float, float]] = None


@dataclass(frozen=True)
class DiffChange:
    kind: DiffKind
    old: DiffSide
    new: DiffSide


@dataclass(frozen=True)
class ComparisonResult:
    changes: List[DiffChange]
    old_words: int
    new_words: int

    @property
    def identical(self) -> bool:
        return len(self.changes) == 0

    def count(self, kind: DiffKind) -> int:
        return sum(1 for c in self.changes if c.kind == kind)


def _patience_anchors(a: Sequence[str], b: Sequence[str]) -> List[Tuple[int, int]]:
    counts: Dict[str, List[int]] = {}
    for i, tok in enumerate(a):
        entry = counts.get(tok)
        if entry is None:
            counts[tok] = [1, 0, i, 0]
        else:
            entry[0] += 1
            entry[2] = i
    for j, tok in enumerate(b):
        entry = counts.get(tok)
        if entry is not None:
            entry[1] += 1
            entry[3] = j

    pairs = sorted((e[2], e[3]) for e in counts.values() if e[0] == 1 and e[1] == 1)
    if not pairs:
        return []

    tails: List[int] = []
    tail_ys: List[int] = []
    prev = [-1] * len(pairs)
    for k, (_, y) in enumerate(pairs):
        pos = bisect_left(tail_ys, y)
        if pos > 0:
            prev[k] = tails[pos - 1]
        if pos == len(tails):
            tails.append(k)
            tail_ys.append(y)
        else:
            tails[pos] = k
            tail_ys[pos] = y

    out: List[Tuple[int, int]] = []
    k = tails[-1] if tails else -1
    while k != -1:
        out.append(pairs[k])
        k = prev[k]
    out.reverse()
    return out


def _myers_ops(a: Sequence[str], b: Sequence[str]) -> List[str]:
    """
    Bounded Myers O((N+M)*D) diff storing compact int32 trace slices and capping edit
    distance at _MAX_EDIT_DISTANCE so disjoint inputs cannot spike API worker memory.
    """
    n = len(a)
    m = len(b)
    if n == 0 or m == 0:
        return ["D"] * n + ["I"] * m

    max_d = min(n + m, _MAX_EDIT_DISTANCE)
    off = n + m + 1
    v = array("i", [0]) * (2 * (n + m) + 3)
    trace: List[Tuple[int, array]] = []
    found = False

    for d in range(max_d + 1):
        base = max(0, off - d - 1)
        end = off + d + 1
        trace.append((base, array("i", v[base : end + 1])))
        for k in range(-d, d + 1, 2):
            idx = k + off
            if k == -d or (k != d and v[idx - 1] < v[idx + 1]):
                x = v[idx + 1]
            else:
                x = v[idx - 1] + 1
            y = x - k
            while x < n and y < m and a[x] == b[y]:
                x += 1
                y += 1
            v[idx] = x
            if x >= n and y >= m:
                found = True
                break
        if found:
            break

    if not found:
        return ["D"] * n + ["I"] * m

    ops: List[str] = []
    x = n
    y = m
    for d in range(len(trace) - 1, -1, -1):
        base, v_slice = trace[d]
        k = x - y
        if k == -d or (k != d and v_slice[k - 1 + off - base] < v_slice[k + 1 + off - base]):
            prev_k = k + 1
        else:
            prev_k = k - 1
        prev_x = v_slice[prev_k + off - base]
        prev_y = prev_x - prev_k
        while x > prev_x and y > prev_y:
            ops.append("E")
            x -= 1
            y -= 1
        if d > 0:
            ops.append("I" if x == prev_x else "D")
        x = prev_x
        y = prev_y
    ops.reverse()
    return ops


def _diff_ops(a: Sequence[str], b: Sequence[str], out: List[str], depth: int = 0) -> None:
    prefix = 0
    lim = min(len(a), len(b))
    while prefix < lim and a[prefix] == b[prefix]:
        prefix += 1

    suffix = 0
    rem_lim = min(len(a) - prefix, len(b) - prefix)
    while suffix < rem_lim and a[len(a) - 1 - suffix] == b[len(b) - 1 - suffix]:
        suffix += 1

    out.extend(["E"] * prefix)
    ma = a[prefix : len(a) - suffix]
    mb = b[prefix : len(b) - suffix]

    if len(ma) + len(mb) <= _DIRECT_DIFF_LIMIT:
        out.extend(_myers_ops(ma, mb))
    else:
        anchors = [] if depth >= _MAX_ANCHOR_DEPTH else _patience_anchors(ma, mb)
        if not anchors:
            out.extend(["D"] * len(ma))
            out.extend(["I"] * len(mb))
        else:
            i = 0
            j = 0
            for ax, ay in anchors:
                _diff_ops(ma[i:ax], mb[j:ay], out, depth + 1)
                out.append("E")
                i = ax + 1
                j = ay + 1
            _diff_ops(ma[i:], mb[j:], out, depth + 1)

    out.extend(["E"] * suffix)


def merge_line_rects(words: Sequence[DiffWord]) -> List[Tuple[float, float, float, float]]:
    """Merges consecutive forward-ordered word rectangles on the same page and baseline."""
    out: List[Tuple[float, float, float, float]] = []
    last_page: Optional[int] = None
    for w in words:
        r = w.rect
        if out and last_page == w.page:
            lx0, ly0, lx1, ly1 = out[-1]
            h = max(1.0, ly1 - ly0, r[3] - r[1])
            gap_lim = max(4.0, h) * 2.0
            # Require same baseline and forward horizontal progression (no jumping backwards)
            if abs(ly0 - r[1]) < h * 0.5 and (r[0] - lx1) < gap_lim and r[0] >= lx1 - 2.0:
                out[-1] = (min(lx0, r[0]), min(ly0, r[1]), max(lx1, r[2]), max(ly1, r[3]))
                continue
        out.append(r)
        last_page = w.page
    return out


def _make_side(words: Sequence[DiffWord], neighbour: Optional[DiffWord]) -> DiffSide:
    first_page = words[0].page if words else (neighbour.page if neighbour else 0)
    last_page = words[-1].page if words else first_page
    return DiffSide(
        text=" ".join(w.text for w in words),
        page=first_page,
        last_page=last_page,
        rects=merge_line_rects(words),
        near=None if words else (neighbour.rect if neighbour else None),
    )


def compare_words(old: Sequence[DiffWord], new: Sequence[DiffWord]) -> ComparisonResult:
    """Computes reading-order word diff grouped into INSERTED/DELETED/REPLACED spans."""
    a = [w.text for w in old]
    b = [w.text for w in new]
    ops: List[str] = []
    _diff_ops(a, b, ops, 0)

    changes: List[DiffChange] = []
    i = 0
    j = 0
    k = 0
    while k < len(ops):
        if ops[k] == "E":
            i += 1
            j += 1
            k += 1
            continue
        del_words: List[DiffWord] = []
        ins_words: List[DiffWord] = []
        while k < len(ops) and ops[k] != "E":
            if ops[k] == "D":
                del_words.append(old[i])
                i += 1
            else:
                ins_words.append(new[j])
                j += 1
            k += 1

        if del_words and ins_words:
            kind: DiffKind = "REPLACED"
        elif del_words:
            kind = "DELETED"
        else:
            kind = "INSERTED"

        old_near = old[i] if i < len(old) else (old[-1] if old else None)
        new_near = new[j] if j < len(new) else (new[-1] if new else None)
        changes.append(
            DiffChange(
                kind=kind,
                old=_make_side(del_words, old_near),
                new=_make_side(ins_words, new_near),
            )
        )

    return ComparisonResult(changes=changes, old_words=len(old), new_words=len(new))


def _gaussian_kernel_1d(window: int = _SSIM_WINDOW, sigma: float = 1.5) -> List[float]:
    half = window // 2
    raw = [math.exp(-((i - half) ** 2) / (2.0 * sigma * sigma)) for i in range(window)]
    total = sum(raw)
    return [v / total for v in raw]


def _ssim_index(mx: float, my: float, xx: float, yy: float, xy: float) -> float:
    vx = max(0.0, xx - mx * mx)
    vy = max(0.0, yy - my * my)
    cxy = xy - mx * my
    num = (2.0 * mx * my + _SSIM_C1) * (2.0 * cxy + _SSIM_C2)
    den = (mx * mx + my * my + _SSIM_C1) * (vx + vy + _SSIM_C2)
    return float(num / den) if den != 0.0 else 1.0


def structural_similarity_gray(
    bytes_a: bytes,
    bytes_b: bytes,
    width: int,
    height: int,
) -> Optional[float]:
    """
    Computes Wang et al. (2004) SSIM on 8-bit grayscale buffers using a separable 11x11
    Gaussian window (sigma=1.5, K1=0.01, K2=0.03, L=255). Memory is bounded to 11 rows.
    Returns None when buffers are empty or mismatched.
    """
    expected = width * height
    if width <= 0 or height <= 0 or len(bytes_a) != expected or len(bytes_b) != expected:
        return None

    k_list = _gaussian_kernel_1d(_SSIM_WINDOW, 1.5)

    if height < _SSIM_WINDOW or width < _SSIM_WINDOW:
        mx = sum(bytes_a) / expected
        my = sum(bytes_b) / expected
        xx = sum(p * p for p in bytes_a) / expected
        yy = sum(q * q for q in bytes_b) / expected
        xy = sum(p * q for p, q in zip(bytes_a, bytes_b, strict=True)) / expected
        return _ssim_index(mx, my, xx, yy, xy)

    if _HAS_NUMPY and np is not None:
        la = np.frombuffer(bytes_a, dtype=np.uint8).astype(np.float64).reshape((height, width))
        lb = np.frombuffer(bytes_b, dtype=np.uint8).astype(np.float64).reshape((height, width))
        k = np.asarray(k_list, dtype=np.float64)

        def _row_moments(r_a: np.ndarray, r_b: np.ndarray) -> np.ndarray:
            return np.stack(
                (
                    np.convolve(r_a, k, mode="valid"),
                    np.convolve(r_b, k, mode="valid"),
                    np.convolve(r_a * r_a, k, mode="valid"),
                    np.convolve(r_b * r_b, k, mode="valid"),
                    np.convolve(r_a * r_b, k, mode="valid"),
                ),
                axis=0,
            )

        rows_np: deque[np.ndarray] = deque(maxlen=_SSIM_WINDOW)
        for y in range(_SSIM_WINDOW - 1):
            rows_np.append(_row_moments(la[y], lb[y]))
        total = 0.0
        count = 0
        for y in range(_SSIM_WINDOW - 1, height):
            rows_np.append(_row_moments(la[y], lb[y]))
            moments = np.tensordot(k, np.stack(rows_np, axis=0), axes=(0, 0))
            mx, my, xx, yy, xy = moments
            vx = np.maximum(0.0, xx - mx * mx)
            vy = np.maximum(0.0, yy - my * my)
            cxy = xy - mx * my
            num = (2.0 * mx * my + _SSIM_C1) * (2.0 * cxy + _SSIM_C2)
            den = (mx * mx + my * my + _SSIM_C1) * (vx + vy + _SSIM_C2)
            ssim_row = np.where(den != 0.0, num / np.where(den != 0.0, den, 1.0), 1.0)
            total += float(ssim_row.sum())
            count += int(ssim_row.size)
        return total / max(1, count)

    # Pure-Python fallback (bounded to 11 rows of moments)
    cols_out = width - _SSIM_WINDOW + 1

    def _row_moments_py(row_idx: int):
        off = row_idx * width
        ra = bytes_a[off : off + width]
        rb = bytes_b[off : off + width]
        out_m = []
        for x in range(cols_out):
            mx = my = xx = yy = xy = 0.0
            for j, kv in enumerate(k_list):
                p = ra[x + j]
                q = rb[x + j]
                mx += kv * p
                my += kv * q
                xx += kv * p * p
                yy += kv * q * q
                xy += kv * p * q
            out_m.append((mx, my, xx, yy, xy))
        return out_m

    rows_py: deque = deque(maxlen=_SSIM_WINDOW)
    for y in range(_SSIM_WINDOW - 1):
        rows_py.append(_row_moments_py(y))
    total = 0.0
    count = 0
    for y in range(_SSIM_WINDOW - 1, height):
        rows_py.append(_row_moments_py(y))
        for x in range(cols_out):
            mx = my = xx = yy = xy = 0.0
            for r_idx, kv in enumerate(k_list):
                rm = rows_py[r_idx][x]
                mx += kv * rm[0]
                my += kv * rm[1]
                xx += kv * rm[2]
                yy += kv * rm[3]
                xy += kv * rm[4]
            total += _ssim_index(mx, my, xx, yy, xy)
            count += 1
    return total / max(1, count)
