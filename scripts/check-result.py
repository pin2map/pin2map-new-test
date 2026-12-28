#!/usr/bin/env python3
"""Run a check with a compact result and an intact raw log."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import platform
import re
import shutil
import subprocess
import sys
import tempfile
import time


def git(*args):
    return subprocess.check_output(["git", *args], text=True).strip()


def tap_counts(body):
    counts = {}
    for key in ("tests", "pass", "fail", "skipped", "cancelled", "todo"):
        values = re.findall(rf"^# {key} (\d+)\s*$", body, re.MULTILINE)
        if len(values) != 1:
            raise ValueError(f"TAP summary missing or ambiguous: {key}")
        counts[key] = int(values[0])
    plans = re.findall(r"^1\.\.(\d+)\s*$", body, re.MULTILINE)
    if len(plans) != 1 or int(plans[0]) != counts["tests"] or counts["tests"] == 0:
        raise ValueError("TAP plan missing, empty or inconsistent")
    if sum(counts[key] for key in counts if key != "tests") != counts["tests"]:
        raise ValueError("TAP totals are inconsistent")
    return counts


def version(tool):
    command = shutil.which(tool)
    if command:
        result = subprocess.run([command, "--version"], capture_output=True, text=True)
        return result.stdout.strip() or None
    return None


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--stage", choices=("QUICK", "FULL"), default="QUICK")
    parser.add_argument("--purpose", required=True)
    parser.add_argument("--candidate", default=os.environ.get("GITHUB_SHA"))
    parser.add_argument("--script", action="store_true", help="Archive and run a Bash script read from stdin")
    parser.add_argument("--tap", action="store_true", help="Require a complete passing Node TAP summary")
    parser.add_argument("command", nargs=argparse.REMAINDER)
    args = parser.parse_args()
    command = args.command[1:] if args.command[:1] == ["--"] else args.command
    if args.script == bool(command):
        parser.error("Supply either --script or a command after --")

    actual = git("rev-parse", "HEAD")
    expected = args.candidate or actual
    run = os.environ.get("GITHUB_RUN_ID")
    job = os.environ.get("GITHUB_JOB")
    attempt = os.environ.get("GITHUB_RUN_ATTEMPT")
    parent = os.environ.get("PIN2MAP_CHECK_LOGS") or (
        str(Path(os.environ["RUNNER_TEMP"]) / "pin2map-checks") if run else None
    )
    if parent:
        Path(parent).mkdir(parents=True, exist_ok=True)
    folder = Path(tempfile.mkdtemp(prefix="check-", dir=parent))
    log = folder / "output.log"
    script = folder / "command.sh"
    if args.script:
        script.write_bytes(sys.stdin.buffer.read())
        command = ["bash", "-eo", "pipefail", str(script)]
    tracked_dirty = bool(git("status", "--porcelain", "--untracked-files=no"))
    started = time.monotonic()
    issues = []
    code = None
    with log.open("wb") as stream:
        if actual != expected:
            issues.append("Checkout differs from candidate")
        elif args.stage == "FULL" and tracked_dirty:
            issues.append("Tracked files differ from the committed FULL candidate")
        else:
            try:
                code = subprocess.run(command, stdout=stream, stderr=subprocess.STDOUT).returncode
            except OSError as error:
                issues.append(str(error))
    body = log.read_text(encoding="utf-8", errors="replace")
    counts = None
    if args.tap and code is not None:
        try:
            counts = tap_counts(body)
            if any(counts[key] for key in ("fail", "skipped", "cancelled", "todo")):
                issues.append("TAP contains failures, cancellations or unexpected skips/todos")
        except ValueError as error:
            issues.append(str(error))
    effective_exit = (128 - code if code < 0 else code) if code else int(bool(issues))
    scope = command if not args.tap else [
        *command[:3], f"{len(command) - 3} test files (see result.json)"
    ]
    if args.script:
        scope = {"script": script.name, "sha256": hashlib.sha256(script.read_bytes()).hexdigest()}
    system_browser = os.environ.get("PIN2MAP_CHROMIUM_EXECUTABLE")
    playwright = Path("node_modules/playwright/package.json")
    result = {
        "stage": args.stage, "purpose": args.purpose, "candidate": expected,
        "checkout": actual, "worktree": "modified" if tracked_dirty
        else ("tracked-clean; untracked files possible" if args.stage == "QUICK" else "tracked-clean"),
        "scope": scope, "counts": counts, "seconds": round(time.monotonic() - started, 3),
        "status": "failed" if effective_exit else "passed", "test_exit": code,
        "exit": effective_exit, "issues": issues,
        "profile": {key: value for key, value in {
            "platform": platform.platform(), "runner": os.environ.get("RUNNER_OS"),
            "image": os.environ.get("ImageVersion"), "python": platform.python_version(),
            "node": version("node"), "playwright": json.loads(playwright.read_text())["version"]
            if playwright.is_file() else None, "system_chromium": version(system_browser)
            if system_browser else None
        }.items() if value},
        "run": run, "job": job, "attempt": attempt, "raw_log": str(log),
    }
    if run:
        result["run_url"] = f'{os.environ["GITHUB_SERVER_URL"]}/{os.environ["GITHUB_REPOSITORY"]}/actions/runs/{run}'
        result["artifact"] = f"check-logs-{job}-{attempt}"
    (folder / "result.json").write_text(json.dumps({**result, "scope": command}, indent=2) + "\n")
    print(json.dumps(result, ensure_ascii=False), flush=True)
    if effective_exit:
        lines = body.splitlines()
        interesting = set(range(max(0, len(lines) - 12), len(lines)))
        for index, line in enumerate(lines):
            if re.search(r"^not ok\b|(?:Assertion|Timeout|Type|Reference|Syntax)Error|\bFAIL", line):
                interesting.update(range(max(0, index - 1), min(len(lines), index + 10)))
        excerpt = sorted(interesting)
        limit = 48
        if len(excerpt) > limit:
            print("Excerpt shortened. Full output is in output.log.", file=sys.stderr)
        for index in excerpt[:limit - 12] + [i for i in excerpt[-12:] if i not in excerpt[:limit - 12]]:
            print(f"{index + 1}: {lines[index]}", file=sys.stderr)
    return effective_exit


if __name__ == "__main__":
    sys.exit(main())
