"""Fail when a secret-like string appears in files destined for the public repo."""
from __future__ import annotations

import re
import subprocess
import sys
from pathlib import Path

SECRET_PATTERNS: list[tuple[str, re.Pattern[bytes]]] = [
    ("api key (sk-)", re.compile(rb"(?<![A-Za-z0-9_-])sk-[A-Za-z0-9_-]{20,}")),
    ("GitHub token", re.compile(rb"(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})")),
    ("GitLab token", re.compile(rb"glpat-[A-Za-z0-9_-]{20,}")),
    ("AWS access key", re.compile(rb"AKIA[0-9A-Z]{16}")),
    ("Slack token", re.compile(rb"xox[baprs]-[A-Za-z0-9-]{10,}")),
    ("private key block", re.compile(rb"-----BEGIN [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----")),
    ("url credentials", re.compile(rb"[A-Za-z][A-Za-z0-9+.-]*://[^\s:/@]+:[^\s/@]+@")),
    (
        "authorization header",
        re.compile(rb"(?i)authorization[\"']?\s*[:=]\s*[\"']?(?:bearer|basic)\s+[A-Za-z0-9._~+/=-]{8,}"),
    ),
    ("bearer token", re.compile(rb"(?i)\bbearer\s+[A-Za-z0-9._~+/=-]{8,}")),
    ("cookie", re.compile(rb"(?i)(?:^|[\s;\"'=-])(?:set-)?cookie[\"']?\s*[:=]\s*[^\s]{8,}")),
    (
        "assigned secret",
        re.compile(
            rb"(?i)[\"']?(?:api[_-]?key|auth[_-]?token|secret|password|token)[\"']?\s*[:=]\s*[\"']?[A-Za-z0-9_\-/+]{8,}"
        ),
    ),
]
MAX_BYTES = 20 * 1024 * 1024


def scan_bytes(data: bytes) -> list[tuple[int, str]]:
    variants = [data]
    if data.startswith((b"\xff\xfe", b"\xfe\xff")):
        try:
            variants.append(data.decode("utf-16").encode("utf-8"))
        except UnicodeDecodeError as exc:
            raise SystemExit(f"cannot decode UTF-16 content: {exc}") from exc
    hits: list[tuple[int, str]] = []
    for variant in variants:
        for lineno, line in enumerate(variant.splitlines(), 1):
            for name, pattern in SECRET_PATTERNS:
                if pattern.search(line):
                    hits.append((lineno, name))
    return hits


def find_secrets(text: str | bytes) -> list[tuple[int, str]]:
    return scan_bytes(text.encode("utf-8") if isinstance(text, str) else text)


def staged_files() -> list[str]:
    result = subprocess.run(
        ["git", "diff", "--cached", "--name-only", "--diff-filter=ACMR", "-z"],
        check=True,
        capture_output=True,
    )
    return [part.decode("utf-8") for part in result.stdout.split(b"\0") if part]


def tracked_files() -> list[str]:
    result = subprocess.run(["git", "ls-files", "-z"], check=True, capture_output=True)
    return [part.decode("utf-8") for part in result.stdout.split(b"\0") if part]


def read_staged(path: str) -> bytes:
    result = subprocess.run(["git", "show", f":{path}"], capture_output=True)
    if result.returncode != 0:
        raise SystemExit(f"cannot read staged blob: {path}")
    return result.stdout


def read_worktree(path: Path) -> bytes:
    if not path.is_file():
        raise SystemExit(f"file not found: {path}")
    size = path.stat().st_size
    if size > MAX_BYTES:
        raise SystemExit(f"file too large to scan ({size} bytes): {path}")
    return path.read_bytes()


def main(argv: list[str]) -> int:
    if argv == ["--staged"]:
        texts = [(name, read_staged(name)) for name in staged_files()]
    elif argv == ["--all"]:
        texts = [(name, read_worktree(Path(name))) for name in tracked_files()]
    elif argv:
        texts = [(arg, read_worktree(Path(arg))) for arg in argv]
    else:
        raise SystemExit("usage: check_no_secrets.py --staged | --all | <file>...")
    failures = 0
    for name, data in texts:
        if len(data) > MAX_BYTES:
            raise SystemExit(f"file too large to scan ({len(data)} bytes): {name}")
        for lineno, kind in scan_bytes(data):
            print(f"{name}:{lineno}: secret-like pattern: {kind}", file=sys.stderr)
            failures += 1
    if failures:
        print(f"blocked: {failures} secret-like match(es); remove secrets before committing", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
