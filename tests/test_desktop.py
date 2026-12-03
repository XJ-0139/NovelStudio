import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from urllib.error import HTTPError
from urllib.request import Request, urlopen

from studio.storage import Problem
from studio.workspace_lock import workspace_lock


class DesktopBackendTest(unittest.TestCase):
    def test_desktop_serves_and_releases_existing_workspace(self):
        with tempfile.TemporaryDirectory() as temp:
            workspace = Path(temp) / "小说工作区"
            process = subprocess.Popen(
                [sys.executable, "-B", "-m", "studio.desktop", "--data", str(workspace), "--no-sample"],
                stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
            )
            try:
                connection = json.loads(process.stdout.readline())
                base = f"http://127.0.0.1:{connection['port']}"
                headers = {"X-Novel-Studio": "1", "X-Novel-Studio-Desktop": connection["token"]}
                with self.assertRaises(HTTPError) as rejected:
                    urlopen(base, timeout=5)
                self.assertEqual(rejected.exception.code, 403)
                rejected.exception.close()
                with urlopen(Request(base, headers=headers), timeout=5) as page:
                    self.assertIn(b"Novel Studio", page.read())
                with urlopen(Request(base + "/api/projects", headers=headers), timeout=5) as projects:
                    self.assertEqual(json.load(projects), [])
                with self.assertRaises(Problem), workspace_lock(workspace):
                    self.fail("A second process could acquire a workspace that is already open")
            finally:
                try:
                    _, stderr = process.communicate(timeout=10)
                except subprocess.TimeoutExpired:
                    process.kill()
                    process.communicate()
                    raise
            self.assertEqual(process.returncode, 0, stderr.decode("utf-8", errors="replace"))
            with workspace_lock(workspace):
                self.assertTrue((workspace / "tasks.sqlite3").is_file())
