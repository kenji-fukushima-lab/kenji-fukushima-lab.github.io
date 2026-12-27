#!/usr/bin/env python3
"""Refresh public Resources logos in a disposable deployment checkout."""

import argparse
from concurrent.futures import ThreadPoolExecutor
import http.client
import io
import json
from pathlib import Path
import sys
import urllib.parse
import urllib.request

from PIL import Image

from fetch_repo_stats import MAX_WORKERS, parse_repositories


LOGOS = Path("assets/repository-logos")
SIZE = (168, 168)
MAX_BYTES = 4 * 1024 * 1024
PUBLIC_SITE = "https://kenji-fukushima-lab.github.io"
IMAGE_ERRORS = (OSError, http.client.HTTPException, ValueError, SyntaxError, Image.DecompressionBombError)


def valid_logo_path(path: str) -> bool:
    return (
        path.lower().endswith(".png")
        and path.isprintable()
        and not any(char in path for char in "\\:?#")
        and all(part not in ("", ".", "..") for part in path.split("/"))
    )


def logo_sources() -> dict[str, str]:
    listed = set(parse_repositories(Path("_data/repositories.yml")))
    sources = json.loads(Path("_data/repository_logos.json").read_text(encoding="utf-8"))
    for repo, path in sources.items():
        if repo not in listed or any(part in (".", "..") for part in repo.split("/")):
            raise ValueError(f"Invalid or unlisted repository: {repo}")
        if not valid_logo_path(path):
            raise ValueError(f"Expected a repository-relative PNG path for {repo}")
    return sources


def download(url: str) -> bytes:
    with urllib.request.urlopen(url, timeout=10) as response:
        data = response.read(MAX_BYTES + 1)
    if len(data) > MAX_BYTES:
        raise ValueError("logo exceeds 4 MiB")
    return data


def render_logo(data: bytes) -> bytes:
    # Check PNG chunk integrity before decoding and replacing a working logo.
    with Image.open(io.BytesIO(data), formats=["PNG"]) as probe:
        probe.verify()
    with Image.open(io.BytesIO(data), formats=["PNG"]) as source:
        if source.width != source.height or source.width > 2048 or source.is_animated:
            raise ValueError("expected a static square PNG up to 2048 px")
        logo = source.convert("RGBA").resize(SIZE, Image.Resampling.LANCZOS)
    output = io.BytesIO()
    logo.info.clear()
    logo.save(output, format="WEBP", lossless=True, method=6)
    return output.getvalue()


def fetch_logo(repo: str, path: str) -> bytes:
    # HEAD follows the default branch, including repositories still using master.
    url = f"https://raw.githubusercontent.com/{repo}/HEAD/{urllib.parse.quote(path)}"
    return render_logo(download(url))


def refresh_logo(repo: str, path: str, output: Path) -> str:
    target = output / f"{repo}.webp"
    try:
        data = fetch_logo(repo, path)
        origin = "GitHub"
    except IMAGE_ERRORS as error:
        print(f"{repo}: {error}. Trying the published logo.", file=sys.stderr)
        # A fresh checkout may predate an earlier successful scheduled refresh.
        try:
            data = download(f"{PUBLIC_SITE}/{LOGOS}/{repo}.webp")
            with Image.open(io.BytesIO(data), formats=["WEBP"]) as image:
                if image.size != SIZE or image.is_animated:
                    raise ValueError("invalid published logo")
                image.load()
            origin = "published site"
        except IMAGE_ERRORS as fallback_error:
            if not target.is_file():
                raise RuntimeError(f"No logo available for {repo}") from fallback_error
            print(f"{repo}: {fallback_error}. Keeping the local logo.", file=sys.stderr)
            return "local copy"

    if not target.exists() or target.read_bytes() != data:
        target.parent.mkdir(parents=True, exist_ok=True)
        temporary = target.with_suffix(".webp.tmp")
        temporary.write_bytes(data)
        temporary.replace(target)
    return origin


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output-dir", type=Path, default=LOGOS)
    args = parser.parse_args()
    sources = logo_sources()
    with ThreadPoolExecutor(max_workers=MAX_WORKERS) as pool:
        jobs = {repo: pool.submit(refresh_logo, repo, path, args.output_dir) for repo, path in sources.items()}
        for repo, job in jobs.items():
            print(f"{repo}: {job.result()}")


if __name__ == "__main__":
    main()
