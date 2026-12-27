#!/usr/bin/env python3
"""Phase 3A standalone offline benchmark: Tesseract vs RapidOCR vs Union.

Zero production integration. Uses identical page renders (pymupdf get_pixmap),
same DPI (200 and 300), same tiles (2048px, 150px overlap), same angle (0 deg).
Compares:
- Known-tag recall against tests/golden/ocr_tags.json
- Tag-shaped tokens not in known list (manual review candidates)
- Word count, mean confidence, cold start, warm time/page, peak RAM, model size
"""

from __future__ import annotations

import json
import os
import platform
import re
import statistics
import sys
import time
from pathlib import Path
from typing import Any, Dict, List, Set, Tuple
from uuid import uuid4

import numpy as np
import psutil
import pymupdf
from PIL import Image

REPO_ROOT = Path(__file__).resolve().parent.parent
for _sub in ("services/common/src", "services/api/src", "services/worker/src"):
    _p = str(REPO_ROOT / _sub)
    if _p not in sys.path:
        sys.path.insert(0, _p)

from pdfpack_worker.tasks.ocr import (
    DEFAULT_TILE_OVERLAP,
    DEFAULT_TILE_SIZE,
    TiledOCREngine,
)

CORPUS_DIR = REPO_ROOT / "tests" / "corpus"
OCR_TAGS_PATH = REPO_ROOT / "tests" / "golden" / "ocr_tags.json"
TAG_SHAPE_RE = re.compile(r"\b[A-Z]{1,4}[-_ ]?\d{1,4}[A-Z0-9-]*\b")


def _norm_compact(s: str) -> str:
    return re.sub(r"[^A-Z0-9]", "", (s or "").upper())


def _iter_tiles(img_w: int, img_h: int, tile_size: int = DEFAULT_TILE_SIZE, overlap: int = DEFAULT_TILE_OVERLAP):
    step = max(1, tile_size - overlap)
    ys = list(range(0, max(1, img_h), step))
    xs = list(range(0, max(1, img_w), step))
    if not ys:
        ys = [0]
    if not xs:
        xs = [0]
    tiles = []
    for y0 in ys:
        y1 = min(img_h, y0 + tile_size)
        for x0 in xs:
            x1 = min(img_w, x0 + tile_size)
            tiles.append((x0, y0, x1, y1))
            if x1 >= img_w:
                break
        if y1 >= img_h:
            break
    return tiles[:64]


def _load_rapidocr():
    try:
        from rapidocr_onnxruntime import RapidOCR

        t0 = time.perf_counter()
        engine = RapidOCR()
        cold_ms = (time.perf_counter() - t0) * 1000.0
        pkg_dir = Path(sys.modules["rapidocr_onnxruntime"].__file__).resolve().parent
        return "rapidocr_onnxruntime", engine, cold_ms, pkg_dir
    except Exception:
        from rapidocr import RapidOCR

        t0 = time.perf_counter()
        engine = RapidOCR()
        cold_ms = (time.perf_counter() - t0) * 1000.0
        pkg_dir = Path(sys.modules["rapidocr"].__file__).resolve().parent
        return "rapidocr", engine, cold_ms, pkg_dir


def _dir_size_mb(path: Path) -> float:
    total = 0
    for f in path.rglob("*"):
        if f.is_file() and f.suffix.lower() in (".onnx", ".txt", ".yml", ".yaml"):
            total += f.stat().st_size
    return round(total / (1024 * 1024), 2)


def _run_rapid_on_image(engine: Any, pkg_name: str, pil_img: Image.Image) -> List[Tuple[str, float]]:
    w, h = pil_img.size
    tiles = _iter_tiles(w, h)
    arr = np.asarray(pil_img)
    out: List[Tuple[str, float]] = []
    for x0, y0, x1, y1 in tiles:
        crop = arr[y0:y1, x0:x1]
        if pkg_name == "rapidocr_onnxruntime":
            res, _elapse = engine(crop)
            if res:
                for item in res:
                    # [bbox, text, score]
                    text = str(item[1]).strip()
                    score = float(item[2]) * 100.0
                    if text:
                        out.append((text, score))
        else:
            res = engine(crop)
            txts = getattr(res, "txts", None) or []
            scores = getattr(res, "scores", None) or []
            for text, sc in zip(txts, scores):
                t = str(text).strip()
                if t:
                    out.append((t, float(sc) * 100.0))
    return out


def _eval_tags(texts: List[str], known_tags: List[str]) -> Dict[str, Any]:
    joined_compact = _norm_compact(" ".join(texts))
    item_compacts = [_norm_compact(t) for t in texts if t.strip()]
    known_compact = {_norm_compact(t): t for t in known_tags}

    found_exact = []
    found_joined = []
    missed = []
    for kt in known_tags:
        kc = _norm_compact(kt)
        if any(kc == ic or kc in ic for ic in item_compacts):
            found_exact.append(kt)
        elif kc and kc in joined_compact:
            found_joined.append(kt)
        else:
            missed.append(kt)

    # Tag-shaped tokens not matching any known tag (candidates for false-tag audit)
    unknown_tag_tokens: Set[str] = set()
    for t in texts:
        for m in TAG_SHAPE_RE.finditer(t.upper()):
            tok = m.group(0).strip()
            tc = _norm_compact(tok)
            if len(tc) >= 4 and not any(kc in tc or tc in kc for kc in known_compact):
                unknown_tag_tokens.add(tok)

    return {
        "found_exact": found_exact,
        "found_joined": found_joined,
        "missed": missed,
        "recall_exact": f"{len(found_exact)}/{len(known_tags)}",
        "recall_any": f"{len(found_exact) + len(found_joined)}/{len(known_tags)}",
        "unknown_tag_shaped_count": len(unknown_tag_tokens),
        "unknown_tag_shaped_sample": sorted(unknown_tag_tokens)[:20],
    }


def main() -> int:
    ocr_tags = json.loads(OCR_TAGS_PATH.read_text(encoding="utf-8"))
    proc = psutil.Process(os.getpid())
    rss_before_mb = round(proc.memory_info().rss / (1024 * 1024), 1)

    pkg_name, rapid_engine, cold_start_ms, pkg_dir = _load_rapidocr()
    model_size_mb = _dir_size_mb(pkg_dir)
    rss_after_load_mb = round(proc.memory_info().rss / (1024 * 1024), 1)

    # Warm up once on a tiny dummy canvas so steady-state timing excludes first ONNX session JIT.
    _run_rapid_on_image(rapid_engine, pkg_name, Image.new("RGB", (256, 128), (255, 255, 255)))

    report: Dict[str, Any] = {
        "env": {
            "python": platform.python_version(),
            "arch": platform.machine(),
            "rapidocr_pkg": pkg_name,
            "model_dir_size_mb": model_size_mb,
            "cold_start_ms": round(cold_start_ms, 1),
            "rss_before_load_mb": rss_before_mb,
            "rss_after_load_mb": rss_after_load_mb,
        },
        "cases": [],
    }

    for fname in ("scanned_sample.pdf", "a0_drawing_sample.pdf"):
        pdf_path = CORPUS_DIR / fname
        known_tags = [t["tag"] for t in ocr_tags["documents"][fname]["tags"]]
        # For a0_drawing_sample.pdf, render page as raster image at target DPI so both engines OCR identical pixels
        dpis = (200, 300) if fname == "scanned_sample.pdf" else (200,)
        for dpi in dpis:
            doc = pymupdf.open(str(pdf_path))
            pix = doc[0].get_pixmap(dpi=dpi, alpha=False)
            pil_img = Image.frombytes("RGB", (pix.width, pix.height), pix.samples)
            doc.close()

            # Tesseract (existing TiledOCREngine on the exact PDF page at same DPI)
            t0 = time.perf_counter()
            tess_regions = TiledOCREngine.process_page_ocr(
                pdf_path=pdf_path,
                page_number=1,
                document_id=uuid4(),
                page_id=uuid4(),
                dpi=dpi,
            )
            tess_ms = (time.perf_counter() - t0) * 1000.0
            tess_texts = [r.raw_text for r in tess_regions]
            tess_conf = round(statistics.mean([r.confidence for r in tess_regions if r.confidence is not None]), 1) if tess_regions else 0.0

            # RapidOCR (identical pixels & tile size/overlap)
            t1 = time.perf_counter()
            rapid_items = _run_rapid_on_image(rapid_engine, pkg_name, pil_img)
            rapid_ms = (time.perf_counter() - t1) * 1000.0
            rapid_texts = [t for t, _ in rapid_items]
            rapid_conf = round(statistics.mean([c for _, c in rapid_items]), 1) if rapid_items else 0.0

            union_texts = tess_texts + rapid_texts
            rss_now_mb = round(proc.memory_info().rss / (1024 * 1024), 1)

            report["cases"].append({
                "file": fname,
                "dpi": dpi,
                "pixels": f"{pix.width}x{pix.height}",
                "tiles": len(_iter_tiles(pix.width, pix.height)),
                "rss_after_case_mb": rss_now_mb,
                "tesseract": {
                    "ms": round(tess_ms, 1),
                    "regions": len(tess_texts),
                    "mean_conf": tess_conf,
                    "raw_sample": tess_texts[:25],
                    "tags": _eval_tags(tess_texts, known_tags),
                },
                "rapidocr": {
                    "ms": round(rapid_ms, 1),
                    "lines": len(rapid_texts),
                    "mean_conf": rapid_conf,
                    "raw_sample": rapid_texts[:25],
                    "tags": _eval_tags(rapid_texts, known_tags),
                },
                "union": _eval_tags(union_texts, known_tags),
            })

    print(json.dumps(report, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
