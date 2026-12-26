#!/usr/bin/env python3
"""Build, optimize, and validate a production site from the existing data."""

from __future__ import annotations

import argparse
import json
import os
import pathlib
import subprocess
import sys


ROOT = pathlib.Path(__file__).resolve().parents[2]


def check_destination(destination: pathlib.Path) -> None:
    # Jekyll removes files that are not part of the new site during cleanup.
    if not destination.exists() or not any(destination.iterdir()):
        return

    marker = destination / "build-info.json"
    if marker.is_file() and not marker.is_symlink() and (destination / "index.html").is_file():
        try:
            metadata = json.loads(marker.read_text(encoding="utf-8"))
        except ValueError:
            metadata = None
        if (
            isinstance(metadata, dict)
            and metadata.get("environment") in ("development", "production")
            and isinstance(metadata.get("version"), str)
            and metadata["version"]
        ):
            return
    raise ValueError(f"Refusing to clean non-empty directory {destination}. Choose an empty directory or a previous site build.")


def build(destination: pathlib.Path) -> None:
    check_destination(destination)
    subprocess.run(
        ["bundle", "exec", "jekyll", "build", "--destination", str(destination)],
        cwd=ROOT,
        env={**os.environ, "JEKYLL_ENV": "production"},
        check=True,
    )
    subprocess.run(["npm", "run", "css:purge", "--", str(destination)], cwd=ROOT, check=True)
    subprocess.run([sys.executable, ".github/scripts/validate_site_artifact.py", str(destination)], cwd=ROOT, check=True)


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--destination", type=pathlib.Path, default=ROOT / "_site")
    args = parser.parse_args()
    try:
        build(args.destination.resolve())
    except (OSError, ValueError, subprocess.CalledProcessError) as error:
        print(error, file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
