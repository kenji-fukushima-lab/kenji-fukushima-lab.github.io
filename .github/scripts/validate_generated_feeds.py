#!/usr/bin/env python3
"""Validate generated Atom feeds before deployment."""

from __future__ import annotations

import argparse
import sys
import urllib.parse
import xml.etree.ElementTree as ET
from datetime import datetime
from pathlib import Path


ATOM_NAMESPACE = "http://www.w3.org/2005/Atom"
ATOM = {"atom": ATOM_NAMESPACE}


def valid_https_url(value: str) -> bool:
    if any(char.isspace() for char in value):
        return False
    try:
        parsed = urllib.parse.urlsplit(value)
        # Accessing port also checks its format and range.
        return parsed.scheme == "https" and bool(parsed.hostname) and parsed.port != 0
    except ValueError:
        return False


def single_text(element: ET.Element, name: str) -> str:
    fields = element.findall(f"atom:{name}", ATOM)
    if len(fields) != 1 or len(fields[0]):
        return ""
    return (fields[0].text or "").strip()


def revision_time(element: ET.Element, label: str, errors: list[str]) -> datetime | None:
    value = single_text(element, "updated")
    try:
        timestamp = datetime.fromisoformat(value)
    except ValueError:
        timestamp = None
    if timestamp is None or timestamp.tzinfo is None or "T" not in value:
        errors.append(f"{label} must have exactly one valid <updated> timestamp with a time zone")
        return None
    return timestamp


def validate_feed(path: Path) -> list[str]:
    errors: list[str] = []
    try:
        root = ET.parse(path).getroot()
    except (OSError, ET.ParseError, LookupError, ValueError) as error:
        return [f"{path}: invalid XML: {error}"]

    if root.tag != f"{{{ATOM_NAMESPACE}}}feed":
        errors.append(f"{path}: root element is not an Atom feed")
        return errors

    self_links = [
        link.get("href", "")
        for link in root.findall("atom:link", ATOM)
        if link.get("rel") == "self"
    ]
    if len(self_links) != 1:
        errors.append(f"{path}: expected exactly one self link")
    elif not valid_https_url(self_links[0]):
        errors.append(f"{path}: invalid self URL")

    # Both localized endpoints share a feed id but have distinct self URLs.
    if not valid_https_url(single_text(root, "id")):
        errors.append(f"{path}: expected one HTTPS feed id")
    updated = revision_time(root, f"{path}: feed", errors)
    revisions = []
    seen = set()
    for index, entry in enumerate(root.findall("atom:entry", ATOM), start=1):
        revision = revision_time(entry, f"{path}: entry {index}", errors)
        if revision is not None:
            revisions.append(revision)
        title = " ".join(entry.findtext("atom:title", default="", namespaces=ATOM).split())
        alternate_links = [
            link.get("href", "")
            for link in entry.findall("atom:link", ATOM)
            if link.get("rel", "alternate") == "alternate"
        ]
        if not title:
            errors.append(f"{path}: entry {index} has no title")
        if len(alternate_links) != 1:
            errors.append(f"{path}: entry {index} must have exactly one alternate link")
            continue
        url = alternate_links[0]
        if not valid_https_url(url):
            errors.append(f"{path}: entry {index} has an invalid alternate URL")
        elif single_text(entry, "id") != url:
            errors.append(f"{path}: entry {index} must have one id matching its alternate URL")
        elif url in seen:
            errors.append(f"{path}: entry {index} has duplicate id {url!r}")
        else:
            seen.add(url)

    if not errors and revisions and updated != max(revisions):
        errors.append(f"{path}: feed <updated> must match the latest entry revision")
    return errors


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("feeds", nargs="+", type=Path)
    args = parser.parse_args()

    errors = [error for feed in args.feeds for error in validate_feed(feed)]
    if errors:
        print("\n".join(errors), file=sys.stderr)
        return 1
    print(f"Validated {len(args.feeds)} generated Atom feed(s).")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
