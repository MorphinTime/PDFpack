"""Phase 2 equivalence, fallback, and ReDoS tests for RapidFuzz (2A) and RE2 (2B)."""

from __future__ import annotations

import asyncio
import json
import random
from pathlib import Path
from uuid import uuid4

import pytest

from pdfpack_api.repository import repo
from pdfpack_api.services.document_service import DocumentService
from pdfpack_api.services.search_service import SearchService
from pdfpack_common import fuzzy as fuzzy_mod
from pdfpack_common import regex_utils as rx_mod
from pdfpack_common.models import MatchTier, SearchQueryRequest, SearchType
from pdfpack_common.search_errors import RegexValidationError

CORPUS_DIR = Path(__file__).parent / "corpus"
GOLDEN_QUERIES_PATH = Path(__file__).parent / "golden" / "queries.json"


def _make_pairs(count: int = 2500) -> list[tuple[str, str]]:
    rng = random.Random(42)
    base_words = [
        "VALVE", "VAVLE", "PT-001A", "PTOO1A", "TRANSMITTER", "TRASMITTER",
        "10-FV-102B", "CALIBRATION", "DIAGRAM", "REPRODUCTION", "CA", "ABC",
        "FLANGED", "SUCTION", "PID-4001", "", "A", "ÜBER", "NA0331/U16/001",
    ]
    pairs: list[tuple[str, str]] = []
    for a in base_words:
        for b in base_words:
            pairs.append((a, b))
    alphabet = "ABCDEFG0123-/_"
    while len(pairs) < count:
        n1 = rng.randint(0, 18)
        n2 = max(0, n1 + rng.randint(-3, 3))
        s1 = "".join(rng.choice(alphabet) for _ in range(n1))
        s2 = "".join(rng.choice(alphabet) for _ in range(n2))
        pairs.append((s1, s2))
    return pairs[:count]


def test_rapidfuzz_equivalence_with_python_osa(monkeypatch):
    pytest.importorskip("rapidfuzz")
    pairs = _make_pairs(2500)

    monkeypatch.setenv("ENABLE_RAPIDFUZZ", "true")
    for max_dist in (1, 2):
        for s1, s2 in pairs:
            py_d = fuzzy_mod._damerau_levenshtein_python(s1, s2, max_dist=max_dist)
            rf_d = fuzzy_mod.damerau_levenshtein_distance(s1, s2, max_dist=max_dist)
            assert rf_d == py_d, f"Mismatch for ({s1!r}, {s2!r}, max_dist={max_dist}): py={py_d}, rf={rf_d}"


def test_rapidfuzz_fallback_when_missing_or_raising(monkeypatch):
    monkeypatch.setenv("ENABLE_RAPIDFUZZ", "true")
    monkeypatch.setattr(fuzzy_mod, "_get_rapidfuzz_osa", lambda: None)
    assert fuzzy_mod.damerau_levenshtein_distance("VALVE", "VAVLE", max_dist=1) == 1

    class _Boom:
        @staticmethod
        def distance(*_args, **_kwargs):
            raise RuntimeError("boom")

    monkeypatch.setattr(fuzzy_mod, "_get_rapidfuzz_osa", lambda: _Boom())
    assert fuzzy_mod.damerau_levenshtein_distance("VALVE", "VAVLE", max_dist=1) == 1
    assert fuzzy_mod.damerau_levenshtein_distance("VALVE", "XXXXX", max_dist=1) == 2


def test_re2_pattern_corpus_equivalence(monkeypatch):
    pytest.importorskip("re2")
    patterns = [
        (r"/PT[-_ ]001A/", False),
        (r"regex:PID-[0-9]{4}", False),
        (r"/C30-[A-Z0-9-]+/", True),
        (r"/10-FV-\d{3}[A-Z]/", False),
        (r"/(SUCTION|BYPASS)/", False),
        (r"/PT_001A\b/", False),
    ]
    samples = [
        "SUCTION LINE [PT-001A] AND PT_001A and pt 001a",
        "IND-PID-4002 VALVE-PID-4001 10-FV-102B",
        'LINE: 10"-C30-PT-001A-CS BYPASS',
        "NO MATCH HERE 12345",
    ]
    for pat, cs in patterns:
        monkeypatch.setenv("ENABLE_RE2_REGEX", "false")
        py_c = rx_mod.compile_safe_regex(pat, case_sensitive=cs)
        monkeypatch.setenv("ENABLE_RE2_REGEX", "true")
        re2_c = rx_mod.compile_safe_regex(pat, case_sensitive=cs)
        assert type(re2_c.pattern).__module__.startswith("re2"), f"Expected RE2 engine for {pat}"
        assert py_c.required_literals == re2_c.required_literals
        for text in samples:
            py_spans = [(m.span(), m.group(0)) for m in py_c.pattern.finditer(text)]
            re2_spans = [(m.span(), m.group(0)) for m in re2_c.pattern.finditer(text)]
            assert re2_spans == py_spans, f"Span mismatch for {pat} on {text!r}: {py_spans} vs {re2_spans}"


def test_re2_lookaround_fallback_and_redos_still_rejected(monkeypatch):
    pytest.importorskip("re2")
    monkeypatch.setenv("ENABLE_RE2_REGEX", "true")

    # Lookahead must fall back cleanly to stdlib re
    la = rx_mod.compile_safe_regex(r"/(?=PT)PT-001A/", case_sensitive=False)
    assert la.pattern.search("tag PT-001A") is not None

    # Pathological nested quantifier must still be rejected by AST validator BEFORE either engine
    for evil in (r"/(a+)+$/", r"/((a+)|b)+/", r"/(a|aa)+/", r"/a\1/"):
        with pytest.raises(RegexValidationError):
            rx_mod.compile_safe_regex(evil)

    # Missing RE2 library falls back cleanly
    monkeypatch.setattr(rx_mod, "_get_re2_module", lambda: None)
    fb = rx_mod.compile_safe_regex(r"/PT[-_ ]001A/")
    assert fb.pattern.search("PT-001A") is not None


@pytest.mark.ocr_heavy
def test_golden_queries_identical_flags_off_vs_on(monkeypatch):
    pytest.importorskip("rapidfuzz")
    pytest.importorskip("re2")

    golden = json.loads(GOLDEN_QUERIES_PATH.read_text(encoding="utf-8"))
    org_id = f"org_p2_golden_{uuid4().hex[:8]}"
    monkeypatch.setenv("OCR_DEFAULT_DPI", "300")

    docs_map: dict[str, tuple] = {}
    for key, fname in golden["corpus_documents"].items():
        p = CORPUS_DIR / fname
        did = uuid4()
        repo.create_document(did, fname, str(p), uuid4().hex, p.stat().st_size, org_id, "p2_test")
        asyncio.run(DocumentService.process_document_pipeline(did, p))
        docs_map[key] = (did, repo.get_document(did))

    base_modes = [
        MatchTier.EXACT_NATIVE,
        MatchTier.EXACT_OCR,
        MatchTier.NORMALIZED_VARIANT,
        MatchTier.OCR_CONFUSION,
    ]
    all_docs = [v[1] for v in docs_map.values()]

    def _run_all() -> dict[str, list]:
        out = {}
        for entry in golden["queries"]:
            inc_f = bool(entry.get("include_fuzzy", False))
            modes = list(base_modes) + ([MatchTier.FUZZY_CANDIDATE] if inc_f else [])
            req = SearchQueryRequest(
                query=entry["query"],
                search_type=SearchType(entry["search_type"]),
                include_fuzzy=inc_f,
                fuzzy_max_distance=int(entry.get("fuzzy_max_distance", 1)),
                modes=modes,
            )
            if entry["target"] == "VAULT":
                resp = SearchService.execute_vault_search(documents=all_docs, request=req)
            else:
                resp = SearchService.execute_search(docs_map[entry["target"]][0], req)
            out[entry["id"]] = sorted((h.filename or "", h.page_number, h.matched_text, h.match_tier.value) for h in resp.hits)
        return out

    monkeypatch.setenv("ENABLE_RAPIDFUZZ", "false")
    monkeypatch.setenv("ENABLE_RE2_REGEX", "false")
    off_results = _run_all()

    monkeypatch.setenv("ENABLE_RAPIDFUZZ", "true")
    monkeypatch.setenv("ENABLE_RE2_REGEX", "true")
    on_results = _run_all()

    assert on_results == off_results
