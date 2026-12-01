import importlib.util
import os
import pathlib
import unittest
from unittest import mock


SCRIPT = pathlib.Path(__file__).parents[1] / ".github" / "scripts" / "build_site.py"
SPEC = importlib.util.spec_from_file_location("build_site", SCRIPT)
MODULE = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(MODULE)


class BuildSiteTest(unittest.TestCase):
    def test_build_uses_existing_data_and_checks_the_selected_destination(self):
        destination = MODULE.ROOT / "tmp" / "isolated site"
        with mock.patch.dict(os.environ, {}, clear=True), mock.patch.object(MODULE.subprocess, "run") as run:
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
