import importlib.util
from pathlib import Path
import tempfile
import unittest

from PIL import Image

SCRIPT = Path(__file__).resolve().parents[1] / ".github/scripts/validate_responsive_images.py"
SPEC = importlib.util.spec_from_file_location("validate_responsive_images", SCRIPT)
MODULE = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(MODULE)


class ResponsiveImageValidationTest(unittest.TestCase):
    def site(self, root, html):
        Image.new("RGB", (200, 300)).save(root / "small.webp")
        page = root / "blog/index.html"
        page.parent.mkdir()
        page.write_text(html)

    def test_picture_thumbnail_and_preload_use_actual_dimensions(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            self.site(root, '<picture><source srcset="/small.webp 200w"></picture>'
                      '<img srcset="../small.webp?v=1 200w">'
                      '<link rel="preload" imagesrcset="/small.webp 200w">')
            self.assertEqual(([], 3), MODULE.validate_site(root))

    def test_reports_wrong_width_missing_derivative_and_zero_width(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            self.site(root, '<img srcset="/small.webp 240w, /missing.webp 480w, /small.webp 0w">')
            errors, checked = MODULE.validate_site(root)
            self.assertEqual(0, checked)
            self.assertEqual(3, len(errors))
            self.assertTrue(any("declares 240w but generated width is 200px" in error for error in errors))
            self.assertTrue(any("missing.webp" in error for error in errors))
            self.assertTrue(any("invalid or duplicate width descriptor 0w" in error for error in errors))

    def test_reports_unreadable_pages_and_continues_checking_later_pages(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root / "bad.html").write_bytes(b"<p>\xff</p>")
            (root / "broken.html").symlink_to("missing.html")
            self.site(root, '<img srcset="/small.webp 200w, /absent.webp 480w">')
            errors, checked = MODULE.validate_site(root)
            self.assertEqual(1, checked)
            self.assertEqual(3, len(errors))
            self.assertTrue(any("bad.html" in error and "utf-8" in error for error in errors))
            self.assertTrue(any("broken.html" in error for error in errors))
            self.assertTrue(any("blog/index.html" in error and "absent.webp" in error for error in errors))

    def test_invalid_path_bytes_do_not_match_a_different_filename(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            self.site(root, '<img srcset="/%FF.webp 200w"><img srcset="/%EF%BF%BD.webp 200w">')
            (root / "small.webp").rename(root / "\ufffd.webp")
            errors, checked = MODULE.validate_site(root)
            self.assertEqual(1, checked)
            self.assertEqual(1, len(errors))
            self.assertIn("%FF.webp", errors[0])

    def test_checks_duplicate_widths_without_fetching_external_images(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            self.site(root, '<img srcset="/small.webp 200w, /small.webp 200w">'
                      '<img srcset="https://example.invalid/remote.webp 800w">')
            errors, checked = MODULE.validate_site(root)
            self.assertEqual(1, checked)
            self.assertEqual(1, len(errors))
            self.assertIn("duplicate width descriptor", errors[0])

    def test_checks_local_candidates_after_data_urls_and_keeps_embedded_commas(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            self.site(root, '<img srcset="data:image/png;base64,ignored 1w, /missing.webp 400w">'
                      '<img srcset="/small,wide.webp 200w">'
                      '<link rel="preload" imagesrcset="/small.webp?crop=1,2 200w">')
            (root / "small,wide.webp").write_bytes((root / "small.webp").read_bytes())
            errors, checked = MODULE.validate_site(root)
            self.assertEqual(2, checked)
            self.assertEqual(1, len(errors))
            self.assertIn("/missing.webp", errors[0])

    def test_widths_require_ascii_digits_even_when_python_can_parse_them(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            self.site(root, '<img srcset="/small.webp +200w"><img srcset="/small.webp 2_00w">'
                      '<img srcset="/small.webp ２００w"><img srcset="/small.webp 0200w">')
            errors, checked = MODULE.validate_site(root)
            self.assertEqual(1, checked)
            self.assertEqual(3, len(errors))
            self.assertTrue(all("invalid or duplicate width descriptor" in error for error in errors))

    def test_skips_data_external_and_non_width_candidates(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            self.site(root, '<img srcset="data:image/png;base64,ignored 200w">'
                      '<img srcset="https://example.invalid/a.webp 200w, '
                      '//example.invalid/b.webp 200w, /small.webp 2x, '
                      '/small.webp, /small.webp 200w extra, /small.webp 200w">'
                      '<img srcset="" imagesrcset><img>')
            self.assertEqual(([], 1), MODULE.validate_site(root))
