import importlib.util
import io
import os
import pathlib
import tempfile
import unittest
from unittest import mock

from PIL import Image


REPO_ROOT = pathlib.Path(__file__).resolve().parents[1]
MODULE_PATH = REPO_ROOT / ".github" / "scripts" / "create_blog_post_from_issue.py"
SPEC = importlib.util.spec_from_file_location("create_blog_post_from_issue", MODULE_PATH)
MODULE = importlib.util.module_from_spec(SPEC)
assert SPEC.loader is not None
SPEC.loader.exec_module(MODULE)


class CreateBlogPostFromIssueTests(unittest.TestCase):
    def test_post_path_reserves_the_year_and_slug_in_each_language(self) -> None:
        for collection in ("_posts", "_scheduled"):
            with self.subTest(collection=collection), tempfile.TemporaryDirectory() as tmp:
                root = pathlib.Path(tmp)
                source = root / collection / "ja/2026-01-15-report.md"
                source.parent.mkdir(parents=True)
                source.write_text("Existing article")
                with mock.patch.multiple(MODULE, REPO_ROOT=root, POSTS_ROOT=root / "_posts"):
                    self.assertEqual(MODULE.choose_post_path("2026-12-01", "report", "ja", 23).name, "2026-12-01-report-issue23.md")
                    self.assertEqual(MODULE.choose_post_path("2026-12-01", "report", "en-us", 23).name, "2026-12-01-report.md")
                    self.assertEqual(MODULE.choose_post_path("2027-01-15", "report", "ja", 23).name, "2027-01-15-report.md")
                    self.assertEqual(MODULE.choose_post_path("2026-01-15", "report", "ja", 23).name, "2026-01-15-report-issue23.md")

    def test_occupied_issue_suffix_rejects_submission_before_downloading_images(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = pathlib.Path(tmp)
            directory = root / "_posts/ja"
            directory.mkdir(parents=True)
            for stem in ("report", "report-issue23"):
                (directory / f"2026-10-02-{stem}.md").write_text("Existing article")
            issue = {
                "number": 23,
                "user": {"login": "author"},
                "body": (
                    "### Post title\nReport\n### Post date (YYYY-MM-DD)\n2026-10-02\n### Language\nja\n"
                    "### Body (Markdown)\n![Image](https://github.com/user-attachments/assets/photo)\n"
                ),
            }
            with (
                mock.patch.multiple(MODULE, REPO_ROOT=root, POSTS_ROOT=root / "_posts", IMAGES_ROOT=root / "assets/img/posts"),
                mock.patch.object(MODULE, "load_issue_from_event", return_value=issue),
                mock.patch.object(MODULE, "set_output"),
                mock.patch.object(MODULE, "download_attachment") as download,
            ):
                with self.assertRaisesRegex(MODULE.InputError, "different URL slug"):
                    MODULE.main()
                download.assert_not_called()
            self.assertEqual((directory / "2026-10-02-report-issue23.md").read_text(), "Existing article")

    def test_main_preserves_body_headings_code_and_whitespace(self) -> None:
        body = '    indented code\n\nOpening paragraph  \n\n### Results\nImportant result\n\n```markdown\n### Post title\nexample title\n\n\n### Body (Markdown)\nexample body\n```\n\n### Conclusion\nImportant conclusion  '
        for body_label in MODULE.FIELD_TITLES["body"]:
            with self.subTest(body_label=body_label), tempfile.TemporaryDirectory() as tmpdir:
                root = pathlib.Path(tmpdir)
                issue = {
                    "number": 123,
                    "user": {"login": "author"},
                    "body": f'### Post title\n\n春探し Spring\n\n### Post date (YYYY-MM-DD)\n\n2026-10-02\n\n### Language\n\nen-us\n\n### URL slug (optional)\n\n_No response_\n\n### {body_label}\n\n{body}\n',
                }
                with (
                    mock.patch.object(MODULE, "REPO_ROOT", root),
                    mock.patch.object(MODULE, "POSTS_ROOT", root / "_posts"),
                    mock.patch.object(MODULE, "load_issue_from_event", return_value=issue),
                    mock.patch.object(MODULE, "set_output"),
                ):
                    self.assertEqual(MODULE.main(), 0)
                post = (root / "_posts/en-us/2026-10-02-spring.md").read_text()
                self.assertIn('title: "春探し Spring"', post)
                self.assertEqual(post.split("---\n", 2)[2], f"\n{body}\n")

    def test_parse_sections_handles_current_labels_and_missing_body(self) -> None:
        issue_body = "\r\n\r\n".join(
            f"### {MODULE.FIELD_TITLES[field][0]}\r\n\r\n{value}"
            for field, value in [("title", "記事"), ("date", "2026-10-02"), ("lang", "ja"), ("slug", "_No response_"), ("body", "_No response_")]
        ) + "\r\n"
        sections = MODULE.parse_sections(issue_body)
        self.assertEqual(MODULE.first_non_empty(sections, MODULE.FIELD_TITLES["title"], required=True), "記事")
        self.assertEqual(MODULE.first_non_empty(sections, MODULE.FIELD_TITLES["slug"]), "")
        with self.assertRaisesRegex(MODULE.InputError, "Missing required field"):
            MODULE.first_non_empty(sections, MODULE.FIELD_TITLES["body"], required=True, preserve_whitespace=True)

    def test_validate_plain_text_submission_value_rejects_markup(self) -> None:
        with self.assertRaisesRegex(MODULE.InputError, "must not include HTML markup"):
            MODULE.validate_plain_text_submission_value("Post title", "<script>alert(1)</script>")

        with self.assertRaisesRegex(MODULE.InputError, "must not include Liquid markup"):
            MODULE.validate_plain_text_submission_value("Post title", "{% include evil %}")

    def test_optimize_image_asset_keeps_budget(self) -> None:
        image = Image.frombytes("RGB", (1200, 1200), os.urandom(1200 * 1200 * 3))
        buffer = io.BytesIO()
        image.save(buffer, format="JPEG", quality=95)
        original_bytes = buffer.getvalue()
        self.assertGreater(len(original_bytes), MODULE.MAX_IMAGE_BYTES)

        optimized_bytes, optimized_extension = MODULE.optimize_image_asset(
            original_bytes,
            ".jpg",
            "https://example.com/test.jpg",
            [],
        )

        self.assertEqual(optimized_extension, ".jpg")
        self.assertLessEqual(len(optimized_bytes), MODULE.MAX_IMAGE_BYTES)

    def test_replace_attachment_images_converts_html_image_tags(self) -> None:
        buffer = io.BytesIO()
        Image.new("RGB", (16, 16), color=(12, 34, 56)).save(buffer, format="PNG")
        image_bytes = buffer.getvalue()
        html_image = (
            '<img width="1584" height="1193" alt="Image" '
            'src="https://github.com/user-attachments/assets/8695a3da-3d9f-44ee-9dfe-dd42dcc6b86b" />'
        )

        with tempfile.TemporaryDirectory() as tmpdir:
            original_images_root = MODULE.IMAGES_ROOT
            MODULE.IMAGES_ROOT = pathlib.Path(tmpdir)
            try:
                with mock.patch.object(MODULE, "download_attachment", return_value=(image_bytes, "image/png")):
                    replaced_markdown, replaced_files, warnings = MODULE.replace_attachment_images(
                        markdown=html_image,
                        date_str="2026-03-19",
                        slug="internship-report",
                        issue_number=17,
                    )
            finally:
                MODULE.IMAGES_ROOT = original_images_root

        expected_asset = "assets/img/posts/2026-03-19_internship-report_issue17_01.png"
        self.assertIn(f'path="{expected_asset}"', replaced_markdown)
        self.assertIn('width="450"', replaced_markdown)
        self.assertEqual(replaced_files, [f"/{expected_asset}"])
        self.assertEqual(warnings, [])
        MODULE.validate_generated_body_markdown(replaced_markdown)

    def test_build_figure_include_escapes_liquid_delimiters_in_alt_text(self) -> None:
        figure = MODULE.build_figure_include("assets/img/posts/sample.jpg", 'brace {% %} "quote"')
        self.assertIn("&#123;&#37;", figure)
        self.assertIn("&quot;quote&quot;", figure)

    def test_reopened_issue_preserves_previous_photos_and_reuses_repeated_attachments(self) -> None:
        buffer = io.BytesIO()
        Image.new("RGB", (16, 16), color="green").save(buffer, format="PNG")
        body = "\n".join(f"![Photo {i}](https://github.com/user-attachments/assets/{i})" for i in [1, 2, 1])
        with tempfile.TemporaryDirectory() as tmp:
            images = pathlib.Path(tmp)
            existing = images / "2026-10-02_report_issue23_01.png"
            existing.write_bytes(b"already published")
            other_format = images / "2026-10-02_report_issue23_02.JPG"
            other_format.write_bytes(b"another published photo")
            with (
                mock.patch.object(MODULE, "IMAGES_ROOT", images),
                mock.patch.object(MODULE, "download_attachment", return_value=(buffer.getvalue(), "image/png")) as download,
            ):
                markdown, paths, warnings = MODULE.replace_attachment_images(body, "2026-10-02", "report", 23)
            self.assertEqual(existing.read_bytes(), b"already published")
            self.assertEqual(other_format.read_bytes(), b"another published photo")
            self.assertEqual(download.call_count, 2)
            self.assertEqual(warnings, [])
            self.assertEqual(paths, [f"/assets/img/posts/2026-10-02_report_issue23_{n:02d}.png" for n in (3, 4)])
            for path, occurrences in zip(paths, [2, 1]):
                self.assertEqual(markdown.count(path.lstrip("/")), occurrences)
                self.assertEqual((images / pathlib.Path(path).name).read_bytes(), buffer.getvalue())

    def test_original_liquid_and_html_attributes_cannot_bypass_validation(self):
        for body in [
            '<script>alert(1)</script>',
            'before {{ site.title }} after',
            '{% include figure.liquid path="assets/img/posts/sample.jpg" caption="<script>alert(1)</script>" %}',
            '<img src="https://github.com/user-attachments/assets/abc" onerror="alert(1)">',
            '[click](java&#115;cript:alert%281%29)',
            '[click](javascript%3Aalert%281%29)',
        ]:
            with self.subTest(body=body), tempfile.TemporaryDirectory() as tmp:
                with mock.patch.object(MODULE, "IMAGES_ROOT", pathlib.Path(tmp)), mock.patch.object(MODULE, "download_attachment") as download:
                    with self.assertRaises(MODULE.InputError):
                        MODULE.replace_attachment_images(body, "2026-09-22", "audit", 1)
                    download.assert_not_called()

    def test_download_is_bounded_even_without_content_length(self):
        response = mock.MagicMock()
        response.__enter__.return_value = response
        response.read.side_effect = [b'x' * 8, b'x' * 3]
        with mock.patch.object(MODULE, "MAX_DOWNLOAD_BYTES", 10), mock.patch.object(MODULE.urllib.request, "urlopen", return_value=response):
            with self.assertRaisesRegex(MODULE.InputError, "download limit"):
                MODULE.download_attachment('https://github.com/user-attachments/assets/example')

    def test_rejects_invalid_svg_and_excessive_pixels(self):
        for data, extension in [(b'<svg/>', '.svg'), (b'<html/>', '.png')]:
            with self.subTest(extension=extension), self.assertRaises(MODULE.InputError):
                MODULE.optimize_image_asset(data, extension, 'test', [])
        buffer = io.BytesIO()
        Image.new('RGB', (20, 20)).save(buffer, format='PNG')
        with mock.patch.object(MODULE, 'MAX_IMAGE_PIXELS', 100):
            with self.assertRaisesRegex(MODULE.InputError, 'pixels'):
                MODULE.optimize_image_asset(buffer.getvalue(), '.png', 'test', [])

    def test_attachment_count_and_combined_bytes_are_bounded(self):
        buffer = io.BytesIO()
        Image.new('RGB', (16, 16)).save(buffer, format='PNG')
        data = buffer.getvalue()
        body = '\n'.join(f'![Image](https://github.com/user-attachments/assets/{i})' for i in range(2))
        for setting, limit in [('MAX_ATTACHMENTS', 1), ('MAX_ATTACHMENT_BYTES', len(data))]:
            with self.subTest(setting=setting), tempfile.TemporaryDirectory() as tmp:
                with mock.patch.object(MODULE, 'IMAGES_ROOT', pathlib.Path(tmp)), mock.patch.object(MODULE, setting, limit), mock.patch.object(MODULE, 'download_attachment', return_value=(data, 'image/png')):
                    with self.assertRaises(MODULE.InputError):
                        MODULE.replace_attachment_images(body, '2026-09-22', 'audit', 1)
                    self.assertEqual(list(pathlib.Path(tmp).iterdir()), [])


if __name__ == "__main__":
    unittest.main()
