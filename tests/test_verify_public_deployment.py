from contextlib import redirect_stdout
import http.client
import importlib.util
import io
import pathlib
import sys
import unittest
import urllib.error
from unittest import mock


SCRIPT = pathlib.Path(__file__).parents[1] / ".github" / "scripts" / "verify_public_deployment.py"
SPEC = importlib.util.spec_from_file_location("verify_public_deployment", SCRIPT)
MODULE = importlib.util.module_from_spec(SPEC)
sys.modules[SPEC.name] = MODULE
SPEC.loader.exec_module(MODULE)


EXPECTED_SHA = "a" * 40


class VerifyPublicDeploymentTest(unittest.TestCase):
    def test_retries_stale_markers_and_network_errors_with_cache_busted_urls(self):
        fetcher = mock.Mock(side_effect=["old", urllib.error.URLError("temporary"), EXPECTED_SHA])
        sleeper = mock.Mock()

        MODULE.wait_for_deployment(
            base_url="https://example.test/site/",
            marker_path="/deployment-version.txt",
            expected_sha=EXPECTED_SHA,
            attempts=3,
            interval_seconds=0.25,
            fetcher=fetcher,
            sleeper=sleeper,
        )

        self.assertEqual(
            [f"https://example.test/site/deployment-version.txt?sha={EXPECTED_SHA}&attempt={attempt}" for attempt in (1, 2, 3)],
            [call.args[0] for call in fetcher.call_args_list],
        )
        self.assertEqual([mock.call(0.25), mock.call(0.25)], sleeper.call_args_list)

    def test_retries_interrupted_responses_and_invalid_utf8(self):
        fetcher = mock.Mock(side_effect=[
            ConnectionResetError("connection reset"),
            http.client.IncompleteRead(b"partial", 34),
            UnicodeDecodeError("utf-8", b"\xff", 0, 1, "invalid start byte"),
            EXPECTED_SHA,
        ])
        sleeper = mock.Mock()

        MODULE.wait_for_deployment(
            base_url="https://example.test",
            marker_path="deployment-version.txt",
            expected_sha=EXPECTED_SHA,
            attempts=4,
            interval_seconds=0.5,
            fetcher=fetcher,
            sleeper=sleeper,
        )

        self.assertEqual(4, fetcher.call_count)
        self.assertEqual([mock.call(0.5)] * 3, sleeper.call_args_list)

    def test_logs_stale_sha_but_never_echoes_an_error_page(self):
        old_sha = "b" * 40
        html = f"<html>\n{EXPECTED_SHA}\n</html>"
        output = io.StringIO()
        with redirect_stdout(output), self.assertRaisesRegex(RuntimeError, "invalid marker") as failure:
            MODULE.wait_for_deployment(
                base_url="https://example.test",
                marker_path="deployment-version.txt",
                expected_sha=EXPECTED_SHA,
                attempts=3,
                fetcher=mock.Mock(side_effect=[old_sha, "", html]),
                sleeper=mock.Mock(),
            )

        self.assertIn(old_sha, output.getvalue())
        self.assertIn("empty marker", output.getvalue())
        self.assertNotIn(html, output.getvalue())
        self.assertNotIn(html, str(failure.exception))

    def test_fails_after_all_attempts_are_stale(self):
        sleeper = mock.Mock()

        with self.assertRaisesRegex(RuntimeError, EXPECTED_SHA):
            MODULE.wait_for_deployment(
                base_url="https://example.test",
                marker_path="deployment-version.txt",
                expected_sha=EXPECTED_SHA,
                attempts=2,
                interval_seconds=0.5,
                fetcher=mock.Mock(return_value="old"),
                sleeper=sleeper,
            )

        sleeper.assert_called_once_with(0.5)


if __name__ == "__main__":
    unittest.main()
