import importlib.util
import tempfile
import unittest
from pathlib import Path


MODULE_PATH = Path(__file__).parents[1] / ".github" / "scripts" / "validate_generated_sitemap.py"
SPEC = importlib.util.spec_from_file_location("validate_generated_sitemap", MODULE_PATH)
assert SPEC and SPEC.loader
MODULE = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(MODULE)


def sitemap(*urls: str) -> str:
    entries = "".join(f"<url><loc>{url}</loc></url>" for url in urls)
    return f'<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">{entries}</urlset>'


class ValidateGeneratedSitemapTest(unittest.TestCase):
    def test_reports_unsupported_xml_encodings(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            path = root / "sitemap.xml"
            for encoding in ("unknown-encoding", "UTF-7"):
                with self.subTest(encoding=encoding):
                    path.write_text(f'<?xml version="1.0" encoding="{encoding}"?>' + sitemap("https://example.test/"))
                    errors = MODULE.validate_sitemap(path, root, "https://example.test")
                    self.assertEqual(1, len(errors))
                    self.assertIn("cannot read sitemap", errors[0])

    def test_requires_a_urlset_and_one_location_per_url(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root / "index.html").write_text("ok")
            path = root / "sitemap.xml"
            valid = sitemap("https://example.test/")
            for content, expected in (
                (valid.replace("urlset", "other"), "urlset"),
                (valid.replace("</urlset>", "<url/></urlset>"), "url 2"),
                (valid.replace("</url>", "<loc>https://example.test/index.html</loc></url>"), "url 1"),
            ):
                with self.subTest(content=content):
                    path.write_text(content)
                    errors = MODULE.validate_sitemap(path, root, "https://example.test")
                    self.assertEqual(1, len(errors))
                    self.assertIn(expected, errors[0])

    def test_rejects_paths_outside_generated_site(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            site_dir = root / "_site"
            site_dir.mkdir()
            (root / "outside.html").write_text("not deployed")
            (site_dir / "linked.html").symlink_to(root / "outside.html")
            for path in ("../outside.html", "%2e%2e/outside.html", "linked.html"):
                with self.subTest(path=path):
                    sitemap_path = site_dir / "sitemap.xml"
                    sitemap_path.write_text(sitemap(f"https://example.test/{path}"))
                    errors = MODULE.validate_sitemap(sitemap_path, site_dir, "https://example.test")
                    self.assertEqual(1, len(errors))
                    self.assertIn("escapes the generated site", errors[0])

    def test_accepts_encoded_local_paths(self):
        with tempfile.TemporaryDirectory() as directory:
            site_dir = Path(directory)
            (site_dir / "日本語").mkdir()
            (site_dir / "日本語" / "index.html").write_text("ok")
            (site_dir / "100% complete.html").write_text("ok")
            sitemap_path = site_dir / "sitemap.xml"
            sitemap_path.write_text(
                sitemap("https://example.test/%E6%97%A5%E6%9C%AC%E8%AA%9E/", "https://example.test/100%25%20complete.html")
            )
            self.assertEqual([], MODULE.validate_sitemap(sitemap_path, site_dir, "https://example.test"))

    def test_rejects_malformed_locations_even_when_normalization_finds_a_file(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root / "ja").mkdir()
            (root / "ja" / "index.html").touch()
            for name in ("a b.html", "100%.html", "bad%zz.html", "\ufffd.html"):
                (root / name).touch()
            path = root / "sitemap.xml"
            for location in (
                "ja/?", "ja/#", "j\ta/", "ja/<other/>ignored", "ja/../ja/", "ja/./", "ja//",
                "ja%2Findex.html", "ja%5Cindex.html", "a b.html", "100%.html", "bad%zz.html", "%ff.html",
            ):
                with self.subTest(location=location):
                    path.write_text(sitemap(f"https://example.test/{location}"))
                    errors = MODULE.validate_sitemap(path, root, "https://example.test")
                    self.assertEqual(1, len(errors))
                    self.assertNotIn("generated file is missing", errors[0])

    def test_rejects_distinct_locations_that_repeat_the_same_page(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root / "ja").mkdir()
            (root / "ja" / "index.html").touch()
            path = root / "sitemap.xml"
            path.write_text(
                sitemap("https://example.test/ja/", "https://example.test/ja/index.html", "https://example.test/%6Aa/")
            )
            errors = MODULE.validate_sitemap(path, root, "https://example.test")
            self.assertEqual(2, len(errors))
            for error in errors:
                self.assertIn("same generated file", error)
                self.assertIn("https://example.test/ja/", error)

    def test_accepts_urls_with_matching_generated_files(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            site_dir = root / "_site"
            (site_dir / "research" / "1_project").mkdir(parents=True)
            (site_dir / "research" / "1_project" / "index.html").write_text("ok")
            sitemap_path = site_dir / "sitemap.xml"
            sitemap_path.write_text(sitemap("https://example.test/research/1_project/"))

            self.assertEqual([], MODULE.validate_sitemap(sitemap_path, site_dir, "https://example.test"))

    def test_rejects_missing_generated_files(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            site_dir = root / "_site"
            site_dir.mkdir()
            sitemap_path = site_dir / "sitemap.xml"
            sitemap_path.write_text(sitemap("https://example.test/projects/1_project/"))

            errors = MODULE.validate_sitemap(sitemap_path, site_dir, "https://example.test")

            self.assertEqual(1, len(errors))
            self.assertIn("generated file is missing", errors[0])

    def test_rejects_external_and_duplicate_urls(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            site_dir = root / "_site"
            site_dir.mkdir()
            sitemap_path = site_dir / "sitemap.xml"
            sitemap_path.write_text(
                sitemap(
                    "https://other.test/",
                    "https://other.test/",
                )
            )

            errors = MODULE.validate_sitemap(sitemap_path, site_dir, "https://example.test")

            self.assertEqual(2, len(errors))
            self.assertTrue(any("unexpected origin" in error for error in errors))
            self.assertTrue(any("duplicate URL" in error for error in errors))


if __name__ == "__main__":
    unittest.main()
