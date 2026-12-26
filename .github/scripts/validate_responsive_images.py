#!/usr/bin/env python3
"""Check that local responsive-image width descriptors match generated files."""

import argparse
from html.parser import HTMLParser
from pathlib import Path
import re
import sys
from urllib.parse import unquote, urlsplit

from PIL import Image


URL_TOKEN = re.compile(r"[^,\s]\S*", re.ASCII)


def width_candidates(source):
    # Commas inside a URL (including a data URL) belong to that URL. Look for
    # the candidate separator only after consuming the URL token.
    offset = 0
    while match := URL_TOKEN.search(source, offset):
        raw_url = match.group()
        offset = match.end()
        if raw_url.endswith(","):
            continue  # No descriptor.
        end = source.find(",", offset)
        if end < 0:
            end = len(source)
        descriptors = source[offset:end].split()
        if len(descriptors) == 1 and descriptors[0].endswith("w"):
            yield raw_url, descriptors[0]
        offset = end + 1


class ImageValidator(HTMLParser):
    def __init__(self, root, page, dimensions):
        super().__init__()
        self.root = root.resolve()
        self.page = page.resolve()
        self.dimensions = dimensions
        self.errors = []
        self.checked = 0

    def handle_starttag(self, tag, attrs):
        for attribute, source in attrs:
            if source and attribute in ("srcset", "imagesrcset"):
                self._validate_srcset(source)

    def _validate_srcset(self, source):
        widths = set()
        for raw_url, descriptor in width_candidates(source):
            try:
                url = urlsplit(raw_url)
                if url.scheme or url.netloc:
                    continue
                width = int(descriptor[:-1]) if re.fullmatch(r"[0-9]+w", descriptor) else 0
                if width <= 0 or width in widths:
                    raise ValueError(f"invalid or duplicate width descriptor {descriptor}")
                widths.add(width)
                # Replacement characters could resolve to a different image.
                decoded = unquote(url.path, errors="strict")
                image = ((self.root / decoded.lstrip("/")) if decoded.startswith("/") else (self.page.parent / decoded)).resolve()
                if not image.is_relative_to(self.root):
                    raise ValueError("image path escapes the generated site")
                if image not in self.dimensions:
                    with Image.open(image) as opened:
                        self.dimensions[image] = opened.width
                actual = self.dimensions[image]
                if actual != width:
                    raise ValueError(f"declares {width}w but generated width is {actual}px")
                self.checked += 1
            except (OSError, ValueError) as error:
                self.errors.append(f"{self.page.relative_to(self.root)}: {raw_url}: {error}")


def validate_site(root):
    errors, dimensions, checked = [], {}, 0
    for page in sorted(root.rglob("*.html")):
        try:
            html = page.read_text(encoding="utf-8")
        except (OSError, UnicodeError) as error:
            errors.append(f"{page.relative_to(root)}: cannot read HTML: {error}")
            continue
        validator = ImageValidator(root, page, dimensions)
        validator.feed(html)
        validator.close()
        errors.extend(validator.errors)
        checked += validator.checked
    return errors, checked


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("site", type=Path, nargs="?", default=Path("_site"))
    args = parser.parse_args()
    if not args.site.is_dir():
        parser.error(f"generated site does not exist: {args.site}")
    errors, checked = validate_site(args.site)
    if errors:
        print("\n".join(errors), file=sys.stderr)
        return 1
    print(f"Validated {checked} local responsive-image width descriptors.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
