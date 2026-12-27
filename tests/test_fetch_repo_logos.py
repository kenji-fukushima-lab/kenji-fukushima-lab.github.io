import io
from pathlib import Path
import sys
import tempfile
import unittest
from unittest import mock

from PIL import Image

ROOT = Path(__file__).resolve().parents[1]
with mock.patch.object(sys, "path", [str(ROOT / ".github/scripts"), *sys.path]):
    import fetch_repo_logos as logos


def image_bytes(color="red", *, size=(512, 512), fmt="PNG"):
    output = io.BytesIO()
    Image.new("RGBA", size, color).save(output, format=fmt, lossless=True)
    return output.getvalue()


class RepositoryLogoTest(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.output = Path(directory.name)
        self.target = self.output / "owner/project.webp"

    def refresh(self):
        return logos.refresh_logo("owner/project", "docs/assets/logo-square.png", self.output)

    def test_every_configured_logo_is_listed_and_matches_an_offline_copy(self):
        listed = logos.parse_repositories(ROOT / "_data/repositories.yml")
        sources = logos.logo_sources()
        self.assertTrue(set(sources).issubset(listed))
        copies = {path.relative_to(ROOT / logos.LOGOS).with_suffix("").as_posix() for path in (ROOT / logos.LOGOS).glob("*/*.webp")}
        self.assertEqual(copies, set(sources))
        for repo in sources:
            with self.subTest(repo=repo), Image.open(ROOT / logos.LOGOS / f"{repo}.webp") as image:
                self.assertEqual("WEBP", image.format)
                self.assertEqual((168, 168), image.size)

    def test_source_must_be_listed_and_repository_relative(self):
        listed = logos.parse_repositories(ROOT / "_data/repositories.yml")[0]
        for repo, path in [("not/listed", "icon.png"), (listed, "../icon.png"), (listed, "/icon.png"), (listed, "https://example.org/icon.png")]:
            with self.subTest(repo=repo, path=path), mock.patch.object(logos.json, "loads", return_value={repo: path}):
                with self.assertRaises(ValueError):
                    logos.logo_sources()

    def test_new_default_branch_png_replaces_the_local_image_and_preserves_alpha(self):
        url = "https://raw.githubusercontent.com/owner/project/HEAD/docs/assets/logo-square.png"
        changed = image_bytes((0, 0, 255, 128), size=(256, 256))
        with mock.patch.object(logos.urllib.request, "urlopen", side_effect=[io.BytesIO(image_bytes()), io.BytesIO(changed)]) as fetch:
            self.assertEqual("GitHub", self.refresh())
            first = self.target.read_bytes()
            self.assertEqual("GitHub", self.refresh())
            self.assertEqual([mock.call(url, timeout=10)] * 2, fetch.call_args_list)
        self.assertNotEqual(first, self.target.read_bytes())
        with Image.open(self.target) as image:
            self.assertEqual("WEBP", image.format)
            self.assertEqual((168, 168), image.size)
            self.assertEqual((0, 0, 255, 128), image.getpixel((0, 0)))

    def test_unavailable_or_invalid_source_preserves_a_newer_published_copy(self):
        published = image_bytes("blue", size=logos.SIZE, fmt="WEBP")
        self.target.parent.mkdir()
        for source in (TimeoutError(), b"not an image", image_bytes(size=(42, 40)), image_bytes()[:-30], published):
            self.target.write_bytes(image_bytes(size=logos.SIZE, fmt="WEBP"))
            with mock.patch.object(logos, "download", side_effect=[source, published]) as fetch, mock.patch("sys.stderr"):
                self.assertEqual("published site", self.refresh())
                self.assertEqual(mock.call(f"{logos.PUBLIC_SITE}/assets/repository-logos/owner/project.webp"), fetch.call_args_list[-1])
                self.assertEqual(published, self.target.read_bytes())

    def test_bad_responses_never_overwrite_a_checked_in_logo(self):
        self.target.parent.mkdir()
        original = image_bytes(size=logos.SIZE, fmt="WEBP")
        self.target.write_bytes(original)
        oversized = b"x" * (logos.MAX_BYTES + 1)
        with mock.patch.object(logos.urllib.request, "urlopen", side_effect=[io.BytesIO(oversized), io.BytesIO(b"error")]), mock.patch("sys.stderr"):
            self.assertEqual("local copy", self.refresh())
        self.assertEqual(original, self.target.read_bytes())
        self.target.unlink()
        with mock.patch.object(logos, "download", side_effect=TimeoutError), mock.patch("sys.stderr"):
            with self.assertRaisesRegex(RuntimeError, "No logo available"):
                self.refresh()
