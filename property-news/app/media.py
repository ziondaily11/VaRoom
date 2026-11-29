from __future__ import annotations

import re
import struct
from dataclasses import dataclass
from html.parser import HTMLParser
from urllib.parse import urljoin, urlparse

import httpx

# How a story's picture is chosen (an image is optional; a wrong one is worse
# than none):
# 1. The publisher's own pick first: the share image (og:image /
#    twitter:image). A picture in the page is used only when there is none,
#    and only from the article itself, never the header, menu, sidebar or footer.
# 2. Only the publisher's own servers: the source's domain or a subdomain of
#    it (www., cdn., assets.), plus any image servers listed for the source
#    (parser_config.image_hosts); never avatar, icon or advertising services.
# 3. Not the site's branding or furniture: an image also shown in the
#    header/menu (the logo), SVG/ICO files, and names or descriptions
#    that say logo, icon, avatar, advert, sponsor, share button and the like.
# 4. Photo-sized (checked by the collector on the image itself, see
#    is_photo_size): logos, icons, avatars and ad tiles are small or strip-shaped.

MIN_WIDTH, MIN_HEIGHT = 400, 220
# Only the first bytes of a picture are read: enough for its width and height.
IMAGE_HEADER_BYTES = 65536
MIN_RATIO, MAX_RATIO = 0.5, 2.5  # width / height

# Words that mark an image as something other than the story's photo, matched
# as whole words in the URL, description and class. Not words news photos use:
# "WhatsApp Image ..." files, Drupal's /sites/default/ and "social housing"
# or "flag-off" descriptions are real photos (logos and buttons fail the size check).
_BLOCKED_WORDS = {
    "ad", "ads", "advert", "adverts", "advertisement", "banner", "sponsor", "sponsored", "promo",
    "nav", "menu", "icon", "icons", "sprite", "badge", "emoji", "qr", "pixel", "spacer",
    "avatar", "avatars", "author", "gravatar", "facebook", "twitter", "instagram", "linkedin", "telegram",
    "youtube", "tiktok", "placeholder", "screenshot", "document", "infographic", "tracking", "trophy", "trophey",
}
# ...and these anywhere, since they are often joined to other words ("zinclogo", "CitizenDigital-logo").
_BLOCKED_FRAGMENTS = ("logo", "favicon", "apple-touch", "android-chrome", "email-protection", "default-image",
                      "default-user", "icons8", "gravatar", "ui-avatars")
_BLOCKED_EXTENSIONS = (".svg", ".ico")
_SIZE_IN_URL = re.compile(r"(?<![0-9])([0-9]{2,4})(?:x|/)([0-9]{2,4})(?![0-9])")
_CHROME_TAGS = {"header", "nav", "footer", "aside"}


@dataclass(frozen=True)
class ImageCandidate:
    url: str
    width: int | None = None  # size the page declares, if any


class _ArticleMediaParser(HTMLParser):
    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.meta: dict[str, str] = {}
        self.meta_images: list[str] = []
        self.body_images: list[tuple[str, str, str, str]] = []  # src, alt, class, width
        self.chrome_images: list[str] = []
        self._chrome_depth = 0

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        tag = tag.lower()
        attributes = {key.lower(): value or "" for key, value in attrs}
        if tag in _CHROME_TAGS:
            self._chrome_depth += 1
        elif tag == "meta":
            name = (attributes.get("property") or attributes.get("name") or "").lower()
            content = attributes.get("content", "").strip()
            if name in {"og:image", "og:image:secure_url", "twitter:image", "twitter:image:src"} and content:
                self.meta_images.append(content)
            elif name in {"og:image:width", "twitter:image:width"} and content:
                self.meta.setdefault("width", content)
        elif tag == "img":
            src = attributes.get("src") or attributes.get("data-src") or ""
            if not src or src.startswith("data:"):
                return
            if self._chrome_depth:
                self.chrome_images.append(src)
            else:
                self.body_images.append((src, attributes.get("alt", ""), attributes.get("class", ""),
                                         attributes.get("width", "")))

    def handle_endtag(self, tag: str) -> None:
        if tag.lower() in _CHROME_TAGS and self._chrome_depth:
            self._chrome_depth -= 1


def _site_host(url: str) -> str:
    return (urlparse(url).hostname or "").lower().removeprefix("www.")


def _publisher_url(value: str, article_url: str, source_base_url: str, image_hosts: tuple[str, ...]) -> str | None:
    """The absolute image URL when it is on the source's domain (or a subdomain), or a listed image server."""
    candidate = urljoin(article_url, value.strip())
    host, site = _site_host(candidate), _site_host(source_base_url)
    if urlparse(candidate).scheme not in {"http", "https"} or not host or not site:
        return None
    sites = (site, *(_site_host("https://" + h) for h in image_hosts))
    return candidate if any(host == s or host.endswith("." + s) for s in sites if s) else None


def _is_blocked(*texts: str) -> bool:
    marker = " ".join(texts).lower()
    if urlparse(texts[0].lower()).path.endswith(_BLOCKED_EXTENSIONS):
        return True
    if any(fragment in marker for fragment in _BLOCKED_FRAGMENTS):
        return True
    return bool(_BLOCKED_WORDS.intersection(re.split(r"[^a-z0-9]+", marker)))


def _declared_width(value: str | None) -> int | None:
    return int(value) if value and value.strip().isdigit() else None


def _too_small_by_url(url: str) -> bool:
    """Sizes written into the URL ("-80x80", "/150/150/", "192x192")."""
    return any(int(width) < MIN_WIDTH for width, _ in _SIZE_IN_URL.findall(urlparse(url).path))


def article_image_candidates(original_content: str | None, article_url: str, source_base_url: str,
                             image_hosts: tuple[str, ...] = ()) -> list[ImageCandidate]:
    """Possible story pictures, best first: the share image, then pictures in the article body."""
    if not original_content:
        return []
    parser = _ArticleMediaParser()
    try:
        parser.feed(original_content)
    except Exception:
        return []
    chrome = {urljoin(article_url, value.strip()) for value in parser.chrome_images}
    candidates: list[ImageCandidate] = []

    def add(value: str, width: int | None, *descriptions: str) -> bool:
        url = _publisher_url(value, article_url, source_base_url, image_hosts)
        if (not url or url in chrome or _is_blocked(url, *descriptions) or _too_small_by_url(url)
                or (width is not None and width < MIN_WIDTH)):
            return False
        if all(c.url != url for c in candidates):
            candidates.append(ImageCandidate(url, width))
        return True

    for value in parser.meta_images:
        add(value, _declared_width(parser.meta.get("width")))
    # The article's first picture may have no description (many sites leave it
    # empty); later ones need one, since undescribed pictures further down are
    # usually other stories' thumbnails.
    first = True
    for value, alt, classes, width in parser.body_images:
        if (first or alt.strip()) and add(value, _declared_width(width), alt, classes):
            first = False
    return candidates


def image_size(data: bytes) -> tuple[int, int] | None:
    """Width and height from the first bytes of a PNG, JPEG, WebP or GIF file."""
    try:
        if data[:6] in (b"GIF87a", b"GIF89a"):
            return struct.unpack("<HH", data[6:10])
        if data[:8] == b"\x89PNG\r\n\x1a\n":
            return struct.unpack(">II", data[16:24])
        if data[:4] == b"RIFF" and data[8:12] == b"WEBP":
            chunk = data[12:16]
            if chunk == b"VP8 ":
                width, height = struct.unpack("<HH", data[26:30])
                return width & 0x3FFF, height & 0x3FFF
            if chunk == b"VP8L":
                bits = int.from_bytes(data[21:25], "little")
                return (bits & 0x3FFF) + 1, ((bits >> 14) & 0x3FFF) + 1
            if chunk == b"VP8X":
                return int.from_bytes(data[24:27], "little") + 1, int.from_bytes(data[27:30], "little") + 1
        if data[:2] == b"\xff\xd8":
            index = 2
            while index + 9 < len(data):
                if data[index] != 0xFF:
                    index += 1
                    continue
                marker = data[index + 1]
                if marker in {0xC0, 0xC1, 0xC2, 0xC3, 0xC5, 0xC6, 0xC7, 0xC9, 0xCA, 0xCB, 0xCD, 0xCE, 0xCF}:
                    height, width = struct.unpack(">HH", data[index + 5:index + 9])
                    return width, height
                if marker in {0xD8, 0x01, 0xFF} or 0xD0 <= marker <= 0xD7:
                    index += 1 if marker == 0xFF else 2
                    continue
                index += 2 + struct.unpack(">H", data[index + 2:index + 4])[0]
    except (struct.error, IndexError):
        return None
    return None


def is_photo_size(size: tuple[int, int] | None) -> bool:
    if not size:
        return False
    width, height = size
    return width >= MIN_WIDTH and height >= MIN_HEIGHT and MIN_RATIO <= width / height <= MAX_RATIO


async def fetch_image_size(client: httpx.AsyncClient, url: str) -> tuple[int, int] | None:
    """The size of the picture at `url`, read from its first bytes. None when the
    server sends something else: a missing file, an error page, or a bot check
    ("One moment, please...") that readers' browsers would get instead of the photo.
    Network errors are raised (httpx.HTTPError)."""
    async with client.stream("GET", url, headers={"Range": f"bytes=0-{IMAGE_HEADER_BYTES - 1}"}) as response:
        if response.status_code not in (200, 206) or not response.headers.get("content-type", "").startswith("image/"):
            return None
        data = b""
        async for chunk in response.aiter_bytes():
            data += chunk
            if len(data) >= IMAGE_HEADER_BYTES:
                break
    return image_size(data)
