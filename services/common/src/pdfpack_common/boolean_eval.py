"""
PDFpack Boolean & Spatial Proximity Query Parser & Evaluator.
Supports Boolean expressions (AND, OR, NOT, parentheses) and spatial co-location (NEAR/N).
"""

from __future__ import annotations

import math
import re
from typing import List, Dict, Set, Tuple, Optional, Any, Callable
from uuid import UUID

from pdfpack_common.models import (
    PageTextRegion,
    BoundingBox,
    SearchHit,
    MatchTier,
    MatchTierConfidence,
)
from pdfpack_common.normalizer import TagNormalizer


def bbox_center(bbox: BoundingBox) -> Tuple[float, float]:
    return (bbox.x + bbox.width / 2.0, bbox.y + bbox.height / 2.0)


def bbox_distance(b1: BoundingBox, b2: BoundingBox) -> float:
    c1 = bbox_center(b1)
    c2 = bbox_center(b2)
    return math.hypot(c1[0] - c2[0], c1[1] - c2[1])


class BooleanQueryEvaluator:
    """
    Parses and evaluates boolean & proximity expressions against document pages.
    """

    OPERATORS = {"AND", "OR", "NOT"}
    PRECEDENCE = {"NOT": 3, "AND": 2, "OR": 1}

    @classmethod
    def tokenize(cls, query: str) -> List[str]:
        """Tokenizes boolean query into parentheses, operators, NEAR/dist, and terms."""
        # Normalize spaces around parentheses
        q = query.replace("(", " ( ").replace(")", " ) ")
        pattern = r'("[^"]*"|\'[^\']*\'|\bNEAR/\d+\b|[^\s()]+|[()])'
        tokens = []
        for match in re.finditer(pattern, q):
            tok = match.group(0).strip()
            if tok:
                tokens.append(tok)

        normalized_tokens: List[str] = []
        for i, tok in enumerate(tokens):
            upper = tok.upper()
            if upper == "NOT" and i > 0:
                prev_upper = tokens[i - 1].upper()
                if (
                    prev_upper not in cls.OPERATORS
                    and not re.match(r"^NEAR/\d+$", prev_upper)
                    and prev_upper != "("
                ):
                    normalized_tokens.append("AND")
            normalized_tokens.append(tok)

        return normalized_tokens

    @classmethod
    def to_rpn(cls, tokens: List[str]) -> List[str]:
        """Converts infix tokens to Reverse Polish Notation (RPN) via Shunting-yard."""
        output: List[str] = []
        op_stack: List[str] = []

        for tok in tokens:
            upper = tok.upper()
            is_near = bool(re.match(r"^NEAR/\d+$", upper))

            if is_near or upper in cls.OPERATORS:
                op_name = upper
                prec = 2 if is_near else cls.PRECEDENCE[upper]

                while op_stack and op_stack[-1] != "(":
                    top_op = op_stack[-1]
                    top_prec = 2 if re.match(r"^NEAR/\d+$", top_op) else cls.PRECEDENCE.get(top_op, 0)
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
        """
        Evaluates RPN expression for a single page.
        Returns all positive matching hits if the boolean condition is satisfied.
        """
        # Stack contains tuples: (bool_result: bool, hits_involved: List[SearchHit])
        stack: List[Tuple[bool, List[SearchHit]]] = []

        for token in rpn_tokens:
            upper = token.upper()
            if upper == "NOT":
                if not stack:
                    continue
                val, hits = stack.pop()
                # NOT inverses truth, and carries forward no hits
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
                res = val1 or val2
                combined = []
                if val1:
                    combined.extend(hits1)
                if val2:
                    combined.extend(hits2)
                stack.append((res, combined))

            elif re.match(r"^NEAR/\d+$", upper):
                if len(stack) < 2:
                    continue
                val2, hits2 = stack.pop()
                val1, hits1 = stack.pop()
                max_dist = float(upper.split("/")[1])

                # Check proximity between hits1 and hits2
                proximity_hits: List[SearchHit] = []
                found_near = False

                for h1 in hits1:
                    for h2 in hits2:
                        dist = bbox_distance(h1.bbox, h2.bbox)
                        if dist <= max_dist:
                            found_near = True
                            # Annotate context
                            annotated_h1 = h1.model_copy()
                            annotated_h2 = h2.model_copy()
                            annotated_h1.context_snippet = (
                                f"PROXIMITY [{h1.matched_text}] NEAR/{int(max_dist)} [{h2.matched_text}] "
                                f"(dist: {round(dist, 1)}pt) ON PAGE {page_number}"
                            )
                            annotated_h2.context_snippet = (
                                f"PROXIMITY [{h2.matched_text}] NEAR/{int(max_dist)} [{h1.matched_text}] "
                                f"(dist: {round(dist, 1)}pt) ON PAGE {page_number}"
                            )
                            proximity_hits.extend([annotated_h1, annotated_h2])

                stack.append((found_near, proximity_hits))

            else:
                # Leaf term: query term hits on this page
                term_hits = term_hit_getter(token, page_number)
                has_hits = len(term_hits) > 0
                stack.append((has_hits, term_hits))

        if stack and stack[-1][0]:
            # Deduplicate hits by (bbox, matched_text)
            seen_keys = set()
            unique_hits: List[SearchHit] = []
            for h in stack[-1][1]:
                k = (h.page_number, h.bbox.x, h.bbox.y, h.matched_text)
                if k not in seen_keys:
                    seen_keys.add(k)
                    unique_hits.append(h)
            return unique_hits

        return []
