#!/usr/bin/env python3
"""Paper Whale: auditable arXiv retrieval and bibliographic normalization."""

from __future__ import annotations

import argparse
import csv
import datetime as dt
import difflib
import hashlib
import html
import http.client
import json
import os
import re
import sys
import tempfile
import time
import unicodedata
import urllib.error
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET
from pathlib import Path
from typing import Any, Iterable


SCHEMA_VERSION = "2.2"
ARXIV_ENDPOINT = "https://export.arxiv.org/api/query"
OPENALEX_ENDPOINT = "https://api.openalex.org"
DBLP_ENDPOINT = "https://dblp.org/search/publ/api"
# arXiv 自己注册的 DOI（10.48550/arxiv.*），不是正式发表证据
ARXIV_REGISTERED_DOI_PREFIX = "10.48550/arxiv"
ATOM_NS = "http://www.w3.org/2005/Atom"
ARXIV_NS = "http://arxiv.org/schemas/atom"
OPENSEARCH_NS = "http://a9.com/-/spec/opensearch/1.1/"
NS = {"atom": ATOM_NS, "arxiv": ARXIV_NS, "open": OPENSEARCH_NS}
DOI_RE = re.compile(r"^10\.\d{4,9}/\S+$", re.IGNORECASE)
# OpenAlex type -> 类 Crossref type。preprint/editorial 等非正式类型不入映射。
OPENALEX_TYPE_MAP = {
    "conference-paper": "proceedings-article",
    "article": "journal-article",
    "book-chapter": "book-chapter",
    "book": "book",
    "dissertation": "dissertation",
}
# DBLP type -> 类 Crossref type。CoRR 等"Informal and Other Publications"不入映射。
DBLP_TYPE_MAP = {
    "Conference and Workshop Papers": "proceedings-article",
    "Journal Articles": "journal-article",
    "Book Chapters": "book-chapter",
}
HOST_MIN_INTERVALS = {"export.arxiv.org": 3.0, "dblp.org": 1.0, "api.openalex.org": 0.2}
HOST_TIMEOUTS = {"dblp.org": 12, "api.openalex.org": 15, "export.arxiv.org": 30}
CIRCUIT_BREAKER_HOSTS = {"dblp.org", "api.openalex.org"}
CIRCUIT_BREAKER_THRESHOLD = 5
MAX_BACKOFF_SECONDS = 8.0


class NotFoundError(RuntimeError):
    pass


class CircuitOpenError(RuntimeError):
    def __init__(self, host: str):
        super().__init__(f"Circuit open for {host}")
        self.host = host


def utc_now() -> str:
    return dt.datetime.now(dt.timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")


def clean_text(value: Any) -> str | None:
    if value is None:
        return None
    text = re.sub(r"\s+", " ", html.unescape(str(value))).strip()
    return text or None


def first_text(value: Any) -> str | None:
    if isinstance(value, list):
        return clean_text(value[0]) if value else None
    return clean_text(value)


def normalize_doi(value: Any) -> str | None:
    text = clean_text(value)
    if not text:
        return None
    text = re.sub(r"^(?:doi:\s*|https?://(?:dx\.)?doi\.org/)", "", text, flags=re.IGNORECASE)
    text = text.strip(" \t\r\n<>[]{}()\"'.,;")
    text = text.lower()
    return text if DOI_RE.match(text) else None


def normalize_title(value: Any) -> str:
    text = clean_text(value) or ""
    return "".join(char.casefold() for char in text if char.isalnum())


def title_similarity(left: Any, right: Any) -> float:
    a, b = normalize_title(left), normalize_title(right)
    if not a or not b:
        return 0.0
    return difflib.SequenceMatcher(None, a, b).ratio()


def normalize_name(value: Any) -> str:
    text = clean_text(value) or ""
    return "".join(char.casefold() for char in text if char.isalnum())


def arxiv_id_parts(value: str) -> tuple[str, int | None]:
    candidate = value.strip().rstrip("/")
    if "/abs/" in candidate:
        candidate = candidate.split("/abs/", 1)[1]
    elif "/pdf/" in candidate:
        candidate = candidate.split("/pdf/", 1)[1]
    if candidate.endswith(".pdf"):
        candidate = candidate[:-4]
    match = re.search(r"v(\d+)$", candidate, flags=re.IGNORECASE)
    version = int(match.group(1)) if match else None
    base = re.sub(r"v\d+$", "", candidate, flags=re.IGNORECASE)
    return base, version


def canonical_arxiv_pdf_url(value: Any) -> str | None:
    text = clean_text(value)
    if not text:
        return None
    base, _ = arxiv_id_parts(text)
    return f"https://arxiv.org/pdf/{base}" if base else None


def canonical_arxiv_abs_url(value: Any) -> str | None:
    text = clean_text(value)
    if not text:
        return None
    base, _ = arxiv_id_parts(text)
    return f"https://arxiv.org/abs/{base}" if base else None


def json_write(path: Path, data: Any) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_suffix(path.suffix + ".tmp")
    temporary.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    temporary.replace(path)


def json_read(path: Path) -> Any:
    return json.loads(path.read_text(encoding="utf-8-sig"))


class HttpClient:
    def __init__(self, cache_dir: Path, mailto: str | None = None, refresh: bool = False):
        self.cache_dir = cache_dir
        self.mailto = mailto
        self.refresh = refresh
        self.last_request: dict[str, float] = {}
        self.consecutive_failures: dict[str, int] = {}
        self.open_circuits: set[str] = set()

    def _user_agent(self) -> str:
        contact = f"; mailto:{self.mailto}" if self.mailto else ""
        return f"paper-whale/2.0 ({sys.platform}{contact})"

    def is_circuit_open(self, host: str) -> bool:
        return host in self.open_circuits

    def _record_success(self, host: str) -> None:
        if host in CIRCUIT_BREAKER_HOSTS:
            self.consecutive_failures[host] = 0

    def _record_failure(self, host: str) -> None:
        if host in CIRCUIT_BREAKER_HOSTS:
            count = self.consecutive_failures.get(host, 0) + 1
            self.consecutive_failures[host] = count
            if count >= CIRCUIT_BREAKER_THRESHOLD:
                self.open_circuits.add(host)

    @staticmethod
    def _parse_retry_after(header_value: str | None) -> float | None:
        if header_value is None:
            return None
        try:
            parsed = float(header_value.strip())
            return parsed if parsed >= 0 else None
        except ValueError:
            return None

    def get(self, url: str, group: str, delay: float) -> bytes:
        digest = hashlib.sha256(url.encode("utf-8")).hexdigest()
        suffix = ".xml" if "export.arxiv.org" in url else ".json"
        cache_path = self.cache_dir / group / f"{digest}{suffix}"
        if cache_path.exists() and not self.refresh:
            return cache_path.read_bytes()

        host = urllib.parse.urlsplit(url).netloc.lower()
        if host in self.open_circuits:
            raise CircuitOpenError(host)

        effective_delay = max(float(delay), HOST_MIN_INTERVALS.get(host, 0.0))
        max_attempts = 2 if host == "dblp.org" else 3
        request_timeout = HOST_TIMEOUTS.get(host, 30)
        for attempt in range(max_attempts):
            elapsed = time.monotonic() - self.last_request.get(host, 0.0)
            if elapsed < effective_delay:
                time.sleep(effective_delay - elapsed)
            request = urllib.request.Request(
                url,
                headers={"User-Agent": self._user_agent(), "Accept": "application/json, application/atom+xml"},
            )
            try:
                self.last_request[host] = time.monotonic()
                with urllib.request.urlopen(request, timeout=request_timeout) as response:
                    payload = response.read()
                self._record_success(host)
                cache_path.parent.mkdir(parents=True, exist_ok=True)
                cache_path.write_bytes(payload)
                return payload
            except urllib.error.HTTPError as exc:
                if exc.code == 404:
                    self._record_success(host)
                    raise NotFoundError(url) from exc
                if exc.code == 429:
                    # OpenAlex 预算耗尽返回 429 + "Insufficient budget"，Retry-After 指向
                    # UTC 午夜重置（可能数小时）。等待整夜只会冻结批量补全，直接快速失败，
                    # 由上层回退到 DBLP（免费来源）继续。
                    if host == "api.openalex.org":
                        try:
                            body = exc.read().decode("utf-8", errors="replace")
                        except Exception:
                            body = ""
                        if "insufficient budget" in body.lower():
                            self._record_failure(host)
                            raise RuntimeError(f"Insufficient budget for {url}") from exc
                    retry_after = exc.headers.get("Retry-After") if exc.headers else None
                    retry_sec = self._parse_retry_after(retry_after)
                    if retry_sec is None or retry_sec > 10.0:
                        self._record_failure(host)
                        raise RuntimeError(f"HTTP 429 rate limited for {url} (Retry-After={retry_after})") from exc
                    if attempt == max_attempts - 1:
                        self._record_failure(host)
                        raise RuntimeError(f"HTTP 429 rate limited after retries: {url}") from exc
                    time.sleep(min(retry_sec, MAX_BACKOFF_SECONDS))
                    continue
                if 500 <= exc.code < 600:
                    if attempt == max_attempts - 1:
                        self._record_failure(host)
                        raise RuntimeError(f"HTTP {exc.code} after retries: {url}") from exc
                    retry_after = exc.headers.get("Retry-After") if exc.headers else None
                    retry_sec = self._parse_retry_after(retry_after)
                    wait = (
                        min(retry_sec, MAX_BACKOFF_SECONDS)
                        if retry_sec is not None
                        else min(2.0 * (2**attempt), MAX_BACKOFF_SECONDS)
                    )
                    time.sleep(wait)
                    continue
                self._record_failure(host)
                raise RuntimeError(f"HTTP {exc.code}: {url}") from exc
            except (urllib.error.URLError, TimeoutError, ConnectionError, http.client.RemoteDisconnected) as exc:
                if attempt == max_attempts - 1:
                    self._record_failure(host)
                    reason = getattr(exc, "reason", str(exc))
                    raise RuntimeError(f"Network error for {url}: {reason}") from exc
                time.sleep(min(2.0 * (2**attempt), MAX_BACKOFF_SECONDS))
        self._record_failure(host)
        raise RuntimeError(f"Request failed after retries: {url}")


def load_config(path: Path) -> dict[str, Any]:
    config = json_read(path)
    if not isinstance(config, dict):
        raise ValueError("Config must be a JSON object")
    topic = clean_text(config.get("topic"))
    if not topic:
        raise ValueError("Config requires a non-empty 'topic'")
    groups = config.get("term_groups")
    if not isinstance(groups, list) or len(groups) < 1:
        raise ValueError("term_groups must be a non-empty list of string arrays")
    cleaned_groups: list[list[str]] = []
    for group in groups:
        if not isinstance(group, list):
            raise ValueError("Each entry in term_groups must be a list of strings")
        terms = list(dict.fromkeys(clean_text(term) for term in group if clean_text(term)))
        if not terms:
            raise ValueError("Each term group must contain at least one non-empty term")
        cleaned_groups.append(terms)
    config["term_groups"] = cleaned_groups
    limit = int(config.get("max_results_per_term", 10000))
    if not 1 <= limit <= 30000:
        raise ValueError("max_results_per_term must be between 1 and 30000")
    config["max_results_per_term"] = limit
    return config


def parse_arxiv_root(payload: bytes) -> ET.Element:
    root = ET.fromstring(payload)
    entries = root.findall("atom:entry", NS)
    if len(entries) == 1 and clean_text(entries[0].findtext("atom:title", default="", namespaces=NS)) == "Error":
        message = clean_text(entries[0].findtext("atom:summary", default="", namespaces=NS))
        raise RuntimeError(f"arXiv API error: {message}")
    return root


def arxiv_query_search(
    client: HttpClient,
    query: str,
    max_results: int,
    page_size: int = 100,
    sort_by: str = "relevance",
) -> dict[str, Any]:
    ids: list[str] = []
    records: list[dict[str, Any]] = []
    seen: set[str] = set()
    start = 0
    total_hint: int | None = None
    request_url = ""
    while start < max_results:
        requested = min(page_size, max_results - start)
        params = urllib.parse.urlencode(
            {
                "search_query": query,
                "start": start,
                "max_results": requested,
                "sortBy": sort_by,
                "sortOrder": "descending",
            }
        )
        page_url = f"{ARXIV_ENDPOINT}?{params}"
        if not request_url:
            request_url = page_url
        root = parse_arxiv_root(client.get(page_url, "arxiv-search", 3.0))
        total_text = root.findtext("open:totalResults", default="", namespaces=NS)
        total_hint = int(total_text) if total_text.isdigit() else total_hint
        entries = root.findall("atom:entry", NS)
        if not entries:
            break
        for entry in entries:
            parsed = parse_arxiv_entry(entry)
            base = parsed["arxiv_id"]
            if base and base not in seen:
                seen.add(base)
                ids.append(base)
                records.append(parsed)
        start += len(entries)
        if len(entries) < requested or (total_hint is not None and start >= total_hint):
            break
    return {
        "query": query,
        "ids": ids,
        "records": records,
        "total_results": total_hint,
        "truncated": total_hint > len(ids) if total_hint is not None else start >= max_results,
        "sort_by": sort_by,
        "request_url": request_url,
    }


def arxiv_search(
    client: HttpClient,
    field: str,
    term: str,
    max_results: int,
    page_size: int = 100,
    submitted_range: tuple[str, str] | None = None,
) -> list[str]:
    query = f'{field}:"{term}"'
    if submitted_range:
        query += f" AND submittedDate:[{submitted_range[0]} TO {submitted_range[1]}]"
    return arxiv_query_search(client, query, max_results, page_size)["ids"]


def parse_scope_date(value: Any, end_of_day: bool = False) -> dt.datetime:
    text = clean_text(value)
    if not text:
        raise ValueError("A date value is required")
    try:
        parsed = dt.datetime.fromisoformat(text.replace("Z", "+00:00"))
    except ValueError as exc:
        raise ValueError(f"Invalid ISO date: {text}") from exc
    if parsed.tzinfo is None:
        parsed = parsed.replace(tzinfo=dt.timezone.utc)
    parsed = parsed.astimezone(dt.timezone.utc)
    if end_of_day and len(text) == 10:
        parsed = parsed.replace(hour=23, minute=59, second=59)
    return parsed.replace(microsecond=0)


def arxiv_time(value: dt.datetime) -> str:
    return value.astimezone(dt.timezone.utc).strftime("%Y%m%d%H%M%S")


def parse_arxiv_entry(entry: ET.Element) -> dict[str, Any]:
    entry_id = entry.findtext("atom:id", default="", namespaces=NS)
    base_id, entry_version = arxiv_id_parts(entry_id)
    links: dict[str, str | None] = {"abstract": None, "pdf": None, "doi": None}
    latest_version = entry_version
    for link in entry.findall("atom:link", NS):
        href = clean_text(link.get("href"))
        rel, title = link.get("rel"), link.get("title")
        if not href:
            continue
        if rel == "alternate":
            links["abstract"] = canonical_arxiv_abs_url(href)
            _, version = arxiv_id_parts(href)
            latest_version = version or latest_version
        elif title == "pdf":
            links["pdf"] = canonical_arxiv_pdf_url(href)
        elif title == "doi":
            links["doi"] = href.replace("http://dx.doi.org/", "https://doi.org/")

    authors = []
    for author in entry.findall("atom:author", NS):
        name = clean_text(author.findtext("atom:name", default="", namespaces=NS))
        if not name:
            continue
        affiliations = [
            item
            for item in (
                clean_text(node.text) for node in author.findall("arxiv:affiliation", NS)
            )
            if item
        ]
        authors.append(
            {
                "full_name": name,
                "given": None,
                "family": None,
                "orcid": None,
                "affiliations": affiliations,
                "source": "arxiv",
            }
        )

    doi = normalize_doi(entry.findtext("arxiv:doi", default="", namespaces=NS))
    if not doi and links["doi"]:
        doi = normalize_doi(links["doi"])
    if doi:
        links["doi"] = f"https://doi.org/{doi}"

    primary_node = entry.find("arxiv:primary_category", NS)
    categories = [
        term
        for term in (clean_text(node.get("term")) for node in entry.findall("atom:category", NS))
        if term
    ]
    return {
        "arxiv_id": base_id,
        "arxiv_version": latest_version,
        "title": clean_text(entry.findtext("atom:title", default="", namespaces=NS)),
        "authors": authors,
        "abstract": clean_text(entry.findtext("atom:summary", default="", namespaces=NS)),
        "submitted": clean_text(entry.findtext("atom:published", default="", namespaces=NS)),
        "updated": clean_text(entry.findtext("atom:updated", default="", namespaces=NS)),
        "doi": doi,
        "journal_reference": clean_text(entry.findtext("arxiv:journal_ref", default="", namespaces=NS)),
        "comment": clean_text(entry.findtext("arxiv:comment", default="", namespaces=NS)),
        "primary_category": clean_text(primary_node.get("term")) if primary_node is not None else None,
        "categories": categories,
        "links": {
            "abstract": canonical_arxiv_abs_url(base_id),
            "pdf": canonical_arxiv_pdf_url(base_id),
            "doi": links["doi"],
        },
    }


def fetch_arxiv_records(client: HttpClient, ids: Iterable[str]) -> list[dict[str, Any]]:
    ordered = sorted(set(ids))
    records: list[dict[str, Any]] = []
    for start in range(0, len(ordered), 50):
        batch = ordered[start : start + 50]
        params = urllib.parse.urlencode({"id_list": ",".join(batch), "max_results": len(batch)})
        root = parse_arxiv_root(client.get(f"{ARXIV_ENDPOINT}?{params}", "arxiv-metadata", 3.0))
        records.extend(parse_arxiv_entry(entry) for entry in root.findall("atom:entry", NS))
        print(f"arXiv metadata: {min(start + 50, len(ordered))}/{len(ordered)}", flush=True)
    return sorted(records, key=lambda record: record["arxiv_id"])


def submitted_range_from_config(config: dict[str, Any]) -> tuple[str, str] | None:
    date_range = config.get("date_range")
    if not isinstance(date_range, dict):
        return None
    start = parse_scope_date(date_range.get("from"))
    end = parse_scope_date(date_range.get("to"), end_of_day=True)
    if start > end:
        raise ValueError("date_range.from must not be after date_range.to")
    return arxiv_time(start), arxiv_time(end)


def hybrid_search_records(
    config: dict[str, Any],
    output_dir: Path,
    client: HttpClient,
    submitted_range: tuple[str, str] | None = None,
) -> list[dict[str, Any]]:
    output_dir.mkdir(parents=True, exist_ok=True)

    def _make_query(text: str) -> str:
        if submitted_range:
            return f"{text} AND submittedDate:[{submitted_range[0]} TO {submitted_range[1]}]"
        return text

    max_results = config["max_results_per_term"]

    # term_groups: 组内 OR，组间 AND。每个词用 all: 字段搜索
    group_clauses: list[str] = []
    for group in config["term_groups"]:
        term_clauses = " OR ".join(f'all:"{term}"' for term in group)
        group_clauses.append(f"({term_clauses})")
    query_text = _make_query(" AND ".join(group_clauses) if len(group_clauses) > 1 else group_clauses[0])

    result = arxiv_query_search(client, query_text, max_results, sort_by="relevance")
    ids = result["ids"]
    rank = {arxiv_id: index for index, arxiv_id in enumerate(ids, start=1)}
    by_id = {record["arxiv_id"]: record for record in result.get("records") or [] if record.get("arxiv_id")}
    missing_ids = [arxiv_id for arxiv_id in ids if arxiv_id not in by_id]
    if missing_ids:
        for record in fetch_arxiv_records(client, missing_ids):
            by_id[record["arxiv_id"]] = record
    records = [by_id[arxiv_id] for arxiv_id in ids if arxiv_id in by_id]
    for record in records:
        record["retrieval_rank"] = rank[record["arxiv_id"]]
        record["matched_queries"] = []
        record["semantic_matches"] = []
        record["retrieval"] = {
            "lanes": ["lexical"],
            "lexical_matches": [],
            "semantic_matches": [],
        }

    manifest = {
        "schema_version": SCHEMA_VERSION,
        "topic": config["topic"],
        "retrieved_at": utc_now(),
        "submitted_range": list(submitted_range) if submitted_range else None,
        "count": len(ids),
        "ids": ids,
        "query": query_text,
        "total_results": result["total_results"],
        "truncated": result["truncated"] or len(records) < len(ids),
        "sort_by": result["sort_by"],
        "request_url": result["request_url"],
        "retrieval_counts": {
            "lexical": len(ids),
            "embedding": 0,
            "union": len(ids),
            "semantic_only": 0,
        },
    }
    json_write(output_dir / "_ids.json", manifest)
    json_write(output_dir / "arxiv_raw.json", records)
    return records


def search_to_files(config: dict[str, Any], output_dir: Path, client: HttpClient) -> list[dict[str, Any]]:
    return hybrid_search_records(
        config,
        output_dir,
        client,
        submitted_range=submitted_range_from_config(config),
    )

def openalex_json(client: HttpClient, url: str, group: str) -> dict[str, Any]:
    # OpenAlex 自 2026-02 起强制 API key 并按量计费：
    # 免费 key 每天 100,000 credits；无 key 仅 100 credits/天（测试用）。
    # key 通过环境变量 OPENALEX_API_KEY 注入查询参数（官方推荐方式）。
    api_key = os.environ.get("OPENALEX_API_KEY")
    if api_key and group.startswith("openalex"):
        separator = "&" if "?" in url else "?"
        url = f"{url}{separator}api_key={urllib.parse.quote(api_key)}"
    payload = client.get(url, group, 0.2)
    return json.loads(payload.decode("utf-8"))


def openalex_exact(client: HttpClient, doi: str) -> dict[str, Any] | None:
    # OpenAlex 按 DOI 查询需要完整的 https://doi.org/{doi} URL 作为 work ID，
    # 裸 DOI（如 10.1145/3592433）会被当作 OpenAlex ID 返回 404。
    work_id = f"https://doi.org/{doi}"
    encoded = urllib.parse.quote(work_id, safe=":/")
    try:
        return openalex_json(client, f"{OPENALEX_ENDPOINT}/works/{encoded}", "openalex-doi")
    except NotFoundError:
        return None


def openalex_title_candidates(client: HttpClient, record: dict[str, Any], rows: int = 25) -> list[dict[str, Any]]:
    """OpenAlex 全文搜索候选。返回的全部是正式版记录（非 preprint）。

    OpenAlex 对已发表论文会同时收录 arXiv 预印本和正式版两条记录；
    正式版 type 为 conference-paper/article/book-chapter 且有正式 DOI。
    这里把候选池限定为正式版，避免预印本压过正式版导致匹配失败。
    """
    title = clean_text(record.get("title")) or ""
    if not title:
        return []
    params: dict[str, Any] = {"search": title, "per-page": rows, "select": "id,doi,title,type,publication_date,publication_year,biblio,authorships,primary_location"}
    url = f"{OPENALEX_ENDPOINT}/works?{urllib.parse.urlencode(params)}"
    message = openalex_json(client, url, "openalex-title") or {}
    candidates = []
    for work in message.get("results") or []:
        if work.get("type") not in OPENALEX_TYPE_MAP:
            continue
        if "10.48550" in (work.get("doi") or ""):
            continue
        candidates.append(work)
    return candidates


def dblp_title_candidates(client: HttpClient, record: dict[str, Any], rows: int = 10) -> list[dict[str, Any]]:
    """DBLP 标题搜索兜底。返回正式会议/期刊条目（非 CoRR 预印本）。

    用多策略查询合并候选：完整标题 + 冒号前短语 + 去停用词关键词。
    实测 DBLP 对完整标题查询召回不佳（如 'SGSST: Scaling Gaussian Splatting StyleTransfer'
    完整查询只返回 CoRR，而 'SGSST' 短词能命中 CVPR 正式版），故用多个查询互补。
    为控制 DBLP 不稳定的连接开销，完整标题命中高相似度正式候选时短路返回。
    """
    title = clean_text(record.get("title")) or ""
    if not title:
        return []
    query_variants = [title]
    # 冒号前短语（标题主体，通常含区分性关键词）
    if ":" in title:
        prefix = title.split(":", 1)[0].strip()
        if prefix and len(prefix) >= 4:
            query_variants.append(prefix)
    # 去除常见动词/介词后的关键词组合（限定长度防过度裁剪）
    stopwords = {
        "for", "via", "with", "using", "based", "towards", "toward", "the",
        "from", "real", "time", "high", "quality", "efficient", "large",
    }
    words = [w for w in re.findall(r"[A-Za-z0-9]+", title) if w.casefold() not in stopwords]
    if len(words) >= 4:
        query_variants.append(" ".join(words[:6]))

    candidates: list[dict[str, Any]] = []
    seen: set[str] = set()
    last_error: Exception | None = None
    for variant in dict.fromkeys(query_variants):
        if client.is_circuit_open("dblp.org"):
            if candidates:
                break
            raise CircuitOpenError("dblp.org")
        params: dict[str, Any] = {"q": variant, "format": "json", "h": rows}
        url = f"{DBLP_ENDPOINT}?{urllib.parse.urlencode(params)}"
        try:
            message = openalex_json(client, url, "dblp-title") or {}
        except CircuitOpenError:
            if candidates:
                break
            raise
        except Exception as exc:
            last_error = exc
            if client.is_circuit_open("dblp.org"):
                if candidates:
                    break
                raise CircuitOpenError("dblp.org") from exc
            continue
        hits = ((message.get("result") or {}).get("hits") or {}).get("hit") or []
        for hit in hits:
            info = hit.get("info") or {}
            if info.get("type") not in DBLP_TYPE_MAP:
                continue
            key = info.get("key") or info.get("title") or ""
            if key in seen:
                continue
            seen.add(key)
            candidates.append(info)
        # 完整标题查询已命中正式记录时短路，避免额外的 DBLP 请求
        if candidates and variant == title:
            break
    if not candidates and last_error is not None:
        raise last_error
    return candidates


def crossref_date(record: dict[str, Any] | None, field: str) -> str | None:
    if not record:
        return None
    parts = ((record.get(field) or {}).get("date-parts") or [])
    if not parts or not parts[0]:
        return None
    values = parts[0][:3]
    try:
        year = int(values[0])
        result = f"{year:04d}"
        if len(values) >= 2:
            result += f"-{int(values[1]):02d}"
        if len(values) >= 3:
            result += f"-{int(values[2]):02d}"
        return result
    except (TypeError, ValueError):
        return None


def crossref_authors(record: dict[str, Any] | None, source: str = "crossref") -> list[dict[str, Any]]:
    if not record:
        return []
    authors = []
    for item in record.get("author") or []:
        given = clean_text(item.get("given"))
        family = clean_text(item.get("family"))
        name = clean_text(item.get("name")) or clean_text(" ".join(part for part in (given, family) if part))
        if not name:
            continue
        orcid = clean_text(item.get("ORCID"))
        if orcid:
            orcid = re.sub(r"^https?://orcid\.org/", "", orcid, flags=re.IGNORECASE)
        affiliations = [
            affiliation
            for affiliation in (clean_text(value.get("name")) for value in item.get("affiliation") or [])
            if affiliation
        ]
        authors.append(
            {
                "full_name": name,
                "given": given,
                "family": family,
                "orcid": orcid,
                "affiliations": affiliations,
                "source": source,
            }
        )
    return authors


def first_author_family(record: dict[str, Any]) -> str:
    authors = record.get("authors") or []
    if not authors:
        return ""
    full_name = clean_text(authors[0].get("full_name")) or ""
    return normalize_name(full_name.split()[-1] if full_name.split() else full_name)


def openalex_authors(work: dict[str, Any]) -> list[dict[str, Any]]:
    """OpenAlex authorships -> 统一的作者结构（含 given/family/ORCID）。"""
    authors = []
    for item in work.get("authorships") or []:
        author = item.get("author") or {}
        raw_name = clean_text(item.get("raw_author_name")) or clean_text(author.get("display_name"))
        if not raw_name:
            continue
        family = clean_text(author.get("display_name") or "").split()[-1] if clean_text(author.get("display_name") or "") else None
        given = None
        if family and " " in clean_text(author.get("display_name") or ""):
            given = clean_text(author.get("display_name") or "").rsplit(" ", 1)[0]
        orcid = clean_text(author.get("orcid"))
        if orcid:
            orcid = re.sub(r"^https?://orcid\.org/", "", orcid, flags=re.IGNORECASE)
        authors.append(
            {
                "full_name": raw_name,
                "given": given,
                "family": family,
                "orcid": orcid or None,
                "affiliations": [clean_text(inst.get("display_name")) for inst in item.get("institutions") or [] if clean_text(inst.get("display_name"))],
                "source": "openalex",
            }
        )
    return authors


def adapt_openalex_work(work: dict[str, Any]) -> dict[str, Any]:
    """OpenAlex work -> 类 Crossref 结构，供 normalize_record 复用。"""
    source = (work.get("primary_location") or {}).get("source") or {}
    biblio = work.get("biblio") or {}
    return {
        "DOI": normalize_doi(work.get("doi")),
        "title": [work.get("title")] if work.get("title") else [],
        "type": OPENALEX_TYPE_MAP.get(work.get("type")),
        "container-title": [clean_text(source.get("display_name"))] if clean_text(source.get("display_name")) else [],
        "publisher": clean_text(work.get("publisher")) or clean_text(source.get("host_organization_name")),
        "volume": clean_text(biblio.get("volume")),
        "issue": clean_text(biblio.get("issue")),
        "page": openalex_pages(biblio),
        "published": openalex_date(work, "publication_date"),
        "published-online": None,
        "published-print": None,
        "issued": openalex_date(work, "publication_date") or openalex_year_date(work),
        "author": openalex_authors(work),
    }


def openalex_pages(biblio: dict[str, Any]) -> str | None:
    first_page = clean_text(biblio.get("first_page"))
    last_page = clean_text(biblio.get("last_page"))
    if first_page and last_page and first_page != last_page:
        return f"{first_page}-{last_page}"
    return first_page


def openalex_date(work: dict[str, Any], field: str) -> dict[str, Any] | None:
    value = clean_text(work.get(field))
    if not value:
        return None
    match = re.match(r"^(\d{4})-?(\d{2})?-?(\d{2})?", value)
    if not match:
        return None
    parts = [int(match.group(1))]
    if match.group(2):
        parts.append(int(match.group(2)))
    if match.group(3):
        parts.append(int(match.group(3)))
    return {"date-parts": [parts]}


def openalex_year_date(work: dict[str, Any]) -> dict[str, Any] | None:
    year = work.get("publication_year")
    if not year:
        return None
    try:
        return {"date-parts": [[int(year)]]}
    except (TypeError, ValueError):
        return None


def adapt_dblp_info(info: dict[str, Any]) -> dict[str, Any]:
    """DBLP hit info -> 类 Crossref 结构，供 normalize_record 复用。"""
    authors = []
    for item in (info.get("authors") or {}).get("author") or []:
        text = clean_text(item.get("text")) or clean_text(item.get("@text"))
        if not text:
            continue
        family = text.split()[-1] if text.split() else None
        given = text.rsplit(" ", 1)[0] if " " in text else None
        authors.append(
            {
                "full_name": text,
                "given": given,
                "family": family,
                "orcid": None,
                "affiliations": [],
                "source": "dblp",
            }
        )
    return {
        "DOI": normalize_doi(info.get("doi")),
        "title": [info.get("title")] if info.get("title") else [],
        "type": DBLP_TYPE_MAP.get(info.get("type")),
        "container-title": [clean_text(info.get("venue"))] if clean_text(info.get("venue")) else [],
        "publisher": None,
        "volume": clean_text(info.get("volume")),
        "issue": clean_text(info.get("issue")),
        "page": clean_text(info.get("pages")),
        "published": dblp_year_date(info.get("year")),
        "published-online": None,
        "published-print": None,
        "issued": dblp_year_date(info.get("year")),
        "author": authors,
    }


def dblp_year_date(year: Any) -> dict[str, Any] | None:
    if not year:
        return None
    try:
        return {"date-parts": [[int(year)]]}
    except (TypeError, ValueError):
        return None


def select_doi_candidate(
    arxiv_record: dict[str, Any], candidates: list[dict[str, Any]]
) -> tuple[dict[str, Any] | None, dict[str, Any] | None]:
    first_family = first_author_family(arxiv_record)
    accepted: list[tuple[float, dict[str, Any], str, bool]] = []
    reviewed: list[tuple[float, dict[str, Any], bool]] = []
    for candidate in candidates:
        doi = normalize_doi(candidate.get("DOI"))
        candidate_title = first_text(candidate.get("title"))
        if not doi or not candidate_title:
            continue
        similarity = title_similarity(arxiv_record.get("title"), candidate_title)
        candidate_authors = crossref_authors(candidate)
        candidate_family = normalize_name(candidate_authors[0].get("family")) if candidate_authors else ""
        author_match = bool(first_family and candidate_family and first_family == candidate_family)
        reviewed.append((similarity, candidate, author_match))
        if similarity >= 0.98:
            accepted.append((similarity, candidate, "title-exact", author_match))
        elif similarity >= 0.92 and author_match:
            accepted.append((similarity, candidate, "title-author", author_match))
    if accepted:
        similarity, candidate, method, author_match = max(accepted, key=lambda item: item[0])
        return candidate, {
            "method": method,
            "title_similarity": round(similarity, 4),
            "first_author_match": author_match,
            "doi": normalize_doi(candidate.get("DOI")),
        }
    if reviewed:
        similarity, candidate, author_match = max(reviewed, key=lambda item: item[0])
        return None, {
            "method": "candidate-rejected",
            "title_similarity": round(similarity, 4),
            "first_author_match": author_match,
            "doi": normalize_doi(candidate.get("DOI")),
            "candidate_title": first_text(candidate.get("title")),
        }
    return None, None




def publication_from_crossref(record: dict[str, Any] | None, journal_reference: str | None, source: str = "crossref") -> dict[str, Any]:
    record = record or {}
    event = record.get("event") or {}
    return {
        "title": first_text(record.get("title")),
        "type": clean_text(record.get("type")),
        "container_title": first_text(record.get("container-title")),
        "publisher": clean_text(record.get("publisher")),
        "volume": clean_text(record.get("volume")),
        "issue": clean_text(record.get("issue")),
        "pages": clean_text(record.get("page")),
        "article_number": clean_text(record.get("article-number")),
        "issn": [value for value in (clean_text(item) for item in record.get("ISSN") or []) if value],
        "isbn": [value for value in (clean_text(item) for item in record.get("ISBN") or []) if value],
        "journal_reference": journal_reference,
        "event": {
            "name": clean_text(event.get("name")),
            "location": clean_text(event.get("location")),
        },
        "authors": crossref_authors(record, source),
    }


def enrich_arxiv_authors(
    arxiv_authors: list[dict[str, Any]], publication_authors: list[dict[str, Any]]
) -> list[dict[str, Any]]:
    by_name: dict[str, list[dict[str, Any]]] = {}
    for author in publication_authors:
        by_name.setdefault(normalize_name(author.get("full_name")), []).append(author)
    enriched = []
    for original in arxiv_authors:
        author = dict(original)
        matches = by_name.get(normalize_name(author.get("full_name")), [])
        if len(matches) == 1:
            author["orcid"] = matches[0].get("orcid")
            if not author.get("affiliations") and matches[0].get("affiliations"):
                author["affiliations"] = matches[0]["affiliations"]
        enriched.append(author)
    return enriched


def build_publication_status(
    raw: dict[str, Any],
    formal_record: dict[str, Any] | None,
    warnings: Iterable[str],
    lookup_performed: bool,
    source: str = "openalex",
) -> dict[str, Any]:
    evidence: list[str] = []
    if formal_record:
        evidence.append(f"{source}_record")
        if normalize_doi(formal_record.get("DOI")):
            evidence.append(f"{source}_doi")
        if first_text(formal_record.get("container-title")) or clean_text(formal_record.get("venue")):
            evidence.append(f"{source}_venue")
        status = "confirmed_published"
    else:
        if normalize_doi(raw.get("doi")):
            evidence.append("arxiv_doi")
        if clean_text(raw.get("journal_reference")):
            evidence.append("arxiv_journal_reference")
        warning_list = list(warnings)
        lookup_failed = any(
            str(item).startswith("discovery_error:") for item in warning_list
        )
        if evidence:
            status = "publication_evidence_incomplete"
        elif lookup_failed:
            status = "lookup_failed"
        elif lookup_performed:
            status = "no_publication_evidence_found"
        else:
            status = "not_checked"
    return {
        "status": status,
        "evidence": evidence,
        "checked_at": utc_now(),
        "statement": (
            "Formal publication confirmed by structured metadata."
            if status == "confirmed_published"
            else "No formal publication evidence was found as of the check date."
            if status == "no_publication_evidence_found"
            else "Publication evidence exists but is incomplete."
            if status == "publication_evidence_incomplete"
            else "Publication lookup failed; no conclusion can be drawn."
            if status == "lookup_failed"
            else "Formal publication status was not checked."
        ),
    }

def normalize_record(
    raw: dict[str, Any],
    crossref_record: dict[str, Any] | None,
    match: dict[str, Any] | None,
    extra_warnings: Iterable[str] = (),
    lookup_performed: bool = True,
) -> dict[str, Any]:
    warnings = list(dict.fromkeys(extra_warnings))
    arxiv_doi = normalize_doi(raw.get("doi"))
    crossref_doi = normalize_doi((crossref_record or {}).get("DOI"))
    # arXiv 注册 DOI（10.48550/arxiv.*）不是正式发表证据；
    # title 发现到的正式 DOI 优先，arXiv 注册 DOI 仅作为兜底标识符保留。
    arxiv_doi_is_registered = bool(arxiv_doi and arxiv_doi.startswith(ARXIV_REGISTERED_DOI_PREFIX))
    doi = (crossref_doi or arxiv_doi) if arxiv_doi_is_registered else (arxiv_doi or crossref_doi)
    metadata_source = clean_text((match or {}).get("source")) or "openalex"
    similarity = title_similarity(raw.get("title"), first_text((crossref_record or {}).get("title")))
    usable_crossref = crossref_record
    if crossref_record and similarity < 0.80:
        warnings.append("doi_title_mismatch")
        usable_crossref = None

    publication = publication_from_crossref(usable_crossref, clean_text(raw.get("journal_reference")), metadata_source)
    authors = enrich_arxiv_authors(list(raw.get("authors") or []), publication["authors"])
    arxiv_names = [normalize_name(item.get("full_name")) for item in authors]
    publication_names = [normalize_name(item.get("full_name")) for item in publication["authors"]]
    if publication_names and arxiv_names != publication_names:
        warnings.append("author_list_differs_between_sources")

    published = crossref_date(usable_crossref, "published")
    published_online = crossref_date(usable_crossref, "published-online")
    published_print = crossref_date(usable_crossref, "published-print")
    issued = crossref_date(usable_crossref, "issued")
    if published:
        publication_date, date_source = published, f"{metadata_source}.published"
    elif published_online:
        publication_date, date_source = published_online, f"{metadata_source}.published-online"
    elif published_print:
        publication_date, date_source = published_print, f"{metadata_source}.published-print"
    elif issued:
        publication_date, date_source = issued, f"{metadata_source}.issued"
    else:
        publication_date, date_source = None, None

    submitted = clean_text(raw.get("submitted"))
    updated = clean_text(raw.get("updated"))
    submitted = submitted[:10] if submitted else None
    updated = updated[:10] if updated else None
    title = publication["title"] or clean_text(raw.get("title"))
    links = dict(raw.get("links") or {})
    links["abstract"] = canonical_arxiv_abs_url(raw.get("arxiv_id") or links.get("abstract"))
    links["pdf"] = canonical_arxiv_pdf_url(raw.get("arxiv_id") or links.get("pdf"))
    links["doi"] = f"https://doi.org/{doi}" if doi else None

    missing = []
    if not title:
        missing.append("title")
    if not authors:
        missing.append("authors")
    if not clean_text(raw.get("arxiv_id")):
        missing.append("identifiers.arxiv")
    if not submitted:
        missing.append("dates.preprint_submitted")
    if not updated:
        missing.append("dates.preprint_updated")

    if raw.get("journal_reference") and not doi:
        warnings.append("journal_reference_without_doi")
    if doi and not publication_date:
        warnings.append("doi_without_publication_date")
    if doi and not publication["container_title"]:
        warnings.append("doi_without_container_title")
    if match and match.get("method") == "title-author" and float(match.get("title_similarity", 0)) < 0.95:
        warnings.append("doi_match_requires_review")
    if match and str(match.get("method", "")).endswith("candidate-rejected"):
        warnings.append("unresolved_doi_candidate")

    warnings = list(dict.fromkeys(warnings))
    status = "invalid" if missing else ("review" if warnings else "complete")
    publication_status = build_publication_status(raw, usable_crossref, warnings, lookup_performed, metadata_source)
    field_sources = {
        "title": metadata_source if publication["title"] else "arxiv",
        "authors": "arxiv",
        "abstract": "arxiv",
        "doi": metadata_source if crossref_doi else ("arxiv" if arxiv_doi else None),
        "publication": metadata_source if usable_crossref else ("arxiv.journal_ref" if raw.get("journal_reference") else None),
    }
    return {
        "schema_version": SCHEMA_VERSION,
        "title": title,
        "authors": authors,
        "abstract": clean_text(raw.get("abstract")),
        "identifiers": {"arxiv": clean_text(raw.get("arxiv_id")), "doi": doi},
        "dates": {
            "preprint_submitted": submitted,
            "preprint_updated": updated,
            "published_online": published_online,
            "published_print": published_print,
            "issued": issued,
            "publication_date": publication_date,
            "publication_date_source": date_source,
        },
        "publication": publication,
        "publication_status": publication_status,
        "categories": {
            "primary": clean_text(raw.get("primary_category")),
            "all": list(raw.get("categories") or []),
        },
        "links": links,
        "matched_queries": list(raw.get("matched_queries") or []),
        "retrieval": dict(raw.get("retrieval") or {}),
        "provenance": {
            "retrieved_at": utc_now(),
            "arxiv": {
                "id": clean_text(raw.get("arxiv_id")),
                "version": raw.get("arxiv_version"),
                "doi": arxiv_doi,
                "journal_reference": clean_text(raw.get("journal_reference")),
            },
            metadata_source: {
                "doi": crossref_doi if crossref_record else None,
                "match": match if crossref_record else None,
                "title_similarity": round(similarity, 4) if crossref_record else None,
            },
            "field_sources": field_sources,
        },
        "metadata_quality": {
            "status": status,
            "missing_fields": missing,
            "warnings": warnings,
        },
    }


def enrich_records(
    raw_records: list[dict[str, Any]],
    output_dir: Path,
    client: HttpClient,
    discover_doi: bool,
    include_bibtex: bool = True,
    enrich_budget_sec: float | None = 120.0,
) -> list[dict[str, Any]]:
    papers: list[dict[str, Any]] = []
    total = len(raw_records)
    started_at = time.monotonic()
    budget_exhausted = False

    def _budget_expired() -> bool:
        nonlocal budget_exhausted
        if budget_exhausted:
            return True
        if enrich_budget_sec is not None and enrich_budget_sec >= 0 and (time.monotonic() - started_at) >= enrich_budget_sec:
            budget_exhausted = True
            return True
        return False

    for index, raw in enumerate(raw_records, 1):
        formal_record = None
        match = None
        warnings: list[str] = []
        doi = normalize_doi(raw.get("doi"))
        # arXiv 注册 DOI（10.48550/arxiv.*）不是正式发表证据；
        # 有正式 DOI 时精确查询，否则（或只有 arXiv 注册 DOI 时）走题名发现。
        formal_doi = doi if doi and not doi.startswith(ARXIV_REGISTERED_DOI_PREFIX) else None
        source = None
        lookup_attempted = False
        needs_lookup = bool(formal_doi or discover_doi)

        if needs_lookup and _budget_expired():
            warnings.append("enrichment_budget_exceeded")
        else:
            try:
                if formal_doi:
                    lookup_attempted = True
                    if client.is_circuit_open("api.openalex.org"):
                        warnings.append("discovery_error:api.openalex.org:circuit_open")
                    else:
                        # 主来源：OpenAlex 按 DOI 精确查询（已发表论文必返回正式类型记录）
                        work = openalex_exact(client, formal_doi)
                        if work:
                            formal_record = adapt_openalex_work(work)
                            source = "openalex"
                            match = {
                                "method": "exact-arxiv-doi",
                                "source": source,
                                "doi": formal_doi,
                                "title_similarity": round(
                                    title_similarity(raw.get("title"), first_text((formal_record or {}).get("title"))), 4
                                ),
                            }
                elif discover_doi:
                    lookup_attempted = True
                    if doi:
                        warnings.append("arxiv_registered_doi_not_formal")
                    # 主来源：DBLP 题名发现（免费、对 CVPR/ICCV/ECCV/NeurIPS/ICLR 收录全）。
                    # OpenAlex 全文搜索按量计费（$0.001/次），且带 key 时对部分查询召回退化，
                    # 因此只在 DBLP 无高置信候选时兜底，节省每日额度。
                    # 两个分支各自捕获异常：DBLP 失败不阻断 OpenAlex 兜底，反之亦然。
                    if client.is_circuit_open("dblp.org"):
                        warnings.append("discovery_error:dblp.org:circuit_open")
                    else:
                        try:
                            dblp_candidates = dblp_title_candidates(client, raw)
                            dblp_adapted = [adapt_dblp_info(info) for info in dblp_candidates]
                            formal_record, match = select_doi_candidate(raw, dblp_adapted)
                            if formal_record is not None:
                                source = "dblp"
                        except CircuitOpenError as exc:
                            warnings.append(f"discovery_error:{exc.host}:circuit_open")
                        except Exception as exc:
                            if client.is_circuit_open("dblp.org"):
                                warnings.append("discovery_error:dblp.org:circuit_open")
                            else:
                                message = (clean_text(exc) or "")[:160]
                                warnings.append(f"discovery_error:{type(exc).__name__}:{message}")
                    if formal_record is None:
                        if _budget_expired():
                            warnings.append("enrichment_budget_exceeded")
                        elif client.is_circuit_open("api.openalex.org"):
                            warnings.append("discovery_error:api.openalex.org:circuit_open")
                        else:
                            try:
                                candidates = openalex_title_candidates(client, raw)
                                adapted = [adapt_openalex_work(work) for work in candidates]
                                formal_record, match = select_doi_candidate(raw, adapted)
                                if formal_record is not None:
                                    source = "openalex"
                            except CircuitOpenError as exc:
                                warnings.append(f"discovery_error:{exc.host}:circuit_open")
                            except Exception as exc:
                                if client.is_circuit_open("api.openalex.org"):
                                    warnings.append("discovery_error:api.openalex.org:circuit_open")
                                else:
                                    message = (clean_text(exc) or "")[:160]
                                    warnings.append(f"discovery_error:{type(exc).__name__}:{message}")
            except CircuitOpenError as exc:
                warnings.append(f"discovery_error:{exc.host}:circuit_open")
            except Exception as exc:
                message = (clean_text(exc) or "")[:160]
                warnings.append(f"discovery_error:{type(exc).__name__}:{message}")

        if formal_doi and formal_record is None and not budget_exhausted:
            warnings.append("formal_metadata_not_found_for_doi")
        paper = normalize_record(raw, formal_record, match, warnings, lookup_attempted)
        paper["retrieval_rank"] = raw.get("retrieval_rank") or index
        papers.append(paper)
        if index == total or index % 25 == 0:
            print(f"Discovery enrichment: {index}/{total}", flush=True)

    degraded_reasons: list[str] = []
    if budget_exhausted and enrich_budget_sec is not None:
        degraded_reasons.append(f"enrichment_budget_exceeded:{enrich_budget_sec:g}s")
    for host in sorted(client.open_circuits):
        degraded_reasons.append(f"circuit_open:{host}")
    degraded_reason = "; ".join(degraded_reasons) if degraded_reasons else None

    papers.sort(key=lambda item: item.get("retrieval_rank") or 0)
    export_all(papers, output_dir, include_bibtex=include_bibtex, degraded_reason=degraded_reason)
    return papers

def bib_escape(value: Any) -> str:
    text = clean_text(value) or ""
    replacements = {
        "\\": r"\textbackslash{}",
        "{": r"\{",
        "}": r"\}",
        "&": r"\&",
        "%": r"\%",
        "#": r"\#",
        "_": r"\_",
    }
    for source, target in replacements.items():
        text = text.replace(source, target)
    return text


def bib_author(author: dict[str, Any]) -> str:
    family, given = clean_text(author.get("family")), clean_text(author.get("given"))
    if family and given:
        return f"{bib_escape(family)}, {bib_escape(given)}"
    return bib_escape(author.get("full_name"))


def citation_key(paper: dict[str, Any], used: set[str]) -> str:
    publication_authors = paper["publication"].get("authors") or []
    authors = publication_authors or paper.get("authors") or []
    family = (authors[0].get("family") if authors else None) or (
        (authors[0].get("full_name") or "").split()[-1] if authors else "paper"
    )
    ascii_family = unicodedata.normalize("NFKD", family).encode("ascii", "ignore").decode("ascii")
    ascii_family = re.sub(r"[^A-Za-z0-9]", "", ascii_family) or "paper"
    date = paper["dates"].get("publication_date") or paper["dates"].get("preprint_submitted") or "0000"
    year = date[:4]
    arxiv_suffix = re.sub(r"[^A-Za-z0-9]", "", paper["identifiers"].get("arxiv") or "")[-8:]
    base = f"{ascii_family}{year}"
    key = base
    if key in used:
        key = f"{base}_{arxiv_suffix or hashlib.sha1((paper.get('title') or '').encode()).hexdigest()[:6]}"
    counter = 2
    candidate = key
    while candidate in used:
        candidate = f"{key}_{counter}"
        counter += 1
    used.add(candidate)
    return candidate


def bibtex_text(papers: list[dict[str, Any]]) -> str:
    type_map = {
        "journal-article": "article",
        "proceedings-article": "inproceedings",
        "book-chapter": "incollection",
        "book": "book",
        "dissertation": "phdthesis",
    }
    used: set[str] = set()
    blocks = []
    for paper in papers:
        publication = paper["publication"]
        entry_type = type_map.get(publication.get("type"), "misc")
        key = citation_key(paper, used)
        publication_authors = publication.get("authors") or []
        authors = publication_authors or paper.get("authors") or []
        date = paper["dates"].get("publication_date") or paper["dates"].get("preprint_submitted")
        fields: list[tuple[str, str]] = [
            ("title", "{" + bib_escape(paper.get("title")) + "}"),
            ("author", " and ".join(bib_author(author) for author in authors)),
            ("year", date[:4] if date else ""),
        ]
        if entry_type == "article":
            fields.extend(
                [
                    ("journal", bib_escape(publication.get("container_title"))),
                    ("volume", bib_escape(publication.get("volume"))),
                    ("number", bib_escape(publication.get("issue"))),
                    ("pages", bib_escape(publication.get("pages"))),
                ]
            )
        elif entry_type in {"inproceedings", "incollection"}:
            fields.extend(
                [
                    ("booktitle", bib_escape(publication.get("container_title"))),
                    ("pages", bib_escape(publication.get("pages"))),
                    ("publisher", bib_escape(publication.get("publisher"))),
                ]
            )
        elif entry_type == "book":
            fields.append(("publisher", bib_escape(publication.get("publisher"))))
        doi = paper["identifiers"].get("doi")
        arxiv_id = paper["identifiers"].get("arxiv")
        if doi:
            fields.append(("doi", doi))
        if arxiv_id:
            fields.extend(
                [
                    ("eprint", arxiv_id),
                    ("archivePrefix", "arXiv"),
                    ("primaryClass", paper["categories"].get("primary") or ""),
                ]
            )
        fields.append(("url", paper["links"].get("abstract") or ""))
        fields.append(("abstract", bib_escape(paper.get("abstract"))))
        fields = [(name, value) for name, value in fields if value]
        body = ",\n".join(f"  {name} = {{{value}}}" for name, value in fields)
        blocks.append(f"@{entry_type}{{{key},\n{body}\n}}")
    return "\n\n".join(blocks) + ("\n" if blocks else "")


def write_csv(papers: list[dict[str, Any]], path: Path) -> None:
    fields = [
        "title",
        "authors",
        "publication_authors",
        "doi",
        "arxiv_id",
        "preprint_submitted",
        "preprint_updated",
        "publication_date",
        "publication_date_source",
        "publication_status",
        "publication_evidence",
        "publication_type",
        "container_title",
        "publisher",
        "volume",
        "issue",
        "pages",
        "article_number",
        "journal_reference",
        "primary_category",
        "categories",
        "abstract",
        "abstract_url",
        "pdf_url",
        "doi_url",
        "quality_status",
        "missing_fields",
        "warnings",
    ]
    with path.open("w", encoding="utf-8-sig", newline="") as handle:
        writer = csv.DictWriter(handle, fieldnames=fields)
        writer.writeheader()
        for paper in papers:
            publication = paper["publication"]
            writer.writerow(
                {
                    "title": paper.get("title"),
                    "authors": "; ".join(author["full_name"] for author in paper.get("authors") or []),
                    "publication_authors": "; ".join(
                        author["full_name"] for author in publication.get("authors") or []
                    ),
                    "doi": paper["identifiers"].get("doi"),
                    "arxiv_id": paper["identifiers"].get("arxiv"),
                    "preprint_submitted": paper["dates"].get("preprint_submitted"),
                    "preprint_updated": paper["dates"].get("preprint_updated"),
                    "publication_date": paper["dates"].get("publication_date"),
                    "publication_date_source": paper["dates"].get("publication_date_source"),
                    "publication_status": (paper.get("publication_status") or {}).get("status"),
                    "publication_evidence": "; ".join((paper.get("publication_status") or {}).get("evidence") or []),
                    "publication_type": publication.get("type"),
                    "container_title": publication.get("container_title"),
                    "publisher": publication.get("publisher"),
                    "volume": publication.get("volume"),
                    "issue": publication.get("issue"),
                    "pages": publication.get("pages"),
                    "article_number": publication.get("article_number"),
                    "journal_reference": publication.get("journal_reference"),
                    "primary_category": paper["categories"].get("primary"),
                    "categories": "; ".join(paper["categories"].get("all") or []),
                    "abstract": paper.get("abstract"),
                    "abstract_url": paper["links"].get("abstract"),
                    "pdf_url": paper["links"].get("pdf"),
                    "doi_url": paper["links"].get("doi"),
                    "quality_status": paper["metadata_quality"].get("status"),
                    "missing_fields": "; ".join(paper["metadata_quality"].get("missing_fields") or []),
                    "warnings": "; ".join(paper["metadata_quality"].get("warnings") or []),
                }
            )


def markdown_cell(value: Any, limit: int = 100) -> str:
    text = clean_text(value) or ""
    text = text.replace("|", "\\|")
    return text if len(text) <= limit else text[: limit - 1] + "…"


def quality_summary(papers: list[dict[str, Any]], degraded_reason: str | None = None) -> dict[str, Any]:
    total = len(papers)
    counts = {
        "total": total,
        "complete": 0,
        "review": 0,
        "invalid": 0,
        "with_doi": 0,
        "with_publication_date": 0,
        "with_full_author_list": 0,
        "journal_reference_without_doi": 0,
    }
    warning_counts: dict[str, int] = {}
    publication_status_counts: dict[str, int] = {}
    for paper in papers:
        quality = paper["metadata_quality"]
        publication_status = str((paper.get("publication_status") or {}).get("status") or "unknown")
        publication_status_counts[publication_status] = publication_status_counts.get(publication_status, 0) + 1
        counts[quality["status"]] += 1
        counts["with_doi"] += bool(paper["identifiers"].get("doi"))
        counts["with_publication_date"] += bool(paper["dates"].get("publication_date"))
        counts["with_full_author_list"] += bool(paper.get("authors"))
        counts["journal_reference_without_doi"] += (
            "journal_reference_without_doi" in quality.get("warnings", [])
        )
        for warning in quality.get("warnings") or []:
            warning_counts[warning] = warning_counts.get(warning, 0) + 1
    denominator = total or 1
    rates = {
        "doi_percent": round(100 * counts["with_doi"] / denominator, 1),
        "publication_date_percent": round(100 * counts["with_publication_date"] / denominator, 1),
        "author_percent": round(100 * counts["with_full_author_list"] / denominator, 1),
    }
    result: dict[str, Any] = {
        "generated_at": utc_now(),
        "counts": counts,
        "rates": rates,
        "warnings": warning_counts,
        "publication_status": publication_status_counts,
    }
    if degraded_reason:
        result["degraded_reason"] = degraded_reason
    return result


def quality_markdown(papers: list[dict[str, Any]], summary: dict[str, Any]) -> str:
    counts, rates = summary["counts"], summary["rates"]
    degraded_line = [f"- 降级原因：{summary['degraded_reason']}"] if summary.get("degraded_reason") else []
    lines = [
        "# 元信息质量报告",
        "",
        f"- 生成时间：{summary['generated_at']}",
        *degraded_line,
        f"- 总记录数：{counts['total']}",
        f"- 完整 / 待复核 / 无效：{counts['complete']} / {counts['review']} / {counts['invalid']}",
        f"- DOI 完整率：{rates['doi_percent']}%",
        f"- 正式发表日期完整率：{rates['publication_date_percent']}%",
        f"- 作者列表完整率：{rates['author_percent']}%",
        f"- 有期刊引用但缺 DOI：{counts['journal_reference_without_doi']}",
        "",
        "DOI 完整率不等于质量通过率：尚未正式发表的纯预印本可以没有 DOI。",
        "",
        "## 正式发表证据",
        "",
        *[
            f"- {status}: {count}"
            for status, count in sorted(summary.get("publication_status", {}).items())
        ],
        "",
        "no_publication_evidence_found 仅表示截至检查日期未找到正式发表证据，不等于未接收。",
        "",
        "## 警告统计",
        "",
        "| 警告 | 数量 |",
        "|---|---:|",
    ]
    for warning, count in sorted(summary["warnings"].items(), key=lambda item: (-item[1], item[0])):
        lines.append(f"| {markdown_cell(warning, 160)} | {count} |")
    if not summary["warnings"]:
        lines.append("| 无 | 0 |")

    lines.extend(
        [
            "",
            "## 待复核记录",
            "",
            "| arXiv ID | DOI | 标题 | 问题 |",
            "|---|---|---|---|",
        ]
    )
    problematic = [paper for paper in papers if paper["metadata_quality"]["status"] != "complete"]
    for paper in problematic:
        issues = (paper["metadata_quality"].get("missing_fields") or []) + (
            paper["metadata_quality"].get("warnings") or []
        )
        lines.append(
            f"| {markdown_cell(paper['identifiers'].get('arxiv'))} | "
            f"{markdown_cell(paper['identifiers'].get('doi'))} | "
            f"{markdown_cell(paper.get('title'))} | {markdown_cell('; '.join(issues), 180)} |"
        )
    if not problematic:
        lines.append("| - | - | 无待复核记录 | - |")
    return "\n".join(lines) + "\n"


def export_all(
    papers: list[dict[str, Any]],
    output_dir: Path,
    include_bibtex: bool = True,
    degraded_reason: str | None = None,
) -> None:
    output_dir.mkdir(parents=True, exist_ok=True)
    json_write(output_dir / "papers.json", papers)
    if include_bibtex:
        (output_dir / "papers.bib").write_text(bibtex_text(papers), encoding="utf-8")
    summary = quality_summary(papers, degraded_reason=degraded_reason)
    json_write(output_dir / "metadata_quality.json", summary)
    (output_dir / "metadata_quality.md").write_text(
        quality_markdown(papers, summary), encoding="utf-8"
    )




ARXIV_FIXTURE = b"""<?xml version="1.0" encoding="utf-8"?>
<feed xmlns="http://www.w3.org/2005/Atom" xmlns:arxiv="http://arxiv.org/schemas/atom">
  <entry>
    <id>https://arxiv.org/abs/2501.01234v2</id>
    <updated>2025-02-04T00:00:00Z</updated>
    <published>2025-01-03T00:00:00Z</published>
    <title>Reliable Metadata for Research Papers</title>
    <summary>An abstract.</summary>
    <author><name>Ada Lovelace</name><arxiv:affiliation>Analytical Engine Institute</arxiv:affiliation></author>
    <author><name>Grace Hopper</name></author>
    <arxiv:doi>10.1234/Example.1</arxiv:doi>
    <arxiv:journal_ref>Journal 12 (2025) 1-10</arxiv:journal_ref>
    <arxiv:primary_category term="cs.DL"/>
    <category term="cs.DL"/>
    <link href="https://arxiv.org/abs/2501.01234v2" rel="alternate" type="text/html"/>
    <link title="pdf" href="https://arxiv.org/pdf/2501.01234v2" rel="related" type="application/pdf"/>
  </entry>
</feed>"""


def self_test() -> None:
    assert OPENALEX_ENDPOINT == "https://api.openalex.org"
    assert DBLP_ENDPOINT == "https://dblp.org/search/publ/api"
    assert canonical_arxiv_pdf_url("https://arxiv.org/pdf/0708.1734v1.pdf") == "https://arxiv.org/pdf/0708.1734"
    assert canonical_arxiv_abs_url("https://arxiv.org/abs/0708.1734v1") == "https://arxiv.org/abs/0708.1734"
    root = parse_arxiv_root(ARXIV_FIXTURE)
    raw = parse_arxiv_entry(root.find("atom:entry", NS))
    assert raw["arxiv_id"] == "2501.01234"
    assert raw["arxiv_version"] == 2
    assert raw["links"]["pdf"] == "https://arxiv.org/pdf/2501.01234"
    assert raw["doi"] == "10.1234/example.1"
    assert len(raw["authors"]) == 2
    crossref = {
        "DOI": "10.1234/example.1",
        "title": ["Reliable Metadata for Research Papers"],
        "type": "journal-article",
        "container-title": ["Journal of Metadata"],
        "publisher": "Example Press",
        "published": {"date-parts": [[2025, 3, 1]]},
        "published-online": {"date-parts": [[2025, 2]]},
        "volume": "12",
        "issue": "1",
        "page": "1-10",
        "author": [
            {"given": "Ada", "family": "Lovelace", "ORCID": "https://orcid.org/0000-0000-0000-0001"},
            {"given": "Grace", "family": "Hopper"},
        ],
    }
    paper = normalize_record(raw, crossref, {"method": "exact-arxiv-doi", "doi": raw["doi"]})
    assert paper["dates"]["preprint_submitted"] == "2025-01-03"
    assert paper["dates"]["publication_date"] == "2025-03-01"
    assert paper["authors"][0]["orcid"] == "0000-0000-0000-0001"
    assert paper["metadata_quality"]["status"] == "complete"
    assert paper["publication_status"]["status"] == "confirmed_published"
    unknown = normalize_record({**raw, "doi": None, "journal_reference": None}, None, None, (), True)
    assert unknown["publication_status"]["status"] == "no_publication_evidence_found"
    accepted, match = select_doi_candidate(raw, [crossref])
    assert accepted is crossref and match["method"] == "title-exact"

    # arXiv 注册 DOI（10.48550/arxiv.*）不是正式发表证据：
    # title 发现的正式 DOI 优先，arXiv 注册 DOI 仅作为兜底标识符。
    arxiv_registered_raw = {**raw, "doi": "10.48550/arxiv.2501.01234"}
    conference_record = {
        **crossref,
        "DOI": "10.1109/cvpr.2025.00042",
        "type": "proceedings-article",
        "container-title": ["Proceedings of CVPR"],
    }
    upgraded = normalize_record(arxiv_registered_raw, conference_record, {"method": "title-exact", "source": "openalex"}, (), True)
    assert upgraded["identifiers"]["doi"] == "10.1109/cvpr.2025.00042"
    assert upgraded["publication"]["type"] == "proceedings-article"
    assert upgraded["publication_status"]["status"] == "confirmed_published"
    assert upgraded["provenance"]["openalex"]["doi"] == "10.1109/cvpr.2025.00042"
    fallback = normalize_record(arxiv_registered_raw, None, None, ("arxiv_registered_doi_not_formal",), True)

    # OpenAlex work -> 类 Crossref 结构适配
    openalex_work = {
        "doi": "https://doi.org/10.1109/cvpr52733.2024.01839",
        "title": "Mip-Splatting: Alias-Free 3D Gaussian Splatting",
        "type": "conference-paper",
        "publication_date": "2024-06-16",
        "publication_year": 2024,
        "primary_location": {
            "source": {"display_name": "Proceedings of the IEEE/CVF Conference on Computer Vision and Pattern Recognition (CVPR)"}
        },
        "biblio": {"volume": None, "issue": None, "first_page": "19447", "last_page": "19456"},
        "authorships": [
            {"author": {"display_name": "Zehao Yu", "orcid": "https://orcid.org/0000-0002-6559-9830"},
             "raw_author_name": "Zehao Yu", "institutions": []},
        ],
    }
    adapted_oa = adapt_openalex_work(openalex_work)
    assert adapted_oa["DOI"] == "10.1109/cvpr52733.2024.01839"
    assert adapted_oa["type"] == "proceedings-article"
    assert adapted_oa["page"] == "19447-19456"
    assert adapted_oa["issued"] == {"date-parts": [[2024, 6, 16]]}
    assert adapted_oa["author"][0]["family"] == "Yu"
    assert adapted_oa["author"][0]["orcid"] == "0000-0002-6559-9830"

    # DBLP info -> 类 Crossref 结构适配
    dblp_info = {
        "title": "Sort-free Gaussian Splatting via Weighted Sum Rendering.",
        "venue": "ICLR 2025",
        "year": "2025",
        "type": "Conference and Workshop Papers",
        "authors": {"author": [{"text": "Jiaxin Zhuang"}]},
        "doi": None,
    }
    adapted_dblp = adapt_dblp_info(dblp_info)
    assert adapted_dblp["type"] == "proceedings-article"
    assert adapted_dblp["container-title"] == ["ICLR 2025"]
    assert adapted_dblp["issued"] == {"date-parts": [[2025]]}
    assert adapted_dblp["author"][0]["family"] == "Zhuang"

    # OpenAlex 预印本不进候选池（只保留正式版）
    assert "preprint" not in OPENALEX_TYPE_MAP
    # DBLP CoRR 不进候选池（只保留正式版）
    assert "Informal and Other Publications" not in DBLP_TYPE_MAP
    assert fallback["identifiers"]["doi"] == "10.48550/arxiv.2501.01234"
    assert "arxiv_registered_doi_not_formal" in fallback["metadata_quality"]["warnings"]
    assert ARXIV_REGISTERED_DOI_PREFIX == "10.48550/arxiv"

    with tempfile.TemporaryDirectory() as directory:
        output = Path(directory)
        export_all([paper], output)
        for name in ("papers.bib", "metadata_quality.md"):
            assert (output / name).exists()
        bib = (output / "papers.bib").read_text(encoding="utf-8")
        assert "url = {https://arxiv.org/abs/2501.01234}" in bib
        assert "url = {https://doi.org/" not in bib

        # Circuit breaker & budget fallback checks (offline).
        cb_client = HttpClient(output / "_cb_cache")
        for _ in range(CIRCUIT_BREAKER_THRESHOLD):
            cb_client._record_failure("dblp.org")
        assert cb_client.is_circuit_open("dblp.org")
        assert not cb_client.is_circuit_open("api.openalex.org")
        budget_out = output / "budget_fallback"
        budget_papers = enrich_records([raw], budget_out, HttpClient(budget_out / "_cache"), discover_doi=True, enrich_budget_sec=0.0)
        assert len(budget_papers) == 1
        assert (budget_out / "papers.json").exists() and (budget_out / "papers.bib").exists()
        q = json_read(budget_out / "metadata_quality.json")
        assert "enrichment_budget_exceeded" in (q.get("degraded_reason") or "")

    print("paper_whale.py self-test passed")


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(description="Auditable arXiv retrieval and metadata enrichment")
    subparsers = parser.add_subparsers(dest="command", required=True)

    def add_network_flags(command: argparse.ArgumentParser) -> None:
        command.add_argument("--mailto", help="Contact email for OpenAlex polite pool / DBLP")
        command.add_argument("--refresh", action="store_true", help="Ignore cached API responses")

    search = subparsers.add_parser("search", help="Search arXiv and save raw metadata")
    search.add_argument("--config", type=Path, required=True)
    search.add_argument("--output-dir", type=Path, required=True)
    add_network_flags(search)

    enrich = subparsers.add_parser("enrich", help="Normalize raw arXiv metadata using OpenAlex and DBLP")
    enrich.add_argument("--input", type=Path, required=True)
    enrich.add_argument("--output-dir", type=Path, required=True)
    enrich.add_argument("--skip-doi-discovery", action="store_true")
    enrich.add_argument("--enrich-budget-sec", type=float, default=120.0, help="Wall-clock seconds budget for enrichment before arXiv fallback")
    add_network_flags(enrich)

    run = subparsers.add_parser("run", help="Run search and enrichment")
    run.add_argument("--config", type=Path, required=True)
    run.add_argument("--output-dir", type=Path, required=True)
    run.add_argument("--skip-doi-discovery", action="store_true")
    run.add_argument("--enrich-budget-sec", type=float, default=120.0, help="Wall-clock seconds budget for enrichment before arXiv fallback")
    add_network_flags(run)

    subparsers.add_parser("self-test", help="Run offline parser and exporter tests")
    return parser


def main(argv: list[str] | None = None) -> int:
    args = build_parser().parse_args(argv)
    if args.command == "self-test":
        self_test()
        return 0

    output_dir: Path = args.output_dir
    client = HttpClient(output_dir / "_cache", getattr(args, "mailto", None), getattr(args, "refresh", False))
    if args.command == "search":
        search_to_files(load_config(args.config), output_dir, client)
    elif args.command == "enrich":
        raw = json_read(args.input)
        if not isinstance(raw, list):
            raise ValueError("The enrich input must be a JSON array from arxiv_raw.json")
        enrich_records(raw, output_dir, client, not args.skip_doi_discovery, enrich_budget_sec=args.enrich_budget_sec)
    elif args.command == "run":
        config = load_config(args.config)
        raw = search_to_files(config, output_dir, client)
        enrich_records(raw, output_dir, client, not args.skip_doi_discovery, enrich_budget_sec=args.enrich_budget_sec)

    return 0


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except (ValueError, RuntimeError, ET.ParseError, json.JSONDecodeError) as exc:
        print(f"error: {exc}", file=sys.stderr)
        raise SystemExit(2)
