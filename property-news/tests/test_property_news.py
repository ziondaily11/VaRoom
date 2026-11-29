from __future__ import annotations

import asyncio
import json
import re
import socket
import tempfile
import unittest
import xml.etree.ElementTree as ET
from datetime import datetime, timedelta, timezone
from pathlib import Path
from unittest.mock import patch
from urllib.error import HTTPError, URLError
from urllib.parse import urlparse

import httpx

from app.analysis import RulesBasedNewsAnalyzer, format_location_display
from app.api import create_app
from app.collector import CollectionFailure, FAILURE_CATEGORIES, SourceCollector
from app.config import Settings
from app.constants import RegulatoryStatus, ReviewStatus, RiskLevel
from app.models import CandidateArticle, NewsItem, ReviewAction, Source
from app.media import article_image_candidates, image_size, is_photo_size
from app.jobs import run_collection_job
from app.normalizer import canonicalise_source_url, canonicalise_url, content_hash
from app.processing import ProcessingService
from app.quality import classify_quality, parse_source_date
from app.relevance import classify_property_relevance, classify_property_sales_content
from app.repository import MemoryNewsRepository
from app.repository import SupabaseNewsRepository
from app.retrieval import NewsRetrievalService
from app.review import ReviewService
from app.seed_sources import upsert_official_lands_source
from app.register_additional_sources import (
    audit_source_registry,
    canonical_domain,
    make_upsert_sql,
    register_sources_from_json,
)


def source(*, tier: int = 1, active: bool = True) -> Source:
    return Source(name=f"Test source {tier}", base_url=f"https://source{tier}.example.test", trust_tier=tier,
                  fetch_method="rss", schedule_minutes=30, active=active)


def published_days_ago(days: int) -> datetime:
    return datetime.now(timezone.utc) - timedelta(days=days)


class NormalisationTests(unittest.TestCase):
    def test_sales_content_filter_rejects_inventory_but_keeps_news_and_rentals(self):
        rejected = (
            "Apartments for Sale in Nairobi, Thika & Kitengela | Pam Golding Properties Kenya",
            "Stylish 3 bedroom apartment with Dsq in Kileleshwa - Villa Care Kenya",
        )
        for title in rejected:
            with self.subTest(title=title):
                self.assertTrue(classify_property_sales_content(title)[0])

        self.assertFalse(classify_property_sales_content(
            "Office Space to let along Lusaka Road",
        )[0])
        self.assertFalse(classify_property_sales_content(
            "Kenya Property Market Report — Q3 2026 (Asking Prices)",
            text="Market analysis of construction costs, rents, supply and demand across Kenya.",
        )[0])
        self.assertFalse(classify_property_sales_content(
            "Kenya property prices rise as construction costs increase",
            text="Construction costs increased while housing supply remained constrained.",
        )[0])

    def test_sales_filter_rejects_listing_price_and_purchase_language(self):
        cases = (
            ("Three homes available for purchase in Nairobi", ""),
            ("Property listings", "3 bedroom apartment. Asking price: KSh 12 million. Contact agent."),
            ("Buy this property today", "Modern apartment with parking."),
        )
        for title, text in cases:
            with self.subTest(title=title):
                self.assertTrue(classify_property_sales_content(title, text=text)[0])

    def test_quality_gate_rejects_institutional_and_old_content(self):
        recent = published_days_ago(2)
        self.assertEqual(
            classify_quality("Vision, Mission & Values", "Our department describes its mandate and values. " * 20,
                             "https://source.test/about", recent)[0],
            "NON_NEWS_INSTITUTIONAL_PAGE",
        )
        old_date = parse_source_date("Investing in Kenya 12/07/2019")
        self.assertEqual(
            classify_quality("Investing in Kenya 12/07/2019",
                             "The government announced a property investment framework for developers in Kenya. " * 10,
                             "https://source.test/investing", old_date)[0],
            "TOO_OLD",
        )

    def test_quality_gate_requires_reliable_date(self):
        self.assertEqual(
            classify_quality("New housing project announced",
                             "The ministry announced a new housing project in Nairobi for tenants and developers. " * 8,
                             "https://source.test/story", None)[0],
            "MISSING_PUBLICATION_DATE",
        )

    def test_source_dates_support_rfc_and_human_formats_as_utc(self):
        cases = {
            "Mon, 05 Oct 2026 08:00:00 GMT": datetime(2026, 10, 5, 8, tzinfo=timezone.utc),
            "2026-10-05T11:00:00+03:00": datetime(2026, 10, 5, 8, tzinfo=timezone.utc),
            "October 5, 2026": datetime(2026, 10, 5, tzinfo=timezone.utc),
            "5 October 2026": datetime(2026, 10, 5, tzinfo=timezone.utc),
        }
        for value, expected in cases.items():
            with self.subTest(value=value):
                self.assertEqual(parse_source_date(value), expected)

    def test_quality_gate_accepts_present_tense_official_land_events(self):
        recent = published_days_ago(2)
        text = (
            "The State Department opens the Kithimani land registry and issues title deeds "
            "to 750 families, improving land ownership services in the county. "
        ) * 8
        self.assertIsNone(
            classify_quality(
                "Deputy President opens Kithimani land registry and issues title deeds",
                text,
                "https://lands.example.test/kithimani-land-registry",
                recent,
            )
        )

    def test_canonical_url_removes_tracking_and_fragment(self):
        value = canonicalise_url("HTTPS://Example.test/notice/?utm_source=email&b=2&a=1#top")
        self.assertEqual(value, "https://example.test/notice?a=1&b=2")

    def test_content_hash_is_whitespace_and_case_stable(self):
        self.assertEqual(content_hash("A  Property\nUpdate"), content_hash("a property update"))

    @staticmethod
    def image_urls(html: str, base: str = "https://constructionkenya.com", article: str = "https://www.constructionkenya.com/6101/arror-kimwarer-dams"):
        return [candidate.url for candidate in article_image_candidates(html, article, base)]

    def test_story_image_is_the_publishers_share_image_not_the_site_logo(self):
        # Construction Kenya: the logo (Nav.png, described "CK") is the first picture on every page.
        html = ('<header><img src="https://constructionkenya.com/wp-content/uploads/2020/09/Nav.png" alt="CK"></header>'
                '<meta property="og:image" content="https://www.constructionkenya.com/wp-content/uploads/2018/07/dam-project.jpg">'
                '<img src="https://www.constructionkenya.com/wp-content/uploads/2019/08/Author-80x80.png" alt="" class="avatar">')
        self.assertEqual(self.image_urls(html), ["https://www.constructionkenya.com/wp-content/uploads/2018/07/dam-project.jpg"])

    def test_story_image_accepts_the_publishers_own_image_servers_only(self):
        tuko = '<meta name="twitter:image" content="https://cdn.tuko.co.ke/images/1200x675/3b30f4cda7708541.jpeg?v=1">'
        self.assertEqual(self.image_urls(tuko, "https://www.tuko.co.ke", "https://www.tuko.co.ke/story"),
                         ["https://cdn.tuko.co.ke/images/1200x675/3b30f4cda7708541.jpeg?v=1"])
        citizen = ('<img src="https://ui-avatars.com/api/?name=C+R" alt="Citizen Reporter">'
                   '<meta property="og:image" content="https://assets.citizen.digital/177791/conversions/og_image.webp">')
        self.assertEqual(self.image_urls(citizen, "https://www.citizen.digital", "https://citizen.digital/article/x"),
                         ["https://assets.citizen.digital/177791/conversions/og_image.webp"])
        lookalike = '<meta property="og:image" content="https://tuko.co.ke.evil.test/story.jpg">'
        self.assertEqual(self.image_urls(lookalike, "https://www.tuko.co.ke", "https://www.tuko.co.ke/story"), [])

    def test_story_image_refuses_logos_icons_avatars_adverts_and_small_images(self):
        html = "".join(f'<img src="{src}" alt="{alt}">' for src, alt in (
            ("https://www.the-star.co.ke/android-chrome-192x192.png", "Story"),
            ("https://vaal.co.ke/wp-content/plugins/wp-social-reviews/assets/images/svg/whatsapp.svg", "Share"),
            ("https://www.kbc.co.ke/wp-content/uploads/2026/07/Google-ads-5.jpg", "Story"),
            ("https://cdn.tuko.co.ke/banners/da1e2fb641ab87cd.jpg", "Sponsor logo"),
            ("https://www.businessdailyafrica.com/resource/image/5498960/portrait_ratio1x1/150/150/a2de6b3c/pic.jpg", "Writer"),
            ("https://cms-assets.citizen.digital/CitizenDigital-logo.png", "Citizen Digital Logo"),
        ))
        for base in ("https://www.the-star.co.ke", "https://vaal.co.ke", "https://www.kbc.co.ke", "https://www.tuko.co.ke",
                     "https://www.businessdailyafrica.com", "https://www.citizen.digital"):
            self.assertEqual(self.image_urls(html, base, base + "/story"), [], base)

    def test_story_image_skips_a_share_image_that_is_the_header_logo(self):
        html = ('<meta property="og:image" content="https://source.test/brand.png">'
                '<nav><img src="/brand.png" alt="Source"></nav>'
                '<article><img src="/uploads/site-visit.jpg" alt="The CS at the site"></article>')
        self.assertEqual(self.image_urls(html, "https://source.test", "https://source.test/story"),
                         ["https://source.test/uploads/site-visit.jpg"])

    def test_story_image_keeps_real_photos_with_ordinary_names(self):
        html = ('<meta property="og:image" content="https://www.lands.go.ke/sites/default/files/2026-07/'
                'WhatsApp%20Image%202026-07-17%20at%2015.03.48.jpeg">'
                '<img src="/files/social-housing-flag-off.jpg" alt="Social housing flag-off in Mavoko">')
        self.assertEqual(len(self.image_urls(html, "https://lands.go.ke", "https://www.lands.go.ke/news/x")), 2)

    def test_only_the_first_article_picture_may_be_undescribed(self):
        # Kenya News Agency leaves its main photo undescribed; later undescribed pictures are other stories' thumbnails.
        html = ('<img src="/wp-content/uploads/2026/09/AFFORDABLE-HOUSING.jpg" alt="">'
                '<img src="/wp-content/uploads/2021/03/IMG_3598.jpg" alt="">'
                '<img src="/wp-content/uploads/2026/09/site-tour.jpg" alt="Officials tour the site">')
        self.assertEqual(self.image_urls(html, "https://www.kenyanews.go.ke", "https://www.kenyanews.go.ke/story"),
                         ["https://www.kenyanews.go.ke/wp-content/uploads/2026/09/AFFORDABLE-HOUSING.jpg",
                          "https://www.kenyanews.go.ke/wp-content/uploads/2026/09/site-tour.jpg"])

    def test_listed_image_servers_are_trusted_for_that_source(self):
        html = '<meta property="og:image" content="https://cdn.radioafrica.digital/image/2026/04/bd8e738f.jpg?179">'
        star = ("https://www.the-star.co.ke", "https://www.the-star.co.ke/news/story")
        self.assertEqual([c.url for c in article_image_candidates(html, star[1], star[0])], [])
        self.assertEqual([c.url for c in article_image_candidates(html, star[1], star[0], ("cdn.radioafrica.digital",))],
                         ["https://cdn.radioafrica.digital/image/2026/04/bd8e738f.jpg?179"])

    def test_image_size_reads_png_jpeg_and_webp_headers(self):
        import struct
        png = b"\x89PNG\r\n\x1a\n" + b"\x00\x00\x00\rIHDR" + struct.pack(">II", 188, 60) + bytes(20)
        jpeg = (b"\xff\xd8\xff\xe0" + struct.pack(">H", 16) + b"JFIF" + bytes(10)
                + b"\xff\xc0" + struct.pack(">HBHH", 17, 8, 410, 740) + bytes(20))
        webp = b"RIFF" + bytes(4) + b"WEBPVP8X" + bytes(8) + (944).to_bytes(3, "little") + (629).to_bytes(3, "little")
        self.assertEqual(image_size(png), (188, 60))
        self.assertEqual(image_size(jpeg), (740, 410))
        self.assertEqual(image_size(webp), (945, 630))
        self.assertEqual(image_size(b"GIF89a" + (640).to_bytes(2, "little") + (360).to_bytes(2, "little")), (640, 360))
        self.assertIsNone(image_size(b"<html>not an image</html>"))

    def test_only_photo_sized_images_qualify(self):
        # The real sizes: Construction Kenya's logo, The Star's icon, KBC's advert; then story photos.
        for size in ((188, 60), (192, 192), (320, 267), (1200, 300), (300, 900), None):
            self.assertFalse(is_photo_size(size), size)
        for size in ((740, 410), (1200, 675), (2560, 1621), (600, 800)):
            self.assertTrue(is_photo_size(size), size)

    def test_location_formatting_summarizes_when_over_five_locations(self):
        self.assertEqual(format_location_display(["Nairobi", "Kiambu"], ["Thika"]), "Nairobi · Kiambu · Thika")
        self.assertEqual(format_location_display([], []), "Kenya")
        self.assertEqual(
            format_location_display(["Nairobi", "Kiambu", "Machakos", "Nakuru", "Mombasa", "Kisumu"], []),
            "National · Kenya"
        )


class PipelineTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.repository = MemoryNewsRepository()
        self.source = source()
        await self.repository.upsert_source(self.source)

    async def test_exact_url_content_hash_and_title_duplicates_are_blocked(self):
        collector = SourceCollector(self.repository, Settings())
        first = CandidateArticle(source_id=self.source.id, source_url="https://source1.example.test/a?utm_source=x",
                                 source_title="Nairobi property update", clean_text="Property update text")
        saved, duplicate = await collector._store_candidate(self.source, first)
        self.assertFalse(duplicate)
        self.assertIsNotNone(saved)
        _, url_duplicate = await collector._store_candidate(self.source, first.model_copy(update={"source_url": "https://source1.example.test/a"}))
        self.assertTrue(url_duplicate)
        _, hash_duplicate = await collector._store_candidate(self.source, first.model_copy(update={"source_url": "https://source1.example.test/b"}))
        self.assertTrue(hash_duplicate)
        title_changed = first.model_copy(update={"source_url": "https://source1.example.test/c", "clean_text": "different evidence", "source_title": "Nairobi property update!"})
        _, title_duplicate = await collector._store_candidate(self.source, title_changed)
        self.assertTrue(title_duplicate)

    async def test_expanded_source_pool_registration_preserves_canonical_existing_sources(self):
        pool_path = Path(__file__).resolve().parents[1] / "sources" / "real-estate-source-pool.json"
        legacy = Source(
            name="HassConsult Research", base_url="http://www.hassconsult.com/",
            source_type="research", trust_tier=2, fetch_method="html",
            schedule_minutes=90, active=True,
            parser_config={"discovery_url": "https://www.hassconsult.com/hassindex"},
        )
        await self.repository.upsert_source(legacy)

        registered = await register_sources_from_json(
            self.repository, str(pool_path), activate=True,
            names={"The Hass Property Index"},
        )

        self.assertEqual(len(registered), 1)
        self.assertEqual(registered[0].id, legacy.id)
        self.assertEqual(registered[0].name, "The Hass Property Index")
        self.assertEqual(registered[0].base_url, "https://hassconsult.com")
        self.assertTrue(registered[0].active)
        self.assertNotEqual(registered[0].fetch_method, "manual")
        self.assertEqual(registered[0].schedule_minutes, 240)
        self.assertIn("discovery_url", registered[0].parser_config)
        self.assertEqual(
            registered[0].parser_config["registry_metadata"]["canonical_domain"],
            "hassconsult.com",
        )
        self.assertEqual(len(await self.repository.list_sources()), 2)

    async def test_expanded_source_pool_keeps_every_candidate_active(self):
        pool_path = Path(__file__).resolve().parents[1] / "sources" / "real-estate-source-pool.json"
        entries = json.loads(pool_path.read_text(encoding="utf-8"))
        self.assertEqual(len(entries), 100)
        registered = await register_sources_from_json(
            self.repository, str(pool_path), activate=True,
        )

        self.assertEqual(len(registered), 100)
        self.assertEqual(len({canonical_domain(source.base_url) for source in registered}), 100)
        self.assertTrue(all(source.active for source in registered))
        self.assertTrue(all(source.fetch_method != "manual" for source in registered))
        self.assertTrue(all(source.parser_config.get("discovery_url") for source in registered))
        self.assertTrue(all(
            source.parser_config["registry_metadata"]["source_url"] == source.base_url
            for source in registered
        ))

    async def test_registry_deduplicates_www_variants_and_syncs_deactivation(self):
        existing = Source(
            name="Existing source", base_url="https://www.example.test/",
            trust_tier=2, fetch_method="rss", schedule_minutes=60, active=True,
        )
        await self.repository.upsert_source(existing)
        payload = [
            {
                "name": "Configured source", "base_url": "https://example.test",
                "source_type": "news", "trust_tier": 2, "fetch_method": "rss",
                "schedule_minutes": 60, "active": False, "parser_config": {"discovery_url": "https://example.test/feed"},
                "failure_category": "blocked_403", "last_error": "blocked_403: HTTP 403",
                "consecutive_failures": 1,
                "last_failed_fetch_at": datetime.now(timezone.utc).isoformat(),
            },
            {
                "name": "Duplicate domain", "base_url": "http://www.example.test/",
                "source_type": "news", "trust_tier": 2, "fetch_method": "rss",
                "schedule_minutes": 60, "active": True, "parser_config": {"discovery_url": "http://www.example.test/feed"},
            },
        ]
        with tempfile.TemporaryDirectory() as temp_dir:
            registry_path = Path(temp_dir) / "duplicate-source-registry.json"
            registry_path.write_text(json.dumps(payload), encoding="utf-8")
            registered = await register_sources_from_json(self.repository, str(registry_path))
        self.assertEqual(len(registered), 1)
        self.assertEqual(registered[0].id, existing.id)
        self.assertFalse(registered[0].active)
        self.assertEqual(registered[0].failure_category, "blocked_403")
        self.assertEqual(registered[0].consecutive_failures, 1)
        self.assertEqual(len(await self.repository.list_sources()), 2)

    async def test_registry_audit_reports_unregistered_and_unverified_sources(self):
        await self.repository.upsert_source(self.source.model_copy(update={"active": False}))
        registered = Source(
            name="Known but unverified", base_url="https://known.example.test",
            trust_tier=2, fetch_method="rss", schedule_minutes=60, active=True,
        )
        unlisted = Source(
            name="Unlisted active source", base_url="https://unlisted.example.test",
            trust_tier=2, fetch_method="rss", schedule_minutes=60, active=True,
        )
        await self.repository.upsert_source(registered)
        await self.repository.upsert_source(unlisted)
        with tempfile.TemporaryDirectory() as temp_dir:
            registry_path = Path(temp_dir) / "sources"
            registry_path.mkdir()
            (registry_path / "registry.json").write_text(json.dumps([{
                "name": "Known but unverified", "base_url": registered.base_url,
                "fetch_method": "rss", "active": True,
            }]), encoding="utf-8")

            result = await audit_source_registry(self.repository, registry_path)

        self.assertEqual(result["database_source_count"], 3)
        self.assertEqual(result["database_active_count"], 2)
        self.assertEqual(result["database_active_web_count"], 2)
        self.assertEqual(sum(result["active_web_sources_by_group"].values()), 2)
        self.assertEqual(result["registry_domains_not_registered"], [])
        self.assertEqual(
            result["active_database_sources_not_in_registry"],
            [{
                "source_id": str(unlisted.id),
                "name": "Unlisted active source",
                "domain": "unlisted.example.test",
            }],
        )
        self.assertEqual(
            result["active_database_sources_without_verified_registry_endpoint"],
            [{
                "source_id": str(registered.id),
                "name": "Known but unverified",
                "domain": "known.example.test",
            }],
        )
        self.assertEqual(
            result["active_registry_sources_without_verified_endpoint"],
            [{"name": "Known but unverified", "domain": "known.example.test"}],
        )

    def test_registry_sql_dry_run_preserves_explicit_activation(self):
        sql = make_upsert_sql([{
            "name": "Unverified source",
            "base_url": "https://unverified.example.test",
            "source_type": "news",
            "trust_tier": 2,
            "fetch_method": "rss",
            "schedule_minutes": 60,
            "active": True,
            "parser_config": {
                "discovery_url": "https://unverified.example.test",
                "verification": {
                    "url": "https://stale.example.test/feed",
                    "http_status": 200,
                    "item_count": 5,
                    "method_used": "rss",
                },
            },
        }])

        self.assertIn("60, TRUE,", sql)

    async def test_collection_processes_all_133_due_sources_without_deferring(self):
        collector = SourceCollector(self.repository, Settings())
        await self.repository.upsert_source(self.source.model_copy(update={"active": False}))
        configured = [
            Source(
                name=f"Capacity source {index}",
                base_url=f"https://capacity{index}.example.test/",
                trust_tier=2, fetch_method="rss", schedule_minutes=30, active=True,
            )
            for index in range(133)
        ]
        for configured_source in configured:
            await self.repository.upsert_source(configured_source)

        attempted: list[str] = []

        async def collect_source(configured_source):
            attempted.append(configured_source.name)
            return {
                "sources_successful": 1, "sources_failed": 0, "candidates": 0,
                "new_items": 0, "duplicates": 0, "new_item_ids": [],
            }

        collector.collect_source = collect_source  # type: ignore[method-assign]
        collector._is_due = staticmethod(lambda _source: True)  # type: ignore[method-assign]
        result = await collector.collect_due_sources()

        self.assertEqual(result["sources_active"], 133)
        self.assertEqual(result["sources_due"], 133)
        self.assertEqual(result["sources_attempted"], 133)
        self.assertEqual(result["sources_deferred"], 0)
        self.assertEqual(len(attempted), 133)

    async def test_same_source_name_on_another_domain_is_not_overwritten(self):
        pool_path = Path(__file__).resolve().parents[1] / "sources" / "real-estate-source-pool.json"
        existing = Source(
            name="People Daily", base_url="https://peopledaily.digital",
            source_type="news", trust_tier=2, fetch_method="html",
            schedule_minutes=60, active=True,
        )
        await self.repository.upsert_source(existing)

        registered = await register_sources_from_json(
            self.repository, str(pool_path), names={"People Daily"},
        )

        self.assertEqual(registered[0].base_url, "https://pd.co.ke")
        self.assertEqual((await self.repository.get_source(existing.id)).base_url, "https://peopledaily.digital")
        self.assertEqual(
            [source.name for source in await self.repository.list_sources()].count("People Daily"),
            2,
        )

    async def test_html_discovery_rejects_documents_and_non_article_paths(self):
        collector = SourceCollector(self.repository, Settings())
        body = """
        <html><body>
          <a href="/story/real-estate-update">Real estate update</a>
          <a href="/cdn-cgi/l/email-protection/abc">Contact</a>
          <a href="/wp-content/uploads/report.pdf">Annual report</a>
          <a href="/category/real-estate">Real estate</a>
          <a href="/sponsored">Sponsored</a>
        </body></html>
        """
        candidates, rejected = collector._parse_html_discovery(self.source, body, self.source.base_url)
        self.assertEqual([candidate.source_url for candidate in candidates],
                         ["https://source1.example.test/story/real-estate-update"])
        self.assertEqual(rejected, 4)

    async def test_source_hosts_are_normalized_without_allowing_external_hosts(self):
        configured = Source(
            name="People Daily", base_url="https://peopledaily.digital.",
            trust_tier=2, fetch_method="html", schedule_minutes=30, active=True,
            parser_config={"allowed_hosts": ["www.peopledaily.digital"]},
        )
        collector = SourceCollector(self.repository, Settings())
        self.assertTrue(collector._is_allowed_source_url(configured, "https://WWW.PeopleDaily.Digital./story"))
        self.assertTrue(collector._is_allowed_source_url(configured, "https://peopledaily.digital/story"))
        self.assertFalse(collector._is_allowed_source_url(configured, "https://evil.example/story"))

    async def test_people_daily_uses_verified_feed_and_explicit_canonical_hosts(self):
        pool_path = Path(__file__).resolve().parents[1] / "sources" / "real-estate-source-pool.json"
        entries = json.loads(pool_path.read_text(encoding="utf-8"))
        configured = next(entry for entry in entries if entry["name"] == "People Daily")
        people_daily = Source(**configured)

        self.assertEqual(people_daily.parser_config["discovery_url"], "https://peopledaily.digital/feed")
        self.assertIn("peopledaily.digital", people_daily.parser_config["allowed_hosts"])
        self.assertTrue(SourceCollector._is_allowed_source_url(
            people_daily, "https://www.pd.co.ke/story",
        ))
        self.assertTrue(SourceCollector._is_allowed_source_url(
            people_daily, "https://peopledaily.digital/feed",
        ))
        self.assertFalse(SourceCollector._is_allowed_source_url(
            people_daily, "https://unapproved.example/story",
        ))

    async def test_source_pool_uses_verified_lapsset_feed_and_explicit_html_fallbacks(self):
        pool_path = Path(__file__).resolve().parents[1] / "sources" / "real-estate-source-pool.json"
        entries = {
            entry["name"]: entry
            for entry in json.loads(pool_path.read_text(encoding="utf-8"))
        }
        self.assertEqual(
            entries["LAPSSET Corridor Authority"]["parser_config"]["discovery_url"],
            "https://www.lapsset.go.ke/feed/",
        )
        self.assertEqual(
            entries["State Dept for Housing & Urban Development"]["parser_config"]["html_discovery_url"],
            "https://housingandurban.go.ke/news",
        )
        self.assertEqual(
            entries["The Citizen Tanzania"]["parser_config"]["html_discovery_url"],
            "https://www.thecitizen.co.tz/tanzania",
        )
        self.assertTrue(
            entries["National Housing Corporation Kenya"]["parser_config"]["html_fallback"],
        )
        self.assertNotIn(
            "html_fallback",
            entries["Archstone Kenya"]["parser_config"],
        )
        for configured in entries.values():
            if configured["fetch_method"] not in {"rss", "atom"}:
                continue
            parser_config = configured.get("parser_config", {})
            feed_urls = parser_config.get("feed_urls") or parser_config.get("urls") or []
            endpoint = parser_config.get("discovery_url") or (
                feed_urls[0] if feed_urls else configured["base_url"]
            )
            self.assertRegex(
                urlparse(endpoint).path.lower(),
                r"(feed|rss|atom|index\.xml|\.xml)",
                f"{configured['name']} uses an HTML page as an RSS endpoint",
            )

    async def test_allowed_hosts_include_apex_www_and_explicit_domains(self):
        configured = Source(
            name="Configured source", base_url="https://news.example.test", trust_tier=2,
            fetch_method="rss", schedule_minutes=30,
            parser_config={"allowed_hosts": ["archive.partner.example"]},
        )
        self.assertTrue(SourceCollector._is_allowed_source_url(configured, "https://www.news.example.test/feed"))
        self.assertTrue(SourceCollector._is_allowed_source_url(configured, "https://other.example.test/story"))
        self.assertTrue(SourceCollector._is_allowed_source_url(configured, "https://archive.partner.example/story"))
        self.assertFalse(SourceCollector._is_allowed_source_url(configured, "https://news.example.attacker.test/story"))

    async def test_allowed_hosts_include_subdomains_but_reject_lookalike_suffixes(self):
        configured = Source(
            name="WASREB", base_url="https://wasreb.go.ke", trust_tier=1,
            fetch_method="html", schedule_minutes=30,
        )
        self.assertTrue(SourceCollector._is_allowed_source_url(
            configured, "https://wimis.wasreb.go.ke/news",
        ))
        self.assertTrue(SourceCollector._is_allowed_source_url(
            configured, "https://api.wimis.wasreb.go.ke/news",
        ))
        self.assertFalse(SourceCollector._is_allowed_source_url(
            configured, "https://wasreb.go.ke.attacker.example/news",
        ))

    async def test_parent_domain_allowlisting_handles_common_country_suffixes_safely(self):
        configured = Source(
            name="Kenya Law", base_url="https://new.kenyalaw.org", trust_tier=1,
            fetch_method="html", schedule_minutes=30,
        )
        self.assertTrue(SourceCollector._is_allowed_source_url(
            configured, "https://kenyalaw.org/case",
        ))
        self.assertTrue(SourceCollector._is_allowed_source_url(
            configured, "https://www.kenyalaw.org/case",
        ))

        shared_hosting = Source(
            name="Hosted source", base_url="https://tenant.github.io",
            trust_tier=1, fetch_method="html", schedule_minutes=30,
        )
        self.assertTrue(SourceCollector._is_allowed_source_url(
            shared_hosting, "https://docs.tenant.github.io/story",
        ))
        self.assertFalse(SourceCollector._is_allowed_source_url(
            shared_hosting, "https://other-tenant.github.io/story",
        ))

    async def test_robots_fetch_uses_source_hosts_for_redirect_guard(self):
        collector = SourceCollector(self.repository, Settings())
        captured = {}

        class RobotsResponse:
            def __enter__(self):
                return self

            def __exit__(self, *_args):
                return None

            def read(self, _limit):
                return b"User-agent: *\nAllow: /\n"

        class RobotsOpener:
            def open(self, request, timeout):
                captured["url"] = request.full_url
                captured["timeout"] = timeout
                return RobotsResponse()

        def build_opener(*handlers):
            captured["redirect_guard"] = handlers[-1]
            return RobotsOpener()

        with patch("app.collector.build_opener", side_effect=build_opener):
            self.assertTrue(await collector._robots_allowed(
                self.source, "https://source1.example.test/feed",
            ))

        self.assertEqual(captured["url"], "https://source1.example.test/robots.txt")
        self.assertEqual(captured["timeout"], 10)
        self.assertIn("example.test", captured["redirect_guard"].hosts)
        self.assertTrue(SourceCollector._hostname_allowed(
            "source1.example.test", captured["redirect_guard"].hosts,
        ))
        with self.assertRaises(CollectionFailure):
            captured["redirect_guard"].redirect_request(
                None, None, 302, "Found", {}, "https://outside.example/robots.txt",
            )

    async def test_http_client_uses_configured_identifiable_scraper_headers(self):
        collector = SourceCollector(
            self.repository,
            Settings(fetch_user_agent="VaRoomNewsBotTest/1.0 (+https://varoom.co.ke)"),
        )
        client = await collector._get_client()
        try:
            self.assertEqual(
                client.headers["User-Agent"],
                "VaRoomNewsBotTest/1.0 (+https://varoom.co.ke)",
            )
            self.assertIn("en-KE", client.headers["Accept-Language"])
        finally:
            await collector.close()

    def test_failure_classifier_recognizes_all_source_failure_categories(self):
        cases = (
            "blocked_403", "tls_error", "dns_error", "timeout", "http_404",
            "http_4xx", "http_5xx", "invalid_feed_xml", "network_error",
            "parse_error", "not_allowed_host", "no_feed_found", "robots_disallowed",
        )
        for category in cases:
            with self.subTest(category=category):
                self.assertEqual(
                    SourceCollector.classify_failure(CollectionFailure(category, category)),
                    category,
                )
        self.assertEqual(
            SourceCollector.classify_failure(
                CollectionFailure("upstream_5xx", "robots.txt returned HTTP 503"),
            ),
            "http_5xx",
        )

    def test_database_failure_category_allowlist_covers_collector_categories(self):
        migration = (
            Path(__file__).parents[1]
            / "supabase/migrations/20261006_000001_expand_source_failure_categories.sql"
        ).read_text(encoding="utf-8")
        allowed = set(re.findall(r"'([a-z0-9_]+)'", migration))
        self.assertTrue(FAILURE_CATEGORIES.issubset(allowed))

    async def test_rss_parser_accepts_valid_recent_feed_and_classifies_malformed_or_html_bodies(self):
        collector = SourceCollector(self.repository, Settings())
        valid_feed = """<?xml version="1.0"?>
        <rss version="2.0"><channel><item>
          <title>Nairobi housing plan announced</title>
          <link>https://source1.example.test/nairobi-housing-plan</link>
          <pubDate>Mon, 05 Oct 2026 08:00:00 GMT</pubDate>
          <description>Recent housing update</description>
        </item></channel></rss>"""
        candidates = collector._parse_feed(self.source, valid_feed, self.source.base_url)
        self.assertEqual(len(candidates), 1)
        self.assertEqual(candidates[0].source_published_at.date().isoformat(), "2026-10-05")

        for body in ("<rss><channel><item><title>broken", "<html><body>Home page</body></html>"):
            with self.subTest(body=body):
                with self.assertRaises(CollectionFailure) as raised:
                    collector._parse_feed(self.source, body, self.source.base_url)
                self.assertEqual(raised.exception.category, "invalid_feed_xml")
        self.assertEqual(
            SourceCollector.classify_failure(ET.ParseError("syntax error")),
            "invalid_feed_xml",
        )

    async def test_rss_discovery_uses_configured_html_fallback_without_leaving_host(self):
        configured = self.source.model_copy(update={
            "fetch_method": "rss",
            "parser_config": {
                "discovery_url": "https://source1.example.test/feed",
                "html_fallback": True,
                "html_discovery_url": "https://source1.example.test/news",
            },
        })
        collector = SourceCollector(self.repository, Settings())
        calls = []
        html = (
            "<html><body><a href='/story/nairobi-housing-plan'>"
            "Nairobi housing plan announced</a></body></html>"
        )

        async def fetch(_source, url, **_kwargs):
            calls.append(url)
            return "<html><body>not xml</body></html>" if url.endswith("/feed") else html

        collector._fetch = fetch  # type: ignore[method-assign]
        candidates, used_fallback, rejected = await collector._discover_feed(
            configured, configured.parser_config["discovery_url"],
        )
        self.assertTrue(used_fallback)
        self.assertEqual(rejected, 0)
        self.assertEqual(calls, [
            "https://source1.example.test/feed",
            "https://source1.example.test",
            "https://source1.example.test/news",
        ])
        self.assertEqual(
            candidates[0].source_url,
            "https://source1.example.test/story/nairobi-housing-plan",
        )

    async def test_rss_homepage_discovers_and_uses_alternate_feed(self):
        configured = self.source.model_copy(update={
            "fetch_method": "rss",
            "parser_config": {"discovery_url": self.source.base_url},
        })
        collector = SourceCollector(self.repository, Settings())
        calls = []
        homepage = (
            '<html><head><link rel="alternate" type="application/rss+xml" '
            'href="/news/feed.xml"></head></html>'
        )
        feed = """<rss><channel><item>
          <title>Nairobi housing plan announced</title>
          <link>https://source1.example.test/story/housing-plan</link>
          <pubDate>Mon, 05 Oct 2026 08:00:00 GMT</pubDate>
          <description>New development announced</description>
        </item></channel></rss>"""

        async def fetch(_source, url, **_kwargs):
            calls.append(url)
            return homepage if url == self.source.base_url else feed

        collector._fetch = fetch  # type: ignore[method-assign]
        candidates, used_html_fallback, rejected = await collector._discover_feed(
            configured, configured.parser_config["discovery_url"],
        )

        self.assertEqual(calls, [
            "https://source1.example.test",
            "https://source1.example.test/news/feed.xml",
        ])
        self.assertFalse(used_html_fallback)
        self.assertEqual(rejected, 0)
        self.assertEqual(candidates[0].source_url, "https://source1.example.test/story/housing-plan")

    async def test_html_source_prefers_declared_alternate_feed_before_dom_fallback(self):
        configured = self.source.model_copy(update={"fetch_method": "html"})
        collector = SourceCollector(self.repository, Settings())
        homepage = (
            '<html><head><link rel="alternate" type="application/atom+xml" '
            'href="/updates.atom"></head><body><a href="/story/old">'
            "Fallback story</a></body></html>"
        )
        feed = """<feed xmlns="http://www.w3.org/2005/Atom"><entry>
          <title>Nairobi housing plan announced</title>
          <link href="https://source1.example.test/story/housing-plan"/>
          <updated>2026-10-05T08:00:00Z</updated>
          <summary>Housing development announcement</summary>
        </entry></feed>"""
        calls = []

        async def fetch(_source, url, **_kwargs):
            calls.append(url)
            return homepage if url == self.source.base_url else feed

        collector._fetch = fetch  # type: ignore[method-assign]
        candidates, rejected = await collector._discover_html(
            configured, homepage, self.source.base_url,
        )

        self.assertEqual(calls, [
            "https://source1.example.test/updates.atom",
        ])
        self.assertEqual(rejected, 0)
        self.assertEqual(candidates[0].source_url, "https://source1.example.test/story/housing-plan")

    def test_retry_after_is_bounded_for_429_and_server_errors(self):
        response = httpx.Response(429, headers={"Retry-After": "60"})

        self.assertEqual(SourceCollector._retry_delay(response, attempt=0), 10)
        self.assertEqual(SourceCollector._retry_delay(httpx.Response(503), attempt=2), 2)

    async def test_fetch_retries_429_before_succeeding(self):
        class FakeResponse:
            is_redirect = False

            def __init__(self, status_code, headers, body=b""):
                self.status_code = status_code
                self.headers = headers
                self.body = body

            async def aiter_bytes(self):
                yield self.body

        class FakeStream:
            def __init__(self, response):
                self.response = response

            async def __aenter__(self):
                return self.response

            async def __aexit__(self, *_args):
                return None

        class FakeClient:
            def __init__(self):
                self.responses = [
                    FakeResponse(429, {"retry-after": "1"}),
                    FakeResponse(200, {"content-type": "application/rss+xml"}, b"<rss/>"),
                ]

            def stream(self, *_args):
                return FakeStream(self.responses.pop(0))

        collector = SourceCollector(self.repository, Settings(fetch_retry_attempts=2))
        client = FakeClient()
        sleeps = []

        async def allowed(_source, _url):
            return True

        async def no_wait(_origin):
            return None

        async def get_client():
            return client

        async def record_sleep(delay):
            sleeps.append(delay)

        collector._robots_allowed = allowed  # type: ignore[method-assign]
        collector._wait_for_origin = no_wait  # type: ignore[method-assign]
        collector._get_client = get_client  # type: ignore[method-assign]
        with patch("app.collector.asyncio.sleep", new=record_sleep):
            body = await collector._fetch(
                self.source, f"{self.source.base_url}/feed",
            )

        self.assertEqual(body, "<rss/>")
        self.assertEqual(sleeps, [1.0])

    async def test_article_uses_http_last_modified_if_source_date_is_missing(self):
        collector = SourceCollector(self.repository, Settings())
        url = f"{self.source.base_url}/story/housing-plan"
        fallback_date = datetime(2026, 10, 5, 8, tzinfo=timezone.utc)

        async def fetch(_source, _url, **_kwargs):
            collector._last_modified_by_url[url] = fallback_date
            return "<html><body>Housing update</body></html>"

        collector._fetch = fetch  # type: ignore[method-assign]
        with patch(
            "app.collector.trafilatura.extract",
            return_value="A housing project was announced in Nairobi. " * 10,
        ), patch("app.collector.trafilatura.extract_metadata", return_value=None):
            article = await collector._fetch_article(self.source, url)

        self.assertEqual(article.source_published_at, fallback_date)

    async def test_http_403_404_and_robots_disallow_are_distinct_and_not_retried(self):
        class FakeResponse:
            def __init__(self, status_code):
                self.status_code = status_code
                self.is_redirect = False
                self.headers = {}

        class FakeStream:
            def __init__(self, response):
                self.response = response

            async def __aenter__(self):
                return self.response

            async def __aexit__(self, *_args):
                return None

        class FakeClient:
            def __init__(self, status_code):
                self.status_code = status_code
                self.calls = 0

            def stream(self, *_args):
                self.calls += 1
                return FakeStream(FakeResponse(self.status_code))

        async def no_wait(_origin):
            return None

        for status_code, expected_category in (
            (403, "blocked_403"), (404, "http_404"), (503, "http_5xx"),
        ):
            with self.subTest(status_code=status_code):
                collector = SourceCollector(self.repository, Settings(fetch_retry_attempts=1))
                fake_client = FakeClient(status_code)

                async def allowed(_source, _url):
                    return True

                async def get_client():
                    return fake_client

                collector._robots_allowed = allowed  # type: ignore[method-assign]
                collector._wait_for_origin = no_wait  # type: ignore[method-assign]
                collector._get_client = get_client  # type: ignore[method-assign]
                with self.assertRaises(CollectionFailure) as raised:
                    await collector._fetch(self.source, f"{self.source.base_url}/feed")
                self.assertEqual(raised.exception.category, expected_category)
                self.assertEqual(fake_client.calls, 1)

        collector = SourceCollector(self.repository, Settings())

        async def disallowed(_source, _url):
            return False

        collector._robots_allowed = disallowed  # type: ignore[method-assign]
        with self.assertRaises(CollectionFailure) as raised:
            await collector._fetch(self.source, f"{self.source.base_url}/feed")
        self.assertEqual(raised.exception.category, "robots_disallowed")

    async def test_fetch_rejects_redirects_to_unconfigured_hosts(self):
        class RedirectResponse:
            status_code = 302
            is_redirect = True
            headers = {"location": "https://outside.example/story"}

        class FakeStream:
            async def __aenter__(self):
                return RedirectResponse()

            async def __aexit__(self, *_args):
                return None

        class FakeClient:
            calls = 0

            def stream(self, *_args):
                self.calls += 1
                return FakeStream()

        collector = SourceCollector(self.repository, Settings())
        client = FakeClient()

        async def allowed(_source, _url):
            return True

        async def no_wait(_origin):
            return None

        async def get_client():
            return client

        collector._robots_allowed = allowed  # type: ignore[method-assign]
        collector._wait_for_origin = no_wait  # type: ignore[method-assign]
        collector._get_client = get_client  # type: ignore[method-assign]
        with self.assertRaises(CollectionFailure) as raised:
            await collector._fetch(self.source, f"{self.source.base_url}/feed")
        self.assertEqual(raised.exception.category, "not_allowed_host")
        self.assertEqual(client.calls, 1)

    async def test_robots_dns_failure_is_classified_and_persisted_as_source_failure(self):
        class FailedOpener:
            def open(self, *_args, **_kwargs):
                raise URLError(socket.gaierror("temporary failure in name resolution"))

        collector = SourceCollector(self.repository, Settings())

        async def no_wait(_origin):
            return None

        collector._wait_for_origin = no_wait  # type: ignore[method-assign]
        with patch("app.collector.build_opener", return_value=FailedOpener()):
            with self.assertRaises(CollectionFailure) as raised:
                await collector._robots_allowed(self.source, f"{self.source.base_url}/feed")
        self.assertEqual(raised.exception.category, "dns_error")

    async def test_robots_http_403_is_reported_as_robots_disallowed_with_status(self):
        class FailedOpener:
            def open(self, *_args, **_kwargs):
                raise HTTPError(
                    "https://source1.example.test/robots.txt", 403, "Forbidden", {}, None,
                )

        collector = SourceCollector(self.repository, Settings())

        async def no_wait(_origin):
            return None

        collector._wait_for_origin = no_wait  # type: ignore[method-assign]
        with patch("app.collector.build_opener", return_value=FailedOpener()):
            with self.assertRaises(CollectionFailure) as raised:
                await collector._robots_allowed(self.source, f"{self.source.base_url}/feed")
        self.assertEqual(raised.exception.category, "robots_disallowed")
        self.assertIn("HTTP 403", str(raised.exception))

    async def test_transient_source_failures_are_backed_off_and_404s_are_retried_weekly(self):
        now = datetime.now(timezone.utc)
        collector = SourceCollector(self.repository, Settings())

        for category, delay, expected_due in (
            ("robots_disallowed", timedelta(hours=1), False),
            ("blocked_403", timedelta(hours=1), False),
            ("dns_error", timedelta(hours=1), False),
            ("http_404", timedelta(days=6), False),
            ("http_404", timedelta(days=8), True),
        ):
            with self.subTest(category=category, delay=delay):
                source_record = source().model_copy(update={
                    "last_failed_fetch_at": now - delay,
                    "failure_category": category,
                    "consecutive_failures": 1,
                })
                self.assertEqual(collector._is_due(source_record), expected_due)

    async def test_timeout_is_persisted_as_source_failure(self):
        collector = SourceCollector(self.repository, Settings())

        async def hang(_collector, _source):
            await asyncio.sleep(10)

        with patch("app.collector.SOURCE_HARD_TIMEOUT_SECONDS", 0.001), patch.object(
            SourceCollector, "_collect_source", new=hang,
        ):
            result = await collector.collect_source(self.source)

        stored = await self.repository.get_source(self.source.id)
        self.assertEqual(result["sources_failed"], 1)
        self.assertEqual(
            result["source_failures"],
            [{"name": self.source.name, "category": "timeout"}],
        )
        self.assertEqual(stored.failure_category, "timeout")

    async def test_source_failure_does_not_abort_collection_job(self):
        good_source = source(tier=2)
        await self.repository.upsert_source(good_source)
        candidate = CandidateArticle(
            source_id=good_source.id,
            source_url="https://source2.example.test/nairobi-housing-plan",
            source_title="Nairobi housing plan announced by county",
            source_published_at=published_days_ago(1),
            clean_text=(
                "The county announced a new housing plan in Nairobi to support property "
                "development, improve access to homes, and expand infrastructure. " * 8
            ),
        )

        async def discover(_collector, configured_source):
            if configured_source.id == self.source.id:
                raise CollectionFailure("blocked_403", "HTTP 403 response")
            return [candidate]

        async def materialise(_collector, _source, discovered_candidate):
            return discovered_candidate

        with patch.object(SourceCollector, "_discover", new=discover), patch.object(
            SourceCollector, "_materialise_article", new=materialise,
        ):
            result = await run_collection_job(
                self.repository, Settings(), RulesBasedNewsAnalyzer(),
            )

        self.assertEqual(result["sources_attempted"], 2)
        self.assertEqual(result["sources_failed"], 1)
        self.assertEqual(result["sources_successful"], 1)
        self.assertEqual(result["articles_inserted"], 1)
        self.assertEqual(result["collection_status"], "partial")
        self.assertEqual(
            result["source_failures"],
            [{"name": self.source.name, "category": "blocked_403"}],
        )

    def test_sources_with_five_failures_use_six_hour_retry(self):
        collector = SourceCollector(self.repository, Settings())
        recent_failure = datetime.now(timezone.utc) - timedelta(hours=5)
        source_record = source().model_copy(update={
            "last_failed_fetch_at": recent_failure,
            "consecutive_failures": 5,
        })
        self.assertFalse(collector._is_due(source_record))
        source_record.last_failed_fetch_at = datetime.now(timezone.utc) - timedelta(hours=7)
        self.assertTrue(collector._is_due(source_record))

    async def test_article_classifier_rejects_indexes_documents_and_media(self):
        collector = SourceCollector(self.repository, Settings())
        rejected = (
            "/cdn-cgi/l/email-protection/x", "/videos/", "/entertainment/",
            "/farmkenya/podcasts", "/farmkenya/farmersmarket", "/games",
            "/sponsored/", "/category/real-estate", "/results/farms-and-small-holdings/",
            "/report.pdf", "/image.jpg", "/contact/",
        )
        for path in rejected:
            self.assertFalse(collector._is_likely_article_url(
                f"https://source1.example.test{path}", "A real title", self.source.base_url
            ), path)

    async def test_collection_result_reports_empty_success_and_article_rejections(self):
        collector = SourceCollector(self.repository, Settings())
        async def discover(_source):
            return ([], 3)
        collector._discover = discover  # type: ignore[method-assign]
        result = await collector.collect_due_sources()
        self.assertEqual(result["sources_successful"], 1)
        self.assertEqual(result["articles_rejected"], 3)
        self.assertEqual(result["articles_parsed"], 0)
        from app.jobs import _collection_status
        self.assertEqual(_collection_status({
            "sources_attempted": 1, "sources_failed": 0, "articles_parsed": 0,
        }), "empty")

    async def test_supabase_get_retries_transient_read_timeouts(self):
        repository = SupabaseNewsRepository(
            Settings(supabase_url="https://supabase.example.test", supabase_service_role_key="server-only")
        )

        class RetryingClient:
            def __init__(self):
                self.calls = 0

            async def request(self, method, url, **kwargs):
                self.calls += 1
                if self.calls < 3:
                    raise httpx.ReadTimeout("temporary read timeout")
                return httpx.Response(
                    200, json=[{"ok": True}],
                    request=httpx.Request(method, url),
                )

            async def aclose(self):
                return None

        client = RetryingClient()
        repository.client = client
        try:
            self.assertEqual(
                await repository._request("GET", "news_items", params={"limit": "2"}),
                [{"ok": True}],
            )
            self.assertEqual(client.calls, 3)
        finally:
            await repository.close()

    async def test_collection_persists_fetch_telemetry_and_returns_new_item_ids(self):
        collector = SourceCollector(self.repository, Settings())
        candidate = CandidateArticle(source_id=self.source.id, source_url="https://source1.example.test/digitisation",
                                     source_title="Land registry digitisation announced",
                                     source_published_at=published_days_ago(2),
                                     clean_text=("The ministry announced a land registry digitisation project in Nairobi, "
                                                 "with new online services for property owners and developers. " * 8))

        async def discover(_source):
            return [candidate]

        collector._discover = discover  # type: ignore[method-assign]
        result = await collector.collect_due_sources()
        self.assertEqual(result["new_items"], 1)
        self.assertEqual(len(result["new_item_ids"]), 1)
        self.assertEqual(len(self.repository.fetch_runs), 1)
        self.assertEqual(next(iter(self.repository.fetch_runs.values()))["result"], "succeeded")

    async def test_source_group_selects_only_its_stable_bucket(self):
        for index in range(11):
            grouped_source = Source(
                name=f"Grouped source {index:02d}",
                base_url=f"https://grouped{index}.example.test",
                trust_tier=1, fetch_method="rss", schedule_minutes=30, active=True,
            )
            await self.repository.upsert_source(grouped_source)

        collector = SourceCollector(self.repository, Settings())
        seen: list[str] = []

        async def collect_source(grouped_source):
            seen.append(grouped_source.name)
            return {"candidates": 0, "new_items": 0, "duplicates": 0, "failures": 0, "new_item_ids": []}

        collector.collect_source = collect_source  # type: ignore[method-assign]
        result = await collector.collect_due_sources(source_group=3)

        expected = [
            configured.name
            for configured in await self.repository.list_sources(active_only=True)
            if SourceCollector._source_group(configured, 11) == 3
        ]
        self.assertEqual(result["sources_checked"], len(expected))
        self.assertEqual(set(seen), set(expected))

    async def test_wp_json_fetch_method_parses_dated_wordpress_posts(self):
        configured = self.source.model_copy(update={
            "fetch_method": "wp_json",
            "parser_config": {
                "discovery_url": "https://source1.example.test/wp-json/wp/v2/posts?per_page=10",
                "selectors": {
                    "title": "title.rendered", "url": "link", "published_date": ["date_gmt", "date"],
                    "content": "excerpt.rendered",
                },
            },
        })
        collector = SourceCollector(self.repository, Settings())

        async def fetch(_source, _url, **_kwargs):
            return json.dumps([{
                "id": 17,
                "link": "https://www.source1.example.test/land-registry-update",
                "date_gmt": "2026-09-20T10:00:00",
                "title": {"rendered": "Land registry update"},
                "excerpt": {"rendered": "The ministry announced a land registry update."},
            }])

        collector._fetch = fetch  # type: ignore[method-assign]
        candidates, rejected, blocked = await collector._discover(configured)
        self.assertEqual((rejected, blocked), (0, 0))
        self.assertEqual(len(candidates), 1)
        self.assertEqual(candidates[0].external_post_id, "17")
        self.assertEqual(candidates[0].source_published_at.date().isoformat(), "2026-09-20")

    async def test_rss_and_sitemap_fetch_methods_filter_urls_by_source_host(self):
        collector = SourceCollector(self.repository, Settings())
        responses = {
            "rss": (
                "https://source1.example.test/feed",
                "<rss><channel><item><title>Land registry project</title>"
                "<link>/land-registry-project</link>"
                "<pubDate>Sun, 20 Sep 2026 10:00:00 GMT</pubDate></item></channel></rss>",
            ),
            "sitemap": (
                "https://source1.example.test/sitemap.xml",
                "<urlset><url><loc>https://source1.example.test/land-registry-project</loc>"
                "<lastmod>2026-09-20</lastmod></url></urlset>",
            ),
        }
        for method, (url, body) in responses.items():
            with self.subTest(method=method):
                configured = self.source.model_copy(update={
                    "fetch_method": method,
                    "parser_config": {
                        "discovery_url": url,
                        "selectors": {
                            "title": "title", "url": "link",
                            "published_date": ["pubDate", "published", "updated"],
                            "content": ["description", "summary"],
                        } if method == "rss" else {"url": "loc"},
                    },
                })

                async def fetch(_source, _url, **_kwargs):
                    return body

                collector._fetch = fetch  # type: ignore[method-assign]
                candidates, rejected, blocked = await collector._discover(configured)
                self.assertEqual((rejected, blocked), (0, 0))
                self.assertEqual(len(candidates), 1)
                self.assertEqual(candidates[0].source_url, "https://source1.example.test/land-registry-project")

    async def test_scheduled_job_processes_and_publishes_a_safe_new_item(self):
        candidate = CandidateArticle(source_id=self.source.id, source_url="https://source1.example.test/safe-update",
                                     source_title="Land registry digitisation update",
                                     source_published_at=published_days_ago(2),
                                     clean_text=("The ministry announced land registry digitisation in Nairobi, "
                                                 "adding online services for property owners and developers. " * 8))

        async def discover(_collector, _source):
            return [candidate]

        with patch.object(SourceCollector, "_discover", new=discover):
            result = await run_collection_job(self.repository, Settings())
        self.assertEqual(result["sources_active"], 1)
        self.assertEqual(result["sources_due"], 1)
        self.assertEqual(result["sources_attempted"], 1)
        self.assertEqual(result["sources_deferred"], 0)
        self.assertEqual(result["new_items"], 1)
        self.assertEqual(result["processed"], 1)
        self.assertEqual(result["published"], 1)

    async def test_scheduled_job_logs_and_counts_item_processing_failures(self):
        candidate = CandidateArticle(
            source_id=self.source.id,
            source_url="https://source1.example.test/processing-failure",
            source_title="Land registry digitisation update",
            source_published_at=published_days_ago(2),
            clean_text=(
                "The ministry announced land registry digitisation in Nairobi, "
                "adding online services for property owners and developers. " * 8
            ),
        )

        class FailingAnalyzer:
            async def analyse(self, _item, _source):
                raise RuntimeError("Analyzer unavailable")

        async def discover(_collector, _source):
            return [candidate]

        with patch.object(SourceCollector, "_discover", new=discover):
            with self.assertLogs("app.jobs", level="ERROR") as captured:
                result = await run_collection_job(
                    self.repository, Settings(), analyzer=FailingAnalyzer(),
                )

        self.assertEqual(result["processing_failures"], 1)
        self.assertEqual(result["processed"], 0)
        self.assertIn("error_type=RuntimeError", captured.output[0])
        self.assertIn("item_id=", captured.output[0])
        item = await self.repository.find_by_canonical_url(candidate.source_url)
        self.assertIsNotNone(item)
        self.assertEqual(item.review_status, ReviewStatus.FAILED)

    async def test_safe_items_are_released_one_hour_apart(self):
        candidates = [
            CandidateArticle(source_id=self.source.id, source_url=f"https://source1.example.test/safe-{index}",
                             source_title=("Land registry digitisation update in Nairobi"
                                           if index == 0 else "County housing construction permits in Mombasa"),
                             source_published_at=published_days_ago(2),
                             clean_text=(("The ministry announced land registry digitisation in Nairobi, "
                                           "adding online services for property owners and developers. " * 8)
                                         if index == 0 else
                                         ("The county approved housing construction permits in Mombasa, "
                                          "enabling developers to begin work on new residential homes. " * 8)))
            for index in range(2)
        ]

        async def discover(_collector, _source):
            return candidates

        with patch.object(SourceCollector, "_discover", new=discover):
            result = await run_collection_job(self.repository, Settings())

        items = sorted(await self.repository.list_items(), key=lambda item: item.source_url)
        self.assertEqual(result["published"], 1)
        self.assertEqual(items[0].review_status, ReviewStatus.PUBLISHED)
        self.assertEqual(items[1].review_status, ReviewStatus.APPROVED)
        self.assertIsNotNone(items[1].scheduled_at)
        self.assertEqual(items[1].scheduled_at - items[0].published_at, timedelta(hours=1))

    async def test_verified_source_seed_is_idempotent(self):
        first = await upsert_official_lands_source(self.repository, activate=True)
        second = await upsert_official_lands_source(self.repository, activate=True)
        self.assertTrue(first.active)
        self.assertEqual(first.id, second.id)
        self.assertEqual(len(await self.repository.list_sources()), 2)

    async def test_regulatory_statuses_preserve_source_meaning(self):
        analyzer = RulesBasedNewsAnalyzer()
        cases = {
            "Government proposes a land rates change.": RegulatoryStatus.PROPOSED,
            "Government proposes land rates that could be effective next year.": RegulatoryStatus.PROPOSED,
            "The county approved the housing plan.": RegulatoryStatus.APPROVED,
            "The Act is now in effect from 1 January.": RegulatoryStatus.EFFECTIVE,
            "Parliament rejected the bill.": RegulatoryStatus.REJECTED,
            "The regulation was amended today.": RegulatoryStatus.AMENDED,
        }
        for text, status in cases.items():
            item = NewsItem(source_id=self.source.id, source_url=f"https://source1.example.test/{status}", canonical_url=f"https://source1.example.test/{status}",
                            source_title=text, clean_text=text, source_tier=1, content_hash=content_hash(text))
            analysis = await analyzer.analyse(item, self.source)
            self.assertEqual(analysis.regulatory_status, status)

    async def test_relevance_covers_property_topics_and_rejects_general_news(self):
        analyzer = RulesBasedNewsAnalyzer()
        relevant = NewsItem(source_id=self.source.id, source_url="https://source1.example.test/land", canonical_url="https://source1.example.test/land",
                            source_title="Land registration digitisation", clean_text="Land registry digitisation update in Nairobi.", source_tier=1, content_hash="1" * 64)
        irrelevant = relevant.model_copy(update={"id": relevant.id, "source_url": "https://source1.example.test/sport", "canonical_url": "https://source1.example.test/sport", "source_title": "Football match result", "clean_text": "The team won a football match.", "content_hash": "2" * 64})
        self.assertTrue((await analyzer.analyse(relevant, self.source)).relevant)
        self.assertFalse((await analyzer.analyse(irrelevant, self.source)).relevant)

    async def test_risk_policy_routes_low_and_high_items_correctly(self):
        processor = ProcessingService(self.repository, RulesBasedNewsAnalyzer())
        low = NewsItem(source_id=self.source.id, source_url="https://source1.example.test/digitisation", canonical_url="https://source1.example.test/digitisation",
                       source_title="Property registry digitisation announced", clean_text="A property registry digitisation update was announced in Nairobi.", source_tier=1, content_hash="3" * 64)
        high = NewsItem(source_id=self.source.id, source_url="https://source1.example.test/rates", canonical_url="https://source1.example.test/rates",
                        source_title="Proposed Nairobi land rates", clean_text="Government proposes Nairobi land rates changes for property owners.", source_tier=1, content_hash="4" * 64)
        await self.repository.save_item(low)
        await self.repository.save_item(high)
        processed_low = await processor.process(low.id)
        processed_high = await processor.process(high.id)
        self.assertEqual(processed_low.review_status, ReviewStatus.PUBLISHED)
        self.assertEqual(processed_high.risk_level, RiskLevel.HIGH)
        self.assertEqual(processed_high.review_status, ReviewStatus.PENDING_REVIEW)

    async def test_processing_failure_redacts_sensitive_url_parameters(self):
        class FailingAnalyzer:
            async def analyse(self, _item, _source):
                raise RuntimeError("Provider failed at https://example.test/?key=secret-value&mode=json")

        item = NewsItem(source_id=self.source.id, source_url="https://source1.example.test/failure",
                        canonical_url="https://source1.example.test/failure", source_title="Land registry update",
                        clean_text="Land registry update in Nairobi.", source_tier=1, content_hash="a" * 64)
        await self.repository.save_item(item)
        with self.assertRaises(RuntimeError):
            await ProcessingService(self.repository, FailingAnalyzer()).process(item.id)
        event = self.repository.events[-1]
        self.assertEqual(event.event_type, "item_processing_failed")
        self.assertNotIn("secret-value", event.payload["error"])
        self.assertIn("key=[redacted]", event.payload["error"])

    async def test_critical_item_cannot_bypass_review(self):
        item = NewsItem(source_id=self.source.id, source_url="https://source1.example.test/claim", canonical_url="https://source1.example.test/claim",
                        source_title="Rumour of title cancelled", clean_text="Unverified rumour that a title cancelled affects ownership.", source_tier=1,
                        content_hash="5" * 64, risk_level=RiskLevel.CRITICAL, review_status=ReviewStatus.PENDING_REVIEW)
        await self.repository.save_item(item)
        with self.assertRaises(ValueError):
            await ReviewService(self.repository).act(item.id, None, ReviewAction(action="approve", reason="not enough evidence"))

    async def test_elie_retrieval_filters_by_location_and_status(self):
        item = NewsItem(source_id=self.source.id, source_url="https://source1.example.test/nairobi", canonical_url="https://source1.example.test/nairobi",
                        source_title="Nairobi proposed land rates", clean_text="", varoom_title="Nairobi proposed land rates", varoom_summary="Summary",
                        category="land", counties=["Nairobi"], regulatory_status=RegulatoryStatus.PROPOSED, source_tier=1,
                        content_hash="6" * 64, review_status=ReviewStatus.PUBLISHED, published_at=datetime.now(timezone.utc))
        await self.repository.save_item(item)
        result = await NewsRetrievalService(self.repository).search("What proposed land rate change affects Nairobi?")
        self.assertEqual(len(result.evidence), 1)
        self.assertEqual(result.evidence[0].regulatory_status, RegulatoryStatus.PROPOSED)

    async def test_batch_source_mapping_in_repository(self):
        source2 = source(tier=2)
        await self.repository.upsert_source(source2)
        source_map = await self.repository.get_sources_map([self.source.id, source2.id])
        self.assertEqual(len(source_map), 2)
        self.assertIn(self.source.id, source_map)
        self.assertIn(source2.id, source_map)


class ApiSecurityTests(unittest.IsolatedAsyncioTestCase):
    async def test_manual_approval_publishes_immediately_and_retains_item(self):
        repository = MemoryNewsRepository()
        news_source = source()
        await repository.upsert_source(news_source)
        item = NewsItem(
            source_id=news_source.id, source_url="https://source1.example.test/pending",
            canonical_url="https://source1.example.test/pending", source_title="Pending property update",
            clean_text="Property update", varoom_title="Pending property update",
            varoom_summary="Summary", category="property", source_tier=1,
            content_hash="a" * 64, review_status=ReviewStatus.PENDING_REVIEW,
        )
        await repository.save_item(item)
        app = create_app(Settings(admin_api_key="admin-key", public_rate_limit_per_minute=100), repository)
        transport = httpx.ASGITransport(app=app)
        async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
            response = await client.post(
                f"/api/admin/news/{item.id}/approve",
                headers={"Authorization": "Bearer admin-key"},
                json={},
            )
            public = await client.get("/api/news/latest?limit=5")

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["success"], True)
        self.assertEqual(response.json()["status"], ReviewStatus.PUBLISHED.value)
        saved = await repository.get_item(item.id)
        self.assertIsNotNone(saved)
        self.assertEqual(saved.review_status, ReviewStatus.PUBLISHED)
        self.assertIsNotNone(saved.published_at)
        self.assertEqual([entry["title"] for entry in public.json()], ["Pending property update"])

    async def test_public_news_excludes_pending_and_rejected_items(self):
        repository = MemoryNewsRepository()
        news_source = source()
        await repository.upsert_source(news_source)
        states = [
            ("published", ReviewStatus.PUBLISHED, "7" * 64),
            ("pending", ReviewStatus.PENDING_REVIEW, "8" * 64),
            ("rejected", ReviewStatus.REJECTED, "9" * 64),
        ]
        for suffix, review_status, digest in states:
            item = NewsItem(
                source_id=news_source.id, source_url=f"https://source1.example.test/{suffix}",
                canonical_url=f"https://source1.example.test/{suffix}", source_title=f"{suffix} property update",
                clean_text="Property update", varoom_title=f"{suffix} property update", varoom_summary="Summary",
                category="property", source_tier=1, content_hash=digest, review_status=review_status,
                published_at=datetime.now(timezone.utc) if review_status is ReviewStatus.PUBLISHED else None,
                original_content='<img src="/story.jpeg" alt="Story">' if review_status is ReviewStatus.PUBLISHED else None,
                image_url="https://source1.example.test/story.jpeg" if review_status is ReviewStatus.PUBLISHED else None,
            )
            await repository.save_item(item)
        app = create_app(Settings(public_rate_limit_per_minute=100), repository)
        transport = httpx.ASGITransport(app=app)
        async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
            response = await client.get("/api/news/latest?limit=4")
        self.assertEqual(response.status_code, 200)
        response_data = response.json()
        self.assertEqual([entry["title"] for entry in response_data], ["published property update"])
        self.assertNotIn("clean_text", response_data[0])
        self.assertEqual(response_data[0]["source"]["name"], news_source.name)
        self.assertEqual(response_data[0]["image_url"], "https://source1.example.test/story.jpeg")
        self.assertEqual(response_data[0]["location_summary"], "Kenya")

    async def test_latest_news_defaults_to_two_items(self):
        repository = MemoryNewsRepository()
        news_source = source()
        await repository.upsert_source(news_source)
        for i in range(5):
            item = NewsItem(
                source_id=news_source.id, source_url=f"https://source1.example.test/item{i}",
                canonical_url=f"https://source1.example.test/item{i}", source_title=f"Property update {i}",
                clean_text="Property update", varoom_title=f"Property update {i}", varoom_summary="Summary",
                category="property", source_tier=1, content_hash=f"{i}" * 64, review_status=ReviewStatus.PUBLISHED,
                published_at=datetime.now(timezone.utc),
            )
            await repository.save_item(item)
        app = create_app(Settings(public_rate_limit_per_minute=100), repository)
        transport = httpx.ASGITransport(app=app)
        async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
            response = await client.get("/api/news/latest")
        self.assertEqual(response.status_code, 200)
        response_data = response.json()
        self.assertEqual(len(response_data), 2)

    async def test_latest_news_excludes_published_items_without_publication_time(self):
        repository = MemoryNewsRepository()
        news_source = source()
        await repository.upsert_source(news_source)
        for suffix, published_at in (("visible", datetime.now(timezone.utc)), ("missing-date", None)):
            item = NewsItem(
                source_id=news_source.id, source_url=f"https://source1.example.test/{suffix}",
                canonical_url=f"https://source1.example.test/{suffix}", source_title=f"{suffix} property update",
                clean_text="Property update", varoom_title=f"{suffix} property update", varoom_summary="Summary",
                category="property", source_tier=1, content_hash=("a" if suffix == "visible" else "b") * 64,
                review_status=ReviewStatus.PUBLISHED, published_at=published_at,
            )
            await repository.save_item(item)
        app = create_app(Settings(public_rate_limit_per_minute=100), repository)
        transport = httpx.ASGITransport(app=app)
        async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
            response = await client.get("/api/news/latest?limit=4")
        self.assertEqual(response.status_code, 200)
        self.assertEqual([entry["title"] for entry in response.json()], ["visible property update"])

    async def test_unauthorised_admin_action_is_denied(self):
        repository = MemoryNewsRepository()
        app = create_app(Settings(admin_api_key="test-admin-key", public_rate_limit_per_minute=100), repository)
        transport = httpx.ASGITransport(app=app)
        async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
            response = await client.get("/api/admin/news/pending")
        self.assertEqual(response.status_code, 401)
        self.assertIn("NEWS_ADMIN_API_KEY", response.json()["detail"])

    async def test_collection_endpoint_requires_its_own_secret(self):
        repository = MemoryNewsRepository()
        app = create_app(Settings(scheduler_secret="scheduler-key", supabase_url="https://example.test",
                                  supabase_service_role_key="server-only", public_rate_limit_per_minute=100), repository)
        transport = httpx.ASGITransport(app=app)
        async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
            denied = await client.post("/api/internal/jobs/collect")
            accepted = await client.post("/api/internal/jobs/collect", headers={"Authorization": "Bearer scheduler-key"})
        self.assertEqual(denied.status_code, 401)
        self.assertEqual(accepted.status_code, 200)
        self.assertEqual(accepted.json()["sources_checked"], 0)

    async def test_collection_endpoint_parses_bearer_scheme_case_insensitively(self):
        secret = "scheduler-key"
        app = create_app(
            Settings(
                scheduler_secret=secret,
                supabase_url="https://example.test",
                supabase_service_role_key="server-only",
                public_rate_limit_per_minute=100,
            ),
            MemoryNewsRepository(),
        )
        transport = httpx.ASGITransport(app=app)
        async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
            valid_headers = (
                f"Bearer {secret}",
                f"bearer {secret}",
                f"bEaReR {secret}",
                f"  bEaReR\t{secret}  ",
            )
            for authorization in valid_headers:
                with self.subTest(authorization=authorization.strip().split()[0]):
                    response = await client.post(
                        "/api/internal/jobs/collect",
                        headers={"Authorization": authorization},
                    )
                    self.assertEqual(response.status_code, 200)

            for authorization in (None, f"Bearer incorrect-{secret}"):
                with self.subTest(authorization=authorization):
                    headers = {} if authorization is None else {"Authorization": authorization}
                    response = await client.post("/api/internal/jobs/collect", headers=headers)
                    self.assertEqual(response.status_code, 401)

    async def test_collection_endpoint_returns_service_unavailable_when_secret_is_disabled(self):
        app = create_app(Settings(), MemoryNewsRepository())
        transport = httpx.ASGITransport(app=app)
        async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
            response = await client.post(
                "/api/internal/jobs/collect",
                headers={"Authorization": "Bearer configured-secret"},
            )
        self.assertEqual(response.status_code, 503)

    async def test_admin_source_list_redacts_credentials_from_fetch_errors(self):
        private_value = "source-private-key"
        error_url = (
            "https://source1.example.test/feed?api_key="
            f"{private_value}&page=2&access_token=another-private-value"
        )
        repository = MemoryNewsRepository()
        news_source = source()
        await repository.upsert_source(news_source)

        async def fail_discovery(_collector, _source):
            raise RuntimeError(f"Fetch failed for {error_url}")

        collector = SourceCollector(repository, Settings())
        with patch.object(SourceCollector, "_discover", new=fail_discovery):
            await collector.collect_source(news_source)

        app = create_app(
            Settings(admin_api_key="admin-key", public_rate_limit_per_minute=100),
            repository,
        )
        transport = httpx.ASGITransport(app=app)
        async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
            response = await client.get(
                "/api/admin/sources",
                headers={"Authorization": "Bearer admin-key"},
            )

        self.assertEqual(response.status_code, 200)
        listed_sources = response.json()
        self.assertEqual(len(listed_sources), 1)
        last_error = listed_sources[0]["last_error"]
        self.assertNotIn(private_value, last_error)
        self.assertNotIn("another-private-value", last_error)
        self.assertIn("api_key=[REDACTED]", last_error)
        self.assertIn("page=2", last_error)

    async def test_latest_news_uses_a_small_public_select(self):
        class CapturingRepository(MemoryNewsRepository):
            def __init__(self):
                super().__init__()
                self.select_fields = None

            async def list_items(self, **kwargs):
                self.select_fields = kwargs.get("select_fields")
                return []

        repository = CapturingRepository()
        app = create_app(Settings(public_rate_limit_per_minute=100), repository)
        transport = httpx.ASGITransport(app=app)
        async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
            response = await client.get("/api/news/latest?limit=50")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(repository.select_fields, (
            "id,source_id,source_url,canonical_url,source_title,source_published_at,varoom_title,"
            "varoom_summary,category,topics,counties,towns,regulatory_status,affected_groups,"
            "risk_level,source_tier,published_at,image_url"
        ))

    async def test_public_projection_does_not_require_internal_content_hash(self):
        repository = MemoryNewsRepository()
        source_record = source()
        await repository.upsert_source(source_record)
        item = NewsItem(
            source_id=source_record.id, source_url="https://source1.example.test/story",
            canonical_url="https://source1.example.test/story", source_title="Property update",
            clean_text="Property update", varoom_title="Property update", varoom_summary="Summary",
            category="property", source_tier=1, content_hash="a" * 64,
            review_status=ReviewStatus.PUBLISHED, published_at=datetime.now(timezone.utc),
        )
        await repository.save_item(item)
        public_items = await repository.list_items(
            published_only=True, limit=2,
            select_fields="id,source_id,source_url,canonical_url,source_title,source_published_at,"
                          "varoom_title,varoom_summary,category,topics,counties,towns,regulatory_status,"
                          "affected_groups,risk_level,source_tier,published_at,image_url",
        )
        self.assertEqual(public_items[0].source_title, "Property update")
        self.assertFalse(hasattr(public_items[0], "content_hash"))

    async def test_latest_news_surfaces_timeout_as_service_unavailable(self):
        class TimeoutRepository(MemoryNewsRepository):
            async def list_items(self, **kwargs):
                raise httpx.ReadTimeout("Supabase read timed out")

        app = create_app(Settings(public_rate_limit_per_minute=100), TimeoutRepository())
        transport = httpx.ASGITransport(app=app, raise_app_exceptions=False)
        async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
            response = await client.get("/api/news/latest?limit=2")
        self.assertEqual(response.status_code, 503)
        self.assertIn("temporarily unavailable", response.json()["detail"])


class MigrationSafetyTests(unittest.TestCase):
    def test_migration_is_additive_and_contains_required_tables_and_rls(self):
        migration = (Path(__file__).parents[1] / "supabase" / "migrations" / "20260820_000001_property_news.sql").read_text(encoding="utf-8").lower()
        for table in ("news_sources", "news_items", "news_analysis", "news_locations", "news_tags", "news_reviews", "news_events", "source_fetch_runs"):
            self.assertIn(f"create table if not exists public.{table}", migration)
            self.assertIn(f"alter table public.{table} enable row level security", migration)
        self.assertNotIn("drop table", migration)
        self.assertIn("property_news_public_items", migration)

    def test_performance_migration_file_exists_and_adds_image_column(self):
        migration = (Path(__file__).parents[1] / "supabase" / "migrations" / "20260828_000002_property_news_performance.sql").read_text(encoding="utf-8").lower()
        self.assertIn("add column if not exists image_url", migration)
        latest_index = (Path(__file__).parents[1] / "supabase" / "migrations" / "20260907_000003_property_news_latest_index.sql").read_text(encoding="utf-8").lower()
        self.assertIn("news_items_published_latest_idx", latest_index)

    def test_source_identity_migration_allows_duplicate_display_names(self):
        migration = (Path(__file__).parents[1] / "supabase" / "migrations" / "20260928_000001_allow_duplicate_source_names.sql").read_text(encoding="utf-8").lower()
        self.assertIn("drop constraint if exists news_sources_name_key", migration)


class StrictPropertyRelevanceTests(unittest.TestCase):
    def test_qualifying_property_news_is_included(self):
        qualifying = [
            ("Nairobi County rolls out new land rates system", "https://news.test/nairobi-land-rates"),
            ("Ministry of Lands digitises title deed records on Ardhisasa", "https://news.test/ardhisasa-title-deeds"),
            ("National Land Commission issues advisory on communal land demarcation", "https://news.test/nlc-communal-land"),
            ("Stamp duty exemption for first-time home buyers passed by Parliament", "https://news.test/stamp-duty-exemption"),
            ("Government gazettes new regulations for affordable housing levy", "https://news.test/affordable-housing-levy"),
            ("Developers launch 500-unit residential gated community in Kiambu", "https://news.test/kiambu-residential-development"),
            ("Knight Frank index shows surge in prime office rental yields", "https://news.test/prime-office-rental-yields"),
            ("BuyRentKenya report reveals rising apartment prices in Kilimani", "https://news.test/apartment-prices-kilimani"),
            ("KMRC injects KSh 7 billion to boost low-cost mortgages", "https://news.test/kmrc-mortgages"),
            ("Banks tighten mortgage lending rules following interest rate hike", "https://news.test/mortgage-lending-rules"),
            ("Rent Restriction Tribunal bars landlord from illegal tenant eviction", "https://news.test/rent-tribunal-eviction"),
            ("Commercial tenants negotiate rent discounts in Nairobi CBD", "https://news.test/commercial-tenants-rent"),
            ("NCA orders immediate demolition of unsafe five-storey building in Ruiru", "https://news.test/nca-building-collapse-safety"),
            ("Architectural Association of Kenya updates national building code standards", "https://news.test/building-code-standards"),
            ("High Court cancels fraudulent title deed for 50-acre parcel in Mavoko", "https://news.test/title-deed-cancellation-mavoko"),
        ]
        for title, url in qualifying:
            is_rel, reason = classify_property_relevance(title, url, is_pre_fetch=True)
            self.assertTrue(is_rel, f"Expected {title!r} to be relevant, got {reason}")
            is_rel_post, post_reason = classify_property_relevance(
                title, url, f"{title}. The Ministry and property developers released market details today.", is_pre_fetch=False
            )
            self.assertTrue(is_rel_post, f"Expected post-fetch {title!r} to be relevant, got {post_reason}")

    def test_excluded_general_news_is_rejected(self):
        excluded = [
            ("Immigration department clears passport backlog for Kenyan citizens", "https://news.test/passport-backlog"),
            ("Two foreign nationals arrested for lacking valid work permits", "https://news.test/foreigners-work-permits"),
            ("Ruto and Raila hold closed-door political talks on bipartisan committee", "https://news.test/ruto-raila-political-talks"),
            ("MPs engage in heated debate over political coalition funding", "https://news.test/mps-debate-coalition"),
            ("UDA and ODM prepare candidates for upcoming by-elections", "https://news.test/by-elections-prep"),
            ("Police shoot dead three armed robbers in highway ambush", "https://news.test/police-shoot-robbers"),
            ("Detectives probe murder of businessman in Karen home", "https://news.test/murder-probe-karen"),
            ("Bandits attack village in Baringo, two dead", "https://news.test/banditry-baringo"),
            ("Kenya and Tanzania resolve bilateral aviation dispute after summit", "https://news.test/diplomatic-dispute-aviation"),
            ("US Ambassador hosts reception for civil society leaders", "https://news.test/ambassador-reception"),
            ("Gor Mahia edges AFC Leopards 1-0 in Mashemeji Derby thriller", "https://news.test/gor-mahia-afc-leopards"),
            ("Kenyan athlete breaks world marathon record in Berlin", "https://news.test/marathon-record"),
            ("Celebrity musician releases new album ahead of Nairobi concert", "https://news.test/musician-album-concert"),
            ("EPRA raises fuel prices for petrol and diesel by five shillings", "https://news.test/epra-fuel-prices"),
            ("Doctors threaten nationwide strike over collective bargaining agreement", "https://news.test/doctors-strike"),
            ("Kenya Shilling strengthens against US Dollar following eurobond payout", "https://news.test/shilling-strengthens"),
            ("Kenya Airways plane lands safely after technical failure", "https://news.test/plane-lands-safely"),
            ("Politician lands lucrative government appointment", "https://news.test/lands-appointment"),
            ("Opposition building consensus ahead of national convention", "https://news.test/building-consensus"),
            ("Developing story: traffic accident on Thika Superhighway", "https://news.test/developing-story-accident"),
            ("State House announces cabinet reshuffle", "https://news.test/state-house-reshuffle"),
        ]
        for title, url in excluded:
            is_rel, reason = classify_property_relevance(title, url, is_pre_fetch=True)
            self.assertFalse(is_rel, f"Expected {title!r} to be EXCLUDED, got {reason}")

    def test_wider_property_and_infrastructure_headlines_pass_pre_fetch(self):
        # Real headlines the old filter discarded in the week to 2026-11-28.
        for title in (
            "Developer breaks ground for Sh2.9 billion 336-unit off-plan project in Uthiru",
            "Six dead, five rescued as building collapses along Mombasa Road",
            "Construction authority exposes gaps after 72 buildings collapse",
            "State Loses Bid to Stop Eviction from Multibillion Historical Land",
            "Koome reveals how Supreme Court land was grabbed as Judiciary gets title",
            "UN-Habitat convenes global experts in Nairobi to tackle housing crisis",
            "Muzi Tulivu: IHS Makes Sh1.2bn Play for Nairobi Renters",
            "Lamu residents demand justice over land allocated illegally to a company",
            "Kenya House in New York to be demolished, govt moves to cut KSh 3b rent bill for embassies",
            "KURA Proposes Upgrading 12 Roads Under Multi-Billion-Shilling World Bank Project",
            "Ruto Gives Update on Expansion of Busy Kiambu Road to 4 Lanes",
            "Treasury Given Ultimatum Over Missing Ksh5 Billion Moja Expressway Revenue",
            "Bamburi Cement breaks ground on Sh32bn clinker plant in Kwale",
        ):
            is_rel, reason = classify_property_relevance(title, "https://news.test/story", is_pre_fetch=True)
            self.assertTrue(is_rel, f"Expected {title!r} to pass, got {reason}")

    def test_category_metadata_rejection(self):
        self.assertFalse(classify_property_relevance("Major national update", "https://news.test/story", category="politics", is_pre_fetch=True)[0])
        self.assertFalse(classify_property_relevance("Weekend match overview", "https://news.test/story", category="sports", is_pre_fetch=True)[0])

    def test_incidental_mentions_in_body_are_rejected_post_fetch(self):
        title = "Governor addresses health workers"
        url = "https://news.test/governor-health"
        body = "The governor addressed health workers regarding clinic renovations. He mentioned that the clinic stands on public land. The rest of the speech was about nursing staff, doctors, and medical equipment."
        is_rel, reason = classify_property_relevance(title, url, body, is_pre_fetch=False)
        self.assertFalse(is_rel)


class PreFetchPipelineStrictFilterTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.repository = MemoryNewsRepository()
        self.source = source()
        await self.repository.upsert_source(self.source)

    async def test_irrelevant_candidates_are_discarded_before_materialisation(self):
        collector = SourceCollector(self.repository, Settings())
        politics = CandidateArticle(
            source_id=self.source.id, source_url="https://source1.example.test/politics",
            source_title="MPs clash over election campaign funding", clean_text="",
        )
        property_art = CandidateArticle(
            source_id=self.source.id, source_url="https://source1.example.test/land-rates",
            source_title="Nairobi County announces new land rates roll", clean_text="",
        )

        materialise_calls: list[str] = []

        async def spy_materialise(src, cand):
            materialise_calls.append(cand.source_url)
            return cand.model_copy(update={
                "clean_text": "The county government announced a new land rates valuation roll for all property owners in Nairobi. " * 8,
                "source_published_at": published_days_ago(1),
            })

        collector._materialise_article = spy_materialise  # type: ignore[method-assign]

        async def mock_discover(_source):
            return [politics, property_art]

        collector._discover = mock_discover  # type: ignore[method-assign]

        result = await collector.collect_due_sources()

        # COST CONTROL: politics must NEVER be fetched or materialized
        self.assertNotIn("https://source1.example.test/politics", materialise_calls)
        self.assertIn("https://source1.example.test/land-rates", materialise_calls)
        self.assertEqual(result["articles_rejected"], 1)
        self.assertEqual(result["new_items"], 1)

        # STORAGE RULE: politics must NOT exist in the database
        items = await self.repository.list_items()
        self.assertEqual(len(items), 1)
        self.assertEqual(items[0].source_url, "https://source1.example.test/land-rates")

    async def test_rejected_urls_cache_prevents_repeated_reprocessing(self):
        collector = SourceCollector(self.repository, Settings())
        non_property = CandidateArticle(
            source_id=self.source.id, source_url="https://source1.example.test/sports",
            source_title="Gor Mahia wins football championship", clean_text="",
        )

        async def mock_discover(_source):
            return [non_property]

        collector._discover = mock_discover  # type: ignore[method-assign]

        # First run
        result1 = await collector.collect_source(self.source)
        self.assertEqual(result1["articles_rejected"], 1)

        # Second run should skip immediately via _rejected_urls cache
        result2 = await collector.collect_source(self.source)
        self.assertEqual(result2["articles_rejected"], 1)
        self.assertEqual(result2["articles_fetched"], 0)

    async def test_processing_purges_item_if_analyser_determines_irrelevant(self):
        processor = ProcessingService(self.repository, RulesBasedNewsAnalyzer())
        item = NewsItem(
            source_id=self.source.id, source_url="https://source1.example.test/borderline",
            canonical_url="https://source1.example.test/borderline",
            source_title="General sports award ceremony",
            clean_text="The athletic awards honoured runners in Nairobi.",
            source_tier=1, content_hash="f" * 64,
        )
        await self.repository.save_item(item)
        self.assertIsNotNone(await self.repository.get_item(item.id))

        processed = await processor.process(item.id)
        self.assertEqual(processed.review_status, ReviewStatus.ARCHIVED)

        # STRICT STORAGE RULE: Item MUST be purged from repository
        self.assertIsNone(await self.repository.get_item(item.id))

    async def test_store_candidate_rejects_non_property_news(self):
        collector = SourceCollector(self.repository, Settings())
        non_property = CandidateArticle(
            source_id=self.source.id, source_url="https://source1.example.test/immigration",
            source_title="Immigration department clears passport backlog",
            clean_text="Passports are being processed for citizens.",
        )
        saved, duplicate = await collector._store_candidate(self.source, non_property)
        self.assertIsNone(saved)
        self.assertFalse(duplicate)
        self.assertEqual(len(await self.repository.list_items()), 0)

    async def test_store_candidate_rejects_sales_before_database_insertion(self):
        collector = SourceCollector(self.repository, Settings())
        sales_listing = CandidateArticle(
            source_id=self.source.id,
            source_url="https://source1.example.test/apartments-for-sale",
            source_title="Apartments for Sale in Nairobi",
            clean_text="Apartments for sale in Nairobi. Contact agent for viewing. KSh 12 million.",
        )
        saved, duplicate = await collector._store_candidate(self.source, sales_listing)
        self.assertIsNone(saved)
        self.assertFalse(duplicate)
        self.assertEqual(len(await self.repository.list_items()), 0)

    async def test_reprocess_job_purges_existing_non_property_items(self):
        from app.jobs import run_reprocess_job
        item = NewsItem(
            source_id=self.source.id, source_url="https://source1.example.test/old-politics",
            canonical_url="https://source1.example.test/old-politics",
            source_title="Presidential political rally in Nakuru",
            clean_text="Political rally speech about upcoming elections.",
            source_tier=1, content_hash="e" * 64,
        )
        await self.repository.save_item(item)
        self.assertEqual(len(await self.repository.list_items()), 1)

        result = await run_reprocess_job(self.repository, Settings(), limit=5)
        self.assertEqual(result.get("purged_irrelevant"), 1)
        self.assertEqual(len(await self.repository.list_items()), 0)


class Phase1QualityAndRiskTests(unittest.TestCase):
    """Regressions for real articles the production pipeline wrongly rejected (2026-11-02 logs)."""

    def setUp(self):
        self.recent = published_days_ago(1)

    def test_real_news_mentioning_commission_values_or_leadership_is_accepted(self):
        cases = (
            ("Tenants flee ten-storey Riruta building after loud bang, cracks spark alarm",
             "https://citizen.digital/article/tenants-flee-ten-storey-riruta-building-n393122",
             "Tenants fled a ten-storey building in Riruta after a loud bang and cracks in the walls. "
             "The National Construction Authority and the county leadership said engineers would assess it. "),
            ("Over 90 families displaced as Nairobi orders evacuation of apartment building",
             "https://www.kenyans.co.ke/news/129057-over-90-families-displaced",
             "More than 90 families were displaced after the county ordered an evacuation. "
             "Residents said property values in the area had fallen since the structure was condemned. "),
            ("Parliament dismisses viral claims on freehold land taxes in Finance Bill 2026",
             "https://isk.or.ke/2026/05/26/parliament-dismisses-viral-claims-on-freehold-land-taxes",
             "Parliament dismissed claims that the Finance Bill introduces taxes on freehold land. "
             "The National Land Commission said the proposal was never part of its mission. "),
            ("Land values around Government City set to rise",
             "https://example.test/land-values-around-government-city-set-to-rise",
             "Land values around the planned city are set to rise, analysts said, in line with Vision 2030. "),
        )
        for title, url, sentence in cases:
            with self.subTest(title=title):
                self.assertIsNone(classify_quality(title, sentence * 4, url, self.recent))

    def test_building_collapse_story_is_newsworthy(self):
        text = ("A family clings to hope as rescuers search the site where a building collapsed in Eastleigh. "
                "Rescue teams continued to search through the rubble on Sunday. ") * 4
        self.assertIsNone(classify_quality(
            "Eastleigh building collapse: family clings to hope as missing woman's phone reachable",
            text, "https://citizen.digital/article/eastleigh-building-collapse-n393110", self.recent,
        ))

    def test_about_pages_are_still_rejected(self):
        text = ("About us. Who we are: a property firm. Our mission is to serve clients. "
                "Our vision is growth. Contact us for our services. ") * 4
        self.assertEqual(
            classify_quality("Company profile", text, "https://example.test/company-profile", self.recent)[0],
            "NON_NEWS_INSTITUTIONAL_PAGE",
        )
        self.assertEqual(
            classify_quality("About Us", text, "https://example.test/company", self.recent)[0],
            "NON_NEWS_INSTITUTIONAL_PAGE",
        )

    def test_risk_terms_match_whole_words_including_plurals(self):
        from app.risk import assess_risk

        def level(text):
            return assess_risk(text, RegulatoryStatus.REPORTED, 2)[0]

        self.assertNotEqual(level("The county will release the plan; please share feedback on the taxi stage."),
                            RiskLevel.HIGH)
        self.assertEqual(level("New taxes on rental income take effect"), RiskLevel.HIGH)
        self.assertEqual(level("Banks raise mortgages for first-time buyers"), RiskLevel.HIGH)
        self.assertEqual(level("Developer signs new leases with tenants"), RiskLevel.HIGH)
        self.assertEqual(level("Evictions begin in Kibera"), RiskLevel.HIGH)
        self.assertEqual(level("Police probe land fraud"), RiskLevel.CRITICAL)


class Phase1PipelineTests(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        self.repository = MemoryNewsRepository()
        self.source = source(tier=1)

    def item(self, **overrides) -> NewsItem:
        values = {
            "source_id": self.source.id, "source_url": "https://source1.example.test/story",
            "canonical_url": "https://source1.example.test/story", "source_title": "Land registry update",
            "clean_text": "The ministry announced a land registry update for property owners in Nairobi. " * 6,
            "source_tier": 1, "content_hash": "a" * 64,
            "source_published_at": published_days_ago(1),
        }
        return NewsItem(**(values | overrides))

    def test_ai_provider_defaults_to_gemini_only_when_its_key_is_set(self):
        from app.config import resolve_ai_provider

        self.assertEqual(resolve_ai_provider({"GEMINI_API_KEY": "set"}), "gemini")
        self.assertEqual(resolve_ai_provider({}), "rules")
        self.assertEqual(resolve_ai_provider({"NEWS_AI_PROVIDER": "rules", "GEMINI_API_KEY": "set"}), "rules")
        self.assertEqual(resolve_ai_provider({"NEWS_AI_PROVIDER": "openai-compatible"}), "openai-compatible")

    def test_gemini_model_defaults_to_a_current_model_and_ignores_retired_ones(self):
        from app.config import DEFAULT_GEMINI_MODEL, resolve_ai_model

        self.assertEqual(resolve_ai_model({}, "gemini"), DEFAULT_GEMINI_MODEL)
        self.assertEqual(resolve_ai_model({"NEWS_AI_MODEL": "gemini-2.5-flash"}, "gemini"), DEFAULT_GEMINI_MODEL)
        self.assertEqual(resolve_ai_model({"NEWS_AI_MODEL": " "}, "gemini"), DEFAULT_GEMINI_MODEL)
        self.assertEqual(resolve_ai_model({"GEMINI_MODEL": "gemini-4-pro"}, "gemini"), "gemini-4-pro")
        self.assertIsNone(resolve_ai_model({}, "rules"))
        self.assertEqual(resolve_ai_model({"NEWS_AI_MODEL": "gpt-x"}, "openai-compatible"), "gpt-x")

    def test_rules_summary_never_cuts_a_word(self):
        from app.analysis import SUMMARY_MAX_LENGTH, _excerpt

        sentence = "The county proposed a public-private partnership for affordable housing projects in Nairobi"
        cut = _excerpt(" ".join([sentence] * 5))
        self.assertLessEqual(len(cut), SUMMARY_MAX_LENGTH)
        self.assertTrue(cut.endswith("…"))
        self.assertTrue(set(cut[:-1].split()) <= set(sentence.split()))
        sentences = " ".join(f"Sentence {n} announced new land rates for property owners in the county." for n in range(8))
        self.assertTrue(_excerpt(sentences).endswith("county."))
        self.assertEqual(_excerpt("Short summary."), "Short summary.")

    async def test_ai_failure_falls_back_to_rules_and_retries_rate_limits_once(self):
        from app.analysis import FallbackNewsAnalyzer, RulesBasedNewsAnalyzer

        request = httpx.Request("POST", "https://ai.example.test")

        class Primary:
            def __init__(self, statuses):
                self.statuses, self.calls = list(statuses), 0

            async def analyse(self, item, source):
                self.calls += 1
                status = self.statuses.pop(0)
                if status:
                    raise httpx.HTTPStatusError("error", request=request, response=httpx.Response(status, request=request))
                return (await RulesBasedNewsAnalyzer().analyse(item, source)).model_copy(update={"model_provider": "ai"})

        item = self.item()
        recovered = Primary([429, None])
        result = await FallbackNewsAnalyzer(recovered, retry_delay_seconds=0).analyse(item, self.source)
        self.assertEqual((result.model_provider, recovered.calls), ("ai", 2))

        from app.analysis import ProviderTemporarilyUnavailable
        from app.constants import MAX_PROCESSING_ATTEMPTS

        # Still overloaded after the quick retry: hand the item back to the
        # queue while it has attempts left, fall back to rules on the last one.
        with self.assertRaises(ProviderTemporarilyUnavailable):
            await FallbackNewsAnalyzer(Primary([503, 503]), retry_delay_seconds=0).analyse(item, self.source)
        last_attempt = item.model_copy(update={"processing_attempts": MAX_PROCESSING_ATTEMPTS})
        broken = Primary([500, 500])
        result = await FallbackNewsAnalyzer(broken, retry_delay_seconds=0).analyse(last_attempt, self.source)
        self.assertEqual((result.model_provider, broken.calls), ("rules", 2))

        class InvalidJson:
            async def analyse(self, _item, _source):
                raise ValueError("not JSON")

        result = await FallbackNewsAnalyzer(InvalidJson(), retry_delay_seconds=0).analyse(item, self.source)
        self.assertEqual(result.model_provider, "rules")

    async def test_gemini_tries_the_fallback_model_when_the_main_one_is_overloaded(self):
        from app.analysis import GeminiNewsAnalyzer

        models_called = []
        analysis_json = json.dumps({"relevant": True, "confidence_score": 0.9, "source_tier": 1,
                                    "varoom_title": "Title", "varoom_summary": "Summary."})

        def handler(request: httpx.Request) -> httpx.Response:
            model = request.url.path.rsplit("/", 1)[-1].split(":")[0]
            models_called.append(model)
            if model == "gemini-3.8-flash":
                return httpx.Response(503, request=request, json={"error": {"status": "UNAVAILABLE"}})
            return httpx.Response(200, request=request, json={
                "candidates": [{"content": {"parts": [{"text": analysis_json}]}}]})

        analyzer = GeminiNewsAnalyzer("key", "gemini-3.8-flash", ("gemini-3.6-flash",))
        analyzer._client = httpx.AsyncClient(transport=httpx.MockTransport(handler))
        result = await analyzer.analyse(self.item(), self.source)
        await analyzer.close()
        self.assertEqual(models_called, ["gemini-3.8-flash", "gemini-3.6-flash"])
        self.assertEqual((result.model_provider, result.model_version), ("gemini", "gemini-3.6-flash"))

    async def test_openrouter_falls_back_on_overload_and_embedded_errors_and_reads_fenced_json(self):
        from app.analysis import OpenAICompatibleNewsAnalyzer

        models_called = []
        analysis_json = json.dumps({"relevant": True, "category": "Real Estate", "confidence_score": 0.9,
                                    "source_tier": 1, "varoom_title": "Title", "varoom_summary": "Summary."})

        def handler(request: httpx.Request) -> httpx.Response:
            body = json.loads(request.content)
            models_called.append(body["model"])
            self.assertEqual(request.headers["authorization"], "Bearer key")
            if body["model"] == "anthropic/claude-haiku-5.5":
                # OpenRouter reports an upstream overload inside a 200.
                return httpx.Response(200, request=request, json={"error": {"code": 503, "message": "overloaded"}})
            return httpx.Response(200, request=request, json={
                "choices": [{"message": {"content": f"```json\n{analysis_json}\n```"}}]})

        analyzer = OpenAICompatibleNewsAnalyzer("https://openrouter.ai/api/v1", "key", "anthropic/claude-haiku-5.5",
                                                ("openai/gpt-5.6-luna",), provider="openrouter")
        analyzer._client = httpx.AsyncClient(transport=httpx.MockTransport(handler))
        result = await analyzer.analyse(self.item(), self.source)
        await analyzer.close()
        self.assertEqual(models_called, ["anthropic/claude-haiku-5.5", "openai/gpt-5.6-luna"])
        self.assertEqual((result.model_provider, result.model_version), ("openrouter", "openai/gpt-5.6-luna"))
        self.assertEqual(result.category, "property")

    def test_openrouter_is_chosen_by_its_key_with_elie_models_and_never_a_gemini_model(self):
        from app import config

        env = {"OPENROUTER_API_KEY": "or-key", "GEMINI_API_KEY": "g-key", "GEMINI_MODEL": "gemini-3.8-flash"}
        provider = config.resolve_ai_provider(env)
        self.assertEqual(provider, "openrouter")
        self.assertEqual(config.resolve_ai_api_key(env, provider), "or-key")
        self.assertEqual(config.resolve_ai_base_url(env, provider), "https://openrouter.ai/api/v1")
        self.assertEqual(config.resolve_ai_model(env, provider), "anthropic/claude-haiku-5.5")
        self.assertEqual(config.resolve_ai_fallback_model(env, provider, "anthropic/claude-haiku-5.5"), "openai/gpt-5.6-luna")
        self.assertEqual(config.resolve_ai_model(env | {"OPENROUTER_MODEL": "x/y"}, provider), "x/y")
        # Gemini stays selectable and keeps its own key.
        self.assertEqual(config.resolve_ai_provider(env | {"NEWS_AI_PROVIDER": "gemini"}), "gemini")
        self.assertEqual(config.resolve_ai_api_key(env, "gemini"), "g-key")
        self.assertEqual(config.resolve_ai_provider({"OPENROUTER_API_KEY": " "}), "rules")

    async def test_gemini_categories_outside_the_database_list_become_property(self):
        from app.analysis import GeminiNewsAnalyzer
        from app.constants import PROPERTY_CATEGORIES

        prompts = []

        def handler(request: httpx.Request) -> httpx.Response:
            prompts.append(json.loads(request.content)["contents"][0]["parts"][0]["text"])
            return httpx.Response(200, request=request, json={"candidates": [{"content": {"parts": [{"text": json.dumps(
                {"relevant": True, "category": "Real Estate", "confidence_score": 0.9, "source_tier": 1})}]}}]})

        analyzer = GeminiNewsAnalyzer("key", "gemini-test")
        analyzer._client = httpx.AsyncClient(transport=httpx.MockTransport(handler))
        result = await analyzer.analyse(self.item(), self.source)
        await analyzer.close()
        self.assertEqual(result.category, "property")
        self.assertIn(", ".join(sorted(PROPERTY_CATEGORIES)), prompts[0])

    async def test_the_published_body_is_the_editors_never_the_scraped_page(self):
        # NTV pages carry a long list of the station's shows after the story; the
        # editor removes it, and its shorter body must not be swapped for the page.
        from app.analysis import GeminiNewsAnalyzer, RulesBasedNewsAnalyzer

        story = "Six people died when an eight-storey building collapsed along Mombasa Road in Nairobi. " * 8
        item = self.item().model_copy(update={
            "clean_text": story + "Shows See All AM Live " + "A collection of our premium content. " * 120})
        prompts = []

        def handler(request: httpx.Request) -> httpx.Response:
            prompts.append(json.loads(request.content)["contents"][0]["parts"][0]["text"])
            return httpx.Response(200, request=request, json={"candidates": [{"content": {"parts": [{"text": json.dumps(
                {"relevant": True, "category": "construction", "varoom_body": story.strip(), "confidence_score": 0.9,
                 "source_tier": 1})}]}}]})

        analyzer = GeminiNewsAnalyzer("key", "gemini-test")
        analyzer._client = httpx.AsyncClient(transport=httpx.MockTransport(handler))
        edited = await analyzer.analyse(item, self.source)
        await analyzer.close()
        self.assertIn("varoom_body: the COMPLETE story", prompts[0])
        self.assertIn("STRIP EVERYTHING THAT IS NOT THE STORY", prompts[0])
        self.assertEqual(edited.varoom_body, story.strip())
        self.assertIsNone((await RulesBasedNewsAnalyzer().analyse(item, self.source)).varoom_body)

    def test_only_news_from_the_last_seven_days_qualifies(self):
        from app.quality import classify_quality

        text = "The county approved new land rates for property owners in Nairobi this week. " * 10
        now = datetime(2026, 12, 1, 6, 0, tzinfo=timezone.utc)  # Tuesday: no Monday or month-start cliff
        def reason(published):
            result = classify_quality("Nairobi approves land rates", text, "https://news.test/rates", published, now=now)
            return result[0] if result else None
        self.assertIsNone(reason(datetime(2026, 11, 24, 6, 30, tzinfo=timezone.utc)))  # 6 days 23.5 hours old
        self.assertIsNone(reason(datetime(2026, 11, 29, 23, 0, tzinfo=timezone.utc)))  # Sunday night
        self.assertEqual(reason(datetime(2026, 11, 24, 5, 30, tzinfo=timezone.utc)), "TOO_OLD")  # 7 days 30 minutes
        self.assertEqual(reason(datetime(2026, 11, 3, tzinfo=timezone.utc)), "TOO_OLD")
        self.assertIsNone(classify_quality("Nairobi approves land rates", text, "https://news.test/rates",
                                           datetime(2026, 11, 3, tzinfo=timezone.utc), now=now, allow_evergreen=True))

    def test_fallback_model_defaults_and_never_repeats_the_main_model(self):
        from app.config import DEFAULT_GEMINI_FALLBACK_MODEL, resolve_ai_fallback_model

        self.assertEqual(resolve_ai_fallback_model({}, "gemini", "gemini-3.8-flash"), DEFAULT_GEMINI_FALLBACK_MODEL)
        self.assertIsNone(resolve_ai_fallback_model({}, "gemini", DEFAULT_GEMINI_FALLBACK_MODEL))
        self.assertEqual(resolve_ai_fallback_model({"NEWS_AI_FALLBACK_MODEL": "gemini-x"}, "gemini", "gemini-3.8-flash"),
                         "gemini-x")
        self.assertIsNone(resolve_ai_fallback_model({}, "rules", None))

    async def test_an_overloaded_provider_retries_the_item_later_instead_of_using_rules(self):
        from app.analysis import FallbackNewsAnalyzer

        request = httpx.Request("POST", "https://ai.example.test")

        class Overloaded:
            async def analyse(self, _item, _source):
                raise httpx.HTTPStatusError("busy", request=request, response=httpx.Response(503, request=request))

        await self.repository.upsert_source(self.source)
        item = await self.repository.save_item(self.item())
        result = await run_collection_job(self.repository, Settings(),
                                          analyzer=FallbackNewsAnalyzer(Overloaded(), retry_delay_seconds=0))
        stored = await self.repository.get_item(item.id)
        self.assertEqual(result["processing_failures"], 1)
        self.assertEqual(stored.review_status, ReviewStatus.FAILED)
        self.assertNotIn(item.id, self.repository.analyses)

    async def test_gemini_key_is_sent_in_a_header_not_the_url(self):
        from app.analysis import GeminiNewsAnalyzer

        seen = {}

        def handler(request: httpx.Request) -> httpx.Response:
            seen["url"], seen["header"] = str(request.url), request.headers.get("x-goog-api-key")
            return httpx.Response(500, request=request)

        analyzer = GeminiNewsAnalyzer("secret-key", "gemini-test")
        analyzer._client = httpx.AsyncClient(transport=httpx.MockTransport(handler))
        with self.assertRaises(httpx.HTTPStatusError):
            await analyzer.analyse(self.item(), self.source)
        await analyzer.close()
        self.assertNotIn("secret-key", seen["url"])
        self.assertEqual(seen["header"], "secret-key")

    async def test_failed_items_retry_with_backoff_and_are_archived_at_the_attempt_cap(self):
        from app.processing import MAX_PROCESSING_ATTEMPTS

        await self.repository.upsert_source(self.source)
        item = await self.repository.save_item(self.item())

        class FailingAnalyzer:
            async def analyse(self, _item, _source):
                raise RuntimeError("Analyzer unavailable")

        statuses = []
        for _ in range(MAX_PROCESSING_ATTEMPTS):
            await run_collection_job(self.repository, Settings(), analyzer=FailingAnalyzer())
            stored = await self.repository.get_item(item.id)
            statuses.append(stored.review_status)
            # Make the retry due now instead of waiting for the backoff.
            self.repository.items[item.id].next_attempt_at = datetime.now(timezone.utc) - timedelta(seconds=1)

        self.assertEqual(statuses, [ReviewStatus.FAILED, ReviewStatus.FAILED, ReviewStatus.ARCHIVED])
        self.assertEqual(stored.processing_attempts, MAX_PROCESSING_ATTEMPTS)
        self.assertIn("Analyzer unavailable", stored.last_processing_error)
        result = await run_collection_job(self.repository, Settings(), analyzer=FailingAnalyzer())
        self.assertEqual(result["processing_failures"], 0)
        self.assertTrue(any(event.event_type == "item_processing_abandoned" for event in self.repository.events))

    async def test_failed_item_is_not_retried_before_its_backoff_expires(self):
        await self.repository.upsert_source(self.source)
        await self.repository.save_item(self.item(
            review_status=ReviewStatus.FAILED, processing_attempts=1,
            next_attempt_at=datetime.now(timezone.utc) + timedelta(minutes=5),
        ))
        result = await run_collection_job(self.repository, Settings(), analyzer=RulesBasedNewsAnalyzer())
        self.assertEqual((result["processed"], result["retried"]), (0, 0))

    async def test_abandoned_fetch_runs_are_marked_failed(self):
        old = await self.repository.start_fetch_run(self.source.id, datetime.now(timezone.utc) - timedelta(hours=3))
        current = await self.repository.start_fetch_run(self.source.id, datetime.now(timezone.utc))

        await run_collection_job(self.repository, Settings(), analyzer=RulesBasedNewsAnalyzer())

        self.assertEqual(self.repository.fetch_runs[old]["result"], "failed")
        self.assertEqual(self.repository.fetch_runs[current]["result"], "running")

    async def test_startup_seed_keeps_collection_history_and_disabled_sources(self):
        from app.seed_sources import VERIFIED_SOURCES, seed_verified_sources

        await seed_verified_sources(self.repository, activate=True)
        existing = next(s for s in await self.repository.list_sources()
                        if s.base_url == VERIFIED_SOURCES[0]["base_url"])
        failed_at = datetime.now(timezone.utc) - timedelta(hours=2)
        await self.repository.upsert_source(existing.model_copy(update={
            "active": False, "consecutive_failures": 4, "failure_category": "timeout", "last_failed_fetch_at": failed_at,
        }))

        await seed_verified_sources(self.repository, activate=True)

        reseeded = await self.repository.get_source(existing.id)
        self.assertFalse(reseeded.active)
        self.assertEqual((reseeded.consecutive_failures, reseeded.failure_category), (4, "timeout"))
        self.assertEqual(reseeded.last_failed_fetch_at, failed_at)
        self.assertEqual(reseeded.parser_config, VERIFIED_SOURCES[0]["parser_config"])

    def test_logging_setup_keeps_http_client_urls_out_of_info_logs(self):
        import logging
        from app.config import configure_logging

        root = logging.getLogger()
        previous_level, previous_handlers = root.level, list(root.handlers)
        try:
            configure_logging("INFO")
            self.assertEqual(root.level, logging.INFO)
            self.assertGreaterEqual(logging.getLogger("httpx").level, logging.WARNING)
        finally:
            root.handlers[:] = previous_handlers
            root.setLevel(previous_level)


class Phase3DurableStateTests(unittest.IsolatedAsyncioTestCase):
    """URL frontier, item claiming and collection-run records (Phase 3)."""

    async def asyncSetUp(self):
        self.repository = MemoryNewsRepository()
        self.source = source(tier=1)
        await self.repository.upsert_source(self.source)

    def candidate(self, slug: str, *, days_old: int = 2, text: str | None = None) -> CandidateArticle:
        return CandidateArticle(
            source_id=self.source.id, source_url=f"https://source1.example.test/{slug}",
            source_title=f"Ministry announces land registry update {slug}",
            source_published_at=published_days_ago(days_old),
            clean_text=text if text is not None else (
                "The ministry announced a land registry update for property owners and developers in Nairobi. " * 8),
        )

    async def collect(self, candidates, *, fetch=None):
        async def discover(_collector, _source):
            return list(candidates)

        async def no_fetch(*_args, **_kwargs):
            raise AssertionError("article was downloaded")

        # Make the source due again for every simulated run.
        stored_source = self.repository.sources[self.source.id]
        stored_source.last_success_at = stored_source.last_successful_fetch_at = None
        stored_source.last_failed_fetch_at = None
        with patch.object(SourceCollector, "_discover", new=discover), \
                patch.object(SourceCollector, "_fetch_article", new=fetch or no_fetch):
            return await run_collection_job(self.repository, Settings(), analyzer=RulesBasedNewsAnalyzer())

    async def test_known_urls_are_skipped_before_any_download(self):
        first = await self.collect([self.candidate("story")])
        self.assertEqual(first["articles_inserted"], 1)
        record = self.repository.urls["https://source1.example.test/story"]
        self.assertEqual((record.state, record.news_id is not None), ("stored", True))

        second = await self.collect([self.candidate("story")])
        self.assertEqual((second["known_urls_skipped"], second["articles_inserted"]), (1, 0))

    async def test_failed_downloads_back_off_then_become_a_rejection(self):
        from app.collector import MAX_URL_FETCH_ATTEMPTS

        async def failing_fetch(*_args, **_kwargs):
            raise CollectionFailure("timeout", "read timed out")

        short = self.candidate("slow", text="Short feed excerpt.")
        url = "https://source1.example.test/slow"
        first = await self.collect([short], fetch=failing_fetch)
        record = self.repository.urls[url]
        self.assertEqual((record.state, record.attempts, first["article_failures"]), ("fetch_failed", 1, 1))
        self.assertGreater(record.next_attempt_at, datetime.now(timezone.utc))

        skipped = await self.collect([short], fetch=failing_fetch)
        self.assertEqual(skipped["known_urls_skipped"], 1)

        for _ in range(MAX_URL_FETCH_ATTEMPTS - 1):
            self.repository.urls[url].next_attempt_at = datetime.now(timezone.utc) - timedelta(seconds=1)
            await self.collect([short], fetch=failing_fetch)
        record = self.repository.urls[url]
        self.assertEqual((record.state, record.reason), ("rejected", "FETCH_FAILED_TIMEOUT"))

    async def test_rejections_are_remembered_and_only_permanent_ones_never_return(self):
        await self.collect([self.candidate("old", days_old=400), self.candidate("about", text=(
            "About us. Who we are: a land registry firm. Our mission is service. Contact us for our services. " * 8))])
        old = self.repository.urls["https://source1.example.test/old"]
        about = self.repository.urls["https://source1.example.test/about"]
        self.assertEqual((old.state, old.reason, old.next_attempt_at), ("rejected", "TOO_OLD", None))
        self.assertEqual((about.state, about.reason), ("rejected", "NON_NEWS_INSTITUTIONAL_PAGE"))
        self.assertGreater(about.next_attempt_at, datetime.now(timezone.utc) + timedelta(days=13))

        again = await self.collect([self.candidate("old", days_old=400)])
        self.assertEqual(again["known_urls_skipped"], 1)

    async def test_cheap_headline_rejections_are_not_recorded(self):
        offtopic = self.candidate("football").model_copy(update={
            "source_title": "Harambee Stars win football qualifier", "clean_text": ""})
        await self.collect([offtopic])
        self.assertNotIn("https://source1.example.test/football", self.repository.urls)

    async def test_items_the_ai_rejects_are_remembered_so_they_are_not_fetched_again(self):
        from app.models import NewsAnalysis

        class Irrelevant:
            async def analyse(self, _item, source):
                return NewsAnalysis(relevant=False, confidence_score=0.9, source_tier=source.trust_tier)

        async def discover(_collector, _source):
            return [self.candidate("ai-reject")]

        with patch.object(SourceCollector, "_discover", new=discover):
            await run_collection_job(self.repository, Settings(), analyzer=Irrelevant())
        record = self.repository.urls["https://source1.example.test/ai-reject"]
        self.assertEqual((record.state, record.reason, record.next_attempt_at), ("rejected", "AI_NOT_RELEVANT", None))
        self.assertEqual(len(self.repository.items), 0)

        second = await self.collect([self.candidate("ai-reject")])
        self.assertEqual(second["known_urls_skipped"], 1)

    async def test_claims_never_hand_the_same_item_to_two_workers_and_expired_leases_return(self):
        for index in range(3):
            await self.repository.save_item(NewsItem(
                source_id=self.source.id, source_url=f"https://source1.example.test/q{index}",
                canonical_url=f"https://source1.example.test/q{index}", source_title=f"Item {index}",
                source_tier=1, content_hash=f"{index}" * 64,
            ))
        first = await self.repository.claim_items(2, timedelta(minutes=15), 3)
        second = await self.repository.claim_items(5, timedelta(minutes=15), 3)
        self.assertEqual((len(first), len(second)), (2, 1))
        self.assertFalse(set(first) & set(second))
        self.assertEqual(await self.repository.claim_items(5, timedelta(minutes=15), 3), [])

        self.repository.items[first[0]].next_attempt_at = datetime.now(timezone.utc) - timedelta(seconds=1)
        self.assertEqual(await self.repository.claim_items(5, timedelta(minutes=15), 3), [first[0]])

    async def test_each_run_is_recorded_and_stale_runs_are_abandoned(self):
        stale = await self.repository.start_collection_run("schedule")
        self.repository.collection_runs[stale]["started_at"] = datetime.now(timezone.utc) - timedelta(hours=3)

        result = await self.collect([self.candidate("recorded")])

        runs = list(self.repository.collection_runs.values())
        self.assertEqual(self.repository.collection_runs[stale]["status"], "abandoned")
        latest = runs[-1]
        self.assertEqual((latest["run_trigger"], latest["status"]), ("api", result["collection_status"]))
        self.assertEqual(latest["counts"]["articles_inserted"], 1)
        self.assertIsNotNone(latest["finished_at"])

    async def test_a_crashed_run_is_recorded_as_failed(self):
        async def broken(*_args, **_kwargs):
            raise RuntimeError("database unavailable")

        with patch.object(SourceCollector, "collect_due_sources", new=broken):
            with self.assertRaises(RuntimeError):
                await run_collection_job(self.repository, Settings(), analyzer=RulesBasedNewsAnalyzer())
        run = list(self.repository.collection_runs.values())[-1]
        self.assertEqual(run["status"], "failed")
        self.assertIn("database unavailable", run["error_message"])


class Phase4DiagnosticsTests(unittest.TestCase):
    def test_provider_error_reason_explains_a_403_without_leaking_a_key(self):
        from app.analysis import _provider_error_reason

        request = httpx.Request("POST", "https://ai.example.test")
        response = httpx.Response(403, request=request, json={"error": {
            "status": "PERMISSION_DENIED",
            "message": "Your API key AIzaSyA1234567890abcdefghijklmnop was reported as leaked.",
        }})
        reason = _provider_error_reason(response)
        self.assertTrue(reason.startswith("PERMISSION_DENIED: Your API key [redacted]"))
        self.assertNotIn("AIza", reason)
        self.assertEqual(_provider_error_reason(httpx.Response(403, request=request, text="Forbidden")), "Forbidden")


class Phase5SourceTests(unittest.IsolatedAsyncioTestCase):
    """Source discovery fixes and quality rules from the 2026-11-02 source audit."""

    def section_source(self, **config) -> Source:
        return Source(name="Business Daily Africa Real Estate", base_url="https://www.businessdailyafrica.com",
                      trust_tier=2, fetch_method="html", schedule_minutes=60, active=True,
                      parser_config={"discovery_url": "https://www.businessdailyafrica.com/bd/markets/real-estate",
                                     "url_regex": r"^/bd/markets/real-estate/[a-z0-9-]+/?$", **config})

    async def test_a_section_page_ignores_off_section_items_from_its_site_wide_feed(self):
        section_html = (
            '<link rel="alternate" type="application/rss+xml" href="/bd/rss.xml">'
            '<a href="/bd/markets/real-estate/land-market-activity-posts-first-fall-5632128">Land market activity posts first fall</a>'
            '<a href="/bd/markets/real-estate/investors-bet-on-kangundo-road-5629488">Investors bet on Kangundo Road</a>'
        )
        site_feed = (
            '<rss><channel>'
            '<item><title>Fake alcohol cuts KRA revenue</title><link>https://www.businessdailyafrica.com/bd/economy/fake-alcohol-5655170</link></item>'
            '<item><title>Military-style fitness</title><link>https://www.businessdailyafrica.com/bd/lifestyle/fitness-5652896</link></item>'
            '</channel></rss>'
        )
        collector = SourceCollector(MemoryNewsRepository(), Settings())

        async def fake_fetch(_source, url, **_kwargs):
            return site_feed if url.endswith("rss.xml") else section_html

        with patch.object(collector, "_fetch", new=fake_fetch):
            candidates, _, _ = await collector._discover(self.section_source())
        await collector.close()
        paths = [urlparse(candidate.source_url).path for candidate in candidates]
        self.assertEqual(len(paths), 2)
        self.assertTrue(all(path.startswith("/bd/markets/real-estate/") for path in paths))

    async def test_html_pages_yield_up_to_their_configured_link_count(self):
        from app.collector import MAX_HTML_DISCOVERY_LINKS

        links = "".join(f'<a href="/bd/markets/real-estate/story-number-{index}-{index}">Property story {index}</a>'
                        for index in range(40))
        collector = SourceCollector(MemoryNewsRepository(), Settings())
        configured, _ = collector._parse_html_discovery(self.section_source(max_articles=20), links,
                                                         "https://www.businessdailyafrica.com/bd/markets/real-estate")
        default, _ = collector._parse_html_discovery(self.section_source(), links,
                                                      "https://www.businessdailyafrica.com/bd/markets/real-estate")
        await collector.close()
        self.assertEqual((len(configured), len(default)), (20, MAX_HTML_DISCOVERY_LINKS))

    def test_sources_that_keep_failing_are_quarantined_for_a_week(self):
        from app.collector import QUARANTINE_AFTER_FAILURES

        failed = Source(name="Broken", base_url="https://broken.example.test", trust_tier=2, fetch_method="rss",
                        schedule_minutes=60, active=True, consecutive_failures=QUARANTINE_AFTER_FAILURES,
                        failure_category="timeout",
                        last_failed_fetch_at=datetime.now(timezone.utc) - timedelta(days=2))
        self.assertFalse(SourceCollector._is_due(failed))
        failed.last_failed_fetch_at = datetime.now(timezone.utc) - timedelta(days=8)
        self.assertTrue(SourceCollector._is_due(failed))

    def test_evergreen_guides_are_not_news(self):
        recent = published_days_ago(1)
        text = "The county announced new zoning approvals for developers and buyers in Nairobi this week. " * 6
        for title in (
            "Waiyaki Way Nairobi: Property Investment & Living Guide",
            "Real Estate Companies in Kenya: Off-Plan Buyer's Guide",
            "Demystifying Zoning Laws in Kenya: A Guide for Developers & Buyers (2026)",
            "How to Choose a Walkable Nairobi Location to Buy a Home",
            "10 Mistakes First-Time Buyers Make",
        ):
            with self.subTest(title=title):
                self.assertEqual(classify_quality(title, text, "https://vaal.example.test/story", recent)[0],
                                 "EVERGREEN_GUIDE")
        self.assertIsNone(classify_quality("Court halts Nairobi zoning guidelines for high-rise buildings", text,
                                           "https://news.example.test/story", recent))
        self.assertIsNone(classify_quality("Investor guide published as county approves new land rates", text,
                                           "https://news.example.test/story", recent, allow_evergreen=True))


class PromotionalTextTests(unittest.IsolatedAsyncioTestCase):
    """Publisher promos and paywalls found in published stories on 2026-11-02."""

    TUKO_BODY = (
        "- Justice Mande ruled that the Affordable Housing Act must govern all allocation decisions\n"
        "PAY ATTENTION: Mark TUKO.co.ke as a preferred source, and our content will appear higher in your Google feed!\n"
        "A Nairobi High Court has struck down two presidential directives on housing units.\n"
        "PAY ATTENTION: TUKO is in WhatsApp Channels now! Subscribe and read news in your favourite messenger.\n"
        "READ ALSO: Court of Appeal upholds the housing levy\n"
        "Investors should pay attention. Of all the instruments issued, REITs performed best.\n"
        "Follow us\n"
        "Source: TUKO.co.ke"
    )
    STANDARD_PAYWALL = (
        "The Court of Appeal has declined to scrap the Affordable Housing Programme.\n"
        "Premium Article\nBold Reporting Takes Time, Courage and Investment. Stand With Us.\n"
        "Continue Reading →\nWhat you get\n- Unlimited access to all premium content\n"
        "Pay via\nSecure Payments\nAlready a subscriber? Log in to continue"
    )

    def test_promotional_lines_are_removed_and_ordinary_sentences_kept(self):
        from app.normalizer import strip_promotional_text

        cleaned = strip_promotional_text(self.TUKO_BODY)
        for promo in ("PAY ATTENTION", "READ ALSO", "Source: TUKO", "Follow us"):
            self.assertNotIn(promo, cleaned)
        self.assertIn("A Nairobi High Court has struck down", cleaned)
        self.assertIn("Investors should pay attention. Of all the instruments", cleaned)

    def test_paywall_pages_are_recognised(self):
        from app.normalizer import is_paywalled

        self.assertTrue(is_paywalled(self.STANDARD_PAYWALL))
        self.assertFalse(is_paywalled(self.TUKO_BODY))
        self.assertFalse(is_paywalled("Readers can continue reading the full judgment online."))

    async def test_a_paywalled_article_is_rejected_unless_its_feed_excerpt_is_enough(self):
        repository = MemoryNewsRepository()
        news_source = source(tier=2)
        await repository.upsert_source(news_source)
        published = published_days_ago(1)
        url = "https://source2.example.test/court-upholds-housing-levy"
        excerpt = CandidateArticle(source_id=news_source.id, source_url=url,
                                   source_title="Court of Appeal upholds affordable housing levy",
                                   source_published_at=published, clean_text="Short feed excerpt.")

        async def discover(_collector, _source):
            return [excerpt]

        async def paywalled_fetch(_collector, _source, fetch_url, *_args, **_kwargs):
            return CandidateArticle(source_id=news_source.id, source_url=fetch_url,
                                    source_title="Court of Appeal upholds affordable housing levy",
                                    source_published_at=published, clean_text=self.STANDARD_PAYWALL,
                                    paywalled=True)

        with patch.object(SourceCollector, "_discover", new=discover), \
                patch.object(SourceCollector, "_fetch_article", new=paywalled_fetch):
            result = await run_collection_job(repository, Settings(), analyzer=RulesBasedNewsAnalyzer())

        self.assertEqual(result["articles_inserted"], 0)
        self.assertEqual((repository.urls[url].state, repository.urls[url].reason), ("rejected", "PAYWALLED"))
        self.assertFalse(any("Secure Payments" in item.clean_text for item in repository.items.values()))

    async def test_feed_excerpts_are_cleaned_before_storage(self):
        repository = MemoryNewsRepository()
        news_source = source(tier=2)
        await repository.upsert_source(news_source)
        collector = SourceCollector(repository, Settings())
        stored, _ = await collector._store_candidate(news_source, CandidateArticle(
            source_id=news_source.id, source_url="https://source2.example.test/housing-ruling",
            source_title="High Court strikes down affordable housing directives",
            source_published_at=datetime.now(timezone.utc), clean_text=self.TUKO_BODY * 2,
        ))
        await collector.close()
        self.assertIsNotNone(stored)
        self.assertNotIn("PAY ATTENTION", stored.clean_text)


class Phase6DailyCheckTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.repository = MemoryNewsRepository()
        self.source = source(tier=3)
        await self.repository.upsert_source(self.source)

    async def add_item(self, slug: str, provider: str, status=ReviewStatus.PUBLISHED, age=timedelta(hours=2)):
        from app.models import NewsAnalysis

        item = await self.repository.save_item(NewsItem(
            source_id=self.source.id, source_url=f"https://source3.example.test/{slug}",
            canonical_url=f"https://source3.example.test/{slug}", source_title=slug, source_tier=3,
            content_hash=(slug * 64)[:64], review_status=status,
            created_at=datetime.now(timezone.utc) - age,
        ))
        await self.repository.save_analysis(item.id, NewsAnalysis(
            relevant=True, confidence_score=0.8, source_tier=3, model_provider=provider))

    async def add_runs(self, count: int):
        for _ in range(count):
            await self.repository.start_collection_run("schedule")

    async def test_a_healthy_day_passes_and_reports_the_review_queue(self):
        from app.monitoring import daily_health_report, format_report

        await self.add_item("a", "gemini")
        await self.add_item("b", "rules", status=ReviewStatus.PENDING_REVIEW, age=timedelta(hours=60))
        await self.add_runs(40)
        report = await daily_health_report(self.repository, "gemini")
        self.assertTrue(report["healthy"], report["issues"])
        self.assertEqual((report["new_items_24h"], report["ai_analyses_24h"]), (1, 1))
        self.assertIn("1 stories are waiting for review", report["notes"][0])
        self.assertIn("Status: healthy", format_report(report))

    async def test_silent_ai_fallback_missing_stories_and_missed_runs_are_flagged(self):
        from app.monitoring import daily_health_report

        await self.add_item("c", "rules")
        await self.add_item("d", "rules")
        await self.add_runs(3)
        report = await daily_health_report(self.repository, "gemini")
        self.assertFalse(report["healthy"])
        self.assertTrue(any("used the rules fallback" in issue for issue in report["issues"]))
        self.assertTrue(any("Only 3 collection runs" in issue for issue in report["issues"]))

        empty = MemoryNewsRepository()
        report = await daily_health_report(empty, "rules")
        self.assertTrue(any("No new stories" in issue for issue in report["issues"]))
        self.assertFalse(any("rules fallback" in issue for issue in report["issues"]))


class Phase7SearchTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.repository = MemoryNewsRepository()
        self.source = source(tier=2)
        await self.repository.upsert_source(self.source)

    async def publish(self, slug: str, title: str, *, category: str = "property", counties=(), age_days: int = 1):
        published = datetime.now(timezone.utc) - timedelta(days=age_days)
        await self.repository.save_item(NewsItem(
            source_id=self.source.id, source_url=f"https://source2.example.test/{slug}",
            canonical_url=f"https://source2.example.test/{slug}", source_title=title, varoom_title=title,
            varoom_summary=f"{title}.", category=category, counties=list(counties), source_tier=2,
            content_hash=(slug * 64)[:64], review_status=ReviewStatus.PUBLISHED, published_at=published,
            source_published_at=published,
        ))

    async def test_search_reaches_stories_older_than_the_newest_hundred(self):
        await self.publish("old-levy", "Court upholds housing levy", category="housing", age_days=150)
        for index in range(120):
            await self.publish(f"recent-{index:03d}", f"Market note number {index}", age_days=1)
        result = await NewsRetrievalService(self.repository).search("housing levy ruling")
        self.assertEqual(result.evidence[0].title, "Court upholds housing levy")

    async def test_words_in_the_question_boost_but_never_filter(self):
        await self.publish("levy", "Court of Appeal upholds the housing levy", category="housing")
        result = await NewsRetrievalService(self.repository).search("What is the impact of the housing levy?")
        self.assertEqual([item.title for item in result.evidence], ["Court of Appeal upholds the housing levy"])

    def test_question_hints_match_whole_words_only(self):
        hints = NewsRetrievalService._implicit_hints
        self.assertNotIn("category", hints("What is the impact on landlords?"))
        self.assertEqual(hints("New land rates in Kiambu")["category"], "land")
        self.assertEqual(hints("New land rates in Kiambu")["county"], "Kiambu")
        self.assertEqual(hints("Is the Finance Act in effect?")["regulatory_status"], "effective")

    async def test_search_falls_back_to_a_recent_scan_when_full_text_is_unavailable(self):
        await self.publish("rates", "City Hall approves new land rates", category="land", counties=("Nairobi",))

        async def broken(*_args, **_kwargs):
            raise RuntimeError("function property_news_search does not exist")

        with patch.object(self.repository, "search_published", new=broken):
            result = await NewsRetrievalService(self.repository).search("land rates Nairobi")
        self.assertEqual(result.evidence[0].title, "City Hall approves new land rates")


class Phase3SupabaseRequestTests(unittest.IsolatedAsyncioTestCase):
    """The PostgREST requests the Supabase repository sends for Phase 3."""

    async def asyncSetUp(self):
        self.repository = SupabaseNewsRepository(Settings(supabase_url="https://db.example.test",
                                                          supabase_service_role_key="service-key"))
        self.calls = []

    async def asyncTearDown(self):
        await self.repository.close()

    def respond_with(self, response):
        async def fake_request(method, table, **kwargs):
            self.calls.append((method, table, kwargs))
            return response
        return patch.object(self.repository, "_request", new=fake_request)

    async def test_search_calls_the_rpc_then_loads_the_ranked_stories(self):
        item_id = "6f1c2a9e-1b2c-4d3e-8f90-123456789abc"
        responses = iter([[{"id": item_id, "rank": 0.07}], []])

        async def fake_request(method, table, **kwargs):
            self.calls.append((method, table, kwargs))
            return next(responses)

        with patch.object(self.repository, "_request", new=fake_request):
            await self.repository.search_published("housing levy", county="Nairobi", days=30)
        method, table, kwargs = self.calls[0]
        self.assertEqual((method, table), ("POST", "rpc/property_news_search"))
        self.assertEqual(kwargs["payload"]["p_query"], "housing levy")
        self.assertEqual((kwargs["payload"]["p_county"], kwargs["payload"]["p_days"]), ("Nairobi", 30))
        self.assertEqual(self.calls[1][2]["params"]["id"], f"in.({item_id})")

    async def test_url_lookup_quotes_urls_containing_commas(self):
        with self.respond_with([]):
            await self.repository.get_url_records(["https://s.test/a,b", 'https://s.test/q"x'])
        _, table, kwargs = self.calls[0]
        self.assertEqual(table, "news_urls")
        self.assertEqual(kwargs["params"]["canonical_url"], 'in.("https://s.test/a,b","https://s.test/q\\"x")')

    async def test_claim_calls_the_rpc_and_accepts_both_response_shapes(self):
        item_id = "6f1c2a9e-1b2c-4d3e-8f90-123456789abc"
        for response in ([item_id], [{"property_news_claim_items": item_id}]):
            self.calls.clear()
            with self.respond_with(response):
                claimed = await self.repository.claim_items(10, timedelta(minutes=15), 3)
            self.assertEqual([str(value) for value in claimed], [item_id])
            method, table, kwargs = self.calls[0]
            self.assertEqual((method, table), ("POST", "rpc/property_news_claim_items"))
            self.assertEqual(kwargs["payload"], {"p_limit": 10, "p_lease": "900 seconds", "p_max_attempts": 3})


class StoryImageCheckTests(unittest.IsolatedAsyncioTestCase):
    """The collector keeps the first candidate picture whose real size is a photo's."""

    async def story_image(self, images: dict[str, tuple[int, int] | None]) -> tuple[str | None, list[str]]:
        import struct
        requested: list[str] = []

        def respond(request: httpx.Request) -> httpx.Response:
            requested.append(str(request.url))
            size = images.get(str(request.url))
            if size is None:
                return httpx.Response(404, headers={"content-type": "text/html"}, content=b"missing")
            png = b"\x89PNG\r\n\x1a\n" + b"\x00\x00\x00\rIHDR" + struct.pack(">II", *size) + bytes(20)
            return httpx.Response(206, headers={"content-type": "image/png"}, content=png)

        collector = SourceCollector(MemoryNewsRepository(), Settings())
        collector._client = httpx.AsyncClient(transport=httpx.MockTransport(respond))
        html = "".join(f'<img src="{url}" alt="Story photo">' for url in images)
        try:
            chosen = await collector._story_image(source(tier=1), html, "https://source1.example.test/story")
        finally:
            await collector._client.aclose()
        return chosen, requested

    async def test_a_logo_sized_first_picture_is_passed_over_for_the_photo(self):
        logo, photo = "https://source1.example.test/up/brand.png", "https://source1.example.test/up/site.png"
        chosen, requested = await self.story_image({logo: (188, 60), photo: (1200, 675)})
        self.assertEqual(chosen, photo)
        self.assertEqual(requested, [logo, photo])

    async def test_no_picture_rather_than_an_unchecked_one(self):
        chosen, _ = await self.story_image({"https://source1.example.test/up/gone.png": None,
                                             "https://source1.example.test/up/tile.png": (320, 267)})
        self.assertIsNone(chosen)



class PhotoRecheckTests(unittest.IsolatedAsyncioTestCase):
    """The daily re-check removes recent stories' photos that no longer load as photos."""

    GOOD, BLOCKED, FLAKY, OLD = (f"https://source1.example.test/up/{name}.jpg" for name in ("good", "blocked", "flaky", "old"))

    async def asyncSetUp(self):
        import struct
        self.repository = MemoryNewsRepository()
        self.source = source(tier=1)
        await self.repository.upsert_source(self.source)
        self.items = {}
        for name, url, days in (("good", self.GOOD, 1), ("blocked", self.BLOCKED, 2), ("flaky", self.FLAKY, 3),
                                ("old", self.OLD, 30), ("none", None, 1)):
            self.items[name] = await self.repository.save_item(NewsItem(
                source_id=self.source.id, source_url=f"https://source1.example.test/{name}",
                canonical_url=f"https://source1.example.test/{name}", source_title=f"Story {name}",
                varoom_title=f"Story {name}", content_hash=(name * 64)[:64], image_url=url, source_tier=1,
                review_status=ReviewStatus.PUBLISHED, published_at=published_days_ago(days)))
        self.calls: dict[str, int] = {}
        photo = bytes([0xFF, 0xD8, 0xFF, 0xC0, 0x00, 0x11, 0x08]) + struct.pack(">HH", 675, 1200) + bytes(40)
        bot_check = httpx.Response(200, headers={"content-type": "text/html"}, content=b"<title>One moment, please...</title>")

        def respond(request: httpx.Request) -> httpx.Response:
            url = str(request.url)
            self.calls[url] = self.calls.get(url, 0) + 1
            if url == self.BLOCKED or url == self.OLD or (url == self.FLAKY and self.calls[url] == 1):
                return bot_check
            return httpx.Response(206, headers={"content-type": "image/jpeg"}, content=photo)

        self.collector = SourceCollector(self.repository, Settings())
        self.collector._client = httpx.AsyncClient(transport=httpx.MockTransport(respond))

    async def asyncTearDown(self):
        await self.collector.close()

    async def test_a_photo_that_stays_broken_is_removed_and_the_change_recorded(self):
        removed = await self.collector.recheck_published_photos(retry_delay=0)
        self.assertEqual([item.id for item in removed], [self.items["blocked"].id])
        stored = {name: (await self.repository.get_item(item.id)).image_url for name, item in self.items.items()}
        self.assertEqual(stored, {"good": self.GOOD, "blocked": None, "flaky": self.FLAKY, "old": self.OLD, "none": None})
        event = self.repository.events[-1]
        self.assertEqual((event.news_id, event.event_type), (self.items["blocked"].id, "item_image_changed"))
        self.assertEqual(event.payload, {"change": "daily-photo-recheck", "old_image_url": self.BLOCKED, "new_image_url": None})

    async def test_a_brief_failure_is_tried_again_and_old_stories_are_left_alone(self):
        await self.collector.recheck_published_photos(retry_delay=0)
        self.assertEqual(self.calls[self.FLAKY], 2, "failed once, passed on the retry")
        self.assertEqual(self.calls[self.BLOCKED], 2)
        self.assertEqual(self.calls[self.GOOD], 1)
        self.assertNotIn(self.OLD, self.calls, "outside the 14-day window")

    async def test_the_daily_report_notes_removals_and_never_fails_for_them(self):
        from app.jobs import recheck_photos
        from app.monitoring import daily_health_report

        blocked = self.items["blocked"]
        with patch.object(SourceCollector, "recheck_published_photos", return_value=[blocked]):
            note = await recheck_photos(self.repository)
        self.assertEqual(note, "Removed 1 story photo(s) that no longer load (deleted or behind a bot check): Story blocked.")
        with patch.object(SourceCollector, "recheck_published_photos", return_value=[]):
            self.assertIsNone(await recheck_photos(self.repository))
        with patch.object(SourceCollector, "recheck_published_photos", side_effect=RuntimeError("offline")):
            self.assertEqual(await recheck_photos(self.repository), "The photo re-check could not run: offline")
        report = await daily_health_report(self.repository, "rules", photo_recheck=note)
        self.assertIn(note, report["notes"])
        self.assertNotIn(note, report["issues"])


if __name__ == "__main__":
    unittest.main()
