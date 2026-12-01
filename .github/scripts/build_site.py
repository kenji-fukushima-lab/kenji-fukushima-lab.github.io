#!/usr/bin/env python3
"""Build, optimize, and validate a production site from the existing data."""

from __future__ import annotations

import argparse
import os
import pathlib
import subprocess
import sys


ROOT = pathlib.Path(__file__).resolve().parents[2]


def build(destination: pathlib.Path) -> None:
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
    except (OSError, subprocess.CalledProcessError) as error:
        print(error, file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
