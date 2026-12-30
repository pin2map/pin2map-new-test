#!/usr/bin/env python3
"""Isolated regressions for CI identity, retry and output handling."""
import importlib.util
import json
import os
from pathlib import Path
import subprocess
import tempfile
import unittest
from unittest.mock import patch
from urllib.parse import urlsplit

HERE = Path(__file__).resolve().parent
RELEASE = "pin2map-preview-v532"
CANDIDATE = "1" * 40
STABLE = "2" * 40
OTHER = "3" * 40
RUN = "17"


def load(name):
    spec = importlib.util.spec_from_file_location(name, HERE / f"{name}.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


evidence = load("preview-evidence")


class ReleaseEvidence(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        paths = {f"preview/{name}" for name in (*evidence.PREVIEW, *evidence.ROUTING)}
        for path in sorted(paths.union(evidence.ISOLATION)):
            file = self.root / path
            file.parent.mkdir(parents=True, exist_ok=True)
            file.write_bytes(evidence.MARKERS.get(path, path.encode()))
        (self.root / "preview/index.html").write_text(f'<meta content="{RELEASE}">')
        (self.root / "preview/sw.js").write_text(f"const CACHE='{RELEASE}'")
        self.digest, self.release, self.count = evidence.make(self.root, CANDIDATE, STABLE, RUN, "1")
        self.body = (self.root / evidence.MARKER).read_bytes()

    def get(self, url):
        path = urlsplit(url).path.removeprefix("/pin2map-new-test/")
        if path.endswith("/"):
            path += "index.html"
        file = self.root / path
        return file.read_bytes(), {
            ".html": "text/html", ".js": "application/javascript", ".mjs": "text/javascript",
            ".css": "text/css",
        }.get(file.suffix, "application/json")

    def read(self, **kwargs):
        return evidence.marker(evidence.ROOT, self.digest, CANDIDATE, RUN, 1, **kwargs)

    def test_exact_package_routing_and_isolation(self):
        receipt = self.read(get=self.get)
        self.assertEqual(receipt["stable"], STABLE)
        self.assertEqual(receipt["historical"], evidence.HISTORICAL)
        self.assertEqual(receipt["worker"], RELEASE)
        self.assertEqual(receipt["build_attempt"], "1")
        for area in ("pages", "routing"):
            evidence.verify_assets(evidence.ROOT, receipt, area, get=self.get)

    def test_propagation_waits_for_matching_release_only(self):
        replies = iter(((b"old manifest", "application/json"), (self.body, "application/json")))
        waits = []
        receipt = evidence.marker(evidence.ROOT, self.digest, CANDIDATE, RUN, 2,
                                  get=lambda url: next(replies), wait=waits.append)
        self.assertEqual(waits, [5])
        self.assertEqual(receipt["candidate"], CANDIDATE)

    def test_failed_or_skipped_release_job_blocks_full(self):
        with self.assertRaisesRegex(ValueError, "Missing"):
            evidence.check_jobs({})
        jobs = {job: {"result": "success"} for job in evidence.REQUIRED_JOBS}
        for status in ("failure", "skipped", "cancelled", None):
            with self.subTest(status=status), self.assertRaisesRegex(ValueError, "deploy"):
                evidence.check_jobs({**jobs, "deploy": {"result": status}})
        evidence.check_jobs(jobs)

    def test_routing_https_retry_keeps_successful_same_run_build(self):
        receipt = self.read(get=self.get)
        module = self.root / "preview/application/routing-service.js"
        expected = module.read_bytes()
        module.write_bytes(b"stale edge bytes")
        with self.assertRaisesRegex(ValueError, "routing-service"):
            evidence.verify_assets(evidence.ROOT, receipt, "routing", get=self.get)
        module.write_bytes(expected)
        evidence.verify_assets(evidence.ROOT, self.read(get=self.get), "routing", get=self.get)
        self.assertEqual(receipt["build_attempt"], "1")

    def test_replaced_preview_with_same_worker_is_rejected(self):
        initial = self.read(get=self.get)
        evidence.make(self.root, OTHER, STABLE, "18", "1")
        self.assertEqual(initial["worker"], RELEASE)
        with self.assertRaisesRegex(ValueError, "digest differs"):
            self.read(get=self.get)

    def test_missing_and_wrong_receipts_are_rejected(self):
        with self.assertRaisesRegex(ValueError, "digest missing"):
            evidence.marker(evidence.ROOT, "", CANDIDATE, RUN, 1, get=self.get)
        with self.assertRaisesRegex(ValueError, "different candidate"):
            evidence.parse_receipt(self.body, self.digest, OTHER, RUN)
        with self.assertRaisesRegex(ValueError, "different candidate"):
            evidence.parse_receipt(self.body, self.digest, CANDIDATE, "22")
        (self.root / evidence.MARKER).unlink()
        with self.assertRaises(FileNotFoundError):
            self.read(get=self.get)

    def test_advanced_head_rejects_stale_deployment(self):
        env = {"GITHUB_REF": evidence.PAGES_BRANCH, "GITHUB_SHA": CANDIDATE,
               "PREVIEW_DIGEST": self.digest, "STABLE_SHA": STABLE}
        with patch.dict(os.environ, env), patch("sys.argv", ["evidence", "before-deploy"]):
            with patch.object(evidence, "git", side_effect=[CANDIDATE, f"{OTHER}\t{evidence.PAGES_BRANCH}"]):
                with self.assertRaisesRegex(ValueError, "branch advanced"):
                    evidence.main()
            with patch.object(evidence, "git", return_value=OTHER):
                with self.assertRaisesRegex(ValueError, "Checkout mismatch"):
                    evidence.main()
            refs = f"{CANDIDATE}\t{evidence.PAGES_BRANCH}"
            with patch.object(evidence, "git", side_effect=[CANDIDATE, refs]):
                with self.assertRaisesRegex(ValueError, "Stable main advanced"):
                    evidence.main()
            with patch.object(evidence, "git", side_effect=[CANDIDATE, f"{refs}\n{STABLE}\trefs/heads/main"]):
                evidence.main()

    def test_stable_and_historical_assets_cannot_be_substituted(self):
        receipt = self.read(get=self.get)
        for fixture in ("sw.js", "historical/v388/sw.js", "preview/sw.js"):
            file = self.root / fixture
            original = file.read_bytes()
            file.write_bytes(b"wrong cache or worker")
            with self.subTest(fixture=fixture), self.assertRaisesRegex(ValueError, fixture):
                evidence.verify_assets(evidence.ROOT, receipt, "pages", get=self.get)
            file.write_bytes(original)


class CheckResult(unittest.TestCase):
    def run_case(self, test_source, exit_status=None, candidate=None):
        with tempfile.TemporaryDirectory() as folder:
            fixture = Path(folder) / "sample.test.cjs"
            fixture.write_text(test_source)
            env = {**os.environ, "PIN2MAP_CHECK_LOGS": folder}
            arguments = ["python3", str(HERE / "check-result.py"), "--purpose", "self-test"]
            if candidate:
                arguments.extend(("--candidate", candidate))
            if exit_status is None:
                arguments.extend(("--tap", "--", "node", "--test", "--test-reporter=tap", str(fixture)))
            else:
                arguments.extend(("--", "node", "-e", f"console.log('raw');process.exit({exit_status})"))
            process = subprocess.run(arguments, text=True, capture_output=True, env=env)
            result = json.loads(process.stdout)
            raw = Path(result["raw_log"]).read_text()
            return process, result, raw

    def test_success_is_compact_and_retains_raw(self):
        process, result, raw = self.run_case("require('node:test')('sample',()=>{});")
        self.assertEqual(process.returncode, 0)
        self.assertEqual(result["counts"]["pass"], 1)
        self.assertEqual(len(process.stdout.splitlines()), 1)
        self.assertIn("ok 1 - sample", raw)

    def test_failure_retains_assertion_and_exit_code(self):
        process, result, raw = self.run_case(
            "require('node:test')('sample',()=>require('node:assert').equal(1,2,'example'));")
        self.assertEqual(process.returncode, 1)
        self.assertEqual(result["counts"]["fail"], 1)
        self.assertIn("example", process.stderr)
        self.assertIn("example", raw)
        process, result, _ = self.run_case("", exit_status=17)
        self.assertEqual(process.returncode, 17)
        self.assertEqual(result["exit"], 17)

    def test_skipped_empty_and_incomplete_tap_fail(self):
        for source in ("require('node:test').skip('sample',()=>{});",
                       "console.log('TAP version 13'); process.exit(1);"):
            with self.subTest(source=source):
                process, result, _ = self.run_case(source)
                self.assertEqual(process.returncode, 1)
                self.assertTrue(result["issues"])
        wrapper = load("check-result")
        with self.assertRaisesRegex(ValueError, "missing"):
            wrapper.tap_counts("1..1\n# tests 1\n# pass 1")
        with self.assertRaisesRegex(ValueError, "empty"):
            wrapper.tap_counts("1..0\n# tests 0\n# pass 0\n# fail 0\n# skipped 0\n# cancelled 0\n# todo 0")

    def test_wrong_checkout_stops_before_execution(self):
        process, result, raw = self.run_case("", exit_status=17, candidate=OTHER)
        self.assertEqual(process.returncode, 1)
        self.assertEqual(raw, "")
        self.assertIsNone(result["test_exit"])
        self.assertIn("differs from candidate", result["issues"][0])


if __name__ == "__main__":
    unittest.main()
