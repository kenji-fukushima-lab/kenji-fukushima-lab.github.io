import importlib.util
import json
import os
import pathlib
import tempfile
import unittest
from unittest import mock


SCRIPT = pathlib.Path(__file__).parents[1] / ".github" / "scripts" / "build_site.py"
SPEC = importlib.util.spec_from_file_location("build_site", SCRIPT)
MODULE = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(MODULE)


class BuildSiteTest(unittest.TestCase):
    def test_rejects_unrelated_directories_before_jekyll_can_clean_them(self):
        with tempfile.TemporaryDirectory() as directory, mock.patch.object(MODULE.subprocess, "run") as run:
            root = pathlib.Path(directory)
            destination = root / "documents"
            destination.mkdir()
            (destination / "notes.txt").write_text("keep")
            (destination / "index.html").write_text("unrelated page")
            marker = destination / "build-info.json"
            for metadata in (None, "incomplete", "[]", '{"environment": "production"}'):
                with self.subTest(metadata=metadata):
                    if metadata is not None:
                        marker.write_text(metadata)
                    with self.assertRaisesRegex(ValueError, "non-empty"):
                        MODULE.build(destination)
                    run.assert_not_called()
            marker.unlink()
            external = root / "build-info.json"
            external.write_text(json.dumps({"environment": "production", "version": "0.3.29"}))
            marker.symlink_to(external)
            with self.assertRaisesRegex(ValueError, "non-empty"):
                MODULE.build(destination)
            run.assert_not_called()

    def test_accepts_an_empty_directory_and_previous_site_builds(self):
        with tempfile.TemporaryDirectory() as directory:
            destination = pathlib.Path(directory)
            MODULE.check_destination(destination)
            (destination / "index.html").write_text("generated")
            for environment in ("production", "development"):
                metadata = {"environment": environment, "version": "0.3.29"}
                (destination / "build-info.json").write_text(json.dumps(metadata))
                MODULE.check_destination(destination)

    def test_build_uses_existing_data_and_checks_the_selected_destination(self):
        with (
            tempfile.TemporaryDirectory() as directory,
            mock.patch.dict(os.environ, {}, clear=True),
            mock.patch.object(MODULE.subprocess, "run") as run,
        ):
            destination = pathlib.Path(directory) / "isolated site"
            MODULE.build(destination)

        self.assertEqual([
            mock.call(
                ["bundle", "exec", "jekyll", "build", "--destination", str(destination)],
                cwd=MODULE.ROOT, env={"JEKYLL_ENV": "production"}, check=True,
            ),
            mock.call(["npm", "run", "css:purge", "--", str(destination)], cwd=MODULE.ROOT, check=True),
            mock.call(
                [MODULE.sys.executable, ".github/scripts/validate_site_artifact.py", str(destination)],
                cwd=MODULE.ROOT, check=True,
            ),
        ], run.call_args_list)


if __name__ == "__main__":
    unittest.main()
