#!/usr/bin/env python3
"""Reject developer files in a deployable Jekyll artifact."""
import argparse
import json
from pathlib import Path

FORBIDDEN = {
    'AGENTS.md', 'SYNC_HISTORY.md', 'README.md', 'INSTALL.md', 'CONTRIBUTING.md',
    'Dockerfile', 'Gemfile', 'Gemfile.lock', 'package.json', 'package-lock.json',
    'requirements-lock.txt', 'requirements.txt', 'requirements-build.txt',
    'requirements-test.txt', 'requirements-audit.txt', 'playwright.config.js',
}
FORBIDDEN_DIRECTORIES = {
    '.git', '.github', '.agents', '.venv', 'node_modules', '__pycache__',
    'tests', 'test', 'test-results', 'playwright-report', 'tmp', 'automation',
}
# These exclusions apply to the project root and its translated copies. Nested
# assets can legitimately include directories like vendor/ and license files.
FORBIDDEN_AT_ROOT = {
    '_config.yml', 'CUSTOMIZE.md', 'FAQ.md', 'UPGRADING.md', 'LICENSE',
    'docker-compose.yml', 'docker-compose-slim.yml', 'purgecss.config.js',
    'link-health.json', 'link-health-history.json', 'link-health-summary.md',
    'bin', 'docs', 'lighthouse-results-ci', 'lighthouse_results', 'readme_preview', 'vendor',
}
MANIFEST = Path(__file__).resolve().parents[1] / 'ci-paths.json'
LANGUAGE_ROOTS = {prefix.strip('/') for prefix in json.loads(MANIFEST.read_text())['languages'].values() if prefix}


def unexpected_files(root):
    unexpected = []
    for path in root.rglob('*'):
        if not path.is_file():
            continue
        relative = path.relative_to(root)
        parts = relative.parts
        top = parts[1] if len(parts) > 1 and parts[0] in LANGUAGE_ROOTS else parts[0]
        if path.name in FORBIDDEN or top in FORBIDDEN_AT_ROOT or not FORBIDDEN_DIRECTORIES.isdisjoint(parts[:-1]):
            unexpected.append(str(relative))
    return sorted(unexpected)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('site', type=Path)
    args = parser.parse_args()
    if not (args.site / 'index.html').is_file():
        parser.error('Site index.html is missing')
    unexpected = unexpected_files(args.site)
    if unexpected:
        parser.exit(1, 'Unexpected developer files in site artifact:\n' + '\n'.join(unexpected) + '\n')
    print('Public artifact file validation passed.')


if __name__ == '__main__':
    main()
