from __future__ import annotations

import asyncio
import json
import logging
import re
from typing import Protocol

import httpx

from .config import Settings
from .constants import MAX_PROCESSING_ATTEMPTS, PROPERTY_CATEGORIES, RegulatoryStatus
from .models import NewsAnalysis, NewsItem, Source
from .relevance import classify_property_relevance
from .risk import assess_risk
from .quality import EVENT_TERMS

logger = logging.getLogger(__name__)

KEYWORDS: dict[str, tuple[str, ...]] = {
    "land": ("title deed", "valuation roll", "leasehold", "freehold", "parcel of land", "land rates", "land registry", "land dispute", "ardhisasa"),
    "property": ("real estate", "property market", "property price", "property valuation", "rental property", "landlord"),
    "housing": ("affordable housing", "housing levy", "housing project", "housing policy", "residential development", "apartments", "tenant"),
    "construction": ("construction sector", "building code", "building permit", "construction permit", "building collapse", "national construction authority"),
    "development": ("real estate development", "property development", "housing development", "infrastructure",
                    "expressway", "highway", "railway", "road construction", "road upgrade"),
    "finance": ("mortgage", "housing finance", "kmrc", "property finance", "reit"),
    "taxation": ("land rate", "land rates", "property tax", "stamp duty", "ratepayer"),
    "law": ("sectional properties act", "land act", "physical planning act", "rent restriction tribunal"),
    "zoning": ("zoning", "change of user", "physical planning"),
    "planning": ("physical planning", "urban planning", "zoning regulations"),
    "administration": ("land registry", "land registration", "ministry of lands", "national land commission"),
    "market": ("hass property index", "house prices", "property prices", "rental yields", "property market"),
}

KENYAN_COUNTIES = {
    "Nairobi", "Kiambu", "Mombasa", "Nakuru", "Kisumu", "Machakos", "Kajiado", "Uasin Gishu",
    "Nyeri", "Murang'a", "Meru", "Kilifi", "Kakamega", "Kisii", "Kericho", "Laikipia", "Narok",
    "Nyandarua", "Embu", "Bungoma", "Trans Nzoia", "Kwale", "Taita Taveta", "Garissa", "Isiolo",
}
KENYAN_TOWNS = {"Nairobi", "Mombasa", "Nakuru", "Kisumu", "Thika", "Ruiru", "Kiambu", "Eldoret", "Naivasha", "Malindi"}


def _status_from_text(text: str) -> RegulatoryStatus:
    lowered = text.lower()
    rules = (
        (RegulatoryStatus.SUSPENDED, ("suspended", "suspension", "halted")),
        (RegulatoryStatus.REJECTED, ("rejected", "withdrawn", "defeated")),
        # A proposal may mention a prospective effective date. Proposal language
        # takes precedence so VaRoom cannot present it as a current rule.
        (RegulatoryStatus.PROPOSED, ("proposed", "proposes", "proposing", "proposal", "draft bill", "intends to")),
        (RegulatoryStatus.PUBLIC_PARTICIPATION, ("public participation", "public comment", "public hearing")),
        (RegulatoryStatus.UNDER_CONSIDERATION, ("under consideration", "being considered", "committee consideration")),
        (RegulatoryStatus.EFFECTIVE, ("now in effect", "effective from", "comes into force", "commenced")),
        (RegulatoryStatus.ENACTED, ("enacted", "assented", "gazetted as an act")),
        (RegulatoryStatus.AMENDED, ("amended", "amendment")),
        (RegulatoryStatus.APPROVED, ("approved", "adopted", "passed")),
        (RegulatoryStatus.REPORTED, ("reported", "announced", "said")),
    )
    for status, phrases in rules:
        if any(phrase in lowered for phrase in phrases):
            return status
    return RegulatoryStatus.UNKNOWN


def _sentences(text: str) -> list[str]:
    return [sentence.strip() for sentence in re.split(r"(?<=[.!?])\s+", text) if sentence.strip()]


SUMMARY_MAX_LENGTH = 280
# How much of the scraped page the analyser reads.
SOURCE_TEXT_LIMIT = 12000


def _excerpt(text: str, max_length: int = SUMMARY_MAX_LENGTH) -> str:
    """Shorten text without breaking a word: last whole sentence, else last word + ellipsis."""
    clean = " ".join(text.split())
    if len(clean) <= max_length:
        return clean
    sentence_end = max((match.end() for match in re.finditer(r"[.!?](?=\s|$)", clean[:max_length + 1])), default=0)
    if sentence_end >= max_length * 0.4:
        return clean[:sentence_end]
    cut = clean[:max_length - 1]
    if clean[max_length - 1] != " " and " " in cut:
        cut = cut[:cut.rindex(" ")]
    return cut.rstrip(" ,;:—–-") + "…"


class NewsAnalyzer(Protocol):
    async def analyse(self, item: NewsItem, source: Source) -> NewsAnalysis: ...


def format_location_display(counties: list[str] | None, towns: list[str] | None, max_count: int = 5) -> str:
    """Format location string. If more than max_count locations, summarize to a general term."""
    raw = [value.strip() for value in (counties or []) + (towns or []) if value and value.strip()]
    unique_locations: list[str] = []
    seen = set()
    for loc in raw:
        low = loc.lower()
        if low not in seen:
            seen.add(low)
            unique_locations.append(loc)
    if len(unique_locations) > max_count:
        return "National · Kenya"
    return " · ".join(unique_locations) if unique_locations else "Kenya"


def _editor_prompt(item: NewsItem, source: Source) -> str:
    schema = NewsAnalysis.model_json_schema()
    return (
        "You are VaRoom's property-news editor for Kenya.\n"
        "EDITORIAL SCOPE: Property News covers anything in Kenya that is related, in one way or another, to property or the real-estate business: "
        "land, housing, real estate, rentals and tenancy, construction and building materials, developments, mortgages and property finance, "
        "property law, court rulings and disputes over land or homes, planning, zoning, valuations, property taxation, evictions and resettlement, "
        "and infrastructure that shapes where people build, buy or rent (roads, highways, expressways, railways, bridges, dams, water and sewer "
        "projects, urban development and special economic zones).\n\n"
        "CRITICAL FILTER (relevant = true OR false):\n"
        "- Set relevant=true when the story materially concerns any of the topics above, even if it is not the only subject "
        "(e.g. a road upgrade, a building collapse, a land fraud case, a cement plant, a mall sale, a court ruling on family land).\n"
        "- Set relevant=false when property is only a passing word or a metaphor (e.g. a celebrity seen at a mall, someone's rent paid as charity, "
        "a politician who 'lands' a job, the estate of a foreign celebrity).\n"
        "- EXCLUDE (set relevant=false) unless the story is about one of the topics above:\n"
        "  * Politics, elections, politicians and parliamentary debates.\n"
        "  * Crime, murders, shootings, banditry, terrorism.\n"
        "  * Immigration, visas, passports, foreign nationals.\n"
        "  * Diplomacy and international relations.\n"
        "  * Sports, entertainment, celebrities, lifestyle.\n"
        "  * General macroeconomic or business news (fuel prices, inflation, currency, bank results, strikes).\n"
        "- Ask: would a property owner, buyer, tenant, landlord, developer, agent or real-estate investor in Kenya find this useful? If yes, relevant=true.\n\n"
        "STRIP EVERYTHING THAT IS NOT THE STORY: the Article Content is scraped from a web page and often carries other material "
        "around the news. Your work includes removing from varoom_title, varoom_summary and varoom_body all information that is not "
        "part of this news story: marketing and advertising, promotions, sponsored content, the publisher's shows, podcasts, programme "
        "listings and schedules, newsletters, subscription or paywall prompts, calls to share, follow, watch or download, navigation, "
        "menus, 'related', 'trending' or 'read more' links, other stories' headlines, captions of unrelated media, author bios, "
        "comments, cookie and legal notices. Keep only the facts of this news story; never pad the body with that material.\n\n"
        "Editorial Rules when relevant=true:\n"
        "- varoom_summary: a crisp, objective, 1-2 sentence summary (under 280 characters) for the news card, explaining the direct impact on Kenyan property owners, buyers, tenants, or developers.\n"
        "- varoom_body: the COMPLETE story for the article page. It is NOT a summary and must not be shortened. "
        "Retell the whole article in clear, neutral newspaper prose, following the source's order, and keep every fact: "
        "names and roles, figures, amounts, dates, places, background, reactions and next steps. Keep quotations word for word with their speaker. "
        "Its length should be close to the length of the news story itself. Separate paragraphs with a blank line; 2-4 sentences each. "
        "Do not open with the summary. No headings, markdown or bullet lists.\n"
        "- Use only source-supported facts. Never invent dates, locations, or regulations.\n"
        "- Accurately detect regulatory status (e.g. proposed, public_participation, approved, enacted, effective). Never state a proposal or draft bill as approved, enacted, or in effect.\n"
        "- Extract specific Kenyan counties and towns mentioned. If the update applies nationally across all of Kenya or has more than 5 locations, identify it as national.\n"
        f"- category must be exactly one of: {', '.join(sorted(PROPERTY_CATEGORIES))}. "
        "Use development for roads, railways and other infrastructure projects, and planning for urban plans.\n\n"
        f"Source Tier: {source.trust_tier} | Source Name: {source.name}\n"
        f"Source Title: {item.source_title}\n"
        f"Article Content:\n{item.clean_text[:SOURCE_TEXT_LIMIT]}\n\n"
        f"JSON Schema:\n{json.dumps(schema)}"
    )


class RulesBasedNewsAnalyzer:
    """Conservative fallback used when an approved AI provider is not configured."""

    async def analyse(self, item: NewsItem, source: Source) -> NewsAnalysis:
        text = f"{item.source_title}\n{item.clean_text}"
        lowered = text.lower()
        is_relevant, _ = classify_property_relevance(
            item.source_title, item.source_url, item.clean_text, is_pre_fetch=False
        )
        matches = [category for category, terms in KEYWORDS.items() if any(term in lowered for term in terms)]
        relevant = is_relevant
        category = matches[0] if matches else ("property" if is_relevant else None)
        if not relevant:
            matches = []
            category = None
        counties = [county for county in KENYAN_COUNTIES if county.lower() in lowered]
        towns = [town for town in KENYAN_TOWNS if town.lower() in lowered]
        status = _status_from_text(text)
        facts = [{"statement": sentence} for sentence in _sentences(item.clean_text)
                 if re.search(r"\d|proposed|approved|effective|gazette|rate|tax", sentence, flags=re.I)][:6]
        summary_sentences = [
            sentence for sentence in _sentences(item.clean_text)
            if any(term in sentence.lower() for term in EVENT_TERMS)
        ][:2]
        summary = _excerpt(" ".join(summary_sentences)) if summary_sentences else None
        risk, reasons = assess_risk(text, status, source.trust_tier)
        confidence = 0.82 if relevant and source.trust_tier <= 2 else (0.62 if relevant else 0.95)
        return NewsAnalysis(
            relevant=relevant, category=category, topics=matches, counties=counties, towns=towns,
            regulatory_status=status, affected_groups=_affected_groups(lowered), key_facts=facts,
            varoom_title=item.source_title if relevant else None, varoom_summary=summary if relevant else None,
            # Never the scraped page: it carries menus, adverts and other stories.
            # The article page then shows the summary and links to the source.
            varoom_body=None, confidence_score=confidence, source_tier=source.trust_tier,
            risk_level=risk, risk_reasons=reasons, image_url=item.image_url,
            model_provider="rules", model_version="rules-v1",
        )


def _affected_groups(text: str) -> list[str]:
    candidates = {
        "property owners": ("owner", "ratepayer"), "landlords": ("landlord",), "tenants": ("tenant",),
        "developers": ("developer",), "home buyers": ("buyer", "purchaser"),
    }
    return [label for label, keywords in candidates.items() if any(keyword in text for keyword in keywords)]


class OpenAICompatibleNewsAnalyzer:
    """Chat-completions adapter for OpenRouter or another approved OpenAI-style endpoint.

    Like the Gemini adapter, it tries the configured model, then each fallback
    model when one is overloaded, rate-limited, unavailable or times out.
    """

    def __init__(self, base_url: str, api_key: str, model: str, fallback_models: tuple[str, ...] = (),
                 provider: str = "openai-compatible") -> None:
        self.base_url, self.api_key, self.provider = base_url.rstrip("/"), api_key, provider
        self.models = tuple(dict.fromkeys((model, *fallback_models)))
        self._client = httpx.AsyncClient(timeout=90.0, limits=httpx.Limits(max_keepalive_connections=10, max_connections=20))

    async def close(self) -> None:
        await self._client.aclose()

    async def analyse(self, item: NewsItem, source: Source) -> NewsAnalysis:
        messages = [{"role": "user", "content": _editor_prompt(item, source)}]
        headers = {"Authorization": f"Bearer {self.api_key}", "X-Title": "VaRoom Property News"}
        for index, model in enumerate(self.models):
            last = index + 1 == len(self.models)
            try:
                response = await self._client.post(f"{self.base_url}/chat/completions", headers=headers, json={
                    "model": model, "messages": messages, "response_format": {"type": "json_object"},
                    # Room for the full-length story body; a cut-off answer is invalid JSON.
                    "max_tokens": 8000})
            except httpx.TransportError as error:
                if last:
                    raise
                logger.warning("AI model %s failed (%s); trying %s", model, type(error).__name__, self.models[index + 1])
                continue
            response = _with_embedded_error_status(response)
            if response.status_code in MODEL_FALLBACK_STATUS and not last:
                logger.warning("AI model %s returned %d; trying %s", model, response.status_code, self.models[index + 1])
                continue
            response.raise_for_status()
            content = response.json()["choices"][0]["message"]["content"] or ""
            # Some models wrap the JSON in a code fence despite JSON mode.
            content = content[content.find("{"):content.rfind("}") + 1]
            if not content:
                raise ValueError("AI model returned no JSON analysis")
            return _finalise(NewsAnalysis.model_validate_json(content), item, source, self.provider, model)
        raise RuntimeError("No AI model configured")


def _with_embedded_error_status(response: httpx.Response) -> httpx.Response:
    """OpenRouter can report an upstream failure inside a 200; give it its real status."""
    if response.status_code != 200:
        return response
    try:
        error = response.json().get("error")
    except (ValueError, AttributeError):
        return response
    if not error:
        return response
    code = error.get("code") if isinstance(error, dict) else None
    status = code if isinstance(code, int) and code >= 400 else 502
    return httpx.Response(status, content=response.content, headers=response.headers, request=response.request)


class GeminiNewsAnalyzer:
    """Gemini JSON-mode adapter using VaRoom's existing server-side Gemini credential.

    Tries the configured model, then each fallback model when one is
    overloaded, rate-limited or unavailable (as Elie's chatbot does).
    """

    def __init__(self, api_key: str, model: str, fallback_models: tuple[str, ...] = ()) -> None:
        self.api_key, self.model = api_key, model
        self.models = tuple(dict.fromkeys((model, *fallback_models)))
        self._client = httpx.AsyncClient(timeout=90.0, limits=httpx.Limits(max_keepalive_connections=10, max_connections=20))

    async def close(self) -> None:
        await self._client.aclose()

    async def analyse(self, item: NewsItem, source: Source) -> NewsAnalysis:
        payload = {
            "contents": [{"role": "user", "parts": [{"text": _editor_prompt(item, source)}]}],
            "generationConfig": {"temperature": 0.1, "responseMimeType": "application/json"},
        }
        for index, model in enumerate(self.models):
            url = f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent"
            # Header rather than ?key= so the credential never appears in a URL.
            response = await self._client.post(url, headers={"x-goog-api-key": self.api_key}, json=payload)
            if response.status_code in MODEL_FALLBACK_STATUS and index + 1 < len(self.models):
                logger.warning("Gemini model %s returned %d; trying %s", model, response.status_code, self.models[index + 1])
                continue
            response.raise_for_status()
            return self._parse(item, source, response, model)
        raise RuntimeError("No Gemini model configured")

    @staticmethod
    def _parse(item: NewsItem, source: Source, response: httpx.Response, model: str) -> NewsAnalysis:
        candidates = response.json().get("candidates") or []
        parts = candidates[0].get("content", {}).get("parts", []) if candidates else []
        content = "".join(str(part.get("text", "")) for part in parts)
        if not content:
            raise ValueError("Gemini returned no JSON analysis")
        return _finalise(NewsAnalysis.model_validate_json(content), item, source, "gemini", model)


def _finalise(analysis: NewsAnalysis, item: NewsItem, source: Source, provider: str, model: str) -> NewsAnalysis:
    # Deterministic policy is authoritative over model self-assessment.
    risk, reasons = assess_risk(f"{item.source_title}\n{item.clean_text}", analysis.regulatory_status, source.trust_tier)
    return analysis.model_copy(update={"source_tier": source.trust_tier, "risk_level": risk, "risk_reasons": reasons,
                                       "category": _allowed_category(analysis),
                                       # The model's own body: it has removed what is not the story.
                                       "varoom_body": (analysis.varoom_body or "").strip() or None,
                                       "image_url": item.image_url or analysis.image_url,
                                       "model_provider": provider, "model_version": model})


def _allowed_category(analysis: NewsAnalysis) -> str | None:
    """news_items only accepts PROPERTY_CATEGORIES; a model's own label
    (e.g. "real estate") would make saving the story fail."""
    if analysis.category in PROPERTY_CATEGORIES:
        return analysis.category
    if analysis.category:
        logger.warning("AI model returned unsupported category %r; using 'property'", analysis.category)
    return "property" if analysis.relevant else None


RETRYABLE_PROVIDER_STATUS = {429, 500, 502, 503, 504}
# Statuses for which another model is tried (404: model retired or unknown).
MODEL_FALLBACK_STATUS = RETRYABLE_PROVIDER_STATUS | {404}


class ProviderTemporarilyUnavailable(RuntimeError):
    """The AI provider is overloaded or unreachable; retry the item later."""


_GOOGLE_API_KEY_PATTERN = re.compile(r"AIza[0-9A-Za-z_\-]{20,}")


def _provider_error_reason(response: httpx.Response) -> str:
    """The provider's own explanation (e.g. Gemini's error.status and message),
    so a 403 says whether the API is disabled, the key restricted or revoked."""
    try:
        error = response.json().get("error") or {}
        reason = f"{error.get('status', '')}: {error.get('message', '')}".strip(": ")
    except (ValueError, AttributeError):
        reason = response.text
    return _GOOGLE_API_KEY_PATTERN.sub("[redacted]", " ".join(str(reason).split()))[:300] or "unknown"


PROVIDER_RETRY_DELAY_SECONDS = 2.0
PROVIDER_MAX_RETRY_DELAY_SECONDS = 10.0


class FallbackNewsAnalyzer:
    """Uses the AI provider, retrying once on rate limits or server errors.

    A temporary failure (overload, rate limit, network) is handed back to the
    processing queue while the item has attempts left, so it is retried with
    the AI provider later instead of keeping a rules analysis for good. Only
    the last attempt, or a failure that will not go away (bad key, invalid
    JSON), falls back to the rules analyser.
    """

    def __init__(self, primary: NewsAnalyzer, fallback: NewsAnalyzer | None = None,
                 retry_delay_seconds: float = PROVIDER_RETRY_DELAY_SECONDS,
                 max_attempts: int = MAX_PROCESSING_ATTEMPTS) -> None:
        self.primary = primary
        self.fallback = fallback or RulesBasedNewsAnalyzer()
        self.retry_delay_seconds = retry_delay_seconds
        self.max_attempts = max_attempts

    async def close(self) -> None:
        close = getattr(self.primary, "close", None)
        if close:
            await close()

    async def analyse(self, item: NewsItem, source: Source) -> NewsAnalysis:
        temporary = False
        for attempt in range(2):
            try:
                return await self.primary.analyse(item, source)
            except httpx.HTTPStatusError as error:
                status = error.response.status_code
                temporary = status in RETRYABLE_PROVIDER_STATUS
                if attempt == 0 and temporary:
                    await asyncio.sleep(self._retry_delay(error.response))
                    continue
                reason = f"status={status} reason={_provider_error_reason(error.response)}"
                break
            except (httpx.TransportError, ValueError, KeyError, IndexError, TypeError) as error:
                # ValueError covers invalid JSON and schema validation errors.
                temporary = isinstance(error, httpx.TransportError)
                if attempt == 0 and temporary:
                    await asyncio.sleep(self.retry_delay_seconds)
                    continue
                reason = f"error_type={type(error).__name__}"
                break
        if temporary and item.processing_attempts < self.max_attempts:
            logger.warning("AI analysis temporarily unavailable item_id=%s %s; retrying later", item.id, reason)
            raise ProviderTemporarilyUnavailable(reason)
        logger.warning("AI analysis failed item_id=%s %s; using rules fallback", item.id, reason)
        return await self.fallback.analyse(item, source)

    def _retry_delay(self, response: httpx.Response) -> float:
        try:
            delay = float(response.headers.get("retry-after", self.retry_delay_seconds))
        except ValueError:
            delay = self.retry_delay_seconds
        return max(0.0, min(delay, PROVIDER_MAX_RETRY_DELAY_SECONDS))


def build_analyzer(config: Settings) -> NewsAnalyzer:
    if config.ai_provider == "gemini" and config.ai_api_key and config.ai_model:
        fallback_models = (config.ai_fallback_model,) if config.ai_fallback_model else ()
        return FallbackNewsAnalyzer(GeminiNewsAnalyzer(config.ai_api_key, config.ai_model, fallback_models))
    if config.ai_provider in {"openrouter", "openai-compatible"} and config.ai_base_url and config.ai_api_key and config.ai_model:
        fallback_models = (config.ai_fallback_model,) if config.ai_fallback_model else ()
        return FallbackNewsAnalyzer(OpenAICompatibleNewsAnalyzer(
            config.ai_base_url, config.ai_api_key, config.ai_model, fallback_models, provider=config.ai_provider))
    return RulesBasedNewsAnalyzer()
