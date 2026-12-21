"""Native PyMuPDF (fitz) figure & table detector and cropper for raw academic PDFs.

Provides zero-MinerU local figure/table extraction when external MinerU service/CLI is
not configured, coupling directly with `material_media_worker.py`'s 2-tier hybrid OCR.
"""

from __future__ import annotations

import hashlib
import re
from typing import Any

_FIG_CAP_RE = re.compile(
    r"^(?:Fig(?:ure|\.)?|FIG(?:URE|\.)?)\s*(?:S?\d+|[IVX]+)(?:\s*(?:[:.—-]|\([a-z]\))|\s+[A-Z])",
)
_FIG_PROSE_EXCLUDE_RE = re.compile(
    r"^(?:Fig(?:ure|\.)?)\s*(?:S?\d+|[IVX]+)\s+(?:shows?|illustrates?|demonstrates?|presents?|depicts?|compares?|plots?|summarizes?|lists?|gives?|is|are|can|was|were)\b",
    re.IGNORECASE,
)
_TBL_CAP_RE = re.compile(
    r"^(?:Table|TABLE|Tab\.)\s*(?:S?\d+|[IVX]+)(?:\s*[:.—-]|\s+[A-Z])",
)
_TBL_PROSE_EXCLUDE_RE = re.compile(
    r"^(?:Table|Tab\.)\s*(?:S?\d+|[IVX]+)\s+(?:shows?|lists?|summarizes?|compares?|presents?|reports?|gives?|illustrates?|is|are|can|was|were)\b",
    re.IGNORECASE,
)


def _norm_box(rect: Any, page_rect: Any, clamp_fn: Any) -> list[int]:
    pw = max(1.0, float(page_rect.width))
    ph = max(1.0, float(page_rect.height))
    return [
        clamp_fn(((float(rect.x0) - float(page_rect.x0)) / pw) * 1000.0),
        clamp_fn(((float(rect.y0) - float(page_rect.y0)) / ph) * 1000.0),
        clamp_fn(((float(rect.x1) - float(page_rect.x0)) / pw) * 1000.0),
        clamp_fn(((float(rect.y1) - float(page_rect.y0)) / ph) * 1000.0),
    ]


def _horiz_overlap_ratio(a0: float, a1: float, b0: float, b1: float) -> float:
    inter = max(0.0, min(a1, b1) - max(a0, b0))
    width = max(1.0, min(a1 - a0, b1 - b0))
    return inter / width


def _merge_nearby_rects(rects: list[Any], fitz_mod: Any, gap: float = 14.0) -> list[Any]:
    clusters = [fitz_mod.Rect(r) for r in rects if not r.is_empty]
    changed = True
    while changed:
        changed = False
        out: list[Any] = []
        used = [False] * len(clusters)
        for i, ri in enumerate(clusters):
            if used[i]:
                continue
            cur = fitz_mod.Rect(ri)
            exp = fitz_mod.Rect(cur.x0 - gap, cur.y0 - gap, cur.x1 + gap, cur.y1 + gap)
            for j in range(i + 1, len(clusters)):
                if not used[j] and exp.intersects(clusters[j]):
                    cur |= clusters[j]
                    exp = fitz_mod.Rect(cur.x0 - gap, cur.y0 - gap, cur.x1 + gap, cur.y1 + gap)
                    used[j] = True
                    changed = True
            out.append(cur)
        clusters = out
    return clusters


def _is_prose_paragraph(text: str, width: float, col_width: float) -> bool:
    if len(text) < 120:
        return False
    if _FIG_CAP_RE.match(text) or _TBL_CAP_RE.match(text):
        return False
    digit_ratio = sum(ch.isdigit() for ch in text) / max(1, len(text))
    if digit_ratio > 0.16:
        return False
    return width >= col_width * 0.65 and text.count(" ") >= 15


def _collect_visual_clusters(page: Any, fitz_mod: Any) -> tuple[list[Any], list[Any]]:
    page_rect = page.rect
    pw, ph = float(page_rect.width), float(page_rect.height)
    visual_raw: list[Any] = []
    rule_lines: list[Any] = []

    try:
        for info in page.get_image_info() or []:
            bb = info.get("bbox")
            if bb and len(bb) == 4:
                r = fitz_mod.Rect(bb) & page_rect
                if r.width >= 24.0 and r.height >= 24.0 and r.y1 > page_rect.y0 + ph * 0.03 and r.y0 < page_rect.y0 + ph * 0.97:
                    visual_raw.append(r)
    except Exception:
        pass

    try:
        for d in page.get_drawings() or []:
            dr = d.get("rect")
            if dr is None:
                continue
            r = fitz_mod.Rect(dr) & page_rect
            if r.is_empty:
                continue
            if r.width > pw * 0.96 and r.height > ph * 0.90:
                continue
            if r.width >= 48.0 and r.height <= 4.5:
                rule_lines.append(r)
            if max(r.width, r.height) >= 16.0 and (r.width * r.height) >= 80.0:
                visual_raw.append(r)
    except Exception:
        pass

    return _merge_nearby_rects(visual_raw, fitz_mod, gap=12.0), rule_lines


def detect_page_figures_and_tables(page: Any, fitz_mod: Any) -> list[dict[str, Any]]:
    page_rect = page.rect
    pw, ph = float(page_rect.width), float(page_rect.height)
    if pw <= 10.0 or ph <= 10.0:
        return []

    raw_blocks = page.get_text("blocks") or []
    text_blocks: list[dict[str, Any]] = []
    for blk in raw_blocks:
        if len(blk) < 7 or blk[6] != 0:
            continue
        dehyph = re.sub(r"([a-z])-\s*\r?\n\s*([a-z])", r"\1\2", str(blk[4] or ""))
        txt = re.sub(r"\s+", " ", dehyph).strip()
        if not txt:
            continue
        r = fitz_mod.Rect(float(blk[0]), float(blk[1]), float(blk[2]), float(blk[3])) & page_rect
        if r.is_empty:
            continue
        is_fig = bool(_FIG_CAP_RE.match(txt) and not _FIG_PROSE_EXCLUDE_RE.match(txt))
        is_tbl = bool(_TBL_CAP_RE.match(txt) and not _TBL_PROSE_EXCLUDE_RE.match(txt))
        text_blocks.append({"rect": r, "text": txt, "is_fig": is_fig, "is_tbl": is_tbl})

    text_blocks.sort(key=lambda b: (round(b["rect"].y0 / 4.0), b["rect"].x0))
    visual_clusters, rule_lines = _collect_visual_clusters(page, fitz_mod)
    col_w = pw * 0.42
    found: list[dict[str, Any]] = []

    for idx, tb in enumerate(text_blocks):
        if not tb["is_fig"] and not tb["is_tbl"]:
            continue
        cap_r = tb["rect"]
        full_span = (cap_r.x0 < page_rect.x0 + pw * 0.43 and cap_r.x1 > page_rect.x0 + pw * 0.57) or cap_r.width > pw * 0.50
        if full_span:
            bx0, bx1 = page_rect.x0 + pw * 0.03, page_rect.x0 + pw * 0.97
        elif (cap_r.x0 + cap_r.x1) * 0.5 < page_rect.x0 + pw * 0.5:
            bx0, bx1 = page_rect.x0 + pw * 0.03, page_rect.x0 + pw * 0.52
        else:
            bx0, bx1 = page_rect.x0 + pw * 0.48, page_rect.x0 + pw * 0.97

        if tb["is_fig"]:
            ceil_y = page_rect.y0 + ph * 0.03
            for other in text_blocks:
                or_r = other["rect"]
                if or_r.y1 <= cap_r.y0 + 2.0 and _horiz_overlap_ratio(or_r.x0, or_r.x1, bx0, bx1) > 0.25:
                    if other["is_fig"] or other["is_tbl"] or _is_prose_paragraph(other["text"], or_r.width, col_w):
                        if not any(vc.contains(or_r) for vc in visual_clusters):
                            ceil_y = max(ceil_y, or_r.y1 + 2.0)

            cand_rects = [
                vc for vc in visual_clusters
                if vc.y1 <= cap_r.y0 + 10.0 and vc.y0 >= ceil_y - 6.0 and _horiz_overlap_ratio(vc.x0, vc.x1, bx0, bx1) > 0.2
            ]
            if not cand_rects:
                floor_y = page_rect.y0 + ph * 0.96
                for other in text_blocks[idx + 1:]:
                    or_r = other["rect"]
                    if or_r.y0 >= cap_r.y1 - 2.0 and _horiz_overlap_ratio(or_r.x0, or_r.x1, bx0, bx1) > 0.25:
                        if other["is_fig"] or other["is_tbl"] or _is_prose_paragraph(other["text"], or_r.width, col_w):
                            floor_y = min(floor_y, or_r.y0 - 2.0)
                            break
                cand_rects = [
                    vc for vc in visual_clusters
                    if vc.y0 >= cap_r.y1 - 6.0 and vc.y1 <= floor_y + 6.0 and _horiz_overlap_ratio(vc.x0, vc.x1, bx0, bx1) > 0.2
                ]
            if not cand_rects:
                continue
            union_r = fitz_mod.Rect(cand_rects[0])
            for cr in cand_rects[1:]:
                union_r |= cr
            for lb in text_blocks:
                lr = lb["rect"]
                if len(lb["text"]) <= 80 and not lb["is_fig"] and not lb["is_tbl"]:
                    if lr.y0 >= union_r.y0 - 14.0 and lr.y1 <= union_r.y1 + 14.0 and _horiz_overlap_ratio(lr.x0, lr.x1, union_r.x0, union_r.x1) > 0.2:
                        union_r |= lr
            padded = fitz_mod.Rect(union_r.x0 - 6.0, union_r.y0 - 6.0, union_r.x1 + 6.0, union_r.y1 + 6.0) & page_rect
            if padded.width >= 55.0 and padded.height >= 36.0:
                found.append({"kind": "figure", "rect": padded, "caption": tb["text"]})

        elif tb["is_tbl"]:
            floor_y = page_rect.y0 + ph * 0.96
            for other in text_blocks[idx + 1:]:
                or_r = other["rect"]
                if or_r.y0 >= cap_r.y1 - 2.0 and _horiz_overlap_ratio(or_r.x0, or_r.x1, bx0, bx1) > 0.25:
                    if other["is_fig"] or other["is_tbl"] or _is_prose_paragraph(other["text"], or_r.width, col_w):
                        floor_y = min(floor_y, or_r.y0 - 2.0)
                        break
            tbl_parts = [
                rl for rl in rule_lines
                if rl.y0 >= cap_r.y1 - 4.0 and rl.y1 <= floor_y + 4.0 and _horiz_overlap_ratio(rl.x0, rl.x1, bx0, bx1) > 0.2
            ] + [
                vc for vc in visual_clusters
                if vc.y0 >= cap_r.y1 - 4.0 and vc.y1 <= floor_y + 4.0 and _horiz_overlap_ratio(vc.x0, vc.x1, bx0, bx1) > 0.2
            ] + [
                lb["rect"] for lb in text_blocks[idx + 1:]
                if lb["rect"].y0 >= cap_r.y1 - 2.0 and lb["rect"].y1 <= floor_y and _horiz_overlap_ratio(lb["rect"].x0, lb["rect"].x1, bx0, bx1) > 0.25
                and not _is_prose_paragraph(lb["text"], lb["rect"].width, col_w)
            ]
            if not tbl_parts:
                continue
            union_r = fitz_mod.Rect(tbl_parts[0])
            for tr in tbl_parts[1:]:
                union_r |= tr
            padded = fitz_mod.Rect(min(union_r.x0, cap_r.x0) - 6.0, union_r.y0 - 4.0, max(union_r.x1, cap_r.x1) + 6.0, union_r.y1 + 6.0) & page_rect
            if padded.width >= 70.0 and padded.height >= 28.0:
                found.append({"kind": "table", "rect": padded, "caption": tb["text"]})

    return found
