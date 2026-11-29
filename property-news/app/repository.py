from __future__ import annotations

import copy
import asyncio
import logging
import re
import time
from datetime import datetime, timedelta, timezone
from difflib import SequenceMatcher
from typing import Any
from uuid import UUID, uuid4

import httpx

from .config import Settings
from .constants import ReviewStatus
from .models import NewsAnalysis, NewsEvent, NewsItem, NewsUrl, PublicNewsItem, Source
from .normalizer import content_hash

logger = logging.getLogger(__name__)
MAX_NEWS_LIST_LIMIT = 100
DEDUP_SCAN_LIMIT = 100
PUBLICATION_BATCH_LIMIT = 100
STALE_FETCH_RUN_MESSAGE = "Abandoned: the collector stopped before the run finished"
FULL_ITEM_FIELDS = (
    "id,source_id,source_url,canonical_url,source_title,source_published_at,fetched_at,"
    "original_content,clean_text,varoom_title,varoom_summary,varoom_body,category,topics,"
    "counties,towns,regulatory_status,affected_groups,key_facts,risk_level,confidence_score,"
    "source_tier,review_status,reviewed_by,published_at,scheduled_at,image_url,content_hash,"
    "timeline_id,external_post_id,platform,processing_attempts,next_attempt_at,last_processing_error,"
    "created_at,updated_at"
)
# Canonical URLs per news_urls lookup; keeps the GET query string short.
URL_LOOKUP_BATCH = 40
NEWS_URL_FIELDS = "canonical_url,source_id,state,reason,news_id,attempts,last_attempt_at,next_attempt_at"
# Daily monitoring counts a day of rows; far above real daily volumes.
MONITORING_ROW_LIMIT = 1000
# Full-text matches fetched for re-ranking by authority, recency and county.
SEARCH_CANDIDATE_LIMIT = 50
PUBLIC_ITEM_FIELDS = (
    "id,source_id,source_url,canonical_url,source_title,source_published_at,varoom_title,"
    "varoom_summary,category,topics,counties,towns,regulatory_status,affected_groups,"
    "risk_level,source_tier,published_at,image_url"
)


def _now() -> datetime:
    return datetime.now(timezone.utc)
def _strip_nul_bytes(value: Any) -> Any:
    if isinstance(value, str):
        return value.replace("\x00", "")
    if isinstance(value, list):
        return [_strip_nul_bytes(v) for v in value]
    if isinstance(value, dict):
        return {k: _strip_nul_bytes(v) for k, v in value.items()}
    return value

class PropertyNewsRepositoryUnavailable(RuntimeError):
    """The additive schema is missing or has not reached PostgREST's cache yet."""


class MemoryNewsRepository:
    """A deterministic development repository; never selected in deployed production."""

    def __init__(self) -> None:
        self.sources: dict[UUID, Source] = {}
        self.items: dict[UUID, NewsItem] = {}
        self.events: list[NewsEvent] = []
        self.analyses: dict[UUID, NewsAnalysis] = {}
        self.analysis_times: dict[UUID, datetime] = {}
        self.reviews: list[dict[str, Any]] = []
        self.fetch_runs: dict[UUID, dict[str, Any]] = {}
        self.urls: dict[str, NewsUrl] = {}
        self.collection_runs: dict[UUID, dict[str, Any]] = {}

    async def upsert_source(self, source: Source) -> Source:
        source.updated_at = _now()
        self.sources[source.id] = copy.deepcopy(source)
        return copy.deepcopy(source)

    async def list_sources(self, active_only: bool = False) -> list[Source]:
        values = list(self.sources.values())
        if active_only:
            values = [source for source in values if source.active]
        return [copy.deepcopy(source) for source in sorted(values, key=lambda source: source.name.lower())]

    async def get_source(self, source_id: UUID) -> Source | None:
        source = self.sources.get(source_id)
        return copy.deepcopy(source) if source else None

    async def delete_source(self, source_id: UUID) -> bool:
        if source_id not in self.sources:
            return False
        if any(item.source_id == source_id for item in self.items.values()):
            raise ValueError("A source with collected news cannot be removed; deactivate it instead.")
        del self.sources[source_id]
        return True

    async def get_sources_map(self, source_ids: Iterable[UUID]) -> dict[UUID, Source]:
        unique_ids = set(source_ids)
        return {sid: copy.deepcopy(self.sources[sid]) for sid in unique_ids if sid in self.sources}

    async def save_item(self, item: NewsItem) -> NewsItem:
        item.updated_at = _now()
        self.items[item.id] = copy.deepcopy(item)
        return copy.deepcopy(item)

    async def delete_item(self, item_id: UUID) -> bool:
        if item_id in self.items:
            del self.items[item_id]
            self.analyses.pop(item_id, None)
            return True
        return False

    async def schedule_publication(self, item: NewsItem, now: datetime | None = None) -> NewsItem:
        now = now or _now()
        queued = [
            value for value in self.items.values()
            if value.id != item.id and value.review_status in {ReviewStatus.APPROVED, ReviewStatus.PUBLISHED}
        ]
        latest = max(
            (value.scheduled_at or value.published_at for value in queued if value.scheduled_at or value.published_at),
            default=None,
        )
        slot = max(now, latest + timedelta(hours=1)) if latest else now
        item.review_status = ReviewStatus.PUBLISHED if slot <= now else ReviewStatus.APPROVED
        item.published_at = now if item.review_status is ReviewStatus.PUBLISHED else None
        item.scheduled_at = None if item.review_status is ReviewStatus.PUBLISHED else slot
        return await self.save_item(item)

    async def release_due_publications(self, now: datetime | None = None) -> int:
        now = now or _now()
        released = 0
        due = [
            item for item in self.items.values()
            if item.review_status is ReviewStatus.APPROVED and item.scheduled_at and item.scheduled_at <= now
        ][:PUBLICATION_BATCH_LIMIT]
        for item in due:
            if item.review_status is ReviewStatus.APPROVED and item.scheduled_at and item.scheduled_at <= now:
                item.review_status = ReviewStatus.PUBLISHED
                item.published_at = now
                item.scheduled_at = None
                await self.save_item(item)
                await self.add_event(NewsEvent(news_id=item.id, source_id=item.source_id,
                                               event_type="item_published", payload={"published_at": now.isoformat()}))
                released += 1
        return released

    async def get_item(self, item_id: UUID) -> NewsItem | None:
        item = self.items.get(item_id)
        return copy.deepcopy(item) if item else None

    async def find_by_canonical_url(self, canonical_url: str) -> NewsItem | None:
        for item in self.items.values():
            if item.canonical_url == canonical_url:
                return copy.deepcopy(item)
        return None

    async def find_by_content_hash(self, content_hash: str) -> NewsItem | None:
        for item in self.items.values():
            if item.content_hash == content_hash:
                return copy.deepcopy(item)
        return None

    async def find_by_external_post_id(self, platform: str, external_post_id: str) -> NewsItem | None:
        for item in self.items.values():
            source = self.sources.get(item.source_id)
            if source and source.platform == platform and item.external_post_id == external_post_id:
                return copy.deepcopy(item)
        return None

    async def find_similar_title(self, title: str, threshold: float = 0.92) -> NewsItem | None:
        candidate = title.lower().strip()
        for item in self.items.values():
            similarity = SequenceMatcher(None, candidate, item.source_title.lower().strip()).ratio()
            if similarity >= threshold:
                return copy.deepcopy(item)
        return None

    async def save_analysis(self, news_id: UUID, analysis: NewsAnalysis) -> None:
        self.analyses[news_id] = copy.deepcopy(analysis)
        self.analysis_times[news_id] = _now()

    async def search_published(self, query: str, *, county: str | None = None, category: str | None = None,
                               regulatory_status: str | None = None, days: int | None = None,
                               limit: int = SEARCH_CANDIDATE_LIMIT) -> list[tuple[NewsItem, float]]:
        """Development stand-in for property_news_search(): any-word match over all published items."""
        words = {word for word in re.findall(r"[a-z0-9]+", query.lower()) if len(word) > 2}
        now = _now()
        matches = []
        for item in self.items.values():
            if item.review_status is not ReviewStatus.PUBLISHED or not item.published_at or item.published_at > now:
                continue
            if county and county.lower() not in {value.lower() for value in item.counties}:
                continue
            if category and item.category != category.lower():
                continue
            if regulatory_status and item.regulatory_status.value != regulatory_status.lower():
                continue
            if days and item.published_at < now - timedelta(days=days):
                continue
            text = " ".join(filter(None, [item.varoom_title or item.source_title, item.varoom_summary, item.category])).lower()
            hits = sum(1 for word in words if word in text)
            if hits:
                matches.append((copy.deepcopy(item), hits / max(len(words), 1)))
        matches.sort(key=lambda match: (match[1], match[0].published_at), reverse=True)
        return matches[:limit]

    async def count_items_created_since(self, since: datetime) -> int:
        return sum(1 for item in self.items.values() if item.created_at >= since)

    async def analysis_providers_since(self, since: datetime) -> list[str]:
        return [analysis.model_provider for news_id, analysis in self.analyses.items()
                if self.analysis_times.get(news_id, since) >= since]

    async def count_collection_runs_since(self, since: datetime) -> int:
        return sum(1 for run in self.collection_runs.values() if run["started_at"] >= since)

    async def add_event(self, event: NewsEvent) -> NewsEvent:
        self.events.append(copy.deepcopy(event))
        return copy.deepcopy(event)

    async def set_item_image(self, item_id: UUID, image_url: str | None) -> None:
        item = self.items[item_id]
        item.image_url, item.updated_at = image_url, _now()

    async def add_review(self, review: dict[str, Any]) -> None:
        self.reviews.append(copy.deepcopy(review))

    async def get_url_records(self, canonical_urls: Iterable[str]) -> dict[str, NewsUrl]:
        return {url: copy.deepcopy(self.urls[url]) for url in set(canonical_urls) if url in self.urls}

    async def save_url_records(self, records: Iterable[NewsUrl]) -> None:
        for record in records:
            self.urls[record.canonical_url] = copy.deepcopy(record)

    async def claim_items(self, limit: int, lease: timedelta, max_attempts: int) -> list[UUID]:
        now = _now()
        ready = sorted(
            (item for item in self.items.values()
             if item.processing_attempts < max_attempts and (
                 item.review_status is ReviewStatus.DISCOVERED
                 or (item.review_status in {ReviewStatus.FAILED, ReviewStatus.PROCESSING}
                     and (item.next_attempt_at is None or item.next_attempt_at <= now)))),
            key=lambda item: item.created_at,
        )[:max(limit, 0)]
        for item in ready:
            item.review_status = ReviewStatus.PROCESSING
            item.processing_attempts += 1
            item.next_attempt_at = now + lease
        return [item.id for item in ready]

    async def start_collection_run(self, run_trigger: str) -> UUID:
        run_id = uuid4()
        self.collection_runs[run_id] = {"id": run_id, "run_trigger": run_trigger, "started_at": _now(),
                                        "status": "running", "counts": {}, "source_failures": []}
        return run_id

    async def finish_collection_run(self, run_id: UUID, *, status: str, counts: dict[str, int],
                                    source_failures: list[dict[str, str]], error_message: str | None = None) -> None:
        self.collection_runs[run_id].update({"status": status, "finished_at": _now(), "counts": dict(counts),
                                             "source_failures": list(source_failures), "error_message": error_message})

    async def abandon_stale_collection_runs(self, older_than: datetime) -> int:
        stale = [run for run in self.collection_runs.values()
                 if run["status"] == "running" and run["started_at"] < older_than]
        for run in stale:
            run.update({"status": "abandoned", "finished_at": _now()})
        return len(stale)

    async def fail_stale_fetch_runs(self, older_than: datetime) -> int:
        stale = [run for run in self.fetch_runs.values()
                 if run["result"] == "running" and run["started_at"] < older_than]
        for run in stale:
            run.update({"result": "failed", "ended_at": _now(), "error_message": STALE_FETCH_RUN_MESSAGE})
        return len(stale)

    async def start_fetch_run(self, source_id: UUID, started_at: datetime) -> UUID:
        run_id = uuid4()
        self.fetch_runs[run_id] = {"id": run_id, "source_id": source_id, "started_at": started_at, "result": "running"}
        return run_id

    async def finish_fetch_run(self, run_id: UUID, *, result: str, ended_at: datetime, discovered_count: int,
                               new_item_count: int, duplicate_count: int, error_message: str | None = None) -> None:
        run = self.fetch_runs[run_id]
        run.update({"result": result, "ended_at": ended_at, "discovered_count": discovered_count,
                    "new_item_count": new_item_count, "duplicate_count": duplicate_count,
                    "error_message": error_message,
                    "duration_ms": max(0, int((ended_at - run["started_at"]).total_seconds() * 1000))})

    async def list_items(self, *, published_only: bool = False, limit: int | None = None,
                         offset: int = 0, select_fields: str | None = None) -> list[NewsItem]:
        bounded_limit = min(limit if limit is not None else MAX_NEWS_LIST_LIMIT, MAX_NEWS_LIST_LIMIT)
        if bounded_limit < 1:
            raise ValueError("limit must be positive")
        values = list(self.items.values())
        if published_only:
            values = [item for item in values if item.review_status is ReviewStatus.PUBLISHED and item.published_at]
        sorted_items = [copy.deepcopy(item) for item in sorted(values, key=lambda item: item.source_published_at or item.published_at or item.created_at, reverse=True)]
        sorted_items = sorted_items[offset:offset + bounded_limit]
        if select_fields and "content_hash" not in select_fields:
            return [PublicNewsItem.model_validate(item.model_dump(mode="json")) for item in sorted_items]
        return sorted_items

    async def list_pending_review(self) -> list[NewsItem]:
        return [item for item in await self.list_items(limit=MAX_NEWS_LIST_LIMIT)
                if item.review_status is ReviewStatus.PENDING_REVIEW]

    async def list_failed_items(self, limit: int = 25) -> list[NewsItem]:
        return [item for item in await self.list_items() if item.review_status is ReviewStatus.FAILED][:limit]

    async def archive_all_published(self) -> int:
        count = 0
        for item in self.items.values():
            if item.review_status == ReviewStatus.PUBLISHED:
                item.review_status = ReviewStatus.ARCHIVED
                count += 1
        return count

    async def source_health(self) -> list[dict[str, Any]]:
        result: list[dict[str, Any]] = []
        for source in await self.list_sources():
            source_events = [event for event in self.events if event.source_id == source.id]
            runs = [run for run in self.fetch_runs.values() if run["source_id"] == source.id]
            result.append({
                "source_id": str(source.id), "name": source.name, "active": source.active,
                "verified": source.verified, "platform": source.platform, "source_account": source.source_account,
                "category": source.category,
                "last_successful_fetch_at": source.last_successful_fetch_at,
                "last_success_at": source.last_success_at,
                "last_failed_fetch_at": source.last_failed_fetch_at,
                "last_error": source.last_error,
                "failure_category": source.failure_category,
                "consecutive_failures": source.consecutive_failures,
                "last_sync_at": max((run.get("ended_at") for run in runs if run.get("ended_at")), default=None),
                "last_error": source.last_error or next(
                    (run.get("error_message") for run in reversed(runs) if run.get("error_message")), None
                ),
                "items_found": sum(int(run.get("discovered_count", 0)) for run in runs),
                "relevant_items": sum(int(run.get("new_item_count", 0)) for run in runs),
                "duplicates": sum(int(run.get("duplicate_count", 0)) for run in runs),
                "rejected_items": sum(1 for event in source_events if event.event_type == "item_purged_irrelevant"),
                "events": len(source_events),
            })
        return result


class SupabaseNewsRepository:
    """Small PostgREST adapter for the isolated migration tables only.

    It uses a server-only service-role key. Public responses are shaped by the
    API layer, never passed through from this repository.
    """

    def __init__(self, settings: Settings) -> None:
        if not settings.supabase_configured:
            raise ValueError("SupabaseNewsRepository requires SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY")
        self.url = settings.supabase_url.rstrip("/")
        self.headers = {
            "apikey": settings.supabase_service_role_key,
            "Authorization": f"Bearer {settings.supabase_service_role_key}",
            "Content-Type": "application/json",
        }
        self.client = httpx.AsyncClient(
            timeout=httpx.Timeout(connect=5.0, read=20.0, write=20.0, pool=5.0),
            headers=self.headers,
            limits=httpx.Limits(max_keepalive_connections=10, max_connections=30, keepalive_expiry=30.0),
        )

    async def close(self) -> None:
        await self.client.aclose()

    async def _request(self, method: str, table: str, *, params: dict[str, str] | None = None,
                       payload: Any = None, prefer: str | None = None) -> Any:
        headers = {"Prefer": prefer} if prefer else None
        if payload is not None:
            payload = _strip_nul_bytes(payload)
        url = f"{self.url}/rest/v1/{table}"
        retryable = method.upper() == "GET"
        max_attempts = 3 if retryable else 1
        last_error: Exception | None = None
        response: httpx.Response | None = None
        for attempt in range(1, max_attempts + 1):
            started = time.monotonic()
            try:
                response = await self.client.request(method, url, params=params, json=payload, headers=headers)
                logger.debug(
                    "Supabase request table=%s query=%s limit=%s elapsed_ms=%d status=%d retry=%d",
                    table, params or {}, (params or {}).get("limit"),
                    int((time.monotonic() - started) * 1000), response.status_code, attempt - 1,
                )
                break
            except (httpx.ReadTimeout, httpx.ConnectTimeout, httpx.PoolTimeout) as error:
                last_error = error
                elapsed_ms = int((time.monotonic() - started) * 1000)
                logger.warning(
                    "Supabase request timeout table=%s query=%s limit=%s elapsed_ms=%d status=%s retry=%d reason=%s",
                    table, params or {}, (params or {}).get("limit"), elapsed_ms,
                    None, attempt - 1, type(error).__name__,
                )
                if attempt == max_attempts:
                    logger.error(
                        "Supabase request failed table=%s query=%s limit=%s elapsed_ms=%d status=%s retry=%d final_reason=%s",
                        table, params or {}, (params or {}).get("limit"), elapsed_ms,
                        None, attempt - 1, str(error),
                    )
                    raise
                await asyncio.sleep(0.25 * (2 ** (attempt - 1)))
        if response is None:
            raise last_error or RuntimeError("Supabase request did not produce a response")
        if response.status_code == 404:
            try:
                code = response.json().get("code")
            except ValueError:
                code = None
            if code == "PGRST205":
                raise PropertyNewsRepositoryUnavailable(
                    "Property News tables are unavailable. Apply the additive migration and refresh PostgREST schema visibility."
                )
        try:
            response.raise_for_status()
        except httpx.HTTPStatusError as error:
            raise httpx.HTTPStatusError(
                f"{error} | body: {response.text[:500]}",
                request=error.request,
                response=error.response,
            ) from error
        if not response.content:
            return None
        return response.json()

    @staticmethod
    def _source(data: dict[str, Any]) -> Source:
        return Source.model_validate(data)

    @staticmethod
    def _item(data: dict[str, Any]) -> NewsItem | PublicNewsItem:
        if "content_hash" not in data and ("clean_text" in data or "original_content" in data):
            clean_text = str(data.get("clean_text") or "").strip()
            if not clean_text:
                raise ValueError("Legacy news item is missing content_hash and has no clean_text to hash")
            logger.warning("Backfilling missing content_hash from stored clean_text for news_id=%s", data.get("id"))
            data = {**data, "content_hash": content_hash(clean_text)}
        model = NewsItem if "content_hash" in data else PublicNewsItem
        return model.model_validate(data)

    async def upsert_source(self, source: Source) -> Source:
        data = source.model_dump(mode="json")
        rows = await self._request("POST", "news_sources", payload=data, prefer="resolution=merge-duplicates,return=representation")
        return self._source(rows[0])

    async def list_sources(self, active_only: bool = False) -> list[Source]:
        params = {"select": "*", "order": "name.asc"}
        if active_only:
            params["active"] = "eq.true"
        return [self._source(row) for row in await self._request("GET", "news_sources", params=params)]

    async def get_source(self, source_id: UUID) -> Source | None:
        rows = await self._request("GET", "news_sources", params={"select": "*", "id": f"eq.{source_id}", "limit": "1"})
        return self._source(rows[0]) if rows else None

    async def delete_source(self, source_id: UUID) -> bool:
        rows = await self._request("DELETE", "news_sources", params={"id": f"eq.{source_id}"}, prefer="return=representation")
        return bool(rows)

    async def get_sources_map(self, source_ids: Iterable[UUID]) -> dict[UUID, Source]:
        unique_ids = [str(sid) for sid in set(source_ids) if sid]
        if not unique_ids:
            return {}
        ids_param = f"in.({','.join(unique_ids)})"
        rows = await self._request("GET", "news_sources", params={"select": "*", "id": ids_param})
        return {UUID(row["id"]): self._source(row) for row in rows}

    async def save_item(self, item: NewsItem) -> NewsItem:
        data = item.model_dump(mode="json")
        try:
            rows = await self._request("POST", "news_items", payload=data, prefer="resolution=merge-duplicates,return=representation")
        except httpx.HTTPStatusError as error:
            if error.response.status_code == 400 and "image_url" in data:
                data_no_img = {k: v for k, v in data.items() if k != "image_url"}
                rows = await self._request("POST", "news_items", payload=data_no_img, prefer="resolution=merge-duplicates,return=representation")
            else:
                raise
        return self._item(rows[0])

    async def schedule_publication(self, item: NewsItem, now: datetime | None = None) -> NewsItem:
        now = now or _now()
        rows = await self._request("GET", "news_items", params={
            "select": "id,scheduled_at,published_at,review_status",
            "review_status": "in.(approved,published)",
            "limit": str(PUBLICATION_BATCH_LIMIT),
            "order": "scheduled_at.desc.nullslast,published_at.desc.nullslast",
        })
        queued = [
            row for row in rows if UUID(row["id"]) != item.id
        ]
        latest = max(
            (datetime.fromisoformat(value.replace("Z", "+00:00"))
             for row in queued for value in (row.get("scheduled_at"), row.get("published_at")) if value),
            default=None,
        )
        slot = max(now, latest + timedelta(hours=1)) if latest else now
        item.review_status = ReviewStatus.PUBLISHED if slot <= now else ReviewStatus.APPROVED
        item.published_at = now if item.review_status is ReviewStatus.PUBLISHED else None
        item.scheduled_at = None if item.review_status is ReviewStatus.PUBLISHED else slot
        return await self.save_item(item)

    async def release_due_publications(self, now: datetime | None = None) -> int:
        now = now or _now()
        started = time.monotonic()
        rows = await self._request("GET", "news_items", params={
            "select": "id,source_id,scheduled_at,review_status",
            "review_status": "eq.approved",
            "scheduled_at": f"lte.{now.isoformat()}",
            "limit": str(PUBLICATION_BATCH_LIMIT),
            "order": "scheduled_at.asc",
        })
        logger.info(
            "Publication release query selected_columns=id,source_id,scheduled_at,review_status "
            "filters=approved_and_due limit=%d returned_rows=%d elapsed_ms=%d",
            PUBLICATION_BATCH_LIMIT, len(rows), int((time.monotonic() - started) * 1000),
        )
        released = 0
        for row in rows:
            item_id = UUID(row["id"])
            await self._request(
                "PATCH", "news_items",
                params={"id": f"eq.{item_id}", "review_status": "eq.approved"},
                payload={"review_status": "published", "published_at": now.isoformat(), "scheduled_at": None},
                prefer="return=minimal",
            )
            await self.add_event(NewsEvent(
                news_id=item_id, source_id=UUID(row["source_id"]),
                event_type="item_published", payload={"published_at": now.isoformat()},
            ))
            released += 1
        return released

    async def get_item(self, item_id: UUID) -> NewsItem | None:
        rows = await self._request("GET", "news_items", params={"select": "*", "id": f"eq.{item_id}", "limit": "1"})
        return self._item(rows[0]) if rows else None

    async def find_by_canonical_url(self, canonical_url: str) -> NewsItem | None:
        rows = await self._request("GET", "news_items", params={
            "select": "id", "canonical_url": f"eq.{canonical_url}", "limit": "1",
        })
        return await self.get_item(UUID(rows[0]["id"])) if rows else None

    async def find_by_content_hash(self, content_hash: str) -> NewsItem | None:
        rows = await self._request("GET", "news_items", params={
            "select": "id", "content_hash": f"eq.{content_hash}", "limit": "1",
        })
        return await self.get_item(UUID(rows[0]["id"])) if rows else None

    async def find_by_external_post_id(self, platform: str, external_post_id: str) -> NewsItem | None:
        rows = await self._request("GET", "news_items", params={
            "select": "id", "external_post_id": f"eq.{external_post_id}", "platform": f"eq.{platform}", "limit": "1",
        })
        return await self.get_item(UUID(rows[0]["id"])) if rows else None

    async def find_similar_title(self, title: str, threshold: float = 0.92) -> NewsItem | None:
        candidates = await self._request("GET", "news_items", params={
            "select": "id,source_title", "limit": str(DEDUP_SCAN_LIMIT), "order": "created_at.desc",
        })
        for row in candidates:
            if SequenceMatcher(None, title.lower(), str(row.get("source_title", "")).lower()).ratio() >= threshold:
                return await self.get_item(UUID(row["id"]))
        return None

    async def search_published(self, query: str, *, county: str | None = None, category: str | None = None,
                               regulatory_status: str | None = None, days: int | None = None,
                               limit: int = SEARCH_CANDIDATE_LIMIT) -> list[tuple[NewsItem, float]]:
        """Full-text search over every published story (property_news_search, migration 20261103_000001)."""
        ranked = await self._request("POST", "rpc/property_news_search", payload={
            "p_query": query, "p_county": county, "p_category": category,
            "p_regulatory_status": regulatory_status, "p_days": days, "p_limit": limit,
        }) or []
        if not ranked:
            return []
        ids = [str(row["id"]) for row in ranked]
        rows = await self._request("GET", "news_items", params={
            "select": PUBLIC_ITEM_FIELDS, "id": f"in.({','.join(ids)})",
        })
        items = {str(row["id"]): self._item(row) for row in rows}
        return [(items[str(row["id"])], float(row.get("rank") or 0)) for row in ranked if str(row["id"]) in items]

    async def count_items_created_since(self, since: datetime) -> int:
        rows = await self._request("GET", "news_items", params={
            "select": "id", "created_at": f"gte.{since.isoformat()}", "limit": str(MONITORING_ROW_LIMIT),
        })
        return len(rows)

    async def analysis_providers_since(self, since: datetime) -> list[str]:
        rows = await self._request("GET", "news_analysis", params={
            "select": "model_provider", "created_at": f"gte.{since.isoformat()}", "limit": str(MONITORING_ROW_LIMIT),
        })
        return [str(row.get("model_provider") or "") for row in rows]

    async def count_collection_runs_since(self, since: datetime) -> int:
        rows = await self._request("GET", "collection_runs", params={
            "select": "id", "started_at": f"gte.{since.isoformat()}", "limit": str(MONITORING_ROW_LIMIT),
        })
        return len(rows)

    async def save_analysis(self, news_id: UUID, analysis: NewsAnalysis) -> None:
        payload = analysis.model_dump(mode="json") | {"news_id": str(news_id)}
        try:
            await self._request("POST", "news_analysis", params={"on_conflict": "news_id"}, payload=payload,
                                prefer="resolution=merge-duplicates,return=minimal")
        except httpx.HTTPStatusError as error:
            if error.response.status_code == 400 and "image_url" in payload:
                payload_no_img = {k: v for k, v in payload.items() if k != "image_url"}
                await self._request("POST", "news_analysis", params={"on_conflict": "news_id"}, payload=payload_no_img,
                                    prefer="resolution=merge-duplicates,return=minimal")
            else:
                raise

    async def add_event(self, event: NewsEvent) -> NewsEvent:
        rows = await self._request("POST", "news_events", payload=event.model_dump(mode="json"), prefer="return=representation")
        return NewsEvent.model_validate(rows[0])

    async def set_item_image(self, item_id: UUID, image_url: str | None) -> None:
        """Change only the story's picture, so nothing else written meanwhile is overwritten."""
        await self._request("PATCH", "news_items", params={"id": f"eq.{item_id}"},
                            payload={"image_url": image_url, "updated_at": _now().isoformat()}, prefer="return=minimal")

    async def add_review(self, review: dict[str, Any]) -> None:
        await self._request("POST", "news_reviews", payload=review, prefer="return=minimal")

    async def get_url_records(self, canonical_urls: Iterable[str]) -> dict[str, NewsUrl]:
        urls = sorted(set(canonical_urls))
        records: dict[str, NewsUrl] = {}
        for start in range(0, len(urls), URL_LOOKUP_BATCH):
            batch = urls[start:start + URL_LOOKUP_BATCH]
            # PostgREST in.() list: quote each URL, since URLs can contain commas.
            quoted = ",".join('"' + url.replace("\\", "\\\\").replace('"', '\\"') + '"' for url in batch)
            rows = await self._request("GET", "news_urls", params={
                "select": NEWS_URL_FIELDS, "canonical_url": f"in.({quoted})",
            })
            records.update({row["canonical_url"]: NewsUrl.model_validate(row) for row in rows})
        return records

    async def save_url_records(self, records: Iterable[NewsUrl]) -> None:
        payload = [record.model_dump(mode="json") | {"last_seen_at": _now().isoformat()} for record in records]
        if not payload:
            return
        await self._request("POST", "news_urls", params={"on_conflict": "canonical_url"}, payload=payload,
                            prefer="resolution=merge-duplicates,return=minimal")

    async def claim_items(self, limit: int, lease: timedelta, max_attempts: int) -> list[UUID]:
        rows = await self._request("POST", "rpc/property_news_claim_items", payload={
            "p_limit": limit, "p_lease": f"{int(lease.total_seconds())} seconds", "p_max_attempts": max_attempts,
        })
        # A set-returning scalar function comes back as a JSON array of values;
        # accept the object form too.
        return [UUID(row if isinstance(row, str) else row["property_news_claim_items"]) for row in rows or []]

    async def start_collection_run(self, run_trigger: str) -> UUID:
        rows = await self._request("POST", "collection_runs", payload={"run_trigger": run_trigger},
                                   prefer="return=representation")
        return UUID(rows[0]["id"])

    async def finish_collection_run(self, run_id: UUID, *, status: str, counts: dict[str, int],
                                    source_failures: list[dict[str, str]], error_message: str | None = None) -> None:
        await self._request("PATCH", "collection_runs", params={"id": f"eq.{run_id}"}, payload={
            "status": status, "finished_at": _now().isoformat(), "counts": counts,
            "source_failures": source_failures, "error_message": error_message[:1000] if error_message else None,
        }, prefer="return=minimal")

    async def abandon_stale_collection_runs(self, older_than: datetime) -> int:
        rows = await self._request(
            "PATCH", "collection_runs",
            params={"status": "eq.running", "started_at": f"lt.{older_than.isoformat()}", "select": "id"},
            payload={"status": "abandoned", "finished_at": _now().isoformat()},
            prefer="return=representation",
        )
        return len(rows) if isinstance(rows, list) else 0

    async def fail_stale_fetch_runs(self, older_than: datetime) -> int:
        rows = await self._request(
            "PATCH", "source_fetch_runs",
            params={"result": "eq.running", "started_at": f"lt.{older_than.isoformat()}", "select": "id"},
            payload={"result": "failed", "ended_at": _now().isoformat(), "error_message": STALE_FETCH_RUN_MESSAGE},
            prefer="return=representation",
        )
        return len(rows) if isinstance(rows, list) else 0

    async def start_fetch_run(self, source_id: UUID, started_at: datetime) -> UUID:
        rows = await self._request("POST", "source_fetch_runs", payload={"source_id": str(source_id), "started_at": started_at.isoformat(), "result": "running"},
                                   prefer="return=representation")
        return UUID(rows[0]["id"])

    async def finish_fetch_run(self, run_id: UUID, *, result: str, ended_at: datetime, discovered_count: int,
                               new_item_count: int, duplicate_count: int, error_message: str | None = None) -> None:
        await self._request("PATCH", "source_fetch_runs", params={"id": f"eq.{run_id}"}, payload={
            "result": result, "ended_at": ended_at.isoformat(), "discovered_count": discovered_count,
            "new_item_count": new_item_count, "duplicate_count": duplicate_count, "error_message": error_message,
        }, prefer="return=minimal")

    async def list_items(self, *, published_only: bool = False, limit: int | None = None,
                         offset: int = 0, select_fields: str | None = None) -> list[NewsItem]:
        bounded_limit = min(limit if limit is not None else MAX_NEWS_LIST_LIMIT, MAX_NEWS_LIST_LIMIT)
        if bounded_limit < 1:
            raise ValueError("limit must be positive")
        fields = select_fields or FULL_ITEM_FIELDS
        # The public dashboard is a VaRoom publication feed.  Sort by the
        # moment an item was published by VaRoom, not by the often much older
        # source article timestamp.
        params = {"select": fields, "order": "published_at.desc.nullslast,source_published_at.desc.nullslast",
                  "limit": str(bounded_limit)}
        if published_only:
            params["review_status"] = "eq.published"
            params["published_at"] = "not.is.null"
        if offset:
            params["offset"] = str(offset)
        started = time.monotonic()
        rows = await self._request("GET", "news_items", params=params)
        logger.info(
            "News list operation=list_items selected_columns=%s filters=%s limit=%d returned_rows=%d elapsed_ms=%d",
            fields, {key: value for key, value in params.items() if key not in {"select", "limit", "offset"}},
            bounded_limit, len(rows), int((time.monotonic() - started) * 1000),
        )
        return [self._item(row) for row in rows]

    async def list_pending_review(self) -> list[NewsItem]:
        rows = await self._request("GET", "news_items", params={
            "select": FULL_ITEM_FIELDS, "review_status": "eq.pending_review",
            "order": "risk_level.desc,created_at.desc", "limit": str(MAX_NEWS_LIST_LIMIT),
        })
        return [self._item(row) for row in rows]

    async def list_failed_items(self, limit: int = 25) -> list[NewsItem]:
        fields = "id,source_id,source_url,canonical_url,source_title,source_published_at,fetched_at,clean_text,varoom_title,varoom_summary,varoom_body,category,topics,counties,towns,regulatory_status,affected_groups,key_facts,risk_level,confidence_score,source_tier,review_status,reviewed_by,published_at,image_url,content_hash,timeline_id,created_at,updated_at"
        rows = await self._request("GET", "news_items", params={
            "select": fields, "review_status": "eq.failed", "order": "updated_at.asc", "limit": str(limit),
        })
        return [self._item(row) for row in rows]

    async def source_health(self) -> list[dict[str, Any]]:
        rows = await self._request("GET", "property_news_source_health", params={"select": "*", "order": "name.asc"})
        return rows

    async def delete_item(self, item_id: UUID) -> bool:
        try:
            rows = await self._request("DELETE", "news_items", params={"id": f"eq.{item_id}"}, prefer="return=representation")
            return bool(rows)
        except Exception as error:
            logger.warning("Could not delete item news_id=%s: %s", item_id, error)
            return False

    async def archive_all_published(self) -> int:
        try:
            rows = await self._request("PATCH", "news_items", params={"review_status": "eq.published"},
                                       payload={"review_status": "archived"}, prefer="return=representation")
            return len(rows) if isinstance(rows, list) else 0
        except Exception:
            return 0


def build_repository(settings: Settings) -> MemoryNewsRepository | SupabaseNewsRepository:
    return SupabaseNewsRepository(settings) if settings.supabase_configured else MemoryNewsRepository()
