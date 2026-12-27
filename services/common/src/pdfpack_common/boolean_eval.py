"""
PDFpack Boolean & Spatial Proximity Query AST Parser and Evaluator.
Supports:
- Boolean expressions: AND, OR, NOT (unary or implicit AND NOT), nested parentheses
- Proximity: NEAR/N and bare NEAR (uses default_proximity_distance) with CENTER or EDGE metric
- Embedded leaves: phrases ("..."), wildcards (*, ?), regex (/pattern/ or regex:...),
  and engineering spec/range predicates (>=150PSI, 100..500, DN50)
- Strict syntax validation raising QuerySyntaxError (maps to HTTP 422)
- Candidate page-set algebra pushdown before hydrating page regions
"""

from __future__ import annotations

import math
import re
from dataclasses import dataclass
from typing import Callable, List, Literal, Optional, Set, Tuple, Union

from pdfpack_common.models import BoundingBox, SearchHit
from pdfpack_common.search_errors import QuerySyntaxError
from pdfpack_common.spec_units import SpecQuery, parse_spec_query

_NEAR_TOKEN_RE = re.compile(r"^NEAR(?:/(\d+(?:\.\d+)?))?$", re.IGNORECASE)
_TOKEN_RE = re.compile(
    r'("[^"]*"|\'[^\']*\'|/(?:\\.|[^/\\])+/[i]?|regex:[^\s()]+|\bNEAR/\d+(?:\.\d+)?\b|[^\s()]+|[()])',
    re.IGNORECASE,
)


def bbox_center(bbox: BoundingBox) -> Tuple[float, float]:
    return (bbox.x + bbox.width / 2.0, bbox.y + bbox.height / 2.0)


def bbox_distance(b1: BoundingBox, b2: BoundingBox) -> float:
    """Euclidean center-to-center distance in PDF points."""
    c1 = bbox_center(b1)
    c2 = bbox_center(b2)
    return math.hypot(c1[0] - c2[0], c1[1] - c2[1])


def bbox_edge_distance(b1: BoundingBox, b2: BoundingBox) -> float:
    """Shortest gap distance between two axis-aligned bounding box edges (0 when overlapping)."""
    x1_min, y1_min, x1_max, y1_max = b1.to_rect()
    x2_min, y2_min, x2_max, y2_max = b2.to_rect()
    dx = max(0.0, x1_min - x2_max, x2_min - x1_max)
    dy = max(0.0, y1_min - y2_max, y2_min - y1_max)
    return math.hypot(dx, dy)


def compute_proximity_distance(
    b1: BoundingBox,
    b2: BoundingBox,
    metric: Literal["CENTER", "EDGE"] = "CENTER",
) -> float:
    return bbox_edge_distance(b1, b2) if metric == "EDGE" else bbox_distance(b1, b2)


# ------------------------------------------------------------------------------
# AST Nodes
# ------------------------------------------------------------------------------

@dataclass(frozen=True)
class TermNode:
    text: str


@dataclass(frozen=True)
class PhraseNode:
    text: str


@dataclass(frozen=True)
class WildcardNode:
    pattern: str


@dataclass(frozen=True)
class RegexNode:
    pattern: str


@dataclass(frozen=True)
class SpecNode:
    raw: str
    spec: SpecQuery


@dataclass(frozen=True)
class NotNode:
    operand: "BooleanExpr"


@dataclass(frozen=True)
class AndNode:
    left: "BooleanExpr"
    right: "BooleanExpr"


@dataclass(frozen=True)
class OrNode:
    left: "BooleanExpr"
    right: "BooleanExpr"


@dataclass(frozen=True)
class NearNode:
    left: "BooleanExpr"
    right: "BooleanExpr"
    max_distance: float


LeafNode = Union[TermNode, PhraseNode, WildcardNode, RegexNode, SpecNode]
BooleanExpr = Union[LeafNode, NotNode, AndNode, OrNode, NearNode]


def _make_leaf(raw_tok: str) -> LeafNode:
    tok = raw_tok.strip()
    if (tok.startswith('"') and tok.endswith('"') and len(tok) >= 2) or (
        tok.startswith("'") and tok.endswith("'") and len(tok) >= 2
    ):
        return PhraseNode(tok)
    if (tok.startswith("/") and tok.endswith("/") and len(tok) > 2) or tok.lower().startswith("regex:"):
        return RegexNode(tok)
    if "*" in tok or "?" in tok:
        return WildcardNode(tok)
    spec = parse_spec_query(tok, allow_implicit_pipe_or_value=False)
    if spec is not None:
        return SpecNode(raw=tok, spec=spec)
    return TermNode(tok)


def _is_near_token(tok: str) -> bool:
    return bool(_NEAR_TOKEN_RE.match(tok))


def _parse_near_distance(tok: str, default_distance: float) -> float:
    m = _NEAR_TOKEN_RE.match(tok)
    if not m or m.group(1) is None:
        return max(1.0, float(default_distance))
    dist = float(m.group(1))
    if dist <= 0.0 or dist > 5000.0:
        raise QuerySyntaxError(
            "QUERY_SYNTAX_ERROR",
            f"Proximity distance in {tok} must be between 1 and 5000 PDF points.",
            {"token": tok},
        )
    return dist


class BooleanQueryEvaluator:
    """
    Parses and evaluates Boolean & spatial proximity expressions against document pages.
    Preserves legacy tokenize() / to_rpn() / evaluate_page() helpers alongside the new AST API.
    """

    OPERATORS = {"AND", "OR", "NOT"}
    PRECEDENCE = {"NOT": 3, "AND": 2, "OR": 1}

    @classmethod
    def tokenize(cls, query: str) -> List[str]:
        """Tokenizes query into parentheses, operators, NEAR[/dist], phrases, regexes, and terms."""
        # Protect regex /.../ and quoted phrases from parenthesis splitting
        tokens: List[str] = []
        for match in _TOKEN_RE.finditer(query):
            tok = match.group(0).strip()
            if tok:
                tokens.append(tok)

        # Normalize cases where a non-quoted/non-regex token didn't split parens (rare fallback)
        expanded: List[str] = []
        for tok in tokens:
            if tok in ("(", ")") or tok.startswith(('"', "'", "/")) or tok.lower().startswith("regex:"):
                expanded.append(tok)
            elif "(" in tok or ")" in tok:
                for sub in re.split(r"([()])", tok):
                    if sub.strip():
                        expanded.append(sub.strip())
            else:
                expanded.append(tok)

        # Insert implicit AND before binary NOT (e.g. 'VALVE NOT SPARE' -> 'VALVE AND NOT SPARE')
        normalized: List[str] = []
        for i, tok in enumerate(expanded):
            upper = tok.upper()
            if upper == "NOT" and i > 0:
                prev_upper = expanded[i - 1].upper()
                if (
                    prev_upper not in cls.OPERATORS
                    and not _is_near_token(prev_upper)
                    and prev_upper != "("
                ):
                    normalized.append("AND")
            normalized.append(tok)

        return normalized

    @classmethod
    def parse(cls, query: str, default_proximity_distance: Optional[float] = None) -> BooleanExpr:
        """
        Recursive-descent parser producing a validated BooleanExpr AST.
        Precedence (low -> high): OR < AND / NEAR < NOT < (expr) / leaf.
        Raises QuerySyntaxError on unbalanced parens, empty expressions, or dangling operators.
        """
        default_near = float(default_proximity_distance) if default_proximity_distance else 100.0
        tokens = cls.tokenize(query)
        if not tokens:
            raise QuerySyntaxError("QUERY_SYNTAX_ERROR", "Search expression cannot be empty.")

        pos = 0
        n = len(tokens)

        def peek() -> Optional[str]:
            return tokens[pos] if pos < n else None

        def consume() -> str:
            nonlocal pos
            tok = tokens[pos]
            pos += 1
            return tok

        def parse_or() -> BooleanExpr:
            node = parse_and_near()
            while peek() is not None and peek().upper() == "OR":  # type: ignore[union-attr]
                consume()
                right = parse_and_near()
                node = OrNode(left=node, right=right)
            return node

        def parse_and_near() -> BooleanExpr:
            node = parse_not()
            while True:
                tok = peek()
                if tok is None:
                    break
                upper = tok.upper()
                if upper == "AND":
                    consume()
                    right = parse_not()
                    node = AndNode(left=node, right=right)
                elif _is_near_token(upper):
                    near_tok = consume()
                    max_dist = _parse_near_distance(near_tok, default_near)
                    right = parse_not()
                    node = NearNode(left=node, right=right, max_distance=max_dist)
                else:
                    break
            return node

        def parse_not() -> BooleanExpr:
            tok = peek()
            if tok is not None and tok.upper() == "NOT":
                consume()
                return NotNode(operand=parse_not())
            return parse_primary()

        def parse_primary() -> BooleanExpr:
            tok = peek()
            if tok is None:
                raise QuerySyntaxError(
                    "QUERY_SYNTAX_ERROR",
                    "Unexpected end of expression. Check for a dangling operator.",
                )
            if tok == "(":
                consume()
                if peek() == ")":
                    raise QuerySyntaxError("QUERY_SYNTAX_ERROR", "Empty parentheses are not allowed.")
                inner = parse_or()
                if peek() != ")":
                    raise QuerySyntaxError("QUERY_SYNTAX_ERROR", "Missing closing parenthesis ')'.")
                consume()
                return inner
            if tok == ")":
                raise QuerySyntaxError("QUERY_SYNTAX_ERROR", "Unexpected closing parenthesis ')'.")
            if tok.upper() in ("AND", "OR") or _is_near_token(tok):
                raise QuerySyntaxError(
                    "QUERY_SYNTAX_ERROR",
                    f"Unexpected operator '{tok}'. Expected a search term or '('.",
                )
            consume()
            return _make_leaf(tok)

        ast = parse_or()
        if pos < n:
            leftover = tokens[pos]
            if leftover == ")":
                raise QuerySyntaxError("QUERY_SYNTAX_ERROR", "Unmatched closing parenthesis ')'.")
            raise QuerySyntaxError(
                "QUERY_SYNTAX_ERROR",
                f"Unexpected token '{leftover}'. Use AND, OR, NOT, or quotes for multi-word terms.",
                {"token": leftover},
            )
        return ast

    @classmethod
    def collect_leaves(cls, node: BooleanExpr) -> List[LeafNode]:
        if isinstance(node, (TermNode, PhraseNode, WildcardNode, RegexNode, SpecNode)):
            return [node]
        if isinstance(node, NotNode):
            return cls.collect_leaves(node.operand)
        return cls.collect_leaves(node.left) + cls.collect_leaves(node.right)

    @classmethod
    def extract_candidate_pages(
        cls,
        node: BooleanExpr,
        leaf_pages_resolver: Callable[[LeafNode], Optional[Set[int]]],
    ) -> Optional[Set[int]]:
        """
        Evaluates page-level set algebra directly over posting indexes before hydrating regions.
        Returns None when a branch cannot be safely pruned (e.g., unary NOT or unprunable regex).
        """
        if isinstance(node, (TermNode, PhraseNode, WildcardNode, RegexNode, SpecNode)):
            return leaf_pages_resolver(node)
        if isinstance(node, NotNode):
            # Negation alone cannot safely prune to a subset without knowing the full page universe
            return None
        if isinstance(node, (AndNode, NearNode)):
            left_p = cls.extract_candidate_pages(node.left, leaf_pages_resolver)
            right_p = cls.extract_candidate_pages(node.right, leaf_pages_resolver)
            if left_p is not None and right_p is not None:
                return left_p & right_p
            return left_p if left_p is not None else right_p
        if isinstance(node, OrNode):
            left_p = cls.extract_candidate_pages(node.left, leaf_pages_resolver)
            right_p = cls.extract_candidate_pages(node.right, leaf_pages_resolver)
            if left_p is not None and right_p is not None:
                return left_p | right_p
            return None
        return None

    @classmethod
    def extract_vault_candidate_pages(
        cls,
        node: BooleanExpr,
        leaf_docs_resolver: Callable[[LeafNode], Optional[dict]],
    ) -> Optional[dict]:
        """
        Evaluates multi-document page-set algebra over {doc_id: {page_numbers}} maps
        directly from database indexes before hydrating any document or region.
        Returns None when a branch cannot be safely pruned.
        """
        if isinstance(node, (TermNode, PhraseNode, WildcardNode, RegexNode, SpecNode)):
            return leaf_docs_resolver(node)
        if isinstance(node, NotNode):
            return None
        if isinstance(node, (AndNode, NearNode)):
            left_m = cls.extract_vault_candidate_pages(node.left, leaf_docs_resolver)
            right_m = cls.extract_vault_candidate_pages(node.right, leaf_docs_resolver)
            if left_m is not None and right_m is not None:
                out = {}
                for doc_id, l_pages in left_m.items():
                    r_pages = right_m.get(doc_id)
                    if r_pages:
                        inter = l_pages & r_pages
                        if inter:
                            out[doc_id] = inter
                return out
            return left_m if left_m is not None else right_m
        if isinstance(node, OrNode):
            left_m = cls.extract_vault_candidate_pages(node.left, leaf_docs_resolver)
            right_m = cls.extract_vault_candidate_pages(node.right, leaf_docs_resolver)
            if left_m is not None and right_m is not None:
                out = {doc_id: set(pages) for doc_id, pages in left_m.items() if pages}
                for doc_id, r_pages in right_m.items():
                    if r_pages:
                        out.setdefault(doc_id, set()).update(r_pages)
                return out
            return None
        return None

    @classmethod
    def evaluate_ast_on_page(
        cls,
        page_number: int,
        node: BooleanExpr,
        leaf_hit_getter: Callable[[LeafNode, int], List[SearchHit]],
        proximity_metric: Literal["CENTER", "EDGE"] = "CENTER",
    ) -> List[SearchHit]:
        """Evaluates a BooleanExpr AST for a single page and returns positive matching hits."""

        def _eval(expr: BooleanExpr) -> Tuple[bool, List[SearchHit]]:
            if isinstance(expr, (TermNode, PhraseNode, WildcardNode, RegexNode, SpecNode)):
                hits = leaf_hit_getter(expr, page_number)
                return (len(hits) > 0, hits)

            if isinstance(expr, NotNode):
                val, _ = _eval(expr.operand)
                return (not val, [])

            if isinstance(expr, AndNode):
                v1, h1 = _eval(expr.left)
                if not v1:
                    return (False, [])
                v2, h2 = _eval(expr.right)
                if not v2:
                    return (False, [])
                return (True, h1 + h2)

            if isinstance(expr, OrNode):
                v1, h1 = _eval(expr.left)
                v2, h2 = _eval(expr.right)
                combined: List[SearchHit] = []
                if v1:
                    combined.extend(h1)
                if v2:
                    combined.extend(h2)
                return (v1 or v2, combined)

            if isinstance(expr, NearNode):
                v1, h1 = _eval(expr.left)
                if not v1:
                    return (False, [])
                v2, h2 = _eval(expr.right)
                if not v2:
                    return (False, [])
                prox_hits: List[SearchHit] = []
                found = False
                max_dist = expr.max_distance
                for a in h1:
                    best_b = None
                    best_d = float("inf")
                    for b in h2:
                        d = compute_proximity_distance(a.bbox, b.bbox, metric=proximity_metric)
                        if d <= max_dist and d < best_d:
                            best_d = d
                            best_b = b
                    if best_b is not None:
                        found = True
                        prox_bonus = round(max(0.0, 1.0 - (best_d / max(max_dist, 1.0))), 3)
                        a_copy = a.model_copy()
                        a_copy.context_snippet = (
                            f"PROXIMITY [{a.matched_text}] NEAR/{int(max_dist)} [{best_b.matched_text}] "
                            f"(dist: {round(best_d, 1)}pt) ON PAGE {page_number}"
                        )
                        a_copy.relevance_score = prox_bonus
                        prox_hits.append(a_copy)
                for b in h2:
                    best_a = None
                    best_d = float("inf")
                    for a in h1:
                        d = compute_proximity_distance(a.bbox, b.bbox, metric=proximity_metric)
                        if d <= max_dist and d < best_d:
                            best_d = d
                            best_a = a
                    if best_a is not None:
                        prox_bonus = round(max(0.0, 1.0 - (best_d / max(max_dist, 1.0))), 3)
                        b_copy = b.model_copy()
                        b_copy.context_snippet = (
                            f"PROXIMITY [{b.matched_text}] NEAR/{int(max_dist)} [{best_a.matched_text}] "
                            f"(dist: {round(best_d, 1)}pt) ON PAGE {page_number}"
                        )
                        b_copy.relevance_score = prox_bonus
                        prox_hits.append(b_copy)
                return (found, prox_hits)

            return (False, [])

        matched, raw_hits = _eval(node)
        if not matched:
            return []

        seen_keys = set()
        unique_hits: List[SearchHit] = []
        for h in raw_hits:
            k = (h.page_number, round(h.bbox.x, 1), round(h.bbox.y, 1), h.matched_text)
            if k not in seen_keys:
                seen_keys.add(k)
                unique_hits.append(h)
        return unique_hits

    @classmethod
    def to_rpn(cls, tokens: List[str]) -> List[str]:
        """Legacy Shunting-yard RPN converter preserved for backward compatibility."""
        output: List[str] = []
        op_stack: List[str] = []

        for tok in tokens:
            upper = tok.upper()
            is_near = _is_near_token(upper)

            if is_near or upper in cls.OPERATORS:
                op_name = upper
                prec = 2 if is_near else cls.PRECEDENCE[upper]

                while op_stack and op_stack[-1] != "(":
                    top_op = op_stack[-1]
                    top_prec = 2 if _is_near_token(top_op) else cls.PRECEDENCE.get(top_op, 0)
                    if top_prec >= prec:
                        output.append(op_stack.pop())
                    else:
                        break
                op_stack.append(op_name)
            elif tok == "(":
                op_stack.append("(")
            elif tok == ")":
                while op_stack and op_stack[-1] != "(":
                    output.append(op_stack.pop())
                if op_stack and op_stack[-1] == "(":
                    op_stack.pop()
            else:
                output.append(tok)

        while op_stack:
            output.append(op_stack.pop())

        return output

    @classmethod
    def evaluate_page(
        cls,
        page_number: int,
        rpn_tokens: List[str],
        term_hit_getter: Callable[[str, int], List[SearchHit]],
    ) -> List[SearchHit]:
        """Legacy RPN evaluator preserved for direct callers."""
        stack: List[Tuple[bool, List[SearchHit]]] = []

        for token in rpn_tokens:
            upper = token.upper()
            if upper == "NOT":
                if not stack:
                    continue
                val, _hits = stack.pop()
                stack.append((not val, []))
            elif upper == "AND":
                if len(stack) < 2:
                    continue
                val2, hits2 = stack.pop()
                val1, hits1 = stack.pop()
                res = val1 and val2
                stack.append((res, (hits1 + hits2) if res else []))
            elif upper == "OR":
                if len(stack) < 2:
                    continue
                val2, hits2 = stack.pop()
                val1, hits1 = stack.pop()
                combined = []
                if val1:
                    combined.extend(hits1)
                if val2:
                    combined.extend(hits2)
                stack.append((val1 or val2, combined))
            elif _is_near_token(upper):
                if len(stack) < 2:
                    continue
                _val2, hits2 = stack.pop()
                _val1, hits1 = stack.pop()
                max_dist = _parse_near_distance(upper, 100.0)
                proximity_hits: List[SearchHit] = []
                found_near = False
                for h1 in hits1:
                    for h2 in hits2:
                        dist = bbox_distance(h1.bbox, h2.bbox)
                        if dist <= max_dist:
                            found_near = True
                            a1 = h1.model_copy()
                            a2 = h2.model_copy()
                            a1.context_snippet = (
                                f"PROXIMITY [{h1.matched_text}] NEAR/{int(max_dist)} [{h2.matched_text}] "
                                f"(dist: {round(dist, 1)}pt) ON PAGE {page_number}"
                            )
                            a2.context_snippet = (
                                f"PROXIMITY [{h2.matched_text}] NEAR/{int(max_dist)} [{h1.matched_text}] "
                                f"(dist: {round(dist, 1)}pt) ON PAGE {page_number}"
                            )
                            proximity_hits.extend([a1, a2])
                stack.append((found_near, proximity_hits))
            else:
                term_hits = term_hit_getter(token, page_number)
                stack.append((len(term_hits) > 0, term_hits))

        if stack and stack[-1][0]:
            seen_keys = set()
            unique_hits: List[SearchHit] = []
            for h in stack[-1][1]:
                k = (h.page_number, h.bbox.x, h.bbox.y, h.matched_text)
                if k not in seen_keys:
                    seen_keys.add(k)
                    unique_hits.append(h)
            return unique_hits
        return []
