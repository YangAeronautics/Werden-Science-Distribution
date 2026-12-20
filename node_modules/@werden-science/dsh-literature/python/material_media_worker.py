"""Stateless, controlled Python sidecar for paper material PDF cropping and 2-tier hybrid OCR.

Protocol:
- Reads a single JSON object from stdin.
- Writes a single-line JSON object to stdout (`{"ok": true, ...}` or `{"ok": false, "code": "...", "error": "..."}`).
- Never executes arbitrary code; validates all commands, paths, coordinates, and numeric bounds.
"""

from __future__ import annotations

import hashlib
import io
import json
import math
import os
from pathlib import Path
import re
import sys
from typing import Any

sys.path.insert(0, str(Path(__file__).resolve().parent))
from pdf_figure_detector import _norm_box, detect_page_figures_and_tables

WORKER_VERSION = "2.1.0"

SUPPORTED_LAYOUT_TYPES = {"image", "figure", "table"}
MIN_DPI = 36
MAX_DPI = 600
DEFAULT_DPI = 300
MIN_MAX_ITEMS = 1
MAX_MAX_ITEMS = 500
DEFAULT_MAX_ITEMS = 120
MAX_RENDER_PIXELS = 40_000_000
FITZ_NATIVE_CHAR_THRESHOLD = 12

PYMUPDF_MISSING_CODE = "MATERIAL_PYMUPDF_MISSING"
PYMUPDF_MISSING_ERROR = "缺少 pymupdf (fitz) 依赖，无法从 PDF 切图"

_PADDLE_OCR_INSTANCES: dict[str, Any] = {}
_NOTES_START_RE = re.compile(
    r"^(?:Notes?|Note|Abbreviations?|Legend|Remarks?)\s*[:.—-]",
    re.IGNORECASE,
)
_ABBR_PAIR_RE = re.compile(
    r"([A-Za-z0-9/+-]{1,16})\s*(?:=|:|denotes|represents|stands for)\s*([^;.\n]+)",
    re.IGNORECASE,
)
_SECTION_OR_CAPTION_STOP_RE = re.compile(
    r"^(?:(?:[IVXLC]+|[A-Z]|\d+)\.\s+[A-Z]|(?:Fig\.?|Figure|Table)\s*\d+\b)",
    re.IGNORECASE,
)


class WorkerError(Exception):
    def __init__(self, code: str, message: str):
        super().__init__(message)
        self.code = code
        self.message = message


def _try_import_fitz():
    try:
        import fitz  # type: ignore
        return fitz
    except Exception:
        return None


def _try_import_pil():
    try:
        import PIL
        from PIL import Image
        return PIL, Image
    except Exception:
        return None, None


def _is_real_number(val: Any) -> bool:
    return isinstance(val, (int, float)) and not isinstance(val, bool) and math.isfinite(val)


def _is_strict_int(val: Any) -> bool:
    return isinstance(val, int) and not isinstance(val, bool)


def _validate_path_string(val: Any, field_name: str) -> Path:
    if not isinstance(val, str) or not val.strip():
        raise WorkerError("INVALID_REQUEST", f"缺少或非法的路径字段：{field_name}")
    if "\x00" in val:
        raise WorkerError("INVALID_REQUEST", f"路径字段包含非法空字节：{field_name}")
    return Path(val)


def _validate_dpi(val: Any) -> int:
    if val is None:
        return DEFAULT_DPI
    if not _is_real_number(val) or val < MIN_DPI or val > MAX_DPI:
        raise WorkerError("INVALID_REQUEST", f"dpi 必须为 {MIN_DPI}–{MAX_DPI} 之间的数值")
    return int(round(val))


def _validate_max_items(val: Any) -> int:
    if val is None:
        return DEFAULT_MAX_ITEMS
    if not _is_strict_int(val) or val < MIN_MAX_ITEMS or val > MAX_MAX_ITEMS:
        raise WorkerError("INVALID_REQUEST", f"maxItems 必须为 {MIN_MAX_ITEMS}–{MAX_MAX_ITEMS} 之间的整数")
    return int(val)


def _ensure_out_dir(out_dir_val: Any) -> Path:
    out_dir = _validate_path_string(out_dir_val, "outDir")
    if out_dir.exists() and not out_dir.is_dir():
        raise WorkerError("INVALID_REQUEST", f"outDir 不是目录：{out_dir}")
    try:
        out_dir.mkdir(parents=True, exist_ok=True)
    except OSError as exc:
        raise WorkerError("IO_ERROR", f"无法创建输出目录 {out_dir}：{exc}") from exc
    return out_dir.resolve()


def _safe_child_path(out_dir: Path, filename: str) -> Path:
    candidate = (out_dir / filename).resolve()
    if candidate.parent != out_dir:
        raise WorkerError("INVALID_REQUEST", "输出文件名非法，禁止越界写入")
    return candidate


def _normalize_kind(raw_type: Any) -> str:
    lowered = str(raw_type or "").strip().lower()
    if lowered == "table":
        return "table"
    return "figure"


def _extract_caption(item: dict[str, Any]) -> str:
    for key in ("caption", "img_caption", "image_caption", "table_caption", "figure_caption"):
        val = item.get(key)
        if isinstance(val, str) and val.strip():
            return val.strip()
        if isinstance(val, list):
            parts = [str(part).strip() for part in val if isinstance(part, (str, int, float)) and str(part).strip()]
            if parts:
                return " ".join(parts)
    return ""


def _parse_bbox(raw_bbox: Any) -> list[float] | None:
    if not isinstance(raw_bbox, (list, tuple)) or len(raw_bbox) != 4:
        return None
    coords: list[float] = []
    for coord in raw_bbox:
        if not _is_real_number(coord):
            return None
        coords.append(float(coord))
    x0, y0, x1, y1 = coords
    if x0 < 0.0 or y0 < 0.0 or x1 > 1000.0 or y1 > 1000.0:
        return None
    if x1 <= x0 or y1 <= y0:
        return None
    return [x0, y0, x1, y1]


def _crop_page_bbox(
    doc: Any,
    fitz_mod: Any,
    page_index: int,
    bbox: list[float],
    dpi: int,
) -> tuple[bytes, int, int] | None:
    page = doc.load_page(page_index)
    page_rect = page.rect
    x0, y0, x1, y1 = bbox
    target_rect = fitz_mod.Rect(
        page_rect.x0 + (x0 / 1000.0) * page_rect.width,
        page_rect.y0 + (y0 / 1000.0) * page_rect.height,
        page_rect.x0 + (x1 / 1000.0) * page_rect.width,
        page_rect.y0 + (y1 / 1000.0) * page_rect.height,
    )
    clip_rect = target_rect & page_rect
    if clip_rect.is_empty or clip_rect.width < 1.0 or clip_rect.height < 1.0:
        return None

    scale = dpi / 72.0
    est_pixels = (clip_rect.width * scale) * (clip_rect.height * scale)
    if est_pixels > MAX_RENDER_PIXELS:
        raise WorkerError("INVALID_REQUEST", "切图目标像素超出安全上限，请调低 dpi 或缩小裁切框")

    pix = page.get_pixmap(clip=clip_rect, dpi=dpi, alpha=False)
    if pix.width < 1 or pix.height < 1:
        return None
    png_bytes = pix.tobytes("png")
    return png_bytes, int(pix.width), int(pix.height)


def _open_pdf(pdf_path: Path, fitz_mod: Any):
    if not pdf_path.exists() or not pdf_path.is_file():
        raise WorkerError("FILE_NOT_FOUND", f"PDF 文件不存在：{pdf_path}")
    try:
        doc = fitz_mod.open(str(pdf_path))
    except Exception as exc:
        raise WorkerError("PDF_OPEN_FAILED", f"无法打开 PDF 文件：{exc}") from exc
    if getattr(doc, "needs_pass", False):
        doc.close()
        raise WorkerError("PDF_ENCRYPTED", "PDF 文件已加密，无法切图")
    return doc


def _load_layout_entries(layout_path: Path) -> list[dict[str, Any]]:
    if not layout_path.exists() or not layout_path.is_file():
        raise WorkerError("FILE_NOT_FOUND", f"布局文件不存在：{layout_path}")
    try:
        raw = json.loads(layout_path.read_text(encoding="utf-8"))
    except Exception as exc:
        raise WorkerError("INVALID_LAYOUT", f"无法解析布局 JSON：{exc}") from exc

    if isinstance(raw, list):
        entries = raw
    elif isinstance(raw, dict) and isinstance(raw.get("layout"), list):
        entries = raw["layout"]
    else:
        raise WorkerError("INVALID_LAYOUT", "布局文件必须为顶层数组或包含 .layout 数组的对象")

    return [entry for entry in entries if isinstance(entry, dict)]


def _clamp_1000(val: float) -> int:
    return max(0, min(1000, int(round(val))))


def _bbox_iou(a: list[int] | list[float], b: list[int] | list[float]) -> float:
    ix0 = max(a[0], b[0])
    iy0 = max(a[1], b[1])
    ix1 = min(a[2], b[2])
    iy1 = min(a[3], b[3])
    if ix1 <= ix0 or iy1 <= iy0:
        return 0.0
    inter = (ix1 - ix0) * (iy1 - iy0)
    area_a = max(1.0, (a[2] - a[0]) * (a[3] - a[1]))
    area_b = max(1.0, (b[2] - b[0]) * (b[3] - b[1]))
    return inter / max(1.0, area_a + area_b - inter)


def _split_words_in_line(text: str, bbox: list[int]) -> list[dict[str, Any]]:
    x0, y0, x1, y1 = bbox
    width = max(1, x1 - x0)
    total_len = max(1, len(text))
    words: list[dict[str, Any]] = []
    for match in re.finditer(r"\S+", text):
        wx0 = _clamp_1000(x0 + (match.start() / total_len) * width)
        wx1 = _clamp_1000(x0 + (match.end() / total_len) * width)
        if wx1 <= wx0:
            wx1 = min(1000, wx0 + 1)
        words.append({
            "text": match.group(0),
            "bbox": [wx0, y0, wx1, y1],
        })
    return words


def _map_rect_to_1000(rect_tuple: tuple[float, float, float, float], clip_rect: Any) -> list[int] | None:
    cw = float(clip_rect.width)
    ch = float(clip_rect.height)
    if cw <= 0.0 or ch <= 0.0:
        return None
    rx0, ry0, rx1, ry1 = rect_tuple
    nx0 = _clamp_1000(((rx0 - float(clip_rect.x0)) / cw) * 1000.0)
    ny0 = _clamp_1000(((ry0 - float(clip_rect.y0)) / ch) * 1000.0)
    nx1 = _clamp_1000(((rx1 - float(clip_rect.x0)) / cw) * 1000.0)
    ny1 = _clamp_1000(((ry1 - float(clip_rect.y0)) / ch) * 1000.0)
    if nx1 <= nx0 or ny1 <= ny0:
        return None
    return [nx0, ny0, nx1, ny1]


def _extract_fitz_native_blocks(page: Any, fitz_mod: Any, clip_rect: Any) -> tuple[list[dict[str, Any]], int]:
    text_dict = page.get_text("dict", clip=clip_rect)
    raw_words = page.get_text("words", clip=clip_rect) or []
    word_items: list[tuple[float, float, float, float, str]] = []
    for w in raw_words:
        if len(w) >= 5 and str(w[4]).strip():
            word_items.append((float(w[0]), float(w[1]), float(w[2]), float(w[3]), str(w[4]).strip()))

    blocks: list[dict[str, Any]] = []
    non_ws_chars = 0

    for block in text_dict.get("blocks", []):
        if block.get("type") != 0:
            continue
        for line in block.get("lines", []):
            spans = line.get("spans", [])
            line_text = "".join(str(s.get("text", "")) for s in spans).strip()
            if not line_text:
                continue
            lb = line.get("bbox")
            if not lb or len(lb) != 4:
                continue
            mapped_bbox = _map_rect_to_1000((float(lb[0]), float(lb[1]), float(lb[2]), float(lb[3])), clip_rect)
            if mapped_bbox is None:
                continue

            lx0, ly0, lx1, ly1 = float(lb[0]), float(lb[1]), float(lb[2]), float(lb[3])
            matched_words: list[dict[str, Any]] = []
            for wx0, wy0, wx1, wy1, wtext in word_items:
                cx = 0.5 * (wx0 + wx1)
                cy = 0.5 * (wy0 + wy1)
                if lx0 - 2.0 <= cx <= lx1 + 2.0 and ly0 - 2.0 <= cy <= ly1 + 2.0:
                    wb = _map_rect_to_1000((wx0, wy0, wx1, wy1), clip_rect)
                    if wb is not None:
                        matched_words.append({"text": wtext, "bbox": wb})

            if not matched_words:
                matched_words = _split_words_in_line(line_text, mapped_bbox)

            non_ws_chars += len(re.sub(r"\s+", "", line_text))
            blocks.append({
                "id": f"fitz-{len(blocks) + 1}",
                "text": line_text,
                "bbox": mapped_bbox,
                "confidence": 1.0,
                "source": "fitz",
                "words": matched_words,
            })

    return blocks, non_ws_chars


def _try_get_paddle_ocr(lang: str = "en") -> tuple[Any | None, str | None]:
    norm_lang = "ch" if lang and lang.lower() in ("ch", "zh", "en+ch", "ch+en") else "en"
    if norm_lang in _PADDLE_OCR_INSTANCES:
        return _PADDLE_OCR_INSTANCES[norm_lang], None
    try:
        os.environ.setdefault("DISABLE_MODEL_SOURCE_CHECK", "True")
        from paddleocr import PaddleOCR  # type: ignore
        try:
            instance = PaddleOCR(use_angle_cls=False, lang=norm_lang, show_log=False)
        except TypeError:
            instance = PaddleOCR(use_angle_cls=False, lang=norm_lang)
        _PADDLE_OCR_INSTANCES[norm_lang] = instance
        return instance, None
    except Exception as exc:
        return None, f"PaddleOCR 不可用：{type(exc).__name__}: {exc}"


def _extract_paddle_ocr_blocks(
    image_input: Any,
    img_w: int,
    img_h: int,
    *,
    lang: str = "en",
) -> tuple[list[dict[str, Any]], str | None]:
    ocr_engine, err = _try_get_paddle_ocr(lang)
    if ocr_engine is None:
        return [], err
    if img_w <= 0 or img_h <= 0:
        return [], "图像尺寸无效，无法归一化 OCR 坐标"
    try:
        raw_res = ocr_engine.ocr(image_input, cls=False)
    except Exception as exc:
        return [], f"PaddleOCR 识别失败：{type(exc).__name__}: {exc}"

    lines = raw_res[0] if isinstance(raw_res, list) and raw_res and isinstance(raw_res[0], list) else []
    blocks: list[dict[str, Any]] = []
    for entry in lines:
        if not isinstance(entry, (list, tuple)) or len(entry) < 2:
            continue
        quad, rec = entry[0], entry[1]
        if not isinstance(quad, (list, tuple)) or len(quad) < 4:
            continue
        if not isinstance(rec, (list, tuple)) or len(rec) < 2:
            continue
        text = str(rec[0] or "").strip()
        if not text:
            continue
        conf = float(rec[1]) if _is_real_number(rec[1]) else 0.9
        xs = [float(pt[0]) for pt in quad if isinstance(pt, (list, tuple)) and len(pt) >= 2]
        ys = [float(pt[1]) for pt in quad if isinstance(pt, (list, tuple)) and len(pt) >= 2]
        if not xs or not ys:
            continue
        nx0 = _clamp_1000((min(xs) / img_w) * 1000.0)
        ny0 = _clamp_1000((min(ys) / img_h) * 1000.0)
        nx1 = _clamp_1000((max(xs) / img_w) * 1000.0)
        ny1 = _clamp_1000((max(ys) / img_h) * 1000.0)
        if nx1 <= nx0 or ny1 <= ny0:
            continue
        bbox = [nx0, ny0, nx1, ny1]
        blocks.append({
            "id": f"paddle-{len(blocks) + 1}",
            "text": text,
            "bbox": bbox,
            "confidence": round(max(0.0, min(1.0, conf)), 4),
            "source": "paddleocr",
            "words": _split_words_in_line(text, bbox),
        })
    return blocks, None


def _merge_ocr_blocks(fitz_blocks: list[dict[str, Any]], paddle_blocks: list[dict[str, Any]]) -> list[dict[str, Any]]:
    merged = [dict(b) for b in fitz_blocks]
    for pb in paddle_blocks:
        overlaps = any(_bbox_iou(pb["bbox"], fb["bbox"]) > 0.65 for fb in fitz_blocks)
        if not overlaps:
            merged.append(dict(pb))
    merged.sort(key=lambda b: (b["bbox"][1] // 12, b["bbox"][0]))
    for idx, blk in enumerate(merged):
        blk["id"] = f"ocr-{idx + 1}"
    return merged


def _extract_notes_from_ocr_blocks(blocks: list[dict[str, Any]]) -> str:
    bottom = [b for b in blocks if isinstance(b.get("bbox"), list) and b["bbox"][1] >= 520]
    if not bottom:
        return ""
    bottom.sort(key=lambda b: (b["bbox"][1] // 14, b["bbox"][0]))
    rows: list[str] = []
    cur_bucket = None
    cur_parts: list[str] = []
    for blk in bottom:
        txt = str(blk.get("text") or "").strip()
        if not txt:
            continue
        bucket = blk["bbox"][1] // 14
        if cur_bucket is None or abs(bucket - cur_bucket) <= 1:
            cur_bucket = bucket if cur_bucket is None else cur_bucket
            cur_parts.append(txt)
        else:
            rows.append(" ".join(cur_parts).strip())
            cur_bucket = bucket
            cur_parts = [txt]
    if cur_parts:
        rows.append(" ".join(cur_parts).strip())

    collected: list[str] = []
    started = False
    for row in rows:
        if not started:
            if _NOTES_START_RE.match(row) or len(_ABBR_PAIR_RE.findall(row)) >= 2:
                started = True
                collected.append(row)
        else:
            if _SECTION_OR_CAPTION_STOP_RE.match(row):
                break
            collected.append(row)
    return " ".join(collected).strip()


def _extract_footnote_field(entry: dict[str, Any]) -> str:
    parts: list[str] = []
    for key in ("table_footnote", "image_footnote", "footnote", "notes"):
        val = entry.get(key)
        if isinstance(val, str) and val.strip():
            parts.append(val.strip())
        elif isinstance(val, list):
            joined = " ".join(str(x).strip() for x in val if isinstance(x, (str, int, float)) and str(x).strip())
            if joined:
                parts.append(joined)
    return " ".join(parts).strip()


def _extract_mineru_adjacent_notes(
    entries: list[dict[str, Any]],
    current_idx: int,
    entry: dict[str, Any],
    page_idx: int,
    bbox: list[float],
) -> dict[str, Any] | None:
    parts: list[str] = []
    direct = _extract_footnote_field(entry)
    if direct:
        parts.append(direct)

    table_y1 = bbox[3]
    scanned = 0
    for next_idx in range(current_idx + 1, len(entries)):
        nxt = entries[next_idx]
        nxt_type = str(nxt.get("type") or "").strip().lower()
        nxt_page = nxt.get("page_idx") if "page_idx" in nxt else nxt.get("pageIndex")
        if nxt_page != page_idx:
            break
        if nxt_type in SUPPORTED_LAYOUT_TYPES:
            break
        if nxt_type not in ("text", "table_footnote", "image_footnote", "footnote"):
            continue
        nxt_bbox = _parse_bbox(nxt.get("bbox"))
        if nxt_bbox is not None and nxt_bbox[1] < table_y1 - 15.0:
            continue
        txt = str(nxt.get("text") or "").strip()
        if not txt:
            txt = _extract_footnote_field(nxt)
        if not txt:
            continue
        scanned += 1
        if _NOTES_START_RE.match(txt) or len(_ABBR_PAIR_RE.findall(txt)) >= 3 or nxt_type in ("table_footnote", "image_footnote"):
            if txt not in parts:
                parts.append(txt)
        elif scanned >= 1 and parts:
            break
        if scanned >= 3:
            break

    combined = " ".join(parts).strip()
    if not combined:
        return None
    return {
        "notesOriginal": combined,
        "captureSource": "mineru-adjacent",
    }


def _scan_pdf_table_notes(
    page: Any,
    fitz_mod: Any,
    clip_rect: Any,
) -> dict[str, Any] | None:
    page_rect = page.rect
    if page_rect.width <= 0 or page_rect.height <= 0:
        return None

    is_wide = clip_rect.width >= page_rect.width * 0.55
    sx0 = page_rect.x0 if is_wide else max(page_rect.x0, clip_rect.x0 - 20.0)
    sx1 = page_rect.x1 if is_wide else min(page_rect.x1, clip_rect.x1 + 20.0)
    inner_floor = max(page_rect.y0, clip_rect.y0, clip_rect.y1 - max(clip_rect.height * 0.55, page_rect.height * 0.25))
    sy0 = inner_floor
    sy1 = min(page_rect.y1, clip_rect.y1 + page_rect.height * 0.18)
    if sy1 <= sy0 or sx1 <= sx0:
        return None

    search_rect = fitz_mod.Rect(sx0, sy0, sx1, sy1)
    text_dict = page.get_text("dict", clip=search_rect)
    lines: list[dict[str, Any]] = []
    for block in text_dict.get("blocks", []):
        if block.get("type") != 0:
            continue
        for line in block.get("lines", []):
            spans = line.get("spans", [])
            txt = "".join(str(s.get("text", "")) for s in spans).strip()
            lb = line.get("bbox")
            if not txt or not lb or len(lb) != 4:
                continue
            sizes = [float(s.get("size", 9.0)) for s in spans if _is_real_number(s.get("size"))]
            avg_size = sum(sizes) / len(sizes) if sizes else 9.0
            lines.append({
                "text": txt,
                "x0": float(lb[0]),
                "y0": float(lb[1]),
                "x1": float(lb[2]),
                "y1": float(lb[3]),
                "size": avg_size,
            })

    if not lines:
        return None
    lines.sort(key=lambda ln: (round(ln["y0"] / 4.0), ln["x0"]))

    start_idx = -1
    for i, ln in enumerate(lines):
        if _NOTES_START_RE.match(ln["text"]):
            start_idx = i

    if start_idx < 0:
        below_floor = clip_rect.y1 - 8.0
        for i, ln in enumerate(lines):
            if ln["y1"] >= below_floor and len(_ABBR_PAIR_RE.findall(ln["text"])) >= 3:
                start_idx = i
                base_sz = ln["size"]
                base_h = max(6.0, ln["y1"] - ln["y0"])
                while start_idx > 0:
                    prev_ln = lines[start_idx - 1]
                    curr_ln = lines[start_idx]
                    if (curr_ln["y0"] - prev_ln["y1"]) > max(1.8 * base_h, 14.0):
                        break
                    if _SECTION_OR_CAPTION_STOP_RE.match(prev_ln["text"]) or prev_ln["size"] > base_sz * 1.15:
                        break
                    if len(_ABBR_PAIR_RE.findall(prev_ln["text"])) == 0 and ";" not in prev_ln["text"]:
                        break
                    start_idx -= 1
                    if _NOTES_START_RE.match(prev_ln["text"]):
                        break
                break
    if start_idx < 0:
        return None

    collected: list[dict[str, Any]] = [lines[start_idx]]
    base_size = lines[start_idx]["size"]
    base_height = max(6.0, lines[start_idx]["y1"] - lines[start_idx]["y0"])

    for ln in lines[start_idx + 1:]:
        prev = collected[-1]
        gap = ln["y0"] - prev["y1"]
        if gap > max(1.8 * base_height, 14.0):
            break
        if _SECTION_OR_CAPTION_STOP_RE.match(ln["text"]):
            break
        has_abbr_syntax = (";" in ln["text"] or "=" in ln["text"] or len(_ABBR_PAIR_RE.findall(ln["text"])) >= 1)
        if ln["size"] > base_size * 1.22 and not has_abbr_syntax:
            break
        collected.append(ln)

    notes_text = " ".join(ln["text"] for ln in collected).strip()
    if not notes_text:
        return None

    nx0 = min(ln["x0"] for ln in collected)
    ny0 = min(ln["y0"] for ln in collected)
    nx1 = max(ln["x1"] for ln in collected)
    ny1 = max(ln["y1"] for ln in collected)
    expanded_y1_pt = min(page_rect.y1, ny1 + 8.0)

    return {
        "notesOriginal": notes_text,
        "captureSource": "pdf-bbox-expand",
        "notesBbox": [
            _clamp_1000(((nx0 - page_rect.x0) / page_rect.width) * 1000.0),
            _clamp_1000(((ny0 - page_rect.y0) / page_rect.height) * 1000.0),
            _clamp_1000(((nx1 - page_rect.x0) / page_rect.width) * 1000.0),
            _clamp_1000(((ny1 - page_rect.y0) / page_rect.height) * 1000.0),
        ],
        "expandedY1Norm": min(1000.0, ((expanded_y1_pt - page_rect.y0) / page_rect.height) * 1000.0),
    }


def handle_health() -> dict[str, Any]:
    import importlib.util
    fitz_mod = _try_import_fitz()
    pil_mod, _ = _try_import_pil()
    has_paddle = importlib.util.find_spec("paddleocr") is not None
    result: dict[str, Any] = {
        "ok": True,
        "pymupdf": fitz_mod is not None,
        "pillow": pil_mod is not None,
        "paddleocr": has_paddle,
        "version": WORKER_VERSION,
    }
    if fitz_mod is not None:
        result["pymupdfVersion"] = getattr(fitz_mod, "__version__", None) or getattr(fitz_mod, "VersionBind", None)
    if pil_mod is not None:
        result["pillowVersion"] = getattr(pil_mod, "__version__", None)
    return result


def _pil_bytes_to_paddle_input(png_bytes: bytes) -> tuple[Any, int, int] | None:
    _, image_cls = _try_import_pil()
    if image_cls is None:
        return None
    with image_cls.open(io.BytesIO(png_bytes)) as img:
        rgb_img = img.convert("RGB")
        w, h = int(rgb_img.width), int(rgb_img.height)
        try:
            import numpy as np  # type: ignore
            return np.asarray(rgb_img), w, h
        except Exception:
            return None


def _run_hybrid_ocr(
    *,
    page: Any | None = None,
    fitz_mod: Any | None = None,
    clip_rect: Any | None = None,
    png_bytes: bytes | None = None,
    image_path: Path | None = None,
    width: int = 0,
    height: int = 0,
    language: str = "en",
    mode: str = "auto",
    kind: str = "figure",
) -> dict[str, Any]:
    warnings: list[str] = []
    fitz_blocks: list[dict[str, Any]] = []
    fitz_chars = 0

    if mode in ("auto", "fitz") and page is not None and fitz_mod is not None and clip_rect is not None:
        fitz_blocks, fitz_chars = _extract_fitz_native_blocks(page, fitz_mod, clip_rect)

    need_paddle = (mode == "paddleocr") or (mode == "auto" and fitz_chars < FITZ_NATIVE_CHAR_THRESHOLD)
    paddle_blocks: list[dict[str, Any]] = []

    if need_paddle and mode != "fitz":
        paddle_input: Any = None
        img_w, img_h = width, height
        if png_bytes is not None:
            converted = _pil_bytes_to_paddle_input(png_bytes)
            if converted is not None:
                paddle_input, img_w, img_h = converted
        if paddle_input is None and image_path is not None:
            _, image_cls = _try_import_pil()
            if image_cls is not None:
                with image_cls.open(image_path) as img:
                    rgb_img = img.convert("RGB")
                    img_w, img_h = int(rgb_img.width), int(rgb_img.height)
                    try:
                        import numpy as np  # type: ignore
                        paddle_input = np.asarray(rgb_img)
                    except Exception:
                        paddle_input = str(image_path)
            else:
                paddle_input = str(image_path)
        # A uniform crop has no visible glyphs. Do not cold-start a detector
        # (or invent text boxes) for an empty region of a PDF page.
        if (paddle_input is not None and not isinstance(paddle_input, str)
                and paddle_input.size and paddle_input.min() == paddle_input.max()):
            warnings.append("EMPTY_OCR_REGION")
        elif paddle_input is not None:
            paddle_blocks, paddle_warn = _extract_paddle_ocr_blocks(paddle_input, img_w, img_h, lang=language)
            if paddle_warn:
                warnings.append(paddle_warn)
        else:
            warnings.append("无法加载图像用于 PaddleOCR 识别")

    if fitz_blocks and paddle_blocks:
        blocks = _merge_ocr_blocks(fitz_blocks, paddle_blocks)
        engine = "hybrid"
    elif fitz_blocks and not need_paddle:
        blocks = _merge_ocr_blocks(fitz_blocks, [])
        engine = "fitz-native"
    elif paddle_blocks:
        blocks = _merge_ocr_blocks([], paddle_blocks)
        engine = "paddleocr"
    elif fitz_blocks:
        blocks = _merge_ocr_blocks(fitz_blocks, [])
        engine = "fitz-native"
    else:
        blocks = []
        engine = "none"

    notes_candidate = _extract_notes_from_ocr_blocks(blocks) if kind == "table" or any("notes" in b["text"].lower() for b in blocks[-4:]) else ""

    return {
        "engine": engine,
        "language": language,
        "imageWidth": width,
        "imageHeight": height,
        "lineCount": len(blocks),
        "blocks": blocks,
        "warnings": warnings,
        **({"tableNotesCandidate": notes_candidate} if notes_candidate else {}),
    }


def handle_extract_ocr(payload: dict[str, Any]) -> dict[str, Any]:
    language = str(payload.get("language") or "en").strip() or "en"
    mode = str(payload.get("mode") or "auto").strip().lower()
    if mode not in ("auto", "fitz", "paddleocr"):
        raise WorkerError("INVALID_REQUEST", f"不支持的 OCR 模式：{mode}")
    kind = _normalize_kind(payload.get("kind"))

    raw_pdf = payload.get("pdfPath")
    raw_img = payload.get("imagePath")
    if not raw_pdf and not raw_img:
        raise WorkerError("INVALID_REQUEST", "extract-ocr 需要提供 pdfPath 或 imagePath")

    if raw_pdf:
        pdf_path = _validate_path_string(raw_pdf, "pdfPath")
        page_index = payload.get("pageIndex")
        bbox = _parse_bbox(payload.get("bbox"))
        if not _is_strict_int(page_index) or page_index < 0:
            raise WorkerError("INVALID_REQUEST", "extract-ocr 提供 pdfPath 时必须提供有效 pageIndex")
        if bbox is None:
            raise WorkerError("INVALID_REQUEST", "extract-ocr 提供 pdfPath 时必须提供有效 bbox")
        dpi = _validate_dpi(payload.get("dpi") or 200)
        fitz_mod = _try_import_fitz()
        if fitz_mod is None:
            raise WorkerError(PYMUPDF_MISSING_CODE, PYMUPDF_MISSING_ERROR)

        doc = _open_pdf(pdf_path, fitz_mod)
        try:
            if page_index >= int(doc.page_count):
                raise WorkerError("INVALID_REQUEST", f"页码越界：{page_index}")
            page = doc.load_page(page_index)
            page_rect = page.rect
            x0, y0, x1, y1 = bbox
            clip_rect = fitz_mod.Rect(
                page_rect.x0 + (x0 / 1000.0) * page_rect.width,
                page_rect.y0 + (y0 / 1000.0) * page_rect.height,
                page_rect.x0 + (x1 / 1000.0) * page_rect.width,
                page_rect.y0 + (y1 / 1000.0) * page_rect.height,
            ) & page_rect
            if clip_rect.is_empty:
                raise WorkerError("INVALID_REQUEST", "裁切区域在页面内为空")
            fitz_blocks, fitz_chars = _extract_fitz_native_blocks(page, fitz_mod, clip_rect)
            if mode == "fitz" or (mode == "auto" and fitz_chars >= FITZ_NATIVE_CHAR_THRESHOLD):
                scale = dpi / 72.0
                ocr_res = {
                    "engine": "fitz-native",
                    "language": language,
                    "imageWidth": max(1, int(round(clip_rect.width * scale))),
                    "imageHeight": max(1, int(round(clip_rect.height * scale))),
                    "lineCount": len(fitz_blocks),
                    "blocks": _merge_ocr_blocks(fitz_blocks, []),
                    "warnings": [],
                }
            else:
                cropped = _crop_page_bbox(doc, fitz_mod, page_index, bbox, dpi)
                png_bytes, w, h = cropped if cropped is not None else (None, 0, 0)
                ocr_res = _run_hybrid_ocr(
                    page=page,
                    fitz_mod=fitz_mod,
                    clip_rect=clip_rect,
                    png_bytes=png_bytes,
                    image_path=_validate_path_string(raw_img, "imagePath") if raw_img else None,
                    width=w,
                    height=h,
                    language=language,
                    mode=mode,
                    kind=kind,
                )
            if kind == "table":
                notes_scan = _scan_pdf_table_notes(page, fitz_mod, clip_rect)
                if notes_scan:
                    ocr_res["tableNotesScan"] = notes_scan
            return {"ok": True, **ocr_res}
        finally:
            doc.close()

    image_path = _validate_path_string(raw_img, "imagePath")
    if not image_path.exists() or not image_path.is_file():
        raise WorkerError("FILE_NOT_FOUND", f"图像文件不存在：{image_path}")
    _, image_cls = _try_import_pil()
    w, h = 0, 0
    if image_cls is not None:
        with image_cls.open(image_path) as img:
            w, h = int(img.width), int(img.height)
    ocr_res = _run_hybrid_ocr(
        image_path=image_path,
        width=w,
        height=h,
        language=language,
        mode="paddleocr" if mode == "auto" else mode,
        kind=kind,
    )
    return {"ok": True, **ocr_res}


def handle_extract_ocr_batch(payload: dict[str, Any]) -> dict[str, Any]:
    raw_items = payload.get("items")
    if not isinstance(raw_items, list) or len(raw_items) == 0:
        raise WorkerError("INVALID_REQUEST", "extract-ocr-batch 需要提供非空 items 数组")
    if len(raw_items) > MAX_MAX_ITEMS:
        raise WorkerError("INVALID_REQUEST", f"items 数量不能超过 {MAX_MAX_ITEMS}")
    default_lang = str(payload.get("language") or "en").strip() or "en"
    results: list[dict[str, Any]] = []
    for idx, entry in enumerate(raw_items):
        if not isinstance(entry, dict):
            continue
        item_id = str(entry.get("id") or f"item-{idx + 1}")
        try:
            res = handle_extract_ocr({
                "language": entry.get("language") or default_lang,
                "mode": entry.get("mode") or "auto",
                "kind": entry.get("kind") or "figure",
                **({"imagePath": entry["imagePath"]} if "imagePath" in entry else {}),
                **({"pdfPath": entry["pdfPath"]} if "pdfPath" in entry else {}),
                **({"pageIndex": entry["pageIndex"]} if "pageIndex" in entry else {}),
                **({"bbox": entry["bbox"]} if "bbox" in entry else {}),
            })
            results.append({"id": item_id, **res})
        except WorkerError as err:
            results.append({"id": item_id, "ok": False, "code": err.code, "error": err.message, "blocks": []})
        except Exception as exc:
            results.append({"id": item_id, "ok": False, "code": "INTERNAL_ERROR", "error": str(exc), "blocks": []})
    return {"ok": True, "results": results}


def handle_extract_pdf_figures(payload: dict[str, Any]) -> dict[str, Any]:
    pdf_path = _validate_path_string(payload.get("pdfPath"), "pdfPath")
    out_dir_raw = payload.get("outDir")
    _validate_path_string(out_dir_raw, "outDir")
    dpi = _validate_dpi(payload.get("dpi") or 220)
    max_items = _validate_max_items(payload.get("maxItems") or 20)
    include_ocr = bool(payload.get("includeOcr", True))
    include_notes = bool(payload.get("includeNotes", True))
    language = str(payload.get("language") or "en").strip() or "en"

    fitz_mod = _try_import_fitz()
    if fitz_mod is None:
        raise WorkerError(PYMUPDF_MISSING_CODE, PYMUPDF_MISSING_ERROR)

    out_dir = _ensure_out_dir(out_dir_raw)
    doc = _open_pdf(pdf_path, fitz_mod)
    try:
        page_count = int(doc.page_count)
        max_pages = min(page_count, 80)
        items: list[dict[str, Any]] = []
        for page_idx in range(max_pages):
            if len(items) >= max_items:
                break
            page = doc.load_page(page_idx)
            detected = detect_page_figures_and_tables(page, fitz_mod)
            page_boxes: list[list[int]] = []
            for det in detected:
                if len(items) >= max_items:
                    break
                kind = str(det["kind"])
                crop_bbox = _norm_box(det["rect"], page.rect, _clamp_1000)
                if crop_bbox[2] <= crop_bbox[0] or crop_bbox[3] <= crop_bbox[1]:
                    continue
                if any(_bbox_iou(crop_bbox, prev) > 0.72 for prev in page_boxes):
                    continue

                pdf_notes = None
                if include_notes and kind == "table":
                    orig_rect = det["rect"] & page.rect
                    if not orig_rect.is_empty:
                        pdf_notes = _scan_pdf_table_notes(page, fitz_mod, orig_rect)
                        if pdf_notes and pdf_notes.get("expandedY1Norm", 0) > crop_bbox[3]:
                            crop_bbox[3] = _clamp_1000(min(1000.0, float(pdf_notes["expandedY1Norm"])))

                cropped = _crop_page_bbox(doc, fitz_mod, page_idx, [float(v) for v in crop_bbox], dpi)
                if cropped is None:
                    continue
                png_bytes, width, height = cropped
                sha256 = hashlib.sha256(png_bytes).hexdigest()
                filename = f"p{page_idx + 1:04d}_{kind}_{len(items) + 1:03d}_{sha256[:8]}.png"
                out_path = _safe_child_path(out_dir, filename)
                out_path.write_bytes(png_bytes)
                page_boxes.append(crop_bbox)

                item_out: dict[str, Any] = {
                    "layoutIndex": len(items),
                    "kind": kind,
                    "pageIndex": page_idx,
                    "bbox": crop_bbox,
                    "caption": str(det["caption"]),
                    "filename": filename,
                    "filePath": str(out_path),
                    "width": width,
                    "height": height,
                    "sha256": sha256,
                }
                if pdf_notes:
                    item_out["tableNotesRaw"] = pdf_notes["notesOriginal"]
                    item_out["tableNotesSource"] = pdf_notes["captureSource"]

                if include_ocr:
                    pr = page.rect
                    clip_rect = fitz_mod.Rect(
                        pr.x0 + (crop_bbox[0] / 1000.0) * pr.width,
                        pr.y0 + (crop_bbox[1] / 1000.0) * pr.height,
                        pr.x0 + (crop_bbox[2] / 1000.0) * pr.width,
                        pr.y0 + (crop_bbox[3] / 1000.0) * pr.height,
                    ) & pr
                    ocr_res = _run_hybrid_ocr(
                        page=page,
                        fitz_mod=fitz_mod,
                        clip_rect=clip_rect,
                        png_bytes=png_bytes,
                        image_path=out_path,
                        width=width,
                        height=height,
                        language=language,
                        kind=kind,
                    )
                    item_out["ocr"] = ocr_res
                    if kind == "table" and "tableNotesRaw" not in item_out and ocr_res.get("tableNotesCandidate"):
                        item_out["tableNotesRaw"] = ocr_res["tableNotesCandidate"]
                        item_out["tableNotesSource"] = "ocr-fallback"

                items.append(item_out)

        return {"ok": True, "pageCount": page_count, "items": items, "skipped": []}
    finally:
        doc.close()


def handle_crop_from_layout(payload: dict[str, Any]) -> dict[str, Any]:
    pdf_path = _validate_path_string(payload.get("pdfPath"), "pdfPath")
    layout_path = _validate_path_string(payload.get("layoutPath"), "layoutPath")
    out_dir_raw = payload.get("outDir")
    _validate_path_string(out_dir_raw, "outDir")
    dpi = _validate_dpi(payload.get("dpi"))
    max_items = _validate_max_items(payload.get("maxItems"))
    include_ocr = bool(payload.get("includeOcr", False))
    include_notes = bool(payload.get("includeNotes", True))
    expand_notes = bool(payload.get("expandNotes", True))

    fitz_mod = _try_import_fitz()
    if fitz_mod is None:
        raise WorkerError(PYMUPDF_MISSING_CODE, PYMUPDF_MISSING_ERROR)

    out_dir = _ensure_out_dir(out_dir_raw)
    entries = _load_layout_entries(layout_path)
    doc = _open_pdf(pdf_path, fitz_mod)
    try:
        page_count = int(doc.page_count)
        items: list[dict[str, Any]] = []
        skipped: list[dict[str, Any]] = []
        for idx, entry in enumerate(entries):
            raw_type = str(entry.get("type") or "").strip().lower()
            if raw_type not in SUPPORTED_LAYOUT_TYPES:
                continue
            kind = _normalize_kind(raw_type)
            raw_bbox = entry.get("bbox")
            bbox = _parse_bbox(raw_bbox)
            raw_page_idx = entry.get("page_idx") if "page_idx" in entry else entry.get("pageIndex")
            if bbox is None:
                skipped.append({"index": idx, "kind": kind, "pageIndex": raw_page_idx, "bbox": raw_bbox, "reason": "invalid-bbox"})
                continue
            if not _is_strict_int(raw_page_idx) or raw_page_idx < 0 or raw_page_idx >= page_count:
                skipped.append({"index": idx, "kind": kind, "pageIndex": raw_page_idx, "bbox": bbox, "reason": "page-mismatch"})
                continue
            if len(items) >= max_items:
                skipped.append({"index": idx, "kind": kind, "pageIndex": raw_page_idx, "bbox": bbox, "reason": "max-items-exceeded"})
                continue

            page = doc.load_page(raw_page_idx)
            page_rect = page.rect
            crop_bbox = list(bbox)
            mineru_notes = _extract_mineru_adjacent_notes(entries, idx, entry, raw_page_idx, bbox) if include_notes else None
            pdf_notes = None
            if include_notes and kind == "table":
                orig_rect = fitz_mod.Rect(
                    page_rect.x0 + (bbox[0] / 1000.0) * page_rect.width,
                    page_rect.y0 + (bbox[1] / 1000.0) * page_rect.height,
                    page_rect.x0 + (bbox[2] / 1000.0) * page_rect.width,
                    page_rect.y0 + (bbox[3] / 1000.0) * page_rect.height,
                ) & page_rect
                if not orig_rect.is_empty:
                    pdf_notes = _scan_pdf_table_notes(page, fitz_mod, orig_rect)
                    if expand_notes and pdf_notes and pdf_notes.get("expandedY1Norm", 0) > crop_bbox[3]:
                        crop_bbox[3] = min(1000.0, float(pdf_notes["expandedY1Norm"]))

            cropped = _crop_page_bbox(doc, fitz_mod, raw_page_idx, crop_bbox, dpi)
            if cropped is None:
                skipped.append({"index": idx, "kind": kind, "pageIndex": raw_page_idx, "bbox": bbox, "reason": "invalid-bbox"})
                continue

            png_bytes, width, height = cropped
            sha256 = hashlib.sha256(png_bytes).hexdigest()
            filename = f"p{raw_page_idx + 1:04d}_{kind}_{len(items) + 1:03d}_{sha256[:8]}.png"
            out_path = _safe_child_path(out_dir, filename)
            out_path.write_bytes(png_bytes)

            item_out: dict[str, Any] = {
                "layoutIndex": idx,
                "kind": kind,
                "pageIndex": raw_page_idx,
                "bbox": crop_bbox,
                "caption": _extract_caption(entry),
                "filename": filename,
                "filePath": str(out_path),
                "width": width,
                "height": height,
                "sha256": sha256,
            }
            if mineru_notes:
                item_out["tableFootnote"] = mineru_notes["notesOriginal"]
                item_out["tableNotesRaw"] = mineru_notes["notesOriginal"]
                item_out["tableNotesSource"] = mineru_notes["captureSource"]
            elif pdf_notes:
                item_out["tableNotesRaw"] = pdf_notes["notesOriginal"]
                item_out["tableNotesSource"] = pdf_notes["captureSource"]

            if include_ocr:
                clip_rect = fitz_mod.Rect(
                    page_rect.x0 + (crop_bbox[0] / 1000.0) * page_rect.width,
                    page_rect.y0 + (crop_bbox[1] / 1000.0) * page_rect.height,
                    page_rect.x0 + (crop_bbox[2] / 1000.0) * page_rect.width,
                    page_rect.y0 + (crop_bbox[3] / 1000.0) * page_rect.height,
                ) & page_rect
                ocr_res = _run_hybrid_ocr(
                    page=page,
                    fitz_mod=fitz_mod,
                    clip_rect=clip_rect,
                    png_bytes=png_bytes,
                    image_path=out_path,
                    width=width,
                    height=height,
                    kind=kind,
                )
                item_out["ocr"] = ocr_res
                if kind == "table" and "tableNotesRaw" not in item_out and ocr_res.get("tableNotesCandidate"):
                    item_out["tableNotesRaw"] = ocr_res["tableNotesCandidate"]
                    item_out["tableNotesSource"] = "ocr-fallback"

            items.append(item_out)

        return {"ok": True, "pageCount": page_count, "items": items, "skipped": skipped}
    finally:
        doc.close()


def dispatch(request: Any) -> dict[str, Any]:
    if not isinstance(request, dict):
        raise WorkerError("INVALID_REQUEST", "请求必须为 JSON 对象")

    command = request.get("command")
    if command is None:
        command = request.get("cmd")
    if not isinstance(command, str) or not command.strip():
        raise WorkerError("INVALID_REQUEST", "缺少 command 字段")

    cmd = command.strip()

    params = request.get("params")
    if params is not None:
        if not isinstance(params, dict):
            raise WorkerError("INVALID_REQUEST", "params 必须为对象")
        payload = {**params, **{k: v for k, v in request.items() if k not in ("command", "cmd", "params")}}
    else:
        payload = request

    if cmd == "health":
        return handle_health()
    if cmd == "crop-from-layout":
        return handle_crop_from_layout(payload)
    if cmd == "extract-ocr":
        return handle_extract_ocr(payload)
    if cmd == "extract-ocr-batch":
        return handle_extract_ocr_batch(payload)
    if cmd == "extract-pdf-figures":
        return handle_extract_pdf_figures(payload)

    raise WorkerError("INVALID_REQUEST", f"不支持的命令：{cmd}")


def main() -> int:
    wire = os.fdopen(os.dup(1), "w", encoding="utf-8", newline="\n")
    os.dup2(2, 1)

    try:
        raw_input = sys.stdin.read()
        if not raw_input or not raw_input.strip():
            raise WorkerError("INVALID_REQUEST", "stdin 请求为空")
        try:
            request = json.loads(raw_input)
        except json.JSONDecodeError as exc:
            raise WorkerError("INVALID_REQUEST", f"无效的 JSON 请求：{exc}") from exc

        response = dispatch(request)
    except WorkerError as err:
        response = {"ok": False, "code": err.code, "error": err.message}
    except Exception as exc:
        response = {"ok": False, "code": "INTERNAL_ERROR", "error": f"{type(exc).__name__}: {exc}"}

    wire.write(json.dumps(response, ensure_ascii=False, allow_nan=False) + "\n")
    wire.flush()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
