import datetime as dt
import http.client
import importlib.util
import io
import json
import pathlib
import tempfile
import unittest
from unittest import mock


SCRIPT = pathlib.Path(__file__).parents[1] / ".github" / "scripts" / "fetch_repo_stats.py"
SPEC = importlib.util.spec_from_file_location("fetch_repo_stats", SCRIPT)
MODULE = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(MODULE)


class FetchRepoStatsTest(unittest.TestCase):
    def test_parse_repositories_reads_only_the_github_repos_section(self):
        with tempfile.TemporaryDirectory() as directory:
            path = pathlib.Path(directory) / "repositories.yml"
            path.write_text(
                "github_repos:\n  # - ignored/example\n  - owner/one\n  - owner/two # note\nnext_key: true\n  - ignored/after\n",
                encoding="utf-8",
            )

            self.assertEqual(["owner/one", "owner/two"], MODULE.parse_repositories(path))

    def test_quoted_and_unindented_names_are_not_dropped_from_the_snapshot(self):
        with tempfile.TemporaryDirectory() as directory:
            path = pathlib.Path(directory) / "repositories.yml"
            path.write_text("github_repos: # Resources\n- owner/one\n- 'owner/two'\n- \"owner/three\" # note\n")
            self.assertEqual(["owner/one", "owner/two", "owner/three"], MODULE.parse_repositories(path))

    def test_invalid_name_cannot_silently_replace_the_snapshot_with_a_partial_list(self):
        with tempfile.TemporaryDirectory() as directory:
            path = pathlib.Path(directory) / "repositories.yml"
            path.write_text("github_repos:\n  - owner/one\n  - no-owner\n")
            output = path.with_suffix(".json")
            output.write_text('{"repositories": {}}')
            fetcher = mock.Mock()
            with self.assertRaisesRegex(ValueError, r"repositories.yml:3:.*owner/name"):
                MODULE.refresh_repository_stats(path, output, fetcher=fetcher)
            fetcher.assert_not_called()
            self.assertEqual('{"repositories": {}}', output.read_text())

    def test_truncated_response_retries_and_closes_each_stream(self):
        broken = mock.Mock()
        broken.read.side_effect = http.client.IncompleteRead(b"{", 42)
        complete = io.BytesIO(b'{"stargazers_count": 7}')
        opener = mock.Mock(side_effect=[broken, complete])
        sleep = mock.Mock()
        payload = MODULE.fetch_repository("owner/one", opener=opener, sleep=sleep)
        self.assertEqual(7, payload["stargazers_count"])
        sleep.assert_called_once_with(1)
        broken.close.assert_called_once_with()
        self.assertTrue(complete.closed)

    def test_invalid_counts_keep_last_good_data_but_real_zeroes_are_fresh(self):
        with tempfile.TemporaryDirectory() as directory:
            root = pathlib.Path(directory)
            config = root / "repositories.yml"
            config.write_text("github_repos:\n  - owner/one\n")
            output = root / "stats.json"
            previous = {"forks_count": 1, "stargazers_count": 42, "open_issues_count": 2, "fetched_at": "previous"}
            output.write_text(json.dumps({"repositories": {"owner/one": previous}}))
            zeroes = {"forks_count": 0, "stargazers_count": 0, "open_issues_count": 0}
            for payload in [
                {"message": "incomplete response"},
                {**zeroes, "forks_count": False},
                {**zeroes, "stargazers_count": None},
                {**zeroes, "open_issues_count": -1},
            ]:
                with self.subTest(payload=payload):
                    data, failures = MODULE.refresh_repository_stats(config, output, fetcher=mock.Mock(return_value=payload))
                    self.assertEqual(previous, data["repositories"]["owner/one"])
                    self.assertEqual(1, len(failures))
            data, failures = MODULE.refresh_repository_stats(config, output, fetcher=mock.Mock(return_value=zeroes))
            self.assertEqual([], failures)
            self.assertEqual(0, data["repositories"]["owner/one"]["stargazers_count"])
            self.assertEqual(data["generated_at"], data["repositories"]["owner/one"]["fetched_at"])

    def test_refresh_normalizes_results_and_keeps_previous_values_on_failure(self):
        now = dt.datetime(2026, 8, 22, 12, 30, tzinfo=dt.timezone.utc)
        with tempfile.TemporaryDirectory() as directory:
            root = pathlib.Path(directory)
            repositories_path = root / "repositories.yml"
            output_path = root / "repo_stats.json"
            repositories_path.write_text("github_repos:\n  - owner/one\n  - owner/two\n", encoding="utf-8")
            output_path.write_text(
                json.dumps(
                    {
                        "generated_at": "2026-08-21T00:00:00Z",
                        "repositories": {
                            "owner/two": {
                                "description": "previous",
                                "fetched_at": "2026-08-21T00:00:00Z",
                                "forks_count": 2,
                                "open_issues_count": 3,
                                "pushed_at": "2026-08-20T00:00:00Z",
                                "stargazers_count": 4,
                            }
                        },
                    }
                ),
                encoding="utf-8",
            )

            def fetcher(repository, _token):
                if repository == "owner/two":
                    raise RuntimeError("temporary failure")
                return {
                    "description": "fresh",
                    "forks_count": 7,
                    "open_issues_count": 2,
                    "pushed_at": "2026-08-22T12:00:00Z",
                    "stargazers_count": 11,
                }

            output, failures = MODULE.refresh_repository_stats(
                repositories_path,
                output_path,
                token="token",
                fetcher=fetcher,
                now=now,
            )

            self.assertEqual("2026-08-22T12:30:00Z", output["generated_at"])
            self.assertEqual(11, output["repositories"]["owner/one"]["stargazers_count"])
            self.assertEqual("2026-08-22T12:30:00Z", output["repositories"]["owner/one"]["fetched_at"])
            self.assertEqual("previous", output["repositories"]["owner/two"]["description"])
            self.assertEqual(1, len(failures))
            self.assertEqual(output, json.loads(output_path.read_text(encoding="utf-8")))

    def test_refresh_fails_when_no_current_or_previous_value_exists(self):
        with tempfile.TemporaryDirectory() as directory:
            root = pathlib.Path(directory)
            repositories_path = root / "repositories.yml"
            output_path = root / "repo_stats.json"
            repositories_path.write_text("github_repos:\n  - owner/missing\n", encoding="utf-8")

            with self.assertRaisesRegex(RuntimeError, "No repository stats are available"):
                MODULE.refresh_repository_stats(
                    repositories_path,
                    output_path,
                    fetcher=lambda _repository, _token: (_ for _ in ()).throw(RuntimeError("offline")),
                )


if __name__ == "__main__":
    unittest.main()
