"""Selected pure functions from scansci-pdf, MIT; see PROVENANCE.md."""
import urllib.parse
from typing import Any


def is_plausible_pdf_url(url: str) -> bool:
    if not url or not url.startswith(("http://", "https://")):
        return False
    parsed = urllib.parse.urlparse(url)
    path = parsed.path.lower()
    query = parsed.query.lower()
    host = (parsed.hostname or "").lower()
    combined = (path + "?" + query).lower()

    reject_markers = ["/data-providers/", "/data-provider/", "/providers/", "/journals/", "/subjects/"]
    if any(marker in combined for marker in reject_markers):
        return False

    if path.endswith(".pdf"):
        return True
    if "/pdf" in path or "download/pdf" in path:
        return True
    if "format=pdf" in query or "type=pdf" in query:
        return True
    if ("hal.science" in host or "archives-ouvertes" in host) and path.endswith("/document"):
        return True
    return False


def dedupe(items: Any) -> list[str]:
    seen: set[str] = set()
    out: list[str] = []
    for item in items:
        if not item:
            continue
        item = item.strip() if isinstance(item, str) else str(item)
        if item and item not in seen:
            seen.add(item)
            out.append(item)
    return out


def _is_placeholder_email(email: str) -> bool:
    """Unpaywall 422s placeholder/anonymous addresses; they are never usable."""
    return (
        not email
        or "@example.invalid" in email
        or "@example.com" in email
        or email.startswith("mailto:")
    )


def extract_unpaywall_pdf_candidates(payload: dict[str, Any]) -> list[str]:
    """Extract PDF URLs prioritized: best_oa > repository > publisher.

    Repository URLs (EuropePMC, arXiv, PMC) are more likely to be freely
    accessible than publisher URLs which often require subscription.
    """
    repo_urls: list[str] = []
    publisher_urls: list[str] = []

    # best_oa_location first
    best = payload.get("best_oa_location")
    if isinstance(best, dict):
        url = best.get("url_for_pdf") or ""
        if is_plausible_pdf_url(url):
            if best.get("host_type") == "publisher":
                publisher_urls.append(url)
            else:
                repo_urls.append(url)

    # Separate by host_type
    all_locations = payload.get("oa_locations", [])
    if isinstance(all_locations, list):
        for loc in all_locations:
            if not isinstance(loc, dict):
                continue
            url = loc.get("url_for_pdf") or ""
            if not is_plausible_pdf_url(url):
                continue
            is_publisher = loc.get("host_type") == "publisher"
            if is_publisher:
                if url not in publisher_urls:
                    publisher_urls.append(url)
            else:
                if url not in repo_urls:
                    repo_urls.append(url)

    # Repository URLs first (more likely free), then publisher URLs
    return dedupe(repo_urls + publisher_urls)
