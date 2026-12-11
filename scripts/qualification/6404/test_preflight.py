import hashlib
import os
from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory
import unittest

from preflight import inspect, inspect_file


class InputPreflightTests(unittest.TestCase):
    def setUp(self):
        tmp = TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.path = self.root / "candidate"
        self.data = b"test bytes" * 200000
        self.path.write_bytes(self.data)
        self.digest = hashlib.sha256(self.data).hexdigest()

    def receipt(self, system="Darwin", machine="arm64"):
        return inspect(self.root, system, machine, {"candidate": self.digest})

    def test_valid_inputs_make_no_runtime_claim(self):
        result = self.receipt()
        self.assertEqual(result["inputPreflight"], "pass")
        self.assertEqual(result["stageA"], "unrun")
        self.assertEqual(result["stageB"], "gated")
        self.assertEqual(result["installedClients"], "unverified")

    def test_different_bytes_with_same_name(self):
        self.path.write_bytes(self.data[:-1])
        self.assertEqual(self.receipt()["inputPreflight"], "blocked")
        self.assertEqual(inspect_file(self.path, self.digest)["status"], "mismatch")

    def test_missing(self):
        self.path.unlink()
        self.assertEqual(self.receipt()["artifacts"]["candidate"]["status"], "missing")

    def test_cross_platform_results_cannot_pass(self):
        for host in [("Linux", "aarch64"), ("Darwin", "x86_64")]:
            with self.subTest(host=host):
                self.assertEqual(self.receipt(*host)["inputPreflight"], "blocked")

    def test_symlink(self):
        link = self.root / "link"
        link.symlink_to(self.path)
        self.assertEqual(inspect_file(link, self.digest)["status"], "unreadable")

    def test_pipe(self):
        pipe = self.root / "pipe"
        os.mkfifo(pipe)
        self.assertEqual(inspect_file(pipe, self.digest)["status"], "not_regular")

    def test_cli_missing_artifacts_exits_nonzero(self):
        result = subprocess.run([sys.executable, str(Path(__file__).with_name("preflight.py")), self.root],
                                capture_output=True, text=True, timeout=5)
        self.assertEqual(result.returncode, 1)
        self.assertIn('"inputPreflight": "blocked"', result.stdout)
