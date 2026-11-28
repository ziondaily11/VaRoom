from __future__ import annotations

import re
from datetime import datetime, timedelta, timezone
from email.utils import parsedate_to_datetime
from urllib.parse import urlparse

# Kenya has no daylight saving, so East Africa Time is always UTC+3.
EAST_AFRICA_TIME = timezone(timedelta(hours=3), "EAT")


def start_of_current_month(now: datetime | None = None) -> datetime:
    """Midnight on the 1st of this month in Kenya: only news from this month qualifies."""
    local = (now or datetime.now(timezone.utc)).astimezone(EAST_AFRICA_TIME)
    return local.replace(day=1, hour=0, minute=0, second=0, microsecond=0)

# Phrases, matched as whole words. Single words such as "values" or "mission"
# also occur in real news ("property values", "National Land Commission").
INSTITUTIONAL_PHRASES = (
    "about us", "our vision", "our mission", "our values", "core values", "our history",
    "who we are", "contact us", "our leadership", "our departments", "our services",
    "vision and mission", "mission and vision", "vision, mission", "mission, vision",
)
INSTITUTIONAL_PATTERN = re.compile(
    r"\b(?:" + "|".join(re.escape(phrase) for phrase in INSTITUTIONAL_PHRASES) + r")\b",
    re.IGNORECASE,
)
# Article text alone marks a page as institutional only when several distinct
# phrases appear together, as on a real "about" page.
MIN_INSTITUTIONAL_PHRASES_IN_TEXT = 3
INSTITUTIONAL_PATHS = ("/about", "/contact", "/leadership", "/departments", "/services", "/history")
# Evergreen marketing content (guides, how-tos, listicles) from developer and
# agency blogs. Sources that publish evergreen material on purpose can set
# parser_config.allow_evergreen.
EVERGREEN_TITLE_PATTERN = re.compile(
    r"\b(?:(?:ultimate|complete|beginner'?s?|buyer'?s?|investor'?s?|step-by-step)\s+guide|guide\s+(?:to|for)|"
    r"a\s+guide\b|:\s*a\s+guide|how\s+to\s+(?:buy|choose|invest|find|get|own|avoid|start|build|rent|sell)|"
    r"tips\s+(?:for|to|on)|\d+\s+(?:things|tips|reasons|ways|mistakes|steps)\b|"
    r"everything\s+you\s+need\s+to\s+know|what\s+you\s+need\s+to\s+know\s+before)",
    re.IGNORECASE,
)
# A title ending in "Guide" (e.g. "Off-Plan Buyer's Guide", "Living Guide").
EVERGREEN_TITLE_SUFFIX = re.compile(r"\bguide\s*(?:\(\d{4}\))?\s*$", re.IGNORECASE)
EVENT_TERMS = (
    "announce", "announced", "approve", "approved", "launch", "launched", "open", "opened",
    "sign", "signed", "award", "awarded", "issue", "issued", "plans to", "will build",
    "construction", "acquire", "acquired", "appoint", "appointed", "increase", "increased",
    "reduce", "reduced", "report", "reported", "propose", "proposed", "gazetted", "deadline",
    "application",
)
# Word stems for an identifiable event, matched from a word start, so
# "collapse" also matches "collapsed" and "evict" matches "eviction".
EVENT_PATTERN = re.compile(
    r"\b(?:" + "|".join((
        "announc", "approv", "launch", "open", "sign", "award", "issu", r"plans?\s+to", r"will\s+build",
        "construct", "acquir", "appoint", "increas", "reduc", "report", "propos", "gazett", "deadline",
        "applica", "collaps", "demoli", "evict", "displac", "evacuat", "fled", "flee", "order",
        "court", "ruled", "ruling", "rose", "rise", "rising", "fell", "fall", "drop", "surg", "warn",
        "said", "says", "told", r"according\s+to", "unveil", "complet", r"hand(?:ed|s)?\s+over",
        "allocat", "revok", "cancel", "suspend", "halt", r"bann?ed\b", r"fined\b", "arrest", "charg",
    )) + r")",
    re.IGNORECASE,
)


def parse_source_date(value: str | None) -> datetime | None:
    if not value:
        return None
    text = value.strip()
    if not text:
        return None

    candidates = [text]
    embedded = re.search(
        r"\b(?:\d{4}-\d{1,2}-\d{1,2}(?:[T ][0-9:.+-]+Z?)?"
        r"|\d{1,2}/\d{1,2}/\d{4}"
        r"|\d{1,2}\s+[A-Za-z]{3,9}\s+\d{4}"
        r"|[A-Za-z]{3,9}\s+\d{1,2},?\s+\d{4})\b",
        text,
    )
    if embedded and embedded.group(0) != text:
        candidates.append(embedded.group(0))

    formats = (
        "%d/%m/%Y", "%Y-%m-%d", "%B %d, %Y", "%b %d, %Y",
        "%d %B %Y", "%d %b %Y", "%A, %d %B %Y", "%a, %d %b %Y",
        "%B %d %Y", "%b %d %Y",
    )
    for candidate in candidates:
        normalised = candidate.strip().replace("Z", "+00:00")
        try:
            parsed = datetime.fromisoformat(normalised)
        except ValueError:
            try:
                parsed = parsedate_to_datetime(candidate)
            except (TypeError, ValueError, OverflowError):
                parsed = None
        if parsed is None:
            for date_format in formats:
                try:
                    parsed = datetime.strptime(candidate, date_format)
                    break
                except ValueError:
                    continue
        if parsed is not None:
            if parsed.tzinfo is None:
                parsed = parsed.replace(tzinfo=timezone.utc)
            return parsed.astimezone(timezone.utc)
    return None


def classify_quality(title: str, text: str, url: str, published_at: datetime | None,
                     *, now: datetime | None = None,
                     allow_evergreen: bool = False) -> tuple[str, str] | None:
    title_text = " ".join(title.split()).strip()
    sample = f"{title_text}\n{text[:1600]}"
    path = urlparse(url).path.lower().rstrip("/")
    text_phrases = {match.lower() for match in INSTITUTIONAL_PATTERN.findall(text[:1600])}
    if INSTITUTIONAL_PATTERN.search(title_text) or len(text_phrases) >= MIN_INSTITUTIONAL_PHRASES_IN_TEXT or any(
        path == prefix or path.startswith(prefix + "/") for prefix in INSTITUTIONAL_PATHS
    ):
        return "NON_NEWS_INSTITUTIONAL_PAGE", "institutional/about/contact content"
    if not published_at:
        return "MISSING_PUBLICATION_DATE", "no reliable source publication date"
    current = now or datetime.now(timezone.utc)
    date_value = published_at if published_at.tzinfo else published_at.replace(tzinfo=timezone.utc)
    if date_value > current + timedelta(days=1):
        return "INVALID_PUBLICATION_DATE", "source publication date is in the future"
    month_start = start_of_current_month(current)
    if not allow_evergreen and date_value < month_start:
        return "TOO_OLD", f"source_published_at={date_value.date()} before {month_start:%Y-%m-01} (not this month)"
    words = re.findall(r"\b[\w'-]+\b", text)
    if len(words) < 40 or len(text.strip()) < 240:
        return "LOW_INFORMATION_DENSITY", f"word_count={len(words)} character_count={len(text.strip())}"
    if len(set(word.lower() for word in words)) < 12:
        return "BOILERPLATE_CONTENT", "insufficiently varied article content"
    if not allow_evergreen and (EVERGREEN_TITLE_PATTERN.search(title_text) or EVERGREEN_TITLE_SUFFIX.search(title_text)):
        return "EVERGREEN_GUIDE", "guide, how-to or listicle rather than news"
    if not EVENT_PATTERN.search(sample):
        return "NOT_NEWSWORTHY", "no identifiable event or development"
    return None
