import importlib.util
import pathlib
import sys
import unittest
import tempfile
import subprocess
import re


SCRIPT = pathlib.Path(__file__).parents[1] / ".github" / "scripts" / "classify_ci_changes.py"
SPEC = importlib.util.spec_from_file_location("classify_ci_changes", SCRIPT)
MODULE = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(MODULE)


class ClassifyCiChangesTest(unittest.TestCase):
    def classify_input(self, text, event, *flags):
        output = subprocess.check_output(
            [sys.executable, str(SCRIPT), "--event", event, *flags],
            text=True,
            input=text,
        )
        return dict(line.split("=", 1) for line in output.splitlines())

    def test_build_validators_exercise_production_output_without_deployment(self):
        for path in (
            ".github/scripts/validate_generated_feeds.py",
            ".github/scripts/validate_generated_sitemap.py",
            ".github/scripts/validate_responsive_images.py",
        ):
            with self.subTest(path=path):
                result = MODULE.classify([path], "push")
                self.assertEqual("true", result["checks_required"])
                self.assertEqual("true", result["build_required"])
                self.assertEqual("false", result["site_changed"])
                self.assertEqual("false", result["browser_required"])
                self.assertEqual("false", result["lighthouse_required"])

    def test_version_only_change_can_publish_build_metadata(self):
        result = MODULE.classify(["VERSION"], "push")
        self.assertEqual("true", result["checks_required"])
        self.assertEqual("true", result["site_changed"])
        self.assertEqual("true", result["build_required"])
        self.assertEqual("false", result["browser_required"])

    def test_documentation_only_selects_formatting_without_runtime_suites(self):
        result = MODULE.classify(["docs/WORKFLOWS.md"], "push")
        for check in MODULE.ALL_LOCAL_CHECKS:
            self.assertEqual("true" if check == "formatting" else "false", result[f"{check}_required"])
        self.assertEqual("false", result["build_required"])

    def test_scheduled_checks_keep_every_local_suite(self):
        result = MODULE.classify([], "schedule")
        for check in MODULE.ALL_LOCAL_CHECKS:
            self.assertEqual("true", result[f"{check}_required"])

    def test_mixed_languages_keep_the_union_of_required_checks(self):
        result = MODULE.classify(["test/cache_bust_test.rb", "tests/js/home-hero.test.js"], "pull_request")
        self.assertEqual("true", result["ruby_required"])
        self.assertEqual("true", result["javascript_required"])
        self.assertEqual("false", result["python_required"])

    def test_unit_test_only_change_skips_site_jobs(self):
        result = MODULE.classify(["tests/js/analytics-events.test.js"], "pull_request")

        self.assertEqual("false", result["build_required"])
        self.assertEqual("false", result["browser_required"])
        self.assertEqual("false", result["lighthouse_required"])

    def test_ui_test_change_builds_and_runs_browser_only(self):
        result = MODULE.classify(["tests/ui/resources.spec.js"], "pull_request")

        self.assertEqual("true", result["build_required"])
        self.assertEqual("true", result["browser_required"])
        self.assertEqual("false", result["lighthouse_required"])

    def test_japanese_post_targets_blog_on_pull_request(self):
        result = MODULE.classify(["_posts/ja/2026-08-09-example.md"], "pull_request")

        self.assertEqual("true", result["site_changed"])
        self.assertEqual("/ja/blog/", result["lighthouse_urls"])

    def test_git_quoted_japanese_paths_select_the_same_checks_as_unquoted_paths(self):
        with tempfile.TemporaryDirectory() as directory:
            def git(*args):
                return subprocess.check_output(["git", "-C", directory, "-c", "core.quotePath=true", *args], text=True)

            git("init", "-q")
            for path in ("_posts/ja/2026-12-26-冬の研究室.md", 'tests/ui/検索 "日英".spec.js', "docs/手順.md"):
                with self.subTest(path=path):
                    source = pathlib.Path(directory) / path
                    source.parent.mkdir(parents=True, exist_ok=True)
                    source.touch()
                    git("add", "--", path)
                    listing = git("ls-files", "--", path)
                    self.assertTrue(listing.startswith('"'))
                    self.assertEqual(MODULE.classify([path], "push"), self.classify_input(listing, "push"))
                    diff = git("diff", "--no-renames", "--name-status", "--cached", "--", path)
                    self.assertEqual(
                        MODULE.classify([path], "pull_request"),
                        self.classify_input(diff, "pull_request", "--name-status"),
                    )

    def test_filename_derived_audit_urls_encode_route_and_line_separators(self):
        with tempfile.TemporaryDirectory() as directory:
            root = pathlib.Path(directory)
            for path, route in (
                ("a,b #1.html", "/a%2Cb%20%231.html"),
                ("a\nb.html", "/a%0Ab.html"),
                ("_projects/ja/a,b.md", "/ja/research/a%2Cb/"),
            ):
                with self.subTest(path=path):
                    source = root / path
                    source.parent.mkdir(parents=True, exist_ok=True)
                    source.write_text("---\ntitle: Demo\n---\n")
                    result = MODULE.classify([path], "push", root=root)
                    self.assertIn(route, result["lighthouse_urls"].split(","))

    def test_global_asset_runs_every_lighthouse_url(self):
        result = MODULE.classify(["assets/css/main.scss"], "pull_request")

        self.assertEqual(",".join(MODULE.ALL_LIGHTHOUSE_URLS), result["lighthouse_urls"])

    def test_new_registration_and_its_new_photo_select_affected_bilingual_pages(self):
        profile = "_profiles/current_members/new-member.md"
        photo = "assets/img/people/member-registration-49-new-member.jpg"
        with tempfile.TemporaryDirectory() as directory:
            root = pathlib.Path(directory)
            for path in (profile, photo):
                (root / path).parent.mkdir(parents=True, exist_ok=True)
            (root / photo).touch()
            (root / profile).write_text(
                '---\nregistration_issue: 49\nimage: "people/member-registration-49-new-member.jpg" # profile photo\n---\n'
            )

            for event in ("pull_request", "push"):
                result = MODULE.classify([photo, profile], event, root=root, added_paths={profile, photo})
                self.assertEqual(
                    {"/", "/people/", "/research/networks/", "/ja/", "/ja/people/", "/ja/research/networks/"},
                    set(result["lighthouse_urls"].split(",")),
                )
                for job in ("build", "browser", "lighthouse"):
                    self.assertEqual("true", result[f"{job}_required"])

            for paths, added in (
                ([profile, photo], set()),
                ([profile, photo], {photo}),
                ([profile, photo], {profile}),
                ([photo], {photo}),
                ([profile, photo, "assets/js/theme.js"], {profile, photo}),
                ([profile, photo, "_pages/ja/resources.md"], {profile, photo}),
            ):
                with self.subTest(paths=paths, added=added):
                    result = MODULE.classify(paths, "pull_request", root=root, added_paths=added)
                    self.assertEqual(",".join(MODULE.ALL_LIGHTHOUSE_URLS), result["lighthouse_urls"])

            (root / profile).write_text("---\nregistration_issue: 49\nimage: people/default.jpg\n---\n")
            result = MODULE.classify([profile, photo], "pull_request", root=root, added_paths={profile, photo})
            self.assertEqual(",".join(MODULE.ALL_LIGHTHOUSE_URLS), result["lighthouse_urls"])

    def test_localized_push_measures_the_changed_page(self):
        result = MODULE.classify(["_pages/ja/resources.md"], "push")

        self.assertEqual("/ja/resources/", result["lighthouse_urls"])

    def test_not_found_pages_run_browser_checks_without_lighthouse(self):
        for event in ("push", "pull_request"):
            for lang in MODULE.LANGUAGES:
                with self.subTest(event=event, lang=lang):
                    page = f"_pages/{lang}/404.md"
                    result = MODULE.classify([page], event)
                    for job in ("build", "browser"):
                        self.assertEqual("true", result[f"{job}_required"])
                    self.assertEqual("false", result["lighthouse_required"])
                    self.assertEqual("", result["lighthouse_urls"])
                    mixed = MODULE.classify([page, "_pages/ja/resources.md"], event)
                    self.assertEqual("/ja/resources/", mixed["lighthouse_urls"])

    def test_access_and_people_changes_measure_the_actual_page(self):
        for source, url in (("access.md", "/access/"), ("profiles.md", "/people/"), ("publications.md", "/publications/")):
            for lang, prefix in (("en-us", ""), ("ja", "/ja")):
                with self.subTest(source=source, lang=lang):
                    result = MODULE.classify([f"_pages/{lang}/{source}"], "pull_request")
                    self.assertIn(prefix + url, result["lighthouse_urls"].split(","))

    def test_profile_content_updates_both_people_pages(self):
        result = MODULE.classify(["_profiles/current_members/kenji.md"], "push")
        self.assertTrue({"/people/", "/ja/people/"}.issubset(result["lighthouse_urls"].split(",")))

    def test_root_public_files_build_and_publish_without_scoring_xml(self):
        for path in ("feed.xml", "robots.txt", "google77ff.html"):
            with self.subTest(path=path):
                result = MODULE.classify([path], "push")
                self.assertEqual("true", result["build_required"])
                self.assertEqual("true", result["site_changed"])
                self.assertEqual("false", result["lighthouse_required"])

    def test_root_visitor_html_runs_browser_and_lighthouse(self):
        with tempfile.TemporaryDirectory() as directory:
            root = pathlib.Path(directory)
            (root / "landing.html").write_text("<html><title>Landing</title></html>")
            result = MODULE.classify(["landing.html"], "push", root=root)
            self.assertEqual("true", result["browser_required"])
            self.assertEqual("/landing.html", result["lighthouse_urls"])
            (root / "landing.html").unlink()
            result = MODULE.classify(["landing.html"], "push", root=root)
            self.assertEqual(",".join(MODULE.ALL_LIGHTHOUSE_URLS), result["lighthouse_urls"])

    def test_actual_workflow_diff_includes_both_sides_of_renames(self):
        workflow = (SCRIPT.parents[2] / ".github/workflows/deploy.yml").read_text()
        options = re.findall(r"git diff (.*?) \"\$\{(?:BASE_SHA|BEFORE_SHA)\}", workflow)
        self.assertEqual(2, len(options))
        for source, destination in [("_pages/en-us/demo.md", "docs/demo.md"), ("docs/demo.md", "_pages/en-us/demo.md"), ("_pages/en-us/demo.md", "_pages/ja/demo.md")]:
            for flags in options:
                with self.subTest(source=source, destination=destination), tempfile.TemporaryDirectory() as directory:
                    root = pathlib.Path(directory)
                    def git(*args):
                        return subprocess.check_output(["git", "-C", directory, *args], text=True).strip()
                    git("init", "-q")
                    (root / source).parent.mkdir(parents=True)
                    (root / source).write_text("---\npermalink: /demo/\n---\nDemo\n")
                    git("add", ".")
                    git("-c", "user.name=Test", "-c", "user.email=test@example.invalid", "commit", "-qm", "initial")
                    (root / destination).parent.mkdir(parents=True, exist_ok=True)
                    git("mv", source, destination)
                    entries = git("diff", *flags.split(), "--cached").splitlines()
                    self.assertEqual({f"D\t{source}", f"A\t{destination}"}, set(entries))
                    result = self.classify_input("\n".join(entries), "push", "--name-status")
                    self.assertEqual("true", result["site_changed"])
                    self.assertEqual("true", result["build_required"])

    def test_apps_script_only_change_keeps_unit_checks(self):
        result = MODULE.classify(["automation/apps-script/publication-access-request/Code.gs"], "push")
        self.assertEqual("true", result["checks_required"])
        self.assertEqual("false", result["build_required"])

    def test_unknown_or_deleted_page_falls_back_to_full_coverage(self):
        result = MODULE.classify(["_pages/ja/deleted.md"], "push")
        self.assertEqual(",".join(MODULE.ALL_LIGHTHOUSE_URLS), result["lighthouse_urls"])

    def test_weekly_schedule_keeps_full_browser_coverage(self):
        result = MODULE.classify(["assets/js/theme.js", "tests/ui/resources.spec.js", "playwright.config.js"], "schedule", full=True)
        self.assertEqual("true", result["browser_required"])
        self.assertEqual(",".join(MODULE.ALL_LIGHTHOUSE_URLS), result["lighthouse_urls"])

    def test_workflow_does_not_filter_out_paths_before_classification(self):
        workflow = (SCRIPT.parents[2] / ".github/workflows/deploy.yml").read_text()
        self.assertNotIn("    paths:", workflow)

    def test_scheduled_stats_refresh_skips_expensive_browser_jobs(self):
        result = MODULE.classify(["assets/js/theme.js", "tests/ui/resources.spec.js", "playwright.config.js"], "schedule")

        self.assertEqual("true", result["site_changed"])
        self.assertEqual("true", result["build_required"])
        self.assertEqual("false", result["browser_required"])
        self.assertEqual("false", result["lighthouse_required"])

    def test_repository_refresh_changes_rebuild_the_site(self):
        for path in (".github/scripts/fetch_repo_stats.py", ".github/scripts/fetch_repo_logos.py", "_data/repository_logos.json"):
            with self.subTest(path=path):
                result = MODULE.classify([path], "pull_request")
                self.assertEqual("true", result["site_changed"])
                self.assertEqual("true", result["build_required"])


if __name__ == "__main__":
    unittest.main()
