#!/usr/bin/env python3
"""Select build/test coverage from the shared site manifest and page permalinks."""

from __future__ import annotations

import argparse
import codecs
from fnmatch import fnmatchcase
import json
import os
from pathlib import Path
import re
import sys
from urllib.parse import quote_from_bytes

ROOT = Path(__file__).resolve().parents[2]
MANIFEST = json.loads((ROOT / ".github/ci-paths.json").read_text())
ALL_LIGHTHOUSE_URLS = tuple(MANIFEST["lighthouse_paths"])
SITE_PREFIXES = tuple(MANIFEST["site_prefixes"])
SITE_FILES = set(MANIFEST["site_files"])
BUILD_VALIDATION_FILES = set(MANIFEST["build_validation_files"])
LANGUAGES = MANIFEST["languages"]
NOT_FOUND_URLS = {f"{prefix}/404.html" for prefix in LANGUAGES.values()}
sys.path.insert(0, str(ROOT / ".github/scripts"))
from create_profile_update_from_issue import InputError, PROFILE_PHOTO_FINAL_EXTENSIONS, read_profile_data
from select_local_checks import ALL as ALL_LOCAL_CHECKS, select as select_local_checks


def _is_root_public_path(path: str) -> bool:
    return "/" not in path and any(fnmatchcase(path, pattern) for pattern in MANIFEST["root_public_patterns"])


def _is_site_path(path: str) -> bool:
    return path in SITE_FILES or path.startswith(SITE_PREFIXES) or _is_root_public_path(path)


def _git_path(value: str) -> str:
    # Git quotes whole paths and escapes non-ASCII bytes as octal by default.
    if len(value) >= 2 and value[0] == value[-1] == '"':
        return os.fsdecode(codecs.escape_decode(os.fsencode(value[1:-1]))[0])
    return value


def _page_permalink(path: str, root: Path) -> str | None:
    source = root / path
    if not source.is_file() or not source.resolve().is_relative_to(root.resolve()):
        return None
    content = source.read_text(encoding="utf-8")
    front_matter = re.match(r"\A---\s*\n(.*?)\n---(?:\s|$)", content, re.S)
    if not front_matter:
        return None
    match = re.search(r"^permalink:\s*([^\n]+)", front_matter[1], re.M)
    if match:
        permalink = match[1].strip().strip("\"'")
        if permalink.startswith("/") and not any(char in permalink for char in (" ", ",", "?", "#")):
            return permalink
    if path.startswith("_projects/"):
        return f"/research/{quote_from_bytes(os.fsencode(source.stem))}/"
    return None


def _localized(lang: str, path: str) -> str:
    prefix = LANGUAGES[lang]
    return path if prefix and (path == prefix or path.startswith(prefix + "/")) else prefix + path


def _is_registration_with_photo(site_paths: list[str], added_paths: set[str], root: Path) -> bool:
    if len(site_paths) != 2 or not added_paths.issuperset(site_paths):
        return False
    profile, photo = site_paths
    member = re.fullmatch(r"_profiles/current_members/([a-z0-9][a-z0-9-]{0,37})\.md", profile)
    if not member or not photo.startswith("assets/img/people/member-registration-"):
        return False
    sources = (root / profile, root / photo)
    if any(source.is_symlink() or not source.is_file() or not source.resolve().is_relative_to(root.resolve()) for source in sources):
        return False
    try:
        data = read_profile_data(sources[0])
    except (InputError, OSError, UnicodeError):
        return False
    issue = data.get("registration_issue", "")
    if not re.fullmatch(r"[1-9][0-9]*", issue):
        return False
    image = f"people/member-registration-{issue}-{member[1]}{Path(photo).suffix}"
    return (
        Path(photo).suffix in PROFILE_PHOTO_FINAL_EXTENSIONS
        and photo == f"assets/img/{image}"
        and data.get("image") == image
    )


def _browser_urls(paths: list[str], added_paths: set[str], root: Path) -> tuple[str, ...]:
    site_paths = [path for path in paths if _is_site_path(path)]
    if _is_registration_with_photo(site_paths, added_paths, root):
        return tuple(_localized(lang, page) for lang in LANGUAGES for page in ("/", "/people/", "/research/networks/"))
    if any(path in SITE_FILES or path.startswith(tuple(MANIFEST["global_prefixes"])) for path in site_paths):
        return ALL_LIGHTHOUSE_URLS

    urls: set[str] = set()
    for path in site_paths:
        if _is_root_public_path(path):
            # Only ownership verification HTML is exempt from browser checks.
            if path.endswith(".html") and not re.fullmatch(r"google[a-f0-9]+\.html", path):
                source = root / path
                if not source.is_file():
                    return ALL_LIGHTHOUSE_URLS
                # Keep filenames inside a single URL in the comma-separated job output.
                fallback = "/" if path == "index.html" else "/" + quote_from_bytes(os.fsencode(path))
                urls.add(_page_permalink(path, root) or fallback)
            continue
        if path.startswith(("_bibliography/", "_profiles/", "_news/")):
            for lang in LANGUAGES:
                urls.add(_localized(lang, "/"))
                if path.startswith("_bibliography/"):
                    urls.update(_localized(lang, page) for page in ("/publications/", "/resources/", "/research/3_project/"))
                elif path.startswith("_profiles/"):
                    urls.add(_localized(lang, "/people/"))
            continue
        parts = Path(path).parts
        if len(parts) < 3 or parts[1] not in LANGUAGES:
            return ALL_LIGHTHOUSE_URLS
        lang = parts[1]
        if path.startswith(("_posts/", "_scheduled/")):
            urls.add(_localized(lang, "/blog/"))
        elif path.startswith(("_pages/", "_projects/")):
            permalink = _page_permalink(path, root)
            if permalink is None:
                return ALL_LIGHTHOUSE_URLS
            if not permalink.endswith((".xml", ".txt")):
                urls.add(_localized(lang, permalink))
            if path.startswith("_projects/"):
                urls.add(_localized(lang, "/research/"))
        else:
            return ALL_LIGHTHOUSE_URLS
    return tuple(url for url in ALL_LIGHTHOUSE_URLS if url in urls) + tuple(sorted(urls - set(ALL_LIGHTHOUSE_URLS)))


def classify(
    paths: list[str], event: str, *, full: bool = False, root: Path = ROOT, added_paths: set[str] | None = None
) -> dict[str, str]:
    normalized = sorted({path.strip().removeprefix("./") for path in paths if path.strip()})
    scheduled = event == "schedule"
    full = full or event == "workflow_dispatch"
    site_changed = scheduled or full or any(_is_site_path(path) for path in normalized)
    # Scheduled workflows enumerate the repository, rather than changed files.
    ui_changed = not scheduled and any(path == "playwright.config.js" or path.startswith("tests/ui/") for path in normalized)
    browser_urls = ALL_LIGHTHOUSE_URLS if full else (() if scheduled else _browser_urls(normalized, added_paths or set(), root))
    # Playwright exercises both localized error pages, which are excluded from scoring.
    lighthouse_urls = tuple(url for url in browser_urls if url not in NOT_FOUND_URLS)
    selected = ALL_LOCAL_CHECKS if scheduled or full else select_local_checks(normalized)
    result = {
        "checks_required": str(scheduled or full or any(path != "AGENTS.md" for path in normalized)).lower(),
        "site_changed": str(site_changed).lower(),
        "build_required": str(site_changed or ui_changed or not BUILD_VALIDATION_FILES.isdisjoint(normalized)).lower(),
        "browser_required": str(full or ui_changed or bool(browser_urls)).lower(),
        "lighthouse_required": str(bool(lighthouse_urls)).lower(),
        "lighthouse_urls": ",".join(lighthouse_urls),
    }
    result.update({f"{check}_required": str(check in selected).lower() for check in ALL_LOCAL_CHECKS})
    return result


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--event", required=True)
    parser.add_argument("--full", action="store_true", help="Run the full browser/Lighthouse set, including on a scheduled build")
    parser.add_argument("--name-status", action="store_true", help="Read git diff --no-renames --name-status output")
    args = parser.parse_args()
    paths = []
    added_paths = set()
    for line in sys.stdin:
        line = line.rstrip("\n")
        if not line:
            continue
        status, value = line.split("\t", 1) if args.name_status else ("", line)
        path = _git_path(value)
        paths.append(path)
        if status == "A":
            added_paths.add(path)
    for key, value in classify(paths, args.event, full=args.full, added_paths=added_paths).items():
        print(f"{key}={value}")


if __name__ == "__main__":
    main()
