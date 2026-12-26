#!/usr/bin/env python3
"""Generate a blog post markdown file from a GitHub issue form.

This script is intended to run in GitHub Actions on the `issues` event.
It parses issue form sections, downloads image attachments embedded in the
post body, stores them under assets/img/posts, keeps generated images within
the site's quality budget, normalizes image orientation from EXIF metadata
when needed, and rewrites markdown image links to local asset paths.
"""

from __future__ import annotations

import datetime as dt
import html
import io
import json
import mimetypes
import os
import pathlib
import re
import sys
import unicodedata
import warnings as python_warnings
import urllib.parse
import urllib.request
from contextlib import ExitStack
from itertools import count
from typing import Dict, List, Tuple

try:
    from PIL import Image, ImageOps
except ImportError:  # pragma: no cover
    Image = None
    ImageOps = None

REPO_ROOT = pathlib.Path(".").resolve()
POSTS_ROOT = REPO_ROOT / "_posts"
IMAGES_ROOT = REPO_ROOT / "assets" / "img" / "posts"
SECTION_HEADING_PATTERN = re.compile(r"^###[ \t]+([^\r\n]+)\r?\n", re.MULTILINE)
FIELD_TITLES = {
    "title": ["記事タイトル / Post Title", "投稿タイトル", "Post title"],
    "date": [
        "記事日付 / Article Date (YYYY-MM-DD)",
        "記事日付/Article Date (YYYY-MM-DD)",
        "投稿日 (YYYY-MM-DD)",
        "Post date (YYYY-MM-DD)",
    ],
    "lang": ["言語 / Language", "言語", "Language"],
    "slug": [
        "URLスラッグ / URL Slug（英数字とハイフン、任意 / optional）",
        "URLスラッグ（英数字とハイフン、任意）",
        "URL slug (optional)",
    ],
    "body": ["本文 / Body (Markdown)", "本文（Markdown）", "Body (Markdown)"],
}
MARKDOWN_IMAGE_PATTERN = re.compile(r"!\[(?P<alt>[^\]]*)\]\((?P<url>https?://[^\s)]+)\)")
HTML_IMAGE_TAG_PATTERN = re.compile(r"<img\b(?P<attrs>[^>]*)/?>", re.IGNORECASE)
HTML_ATTRIBUTE_PATTERN = re.compile(
    r"""(?P<name>[\w:-]+)\s*=\s*(?P<quote>["'])(?P<value>.*?)(?P=quote)""",
    re.IGNORECASE | re.DOTALL,
)
SAFE_FIGURE_INCLUDE_PATTERN = re.compile(
    r'{% include figure\.liquid path="assets/img/posts/[a-zA-Z0-9_-]+\.(?:jpg|jpeg|png|webp|gif)" '
    r'class="img-fluid rounded z-depth-1 mx-auto d-block" width="450" alt="[^"<>{}%]*" %}'
)
MARKDOWN_AUTOLINK_PATTERN = re.compile(r"<(?:https?://|mailto:)[^>\s]+>")
RAW_HTML_TAG_PATTERN = re.compile(r"<\s*/?\s*[A-Za-z][^>]*>")
INLINE_EVENT_HANDLER_PATTERN = re.compile(r"\bon[a-z]+\s*=", re.IGNORECASE)
NO_RESPONSE = "_No response_"
EXIF_ORIENTATION_TAG = 274
MAX_IMAGE_BYTES = int(os.environ.get("MAX_IMAGE_BYTES", "900000"))
MAX_DOWNLOAD_BYTES = 15_000_000
MAX_ATTACHMENT_BYTES = 50_000_000
MAX_ATTACHMENTS = 20
MAX_IMAGE_PIXELS = 40_000_000
RASTER_IMAGE_EXTENSIONS = {".jpg", ".jpeg", ".png", ".webp", ".gif", ".bmp", ".tif", ".tiff"}
BUDGETED_IMAGE_EXTENSIONS = {".jpg", ".jpeg", ".png", ".webp", ".gif"}
JPEG_QUALITY_STEPS = (90, 85, 80, 75, 70, 65, 60)
WEBP_QUALITY_STEPS = (90, 85, 80, 75, 70, 65, 60)
RESIZE_SCALE_STEPS = (1.0, 0.9, 0.8, 0.7, 0.6, 0.5)
AUTHOR_NAME_OVERRIDES = {
    "kfuku52": "Kenji Fukushima",
}
POST_IMAGE_CLASS = "img-fluid rounded z-depth-1 mx-auto d-block"
POST_IMAGE_WIDTH = "450"

if Image is not None:
    RESAMPLING_LANCZOS = Image.Resampling.LANCZOS if hasattr(Image, "Resampling") else Image.LANCZOS
else:  # pragma: no cover
    RESAMPLING_LANCZOS = None


class InputError(RuntimeError):
    """Raised for invalid or missing issue form fields."""


def load_issue_from_event() -> dict:
    event_path = os.environ.get("GITHUB_EVENT_PATH")
    if not event_path:
        raise InputError("GITHUB_EVENT_PATH is not set")

    with open(event_path, "r", encoding="utf-8") as f:
        payload = json.load(f)

    issue = payload.get("issue")
    if not issue:
        raise InputError("No issue payload found")
    return issue


def parse_sections(body: str) -> Dict[str, str]:
    # The body is the form's final field. Everything after its label belongs to
    # the article, including headings that happen to match a form label.
    body = body.replace("\r\n", "\n").replace("\r", "\n")
    known_titles = {title for titles in FIELD_TITLES.values() for title in titles}
    headings = [match for match in SECTION_HEADING_PATTERN.finditer(body) if match.group(1).strip() in known_titles]
    sections: Dict[str, str] = {}
    for index, match in enumerate(headings):
        title = match.group(1).strip()
        is_body = title in FIELD_TITLES["body"]
        end = len(body) if is_body or index + 1 == len(headings) else headings[index + 1].start()
        raw_value = body[match.end():end]
        value = raw_value.strip("\n") if is_body else raw_value.strip()
        if value.strip() == NO_RESPONSE:
            value = ""
        sections[title] = value
        if is_body:
            break
    return sections


def first_non_empty(
    sections: Dict[str, str], candidates: List[str], required: bool = False, preserve_whitespace: bool = False
) -> str:
    for key in candidates:
        value = sections.get(key, "")
        if value.strip():
            return value if preserve_whitespace else value.strip()
    if required:
        raise InputError(f"Missing required field. Tried keys: {', '.join(candidates)}")
    return ""


def normalize_language(value: str) -> str:
    value = value.strip().lower()
    if value in {"ja", "en-us"}:
        return value
    return "ja"


def parse_iso_date(value: str) -> str:
    normalized = value.strip()
    if re.fullmatch(r"\d{8}", normalized):
        normalized = f"{normalized[:4]}-{normalized[4:6]}-{normalized[6:8]}"
    try:
        parsed = dt.date.fromisoformat(normalized)
    except ValueError as exc:
        raise InputError(f"Invalid date '{value}'. Expected YYYY-MM-DD.") from exc
    return parsed.isoformat()


def slugify(text: str) -> str:
    normalized = unicodedata.normalize("NFKD", text)
    ascii_text = normalized.encode("ascii", "ignore").decode("ascii")
    slug = re.sub(r"[^a-zA-Z0-9]+", "-", ascii_text).strip("-").lower()
    return slug


def normalize_slug(slug: str) -> str:
    slug = slug.strip().lower()
    slug = re.sub(r"[^a-z0-9-]+", "-", slug)
    slug = re.sub(r"-{2,}", "-", slug).strip("-")
    return slug


def yaml_quote(value: str) -> str:
    return "'" + value.replace("'", "''") + "'"


def yaml_double_quote(value: str) -> str:
    return json.dumps(value, ensure_ascii=False)


def normalize_body_markdown(markdown: str) -> str:
    normalized = markdown.replace("\r\n", "\n").replace("\r", "\n")
    return normalized.strip("\n")


def validate_plain_text_submission_value(field_label: str, value: str) -> str:
    normalized = value.strip()
    if "\n" in normalized or "\r" in normalized:
        raise InputError(f"{field_label} must be a single line.")
    if "<" in normalized or ">" in normalized:
        raise InputError(f"{field_label} must not include HTML markup.")
    if "{{" in normalized or "}}" in normalized or "{%" in normalized or "%}" in normalized:
        raise InputError(f"{field_label} must not include Liquid markup.")
    return normalized


def validate_submission_body(markdown: str) -> None:
    """Validate original input before introducing any trusted Liquid includes."""
    if any(token in markdown for token in ("{{", "}}", "{%", "%}")):
        raise InputError("Body (Markdown) must not include Liquid markup.")

    def image_only(match: re.Match) -> str:
        raw = match.group("attrs")
        attributes = parse_html_attributes(raw)
        residue = HTML_ATTRIBUTE_PATTERN.sub("", raw).strip().rstrip("/").strip()
        if residue or set(attributes) - {"src", "alt", "width", "height"}:
            raise InputError("Image HTML may only contain src, alt, width, and height attributes.")
        if not is_github_attachment_url(attributes.get("src", "")):
            raise InputError("Image HTML must use a GitHub attachment URL.")
        return ""

    validate_generated_body_markdown(HTML_IMAGE_TAG_PATTERN.sub(image_only, markdown))


def validate_generated_body_markdown(markdown: str) -> None:
    # Allow the exact figure include syntax that this automation generated, but reject
    # any remaining raw HTML or Liquid syntax from the issue body.
    sanitized = SAFE_FIGURE_INCLUDE_PATTERN.sub("", markdown)
    sanitized = MARKDOWN_AUTOLINK_PATTERN.sub("", sanitized)

    if "{{" in sanitized or "}}" in sanitized or "{%" in sanitized or "%}" in sanitized:
        raise InputError("Body (Markdown) must not include Liquid markup.")
    # Decode HTML entities and URL escapes before checking Markdown link schemes.
    decoded = html.unescape(urllib.parse.unquote(sanitized))
    decoded = re.sub(r"[\x00-\x20\x7f]", "", decoded)
    if re.search(r"(?:javascript|vbscript|data):", decoded, re.IGNORECASE):
        raise InputError("Body (Markdown) must not include executable or data URL schemes.")
    if INLINE_EVENT_HANDLER_PATTERN.search(sanitized):
        raise InputError("Body (Markdown) must not include inline HTML event handlers.")
    if RAW_HTML_TAG_PATTERN.search(sanitized):
        raise InputError("Body (Markdown) must not contain raw HTML. Use Markdown syntax instead.")


def parse_html_attributes(raw_attributes: str) -> Dict[str, str]:
    attributes: Dict[str, str] = {}
    for match in HTML_ATTRIBUTE_PATTERN.finditer(raw_attributes):
        name = match.group("name").strip().lower()
        value = html.unescape(match.group("value"))
        attributes[name] = value
    return attributes


def build_figure_include(path: str, alt: str) -> str:
    escaped_alt = (
        html.escape(alt.strip(), quote=True)
        .replace("{", "&#123;")
        .replace("}", "&#125;")
        .replace("%", "&#37;")
    )
    return (
        "{% include figure.liquid "
        f'path="{path}" '
        f'class="{POST_IMAGE_CLASS}" '
        f'width="{POST_IMAGE_WIDTH}" '
        f'alt="{escaped_alt}" '
        "%}"
    )


def build_author_html(issue_user_login: str) -> str:
    login = issue_user_login.strip() or "unknown"
    profile_url = f"https://github.com/{urllib.parse.quote(login)}"
    display_name = AUTHOR_NAME_OVERRIDES.get(login)
    if display_name:
        return f'<a href="{profile_url}">{login}</a> ({display_name})'
    return f'<a href="{profile_url}">{login}</a>'


def is_github_attachment_url(url: str) -> bool:
    parsed = urllib.parse.urlparse(url)
    if parsed.scheme != "https":
        return False
    host = parsed.netloc.lower()
    if host == "github.com" and parsed.path.startswith("/user-attachments/assets/"):
        return True
    if host in {"user-images.githubusercontent.com", "private-user-images.githubusercontent.com"}:
        return True
    return False


def guess_extension(url: str, content_type: str) -> str:
    known_from_url = pathlib.Path(urllib.parse.urlparse(url).path).suffix.lower()
    if known_from_url in {
        ".jpg",
        ".jpeg",
        ".png",
        ".gif",
        ".webp",
        ".svg",
        ".bmp",
        ".tiff",
        ".mp4",
        ".mov",
        ".webm",
    }:
        return known_from_url

    mapping = {
        "image/jpeg": ".jpg",
        "image/png": ".png",
        "image/gif": ".gif",
        "image/webp": ".webp",
        "image/svg+xml": ".svg",
        "image/bmp": ".bmp",
        "image/tiff": ".tiff",
        "video/mp4": ".mp4",
        "video/quicktime": ".mov",
        "video/webm": ".webm",
    }

    if content_type:
        content_type = content_type.split(";", 1)[0].strip().lower()
        if content_type in mapping:
            return mapping[content_type]
        guessed = mimetypes.guess_extension(content_type)
        if guessed:
            return guessed

    return ".bin"


def guess_extension_from_bytes(data: bytes) -> str:
    if data.startswith(b"\xff\xd8\xff"):
        return ".jpg"
    if data.startswith(b"\x89PNG\r\n\x1a\n"):
        return ".png"
    if data.startswith((b"GIF87a", b"GIF89a")):
        return ".gif"
    if data.startswith(b"BM"):
        return ".bmp"
    if data.startswith((b"II*\x00", b"MM\x00*")):
        return ".tiff"
    if len(data) >= 12 and data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return ".webp"
    if len(data) >= 12 and data[4:8] == b"ftyp":
        return ".mp4"
    return ".bin"


def download_attachment(url: str) -> tuple[bytes, str]:
    req = urllib.request.Request(
        url,
        headers={
            "User-Agent": "github-actions-blog-post-bot",
            "Accept": "*/*",
        },
    )
    with urllib.request.urlopen(req, timeout=60) as response:
        chunks = []
        size = 0
        while chunk := response.read(min(65536, MAX_DOWNLOAD_BYTES + 1 - size)):
            size += len(chunk)
            if size > MAX_DOWNLOAD_BYTES:
                raise InputError(f"Attachment exceeds the {MAX_DOWNLOAD_BYTES}-byte download limit")
            chunks.append(chunk)
        return b"".join(chunks), response.headers.get("Content-Type", "")


def image_has_alpha(image: Image.Image) -> bool:
    if image.mode in {"RGBA", "LA"}:
        return True
    if image.mode == "P" and "transparency" in image.info:
        return True
    return "A" in image.getbands()


def flatten_to_rgb(image: Image.Image) -> Image.Image:
    if image_has_alpha(image):
        rgba = image.convert("RGBA")
        background = Image.new("RGBA", rgba.size, (255, 255, 255, 255))
        return Image.alpha_composite(background, rgba).convert("RGB")
    if image.mode == "RGB":
        return image.copy()
    return image.convert("RGB")


def resize_image(image: Image.Image, scale: float) -> Image.Image:
    if scale == 1.0:
        return image.copy()

    width = max(1, round(image.width * scale))
    height = max(1, round(image.height * scale))
    return image.resize((width, height), RESAMPLING_LANCZOS)


def encode_image_candidate(
    image: Image.Image,
    extension: str,
    *,
    quality: int | None,
    icc_profile: bytes | None,
) -> bytes:
    output = io.BytesIO()
    save_kwargs = {}
    working = image

    if extension == ".jpg":
        working = flatten_to_rgb(image)
        save_kwargs = {
            "format": "JPEG",
            "quality": quality or JPEG_QUALITY_STEPS[-1],
            "optimize": True,
            "progressive": True,
        }
    elif extension == ".png":
        save_kwargs = {
            "format": "PNG",
            "optimize": True,
            "compress_level": 9,
        }
    elif extension == ".webp":
        if image.mode not in {"RGB", "RGBA", "L"}:
            working = image.convert("RGBA" if image_has_alpha(image) else "RGB")
        save_kwargs = {
            "format": "WEBP",
            "quality": quality or WEBP_QUALITY_STEPS[-1],
            "method": 6,
        }
    else:  # pragma: no cover
        raise ValueError(f"Unsupported output extension: {extension}")

    if icc_profile:
        save_kwargs["icc_profile"] = icc_profile

    working.save(output, **save_kwargs)
    if working is not image:
        working.close()
    return output.getvalue()


def budget_candidate_extensions(source_extension: str, has_alpha: bool) -> tuple[str, ...]:
    if source_extension in {".jpg", ".jpeg", ".tif", ".tiff", ".bmp"}:
        return (".jpg", ".webp")
    if source_extension == ".png":
        return (".png", ".webp") if has_alpha else (".png", ".webp", ".jpg")
    if source_extension == ".webp":
        return (".webp",) if has_alpha else (".webp", ".jpg")
    if source_extension == ".gif":
        return (".webp",) if has_alpha else (".webp", ".jpg")
    return (source_extension,)


def budget_quality_steps(extension: str) -> tuple[int | None, ...]:
    if extension == ".jpg":
        return JPEG_QUALITY_STEPS
    if extension == ".webp":
        return WEBP_QUALITY_STEPS
    return (None,)


def optimize_image_asset(data: bytes, extension: str, source_url: str, warnings: List[str]) -> tuple[bytes, str]:
    extension = extension.lower()

    if extension not in RASTER_IMAGE_EXTENSIONS:
        raise InputError("Attachments must be raster images (JPEG, PNG, WebP, GIF, BMP, or TIFF).")
    if Image is None or ImageOps is None:
        raise InputError("Pillow is required to validate image attachments.")

    # Validate actual bytes, dimensions, and decoding before accepting originals.
    try:
        with python_warnings.catch_warnings():
            python_warnings.simplefilter("error", Image.DecompressionBombWarning)
            with Image.open(io.BytesIO(data)) as probe:
                if probe.width * probe.height > MAX_IMAGE_PIXELS:
                    raise InputError(f"Attachment exceeds {MAX_IMAGE_PIXELS} pixels")
                detected = {"JPEG": ".jpg", "PNG": ".png", "WEBP": ".webp", "GIF": ".gif", "BMP": ".bmp", "TIFF": ".tiff"}.get(probe.format)
                if not detected:
                    raise InputError("Unsupported image format")
                probe.verify()
            extension = detected
    except InputError:
        raise
    except Exception as exc:
        raise InputError("Attachment is not a valid supported image") from exc

    try:
        with Image.open(io.BytesIO(data)) as image:
            if getattr(image, "is_animated", False) and getattr(image, "n_frames", 1) > 1:
                if extension in BUDGETED_IMAGE_EXTENSIONS and len(data) > MAX_IMAGE_BYTES:
                    raise InputError(
                        f"Animated attachment exceeds {MAX_IMAGE_BYTES} bytes and cannot be optimized automatically: {source_url}"
                    )
                return data, extension

            orientation = image.getexif().get(EXIF_ORIENTATION_TAG)
            normalized = ImageOps.exif_transpose(image)
            needs_orientation_fix = orientation not in (None, 1)
            needs_budget_fix = extension in BUDGETED_IMAGE_EXTENSIONS and len(data) > MAX_IMAGE_BYTES
            needs_format_fix = extension in {".tif", ".tiff", ".bmp"}

            if not (needs_orientation_fix or needs_budget_fix or needs_format_fix):
                return data, extension

            icc_profile = image.info.get("icc_profile")
            has_alpha = image_has_alpha(normalized)

            try:
                for scale in RESIZE_SCALE_STEPS:
                    resized = resize_image(normalized, scale)
                    try:
                        for candidate_extension in budget_candidate_extensions(extension, has_alpha):
                            for quality in budget_quality_steps(candidate_extension):
                                candidate_data = encode_image_candidate(
                                    resized,
                                    candidate_extension,
                                    quality=quality,
                                    icc_profile=icc_profile,
                                )
                                if (
                                    candidate_extension not in BUDGETED_IMAGE_EXTENSIONS
                                    or len(candidate_data) <= MAX_IMAGE_BYTES
                                ):
                                    return candidate_data, candidate_extension
                    finally:
                        resized.close()
            finally:
                normalized.close()
    except InputError:
        raise
    except Exception as exc:
        raise InputError(f"Attachment could not be safely processed: {source_url}") from exc

    raise InputError(f"Attachment could not be reduced below {MAX_IMAGE_BYTES} bytes automatically: {source_url}")


def occupied_image_stems(directory: pathlib.Path) -> set[str]:
    # ImageMagick drops the source extension when naming e.g. photo-240.webp.
    return {path.stem.casefold() for path in directory.iterdir() if path.suffix.lower() in RASTER_IMAGE_EXTENSIONS}


def replace_attachment_images(
    markdown: str,
    date_str: str,
    slug: str,
    issue_number: int,
) -> Tuple[str, List[str], List[str]]:
    validate_submission_body(markdown)
    IMAGES_ROOT.mkdir(parents=True, exist_ok=True)

    replaced_files: List[str] = []
    warnings: List[str] = []
    cache: Dict[str, str] = {}
    counter = 0
    image_numbers = count(1)
    reserved_stems = occupied_image_stems(IMAGES_ROOT)
    total_bytes = 0

    def localize_attachment(url: str, alt: str) -> str | None:
        nonlocal counter, total_bytes

        if not is_github_attachment_url(url):
            return None

        if url in cache:
            return build_figure_include(cache[url], alt.strip() or "Image")

        counter += 1
        if counter > MAX_ATTACHMENTS:
            raise InputError(f"At most {MAX_ATTACHMENTS} attachments are allowed")
        try:
            data, content_type = download_attachment(url)
        except InputError:
            raise
        except Exception as exc:  # pragma: no cover
            warnings.append(f"Failed to download attachment: {url} ({exc})")
            return None

        total_bytes += len(data)
        if total_bytes > MAX_ATTACHMENT_BYTES:
            raise InputError(f"Attachments exceed the {MAX_ATTACHMENT_BYTES}-byte total limit")
        extension = guess_extension(url, content_type)
        if extension == ".bin":
            extension = guess_extension_from_bytes(data)

        data, extension = optimize_image_asset(data, extension, url, warnings)

        # Reopening a merged issue must not replace the original article's photos.
        for number in image_numbers:
            stem = f"{date_str}_{slug}_issue{issue_number}_{number:02d}"
            if stem.casefold() in reserved_stems:
                continue
            filename = f"{stem}{extension}"
            output_path = IMAGES_ROOT / filename
            try:
                image_file = output_path.open("xb")
            except FileExistsError:
                continue
            with image_file:
                rollback.callback(output_path.unlink, missing_ok=True)
                image_file.write(data)
            break

        local_asset_path = f"assets/img/posts/{filename}"
        cache[url] = local_asset_path
        replaced_files.append(f"/{local_asset_path}")
        return build_figure_include(local_asset_path, alt.strip() or "Image")

    def _replace_markdown_image(match: re.Match) -> str:
        replacement = localize_attachment(match.group("url"), match.group("alt"))
        if replacement is None:
            return match.group(0)
        return f"\n\n{replacement}\n\n"

    def _replace_html_image(match: re.Match) -> str:
        attributes = parse_html_attributes(match.group("attrs"))
        url = attributes.get("src", "").strip()
        if not url:
            return match.group(0)

        replacement = localize_attachment(url, attributes.get("alt", ""))
        if replacement is None:
            return match.group(0)
        return f"\n\n{replacement}\n\n"

    with ExitStack() as rollback:
        replaced_markdown = MARKDOWN_IMAGE_PATTERN.sub(_replace_markdown_image, markdown)
        replaced_markdown = HTML_IMAGE_TAG_PATTERN.sub(_replace_html_image, replaced_markdown)
        validate_generated_body_markdown(replaced_markdown)
        rollback.pop_all()
    return replaced_markdown, replaced_files, warnings


def choose_post_path(date_str: str, slug: str, lang: str, issue_number: int) -> pathlib.Path:
    lang_dir = POSTS_ROOT / lang
    lang_dir.mkdir(parents=True, exist_ok=True)

    # /blog/:year/:title/ omits month and day. Scheduled files keep their URLs
    # after publication even though their sources never move into _posts.
    scheduled_dir = REPO_ROOT / "_scheduled" / lang
    for candidate in (slug, f"{slug}-issue{issue_number}"):
        pattern = f"{date_str[:4]}-??-??-{candidate}.md"
        if not any(lang_dir.glob(pattern)) and not any(scheduled_dir.glob(pattern)):
            return lang_dir / f"{date_str}-{candidate}.md"
    raise InputError("Both post URLs are already in use. Choose a different URL slug.")


def build_markdown(
    *,
    title: str,
    date_str: str,
    author: str,
    body_markdown: str,
) -> str:
    normalized_body = normalize_body_markdown(body_markdown)
    lines = [
        "---",
        "layout: post",
        f"title: {yaml_double_quote(title)}",
        f"date: {date_str}",
        "last_updated:",
        f"author: {yaml_quote(author)}",
        "thumbnail:",
        "---",
        "",
        normalized_body,
        "",
    ]
    return "\n".join(lines)


def build_issue_title(title: str) -> str:
    return f"Blog post submission: {title}"


def set_output(name: str, value: str) -> None:
    output_file = os.environ.get("GITHUB_OUTPUT")
    if not output_file:
        return

    with open(output_file, "a", encoding="utf-8") as f:
        if "\n" in value:
            f.write(f"{name}<<EOF\n{value}\nEOF\n")
        else:
            f.write(f"{name}={value}\n")


def main() -> int:
    issue = load_issue_from_event()

    issue_number = int(issue.get("number"))
    issue_body = issue.get("body", "") or ""
    issue_user = issue.get("user", {}).get("login", "unknown")

    sections = parse_sections(issue_body)

    title = validate_plain_text_submission_value(
        "Post title",
        first_non_empty(
            sections,
            FIELD_TITLES["title"],
            required=True,
        ),
    )
    date_str = parse_iso_date(
        first_non_empty(
            sections,
            FIELD_TITLES["date"],
            required=True,
        )
    )
    lang = normalize_language(
        first_non_empty(sections, FIELD_TITLES["lang"], required=False) or "ja"
    )
    author = build_author_html(issue_user)
    requested_slug = first_non_empty(
        sections,
        FIELD_TITLES["slug"],
        required=False,
    )
    content = first_non_empty(
        sections,
        FIELD_TITLES["body"],
        required=True,
        preserve_whitespace=True,
    )

    slug = normalize_slug(requested_slug) if requested_slug else slugify(title)
    if not slug:
        slug = f"post-{issue_number}"

    post_path = choose_post_path(date_str=date_str, slug=slug, lang=lang, issue_number=issue_number)
    content, replaced_files, warnings = replace_attachment_images(
        markdown=content,
        date_str=date_str,
        slug=slug,
        issue_number=issue_number,
    )
    post_markdown = build_markdown(
        title=title,
        date_str=date_str,
        author=author,
        body_markdown=content,
    )
    with post_path.open("x", encoding="utf-8") as post:
        post.write(post_markdown)

    relative_post_path = post_path.relative_to(REPO_ROOT).as_posix()

    pr_body_lines = [
        f"This PR was automatically created from issue #{issue_number}.",
        "",
        f"- Source issue: #{issue_number}",
        f"- Submitter: @{issue_user}",
        f"- Generated post: `{relative_post_path}`",
        f"- Downloaded attachments: {len(replaced_files)}",
    ]

    if replaced_files:
        pr_body_lines.extend(["", "Downloaded files:"])
        pr_body_lines.extend([f"- `{path.lstrip('/')}`" for path in replaced_files])

    if warnings:
        pr_body_lines.extend(["", "Warnings:"])
        pr_body_lines.extend([f"- {warning}" for warning in warnings])

    pr_body_lines.extend(["", f"Closes #{issue_number}"])

    set_output("branch_name", f"codex/blog-post-issue-{issue_number}")
    set_output("issue_title", build_issue_title(title))
    set_output("pr_title", f"[Blog Submission] {title}")
    set_output("commit_message", f"blog: add submission from issue #{issue_number}")
    set_output("pr_body", "\n".join(pr_body_lines))
    set_output("issue_number", str(issue_number))
    set_output("generated_post", relative_post_path)

    summary = [
        f"Generated post: {relative_post_path}",
        f"Downloaded attachments: {len(replaced_files)}",
        f"Warnings: {len(warnings)}",
    ]
    print("\n".join(summary))
    return 0


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except InputError as exc:
        print(f"Input error: {exc}", file=sys.stderr)
        raise SystemExit(1)
