#!/usr/bin/env python3
"""Validate that every generated sitemap URL resolves to a built file."""

from __future__ import annotations

import argparse
import re
import sys
import urllib.parse
import xml.etree.ElementTree as ET
from pathlib import Path


SITEMAP_NAMESPACE = "http://www.sitemaps.org/schemas/sitemap/0.9"
SITEMAP = {"sitemap": SITEMAP_NAMESPACE}


def output_path_for_url(site_dir: Path, url: str, expected_origin: str) -> Path:
    # urlsplit silently removes tabs and newlines and drops empty delimiters.
    if any(char.isspace() or ord(char) < 32 for char in url):
        raise ValueError("unescaped whitespace or control character in URL")
    if "?" in url or "#" in url:
        raise ValueError("sitemap URLs must not contain a query or fragment")
    parsed = urllib.parse.urlsplit(url)
    origin = f"{parsed.scheme}://{parsed.netloc}"
    if origin != expected_origin:
        raise ValueError(f"unexpected origin {origin!r}")

    if re.search(r"%(?![0-9a-fA-F]{2})", parsed.path):
        raise ValueError("invalid percent escape in URL path")
    decoded = urllib.parse.unquote(parsed.path, errors="strict")
    if "\\" in decoded or "//" in decoded or decoded.count("/") != parsed.path.count("/"):
        raise ValueError("ambiguous path separator in URL")
    relative = decoded.removeprefix("/")
    if not relative or parsed.path.endswith("/"):
        relative = f"{relative}index.html"
    root = site_dir.resolve()
    output = (root / relative).resolve()
    if not output.is_relative_to(root):
        raise ValueError("URL path escapes the generated site")
    if any(part in (".", "..") for part in relative.split("/")):
        raise ValueError("URL path contains a dot segment")
    return output


def validate_sitemap(sitemap_path: Path, site_dir: Path, expected_origin: str) -> list[str]:
    try:
        root = ET.parse(sitemap_path).getroot()
    except (ET.ParseError, OSError, LookupError, ValueError) as error:
        return [f"{sitemap_path}: cannot read sitemap: {error}"]

    if root.tag != f"{{{SITEMAP_NAMESPACE}}}urlset":
        return [f"{sitemap_path}: root element is not a sitemap urlset"]
    entries = root.findall("sitemap:url", SITEMAP)
    if not entries:
        return [f"{sitemap_path}: no sitemap URLs found"]

    errors: list[str] = []
    seen: set[str] = set()
    targets: dict[Path, str] = {}
    for index, entry in enumerate(entries, start=1):
        locations = entry.findall("sitemap:loc", SITEMAP)
        if len(locations) != 1:
            errors.append(f"{sitemap_path}: url {index} must have exactly one <loc>")
            continue
        if len(locations[0]):
            errors.append(f"{sitemap_path}: url {index} must have a text-only <loc>")
            continue
        url = locations[0].text or ""
        if not url.strip():
            errors.append(f"{sitemap_path}: empty <loc>")
            continue
        if url in seen:
            errors.append(f"{sitemap_path}: duplicate URL: {url}")
            continue
        seen.add(url)

        try:
            output_path = output_path_for_url(site_dir, url, expected_origin)
        except ValueError as error:
            errors.append(f"{url!r}: {error}")
            continue
        if not output_path.is_file():
            errors.append(f"{url}: generated file is missing ({output_path})")
        elif output_path in targets:
            errors.append(f"{url}: points to the same generated file as {targets[output_path]}")
        else:
            targets[output_path] = url

    return errors


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("sitemap", type=Path)
    parser.add_argument("site_dir", type=Path)
    parser.add_argument("--origin", required=True)
    args = parser.parse_args()

    errors = validate_sitemap(args.sitemap, args.site_dir, args.origin.rstrip("/"))
    if errors:
        print("Generated sitemap validation failed:", file=sys.stderr)
        for error in errors:
            print(f"- {error}", file=sys.stderr)
        return 1

    print(f"Generated sitemap validation passed: {args.sitemap}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
