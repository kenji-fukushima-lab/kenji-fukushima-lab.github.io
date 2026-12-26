import json
import os
from pathlib import Path
import socket
import subprocess
import sys
import tempfile
import unittest

SCRIPT = Path(__file__).resolve().parents[1] / '.github/scripts/serve_site.py'


class ServeSiteTest(unittest.TestCase):
    def test_rejects_development_output_before_binding(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root / 'index.html').write_text('development')
            (root / 'build-info.json').write_text(json.dumps({'environment': 'development'}))
            result = subprocess.run([sys.executable, str(SCRIPT), '--directory', directory, '--port', '0'], capture_output=True, text=True, timeout=5)
            self.assertNotEqual(0, result.returncode)
            self.assertIn('not a production build', result.stderr)

    def test_refuses_to_reuse_an_existing_server_port(self):
        with tempfile.TemporaryDirectory() as directory, socket.socket() as listener:
            root = Path(directory)
            (root / 'index.html').write_text('production')
            (root / 'build-info.json').write_text(json.dumps({'environment': 'production'}))
            listener.bind(('127.0.0.1', 0))
            listener.listen()
            port = listener.getsockname()[1]
            ready = root / 'ready'
            result = subprocess.run(
                [sys.executable, str(SCRIPT), '--directory', directory, '--port', str(port), '--ready-file', str(ready)],
                capture_output=True, text=True, timeout=5,
            )
            self.assertNotEqual(0, result.returncode)
            self.assertIn('Address already in use', result.stderr)
            self.assertFalse(ready.exists())

    def test_lighthouse_waits_for_its_own_server_before_probing_or_replacing_reports(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            env = {k: v for k, v in os.environ.items() if not k.startswith('GIT_')}
            subprocess.run(['git', 'init', '-q'], cwd=root, env=env, check=True)
            server = root / '.github/scripts/serve_site.py'
            server.parent.mkdir(parents=True)
            server.write_text('import time\ntime.sleep(0.25)\nraise SystemExit("Address already in use")\n')
            prior = root / 'lighthouse-results-ci/home-1.json'
            prior.parent.mkdir()
            prior.write_text('previous report')
            # An unrelated listener could immediately answer the old curl probe.
            for name, status in [('curl', 0), ('npx', 1)]:
                command = root / name
                command.write_text(f'#!/bin/sh\ntouch {name}.called\nexit {status}\n')
                command.chmod(0o755)
            env.update(PATH=f"{root}{os.pathsep}{env['PATH']}", LHCI_URL_PATHS='/')
            result = subprocess.run(
                ['bash', str(SCRIPT.with_name('run-lighthouse.sh'))], cwd=root, env=env,
                capture_output=True, text=True, timeout=10,
            )
            self.assertNotEqual(0, result.returncode)
            self.assertFalse((root / 'curl.called').exists())
            self.assertFalse((root / 'npx.called').exists())
            self.assertIn('Address already in use', result.stderr)
            self.assertEqual('previous report', prior.read_text())
