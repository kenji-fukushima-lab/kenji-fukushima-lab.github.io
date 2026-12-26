import importlib.util
from pathlib import Path
import tempfile
import unittest

SCRIPT = Path(__file__).resolve().parents[1] / '.github/scripts/validate_site_artifact.py'
SPEC = importlib.util.spec_from_file_location('artifact', SCRIPT)
MODULE = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(MODULE)


class ArtifactTest(unittest.TestCase):
    def test_rejects_source_files_and_diagnostics_in_both_site_roots(self):
        excluded = [
            'docs/WORKFLOWS.md', 'bin/serve.py', 'CUSTOMIZE.md', 'FAQ.md', 'UPGRADING.md',
            '_config.yml', 'docker-compose.yml', 'docker-compose-slim.yml', 'purgecss.config.js',
            'link-health.json', 'link-health-history.json', 'link-health-summary.md',
            'lighthouse-results-ci/access-1.json', 'lighthouse_results/index.html',
            'readme_preview/site.png', 'vendor/bundle/example.rb', 'LICENSE',
        ]
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            unexpected = [prefix + name for prefix in ('', 'ja/') for name in excluded]
            allowed = [
                'index.html', 'ja/index.html', 'build-info.json', 'CNAME', '.nojekyll',
                'assets/vendor/font/LICENSE', 'ja/research/docs/index.html', 'assets/img/bin/icon.png',
            ]
            for name in unexpected + allowed:
                path = root / name
                path.parent.mkdir(parents=True, exist_ok=True)
                path.write_text('example')
            self.assertEqual(sorted(unexpected), MODULE.unexpected_files(root))

    def test_rejects_developer_files_in_every_language(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            for name in ['SYNC_HISTORY.md', 'ja/SYNC_HISTORY.md', 'test-results/log.txt', 'ja/test-results/log.txt', 'assets/data/example.json']:
                path = root / name
                path.parent.mkdir(parents=True, exist_ok=True)
                path.write_text('example')
            self.assertEqual(['SYNC_HISTORY.md', 'ja/SYNC_HISTORY.md', 'ja/test-results/log.txt', 'test-results/log.txt'], MODULE.unexpected_files(root))
