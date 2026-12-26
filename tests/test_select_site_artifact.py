import importlib.util
import io
import json
import os
from pathlib import Path
import tempfile
import unittest
from unittest import mock

SCRIPT = Path(__file__).resolve().parents[1] / ".github/scripts/select_site_artifact.py"
SPEC = importlib.util.spec_from_file_location("select_site_artifact", SCRIPT)
MODULE = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(MODULE)


class SiteArtifactTest(unittest.TestCase):
    def setUp(self):
        self.run = {"id": 42, "conclusion": "success", "event": "push", "head_branch": "main", "head_sha": "a" * 40, "head_repository": {"full_name": "lab/site"}}
        self.artifacts = [{"name": "production-site-" + "a" * 40, "expired": False}]

    def test_selects_only_the_matching_unexpired_commit(self):
        selected = MODULE.artifact_for_run(self.run, self.artifacts, "lab/site")
        self.assertEqual("42", selected["run_id"])
        self.assertEqual("a" * 40, selected["sha"])
        self.artifacts[0]["expired"] = True
        self.assertIsNone(MODULE.artifact_for_run(self.run, self.artifacts, "lab/site"))

    def test_rejects_pull_requests_forks_and_failed_builds(self):
        for key, value in (("event", "pull_request"), ("conclusion", "failure"), ("head_branch", "feature"), ("head_repository", {"full_name": "other/site"})):
            with self.subTest(key=key):
                self.assertIsNone(MODULE.artifact_for_run({**self.run, key: value}, self.artifacts, "lab/site"))

    def test_does_not_substitute_an_artifact_from_another_commit(self):
        self.run["head_sha"] = "b" * 40
        self.assertIsNone(MODULE.artifact_for_run(self.run, self.artifacts, "lab/site"))

    def test_accepts_the_non_pr_deploy_events_on_supported_branches(self):
        for event in ("push", "schedule", "workflow_dispatch"):
            for branch in ("main", "master"):
                with self.subTest(event=event, branch=branch):
                    run = {**self.run, "head_branch": branch, "event": event}
                    self.assertEqual("true", MODULE.artifact_for_run(run, self.artifacts, "lab/site")["found"])

    def test_skips_unknown_events_and_incomplete_run_or_artifact_metadata(self):
        for field, value in (
            ("event", "pull_request_target"), ("event", None), ("id", None),
            ("head_repository", None), ("head_sha", None),
        ):
            with self.subTest(field=field, value=value):
                self.assertIsNone(MODULE.artifact_for_run({**self.run, field: value}, self.artifacts, "lab/site"))
        unknown_expiry = [{**self.artifacts[0], "expired": None}]
        self.assertIsNone(MODULE.artifact_for_run(self.run, unknown_expiry, "lab/site"))

    def select(self, responses, source_run=""):
        with tempfile.TemporaryDirectory() as directory:
            output = Path(directory) / "output"
            env = {
                "GITHUB_OUTPUT": str(output), "GITHUB_REPOSITORY": "lab/site",
                "GITHUB_TOKEN": "fixture", "SOURCE_RUN_ID": source_run,
            }
            with mock.patch.dict(os.environ, env, clear=True), mock.patch.object(
                MODULE.urllib.request, "urlopen", side_effect=[io.BytesIO(json.dumps(item).encode()) for item in responses]
            ) as request:
                MODULE.main()
            return dict(line.split("=", 1) for line in output.read_text().splitlines()), [
                call.args[0].full_url.split("/lab/site/")[1] for call in request.call_args_list
            ]

    def test_manual_scan_skips_artifact_requests_for_ineligible_runs(self):
        runs = [
            {**self.run, "id": 45, "event": "pull_request"},
            {**self.run, "id": 44, "head_repository": None},
            {**self.run, "id": 43, "head_sha": "b" * 40},
            self.run,
        ]
        result, paths = self.select([{"workflow_runs": runs}, {"artifacts": []}, {"artifacts": self.artifacts}])
        self.assertEqual(["actions/runs/43/artifacts?per_page=100", "actions/runs/42/artifacts?per_page=100"], paths[1:])
        self.assertEqual({"found": "true", "sha": "a" * 40, "run_id": "42", "artifact": self.artifacts[0]["name"]}, result)

    def test_automatic_scan_never_falls_back_to_another_run(self):
        result, paths = self.select([self.run, {"artifacts": []}], "42")
        self.assertEqual({"found": "false"}, result)
        self.assertEqual(["actions/runs/42", "actions/runs/42/artifacts?per_page=100"], paths)
        with self.assertRaisesRegex(ValueError, "source run"):
            self.select([self.run], "41")
