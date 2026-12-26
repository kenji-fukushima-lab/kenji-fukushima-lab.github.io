import importlib.util
import io
import pathlib
import tempfile
import textwrap
import unittest
from unittest import mock

from PIL import Image


REPO_ROOT = pathlib.Path(__file__).resolve().parents[1]
MODULE_PATH = REPO_ROOT / ".github" / "scripts" / "create_profile_update_from_issue.py"
SPEC = importlib.util.spec_from_file_location("create_profile_update_from_issue", MODULE_PATH)
MODULE = importlib.util.module_from_spec(SPEC)
assert SPEC.loader is not None
SPEC.loader.exec_module(MODULE)


class CreateProfileUpdateFromIssueTests(unittest.TestCase):
    def test_profile_urls_reject_markup_and_malformed_hosts(self) -> None:
        cases = [
            ("website", 'https://example.invalid/" onclick="alert(1)'),
            ("orcid", 'https://example.invalid/"onmouseover="alert(1)'),
            ("twitter", "https://example.invalid/<script>"),
            ("researchgate", "https://example.invalid/\x00"),
            ("researchmap", "https://example.invalid/\tpath"),
            ("website", "https://example.invalid/{{site.title}}"),
            ("website", "https://[invalid/"),
            ("website", "https://example.invalid:invalid/"),
        ]
        for field, value in cases:
            with self.subTest(field=field, value=value), self.assertRaises(MODULE.InputError):
                MODULE.normalize_field_value(field, value, "author", False)

    def test_profile_url_and_name_keep_valid_quotes_and_query_strings(self) -> None:
        url = "https://example.org/O'Brien?q=%22quoted%22&lang=ja#profile"
        self.assertEqual(MODULE.normalize_service_url("website", url), url)
        name = 'Alice "Ali" O\'Brien'
        self.assertEqual(MODULE.normalize_field_value("name", name, "author", False), name)

    def test_classify_input_error_message_distinguishes_no_changes(self) -> None:
        self.assertEqual(
            MODULE.classify_input_error_message(MODULE.NO_PROFILE_FIELDS_CHANGED_MESSAGE),
            "no_changes",
        )
        self.assertEqual(
            MODULE.classify_input_error_message(MODULE.NO_UPDATES_PROVIDED_MESSAGE),
            "no_input",
        )
        self.assertEqual(
            MODULE.classify_input_error_message("something else"),
            "input_error",
        )

    def test_split_value_and_comment_keeps_url_fragments_and_quoted_hashes(self) -> None:
        value, comment = MODULE.split_value_and_comment(' https://example.com/#fragment')
        self.assertEqual(value, "https://example.com/#fragment")
        self.assertEqual(comment, "")

        value, comment = MODULE.split_value_and_comment(' "foo # bar" # trailing comment')
        self.assertEqual(value, '"foo # bar"')
        self.assertEqual(comment, " # trailing comment")

        value, comment = MODULE.split_value_and_comment(" 'O''Brien #1' # trailing comment")
        self.assertEqual(MODULE.unquote_yaml_scalar(value), "O'Brien #1")
        self.assertEqual(comment, " # trailing comment")

    def test_apostrophes_in_plain_values_preserve_comments_and_round_trip(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            profile = pathlib.Path(directory) / "profile.md"
            profile.write_text(
                "---\nname: Jane O'Brien # member name\nwebsite: https://example.org/O'Brien#bio # homepage\n---\nBody\n"
            )
            original = {"name": "Jane O'Brien", "website": "https://example.org/O'Brien#bio"}
            self.assertEqual(MODULE.read_profile_data(profile), original)
            self.assertEqual(MODULE.apply_updates(profile, original), [])
            updates = {"name": "O'Connor", "website": "https://example.org/O'Connor#bio"}
            self.assertEqual(MODULE.apply_updates(profile, updates), ["name", "website"])
            self.assertEqual(MODULE.read_profile_data(profile), updates)
            self.assertIn("O'Connor # member name", profile.read_text())
            self.assertIn("O'Connor#bio # homepage", profile.read_text())
            self.assertTrue(profile.read_text().endswith("---\nBody\n"))

    def test_ambiguous_yaml_strings_remain_text_in_generated_profiles(self) -> None:
        for key, value in (("github", "007"), ("github", "2025-01-01"), ("name", "Team:"), ("name_native", "123")):
            with self.subTest(key=key, value=value):
                line = MODULE.format_front_matter_line("", key, value, "", "\n")
                self.assertEqual(line, f'{key}: "{value}"\n')

    def test_normalize_service_url_accepts_supported_ids(self) -> None:
        self.assertEqual(
            MODULE.normalize_service_url("orcid", "0000-0002-2353-9274"),
            "https://orcid.org/0000-0002-2353-9274",
        )
        self.assertEqual(
            MODULE.normalize_service_url("twitter", "@ninui23"),
            "https://x.com/ninui23",
        )
        self.assertEqual(
            MODULE.normalize_service_url("researchgate", "Naoto-Inui"),
            "https://www.researchgate.net/profile/Naoto-Inui",
        )
        self.assertEqual(
            MODULE.normalize_service_url("researchmap", "n_inui"),
            "https://researchmap.jp/n_inui",
        )

    def test_normalize_field_value_blocks_github_hijack_for_self_service(self) -> None:
        with self.assertRaisesRegex(MODULE.InputError, "must stay matched"):
            MODULE.normalize_field_value(
                "github",
                "someone-else",
                issue_user_login="ninui23",
                allow_arbitrary_github_change=False,
            )

    def test_normalize_field_value_rejects_markup_in_profile_names(self) -> None:
        with self.assertRaisesRegex(MODULE.InputError, "must not include HTML markup"):
            MODULE.normalize_field_value(
                "name",
                "<img src=x onerror=alert(1)>",
                issue_user_login="ninui23",
                allow_arbitrary_github_change=False,
            )

        with self.assertRaisesRegex(MODULE.InputError, "must not include Liquid markup"):
            MODULE.normalize_field_value(
                "name_native",
                "{% include evil %}",
                issue_user_login="ninui23",
                allow_arbitrary_github_change=False,
            )

    def test_resolve_profile_override_rejects_ambiguous_stem(self) -> None:
        with tempfile.TemporaryDirectory() as tmpdir:
            repo_root = pathlib.Path(tmpdir)
            profiles_root = repo_root / "_profiles"
            alumni_root = repo_root / "_profiles" / "alumni"
            current_root = repo_root / "_profiles" / "current_members"
            alumni_root.mkdir(parents=True)
            current_root.mkdir(parents=True, exist_ok=True)
            first = current_root / "member.md"
            second = alumni_root / "member.md"
            first.write_text("---\nname: First\ngithub: first-user\n---\n", encoding="utf-8")
            second.write_text("---\nname: Second\ngithub: second-user\n---\n", encoding="utf-8")

            with mock.patch.object(MODULE, "REPO_ROOT", repo_root), mock.patch.object(MODULE, "PROFILES_ROOT", profiles_root):
                with self.assertRaisesRegex(MODULE.InputError, "matched multiple files"):
                    MODULE.resolve_profile_override("member", [first, second])

    def test_only_the_recruitment_template_is_excluded_from_member_lookup(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            root = pathlib.Path(directory)
            profiles = root / "_profiles"
            placeholder = profiles / "template/template.md"
            member = profiles / "current_members/template.md"
            for path in (placeholder, member):
                path.parent.mkdir(parents=True)
                path.write_text("---\ngithub: template\n---\n")
            with mock.patch.object(MODULE, "REPO_ROOT", root), mock.patch.object(MODULE, "PROFILES_ROOT", profiles):
                self.assertEqual([member], MODULE.collect_profile_files())
                self.assertEqual(member, MODULE.resolve_profile_path("Template", {}))

    def test_maintainer_can_rename_a_login_but_cannot_assign_another_members_account(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            root = pathlib.Path(directory)
            profile = root / "_profiles/current_members/member.md"
            other = root / "_profiles/alumni/alum.md"
            profile.parent.mkdir(parents=True)
            other.parent.mkdir()
            original = "---\nname: Member\ngithub: original\n---\n"
            profile.write_text(original)
            other.write_text("---\nname: Alum\ngithub: ' Taken ' # legacy spelling\n---\n")
            issue = {
                "number": 21,
                "html_url": "https://example.test/issues/21",
                "user": {"login": "kfuku52"},
                "body": (
                    f"### {MODULE.FIELD_TITLES['profile_file'][0]}\nmember\n"
                    "### 氏名 / Name\nUpdated Name\n"
                    "### GitHub ユーザー名 / GitHub Username\nTAKEN\n"
                ),
            }
            with (
                mock.patch.object(MODULE, "REPO_ROOT", root),
                mock.patch.object(MODULE, "PROFILES_ROOT", root / "_profiles"),
                mock.patch.object(MODULE, "load_issue_from_event", return_value=issue),
                mock.patch.object(MODULE, "write_output"),
            ):
                with self.assertRaisesRegex(MODULE.InputError, "already"):
                    MODULE.main()
                self.assertEqual(profile.read_text(), original)
                issue["body"] = issue["body"].replace("TAKEN", "New-Account")
                self.assertEqual(0, MODULE.main())
                self.assertEqual(profile, MODULE.resolve_profile_path("new-account", {}))
                self.assertEqual(other, MODULE.resolve_profile_path("taken", {}))

    def test_extract_profile_photo_source_rejects_multiple_attachments(self) -> None:
        sections = {
            "プロフィール写真 / Profile Photo (drag and drop one image, optional)": textwrap.dedent(
                """\
                ![one](https://github.com/user-attachments/assets/one)
                ![two](https://github.com/user-attachments/assets/two)
                """
            )
        }

        with self.assertRaisesRegex(MODULE.InputError, "Attach exactly one profile photo"):
            MODULE.extract_profile_photo_source(sections)

    def test_save_profile_photo_attachment_rejects_non_image_attachment(self) -> None:
        with tempfile.TemporaryDirectory() as tmpdir:
            repo_root = pathlib.Path(tmpdir)
            images_root = repo_root / "assets" / "img" / "people"
            images_root.mkdir(parents=True)
            profile_path = repo_root / "_profiles" / "current_members" / "naoto_inui.md"
            profile_path.parent.mkdir(parents=True)
            profile_path.write_text("---\nimage: people/naoto_inui.jpg\n---\n", encoding="utf-8")

            with (
                mock.patch.object(MODULE, "REPO_ROOT", repo_root),
                mock.patch.object(MODULE, "PROFILE_IMAGES_ROOT", images_root),
                mock.patch.object(
                    MODULE.blog_post_automation,
                    "download_attachment",
                    return_value=(b"\x00\x00\x00\x18ftypmp42" + b"0" * 32, "video/mp4"),
                ),
            ):
                with self.assertRaisesRegex(MODULE.InputError, "supported raster image attachment"):
                    MODULE.save_profile_photo_attachment(
                        profile_path,
                        {"image": "people/naoto_inui.jpg"},
                        "https://github.com/user-attachments/assets/profile-video",
                    )

    def submit_photo(self, root, login, photo, name=""):
        issue = {
            "number": 18,
            "html_url": "https://github.com/example/repo/issues/18",
            "user": {"login": login},
            "body": (
                f"### 氏名 / Name\n{name}\n"
                "### プロフィール写真 / Profile Photo (drag and drop one image, optional)\n"
                "![Photo](https://github.com/user-attachments/assets/profile-photo)\n"
            ),
        }
        output = {}
        with (
            mock.patch.object(MODULE, "REPO_ROOT", root),
            mock.patch.object(MODULE, "PROFILES_ROOT", root / "_profiles"),
            mock.patch.object(MODULE, "PROFILE_IMAGES_ROOT", root / "assets/img/people"),
            mock.patch.object(MODULE, "load_issue_from_event", return_value=issue),
            mock.patch.object(MODULE.blog_post_automation, "download_attachment", return_value=(photo, "image/png")),
            mock.patch.object(MODULE, "write_output", side_effect=output.__setitem__),
        ):
            self.assertEqual(MODULE.main(), 0)
        return output

    def test_invalid_photo_leaves_other_profile_fields_untouched(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            root = pathlib.Path(directory)
            profile = root / "_profiles/current_members/author.md"
            profile.parent.mkdir(parents=True)
            original = "---\nname: Original\ngithub: author\n---\n"
            profile.write_text(original)
            with self.assertRaises(MODULE.InputError):
                self.submit_photo(root, "author", b"invalid image", "Renamed")
            self.assertEqual(profile.read_text(), original)
            self.assertFalse(list((root / "assets/img/people").glob("*")))

    def test_first_photo_after_registration_protects_existing_assets_and_reuses_own_path(self) -> None:
        for login in ("default", "author"):
            with self.subTest(login=login), tempfile.TemporaryDirectory() as directory:
                root = pathlib.Path(directory)
                profile = root / f"_profiles/current_members/{login}.md"
                profile.parent.mkdir(parents=True)
                profile.write_text(
                    f"---\nname: Original\ngithub: {login}\nimage: people/default.png\nregistration_issue: 23\n---\n"
                )
                existing = root / f"assets/img/people/{login}.png"
                existing.parent.mkdir(parents=True)
                existing.write_bytes(b"existing image")
                target = existing.with_name(f"member-registration-23-{login}.png")
                for color in ("green", "blue"):
                    buffer = io.BytesIO()
                    Image.new("RGB", (16, 16), color=color).save(buffer, format="PNG")
                    output = self.submit_photo(root, login, buffer.getvalue(), "Renamed")
                    self.assertIn(target.relative_to(root).as_posix(), output["add_paths"])
                    self.assertEqual(output["pr_body"].count("- Profile photo"), 1)
                    self.assertEqual(existing.read_bytes(), b"existing image")
                    self.assertEqual(MODULE.read_profile_data(profile)["image"], f"people/{target.name}")
                    self.assertEqual(MODULE.read_profile_data(profile)["name"], "Renamed")
                with self.assertRaisesRegex(MODULE.InputError, "No profile fields changed"):
                    self.submit_photo(root, login, buffer.getvalue())

    def test_unterminated_profile_is_rejected_before_saving_a_photo(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            root = pathlib.Path(directory)
            profile = root / "_profiles/current_members/author.md"
            profile.parent.mkdir(parents=True)
            profile.write_text("---\nname: Original\ngithub: author\n")
            buffer = io.BytesIO()
            Image.new("RGB", (16, 16), color="green").save(buffer, format="PNG")
            with self.assertRaisesRegex(MODULE.InputError, "closing front matter delimiter"):
                self.submit_photo(root, "author", buffer.getvalue())
            self.assertFalse(list((root / "assets/img/people").glob("*")))

    def test_first_photo_for_legacy_profile_skips_occupied_filenames(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            root = pathlib.Path(directory)
            profile = root / "_profiles/current_members/author.md"
            profile.parent.mkdir(parents=True)
            profile.write_text("---\nname: Original\ngithub: author\n---\nBody\n")
            images = root / "assets/img/people"
            images.mkdir(parents=True)
            (images / "author.png").write_bytes(b"occupied")
            buffer = io.BytesIO()
            Image.new("RGB", (16, 16), color="green").save(buffer, format="PNG")
            self.submit_photo(root, "author", buffer.getvalue())
            self.assertEqual((images / "author.png").read_bytes(), b"occupied")
            self.assertTrue((images / "author-2.png").is_file())
            self.assertTrue(profile.read_text().endswith("image: people/author-2.png\n---\nBody\n"))

    def test_photo_format_change_does_not_reuse_an_existing_responsive_image_stem(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            root = pathlib.Path(directory)
            profile = root / "_profiles/current_members/author.md"
            profile.parent.mkdir(parents=True)
            profile.write_text("---\nname: Author\ngithub: author\nimage: people/author.jpg\n---\n")
            images = root / "assets/img/people"
            images.mkdir(parents=True)
            (images / "author.jpg").write_bytes(b"previous photo")
            (images / "author-2.webp").write_bytes(b"other photo")
            buffer = io.BytesIO()
            Image.new("RGB", (16, 16), color="green").save(buffer, format="PNG")
            output = self.submit_photo(root, "author", buffer.getvalue())
            self.assertEqual((images / "author.jpg").read_bytes(), b"previous photo")
            self.assertEqual((images / "author-2.webp").read_bytes(), b"other photo")
            self.assertEqual((images / "author-3.png").read_bytes(), buffer.getvalue())
            self.assertEqual(MODULE.read_profile_data(profile)["image"], "people/author-3.png")
            self.assertIn("assets/img/people/author-3.png", output["add_paths"])

    def test_main_converts_webp_photo_only_update_and_outputs_add_paths(self) -> None:
        with tempfile.TemporaryDirectory() as tmpdir:
            repo_root = pathlib.Path(tmpdir)
            profiles_root = repo_root / "_profiles"
            current_members_root = profiles_root / "current_members"
            images_root = repo_root / "assets" / "img" / "people"
            current_members_root.mkdir(parents=True)
            images_root.mkdir(parents=True)

            profile_path = current_members_root / "naoto_inui.md"
            profile_path.write_text(
                textwrap.dedent(
                    """\
                    ---
                    name: Naoto Inui
                    github: ninui23
                    image: people/naoto_inui.jpg
                    ---
                    """
                ),
                encoding="utf-8",
            )

            buffer = io.BytesIO()
            Image.new("RGBA", (16, 16), color=(12, 34, 56, 128)).save(buffer, format="WEBP", lossless=True)
            output_path = repo_root / "github_output.txt"
            issue = {
                "number": 17,
                "html_url": "https://github.com/example/repo/issues/17",
                "user": {"login": "ninui23"},
                "body": textwrap.dedent(
                    """\
                    ### プロフィール写真 / Profile Photo (drag and drop one image, optional)
                    ![Profile photo](https://github.com/user-attachments/assets/profile-photo)
                    """
                ),
            }

            with (
                mock.patch.object(MODULE, "REPO_ROOT", repo_root),
                mock.patch.object(MODULE, "PROFILES_ROOT", profiles_root),
                mock.patch.object(MODULE, "PROFILE_IMAGES_ROOT", images_root),
                mock.patch.object(MODULE, "load_issue_from_event", return_value=issue),
                mock.patch.object(
                    MODULE.blog_post_automation,
                    "download_attachment",
                    return_value=(buffer.getvalue(), "image/webp"),
                ),
                mock.patch.dict("os.environ", {"GITHUB_OUTPUT": str(output_path)}, clear=False),
            ):
                result = MODULE.main()

            self.assertEqual(result, 0)
            self.assertIn("image: people/naoto_inui.png", profile_path.read_text(encoding="utf-8"))
            with Image.open(images_root / "naoto_inui.png") as photo:
                self.assertEqual("PNG", photo.format)
                self.assertEqual((16, 16), photo.size)

            output_text = output_path.read_text(encoding="utf-8")
            self.assertIn("add_paths<<__EOF__", output_text)
            self.assertIn("_profiles/current_members/naoto_inui.md", output_text)
            self.assertIn("assets/img/people/naoto_inui.png", output_text)


if __name__ == "__main__":
    unittest.main()
