import io
import json
import os
from pathlib import Path
import sys
import tempfile
import unittest
from unittest import mock

from PIL import Image

ROOT = Path(__file__).resolve().parents[1]
with mock.patch.object(sys, "path", [str(ROOT / ".github/scripts"), *sys.path]):
    import create_resource_from_issue as resources


class ResourceRequestTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.addCleanup(os.chdir, os.getcwd())
        os.chdir(tmp.name)
        Path("_profiles/current_members").mkdir(parents=True)
        Path("_profiles/current_members/member.md").write_text('---\ngithub: "Member" # account\n---\n')
        Path("_data").mkdir()
        resources.LIST.write_text("github_repos:\n  - lab/Tool\n")
        resources.ABOUT.write_text('"lab/Tool": "Original"\n')
        resources.SOURCES.write_text("{}\n")
        fetch = mock.patch.object(resources, "fetch_repository", side_effect=lambda name: {"private": False, "full_name": name})
        self.fetch = fetch.start()
        self.addCleanup(fetch.stop)
        png = io.BytesIO()
        Image.new("RGBA", (32, 32), "green").save(png, format="PNG")
        download = mock.patch.object(resources.logos, "download", return_value=png.getvalue())
        self.download = download.start()
        self.addCleanup(download.stop)

    def submit(self, action="Add", name="lab/Project", *, login="member", rename="", description="", logo=""):
        fields = {
            resources.ACTION: next(key for key, value in resources.ACTIONS.items() if value == action),
            resources.REPOSITORY: name,
            resources.NEW_NAME: rename,
            resources.DESCRIPTION: description,
            resources.LOGO: logo,
        }
        body = "\r\n\r\n".join(f"### {key}\r\n\r\n{value or '_No response_'}" for key, value in fields.items())
        return resources.generate({"body": body, "user": {"login": login}})

    def test_complete_lifecycle_preserves_other_listings_and_removes_only_website_files(self):
        original = {file: file.read_bytes() for file in Path("_data").iterdir()}
        path = ".github/assets/new logo.png"
        image = Path("assets/repository-logos/lab/Project.webp")
        custom = 'A "quoted" tool: #1'
        title, paths = self.submit(name="https://github.com/lab/Project/", description=custom, logo=path)
        self.assertIn("lab/Project", title)
        self.assertEqual(set(paths), {str(image), *(str(file) for file in original)})
        self.assertEqual(resources.logos.logo_sources(), {"lab/Project": path})
        self.download.assert_called_once_with("https://raw.githubusercontent.com/lab/Project/HEAD/.github/assets/new%20logo.png")
        self.assertIn(json.dumps(custom), resources.ABOUT.read_text())
        with Image.open(image) as result:
            self.assertEqual(result.size, (168, 168))
        self.submit("Update", logo="img/icon.png")
        self.assertEqual(resources.logos.logo_sources(), {"lab/Project": "img/icon.png"})
        self.assertIn(json.dumps(custom), resources.ABOUT.read_text())
        self.submit("Update", rename="shared/New")
        moved = Path("assets/repository-logos/shared/New.webp")
        self.assertFalse(image.exists())
        self.assertTrue(moved.exists())
        self.assertEqual(resources.logos.logo_sources(), {"shared/New": "img/icon.png"})
        self.assertIn('"shared/New": ', resources.ABOUT.read_text())
        self.fetch.reset_mock()
        self.download.reset_mock()
        self.submit("Remove", name="SHARED/new")
        self.fetch.assert_not_called()
        self.download.assert_not_called()
        self.assertFalse(moved.exists())
        self.assertEqual(original, {file: file.read_bytes() for file in Path("_data").iterdir()})

    def test_optional_fields_blank_keep_and_clear_are_distinct(self):
        self.assertEqual(self.submit()[1], [str(resources.LIST)])
        self.download.assert_not_called()
        self.submit("Update", description="Custom", logo="assets/Logo.PNG")
        self.submit("Update", description="Updated")
        self.assertEqual(resources.logos.logo_sources(), {"lab/Project": "assets/Logo.PNG"})
        self.submit("Update", description="CLEAR", logo="clear")
        self.assertEqual(resources.logos.logo_sources(), {})
        self.assertNotIn("lab/Project", resources.ABOUT.read_text())
        self.assertFalse(Path("assets/repository-logos/lab/Project.webp").exists())
        self.assertIn("lab/Project", resources.parse_repositories(resources.LIST))

    def test_invalid_requests_do_not_modify_the_listing(self):
        original = {file: file.read_bytes() for file in Path("_data").iterdir()}
        for args in [
            {"login": "stranger"}, {"name": "LAB/tool"}, {"name": "../x"}, {"name": "lab/.."},
            {"name": "a/b\n  - lab/C"}, {"name": "https://example.org/org/repo"}, {"name": "owner/project/tree/main"},
            {"action": "Update"}, {"action": "Remove"}, {"action": "Update", "name": "lab/Tool"},
            {"description": 'x\nother: yes'}, {"rename": "other/project"}, {"logo": "../logo.png"},
            {"logo": "/logo.png"}, {"logo": "https://example.org/logo.png"}, {"logo": "x.svg"}, {"logo": "a/../logo.png"},
        ]:
            with self.subTest(args=args), self.assertRaises(resources.InputError):
                self.submit(**args)
        self.download.assert_not_called()
        self.assertEqual(original, {file: file.read_bytes() for file in Path("_data").iterdir()})

    def test_private_or_redirected_repository_and_broken_logo_never_use_fallbacks(self):
        self.fetch.side_effect = [{"private": True, "full_name": "lab/Project"},
                                  {"private": False, "full_name": "other/Project"},
                                  RuntimeError(), {"private": False, "full_name": "lab/Project"}]
        for _ in range(3):
            with self.assertRaises(resources.InputError):
                self.submit()
        self.download.return_value = b"not PNG"
        with self.assertRaises(resources.InputError):
            self.submit(logo="docs/icon.png")
        self.download.assert_called_once()
        self.assertEqual(resources.parse_repositories(resources.LIST), ["lab/Tool"])
        self.assertEqual(resources.logos.logo_sources(), {})

    def test_issue_form_headings_and_options_match_the_parser(self):
        template = (ROOT / ".github/ISSUE_TEMPLATE/4_resource_request.yml").read_text()
        for label in (resources.ACTION, resources.REPOSITORY, resources.NEW_NAME, resources.DESCRIPTION, resources.LOGO):
            self.assertIn(f"label: {label}\n", template)
        for action in resources.ACTIONS:
            self.assertIn(f"- {action}\n", template)
