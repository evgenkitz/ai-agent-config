"""Tests for the config repo scripts."""
from __future__ import annotations

import json
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import check_no_secrets
import export_settings


class SecretPatternTests(unittest.TestCase):
    def test_detects_secret_shapes(self) -> None:
        cases = [
            "key=sk-" + "a" * 30,
            "glpat-" + "a" * 20,
            "postgres://user:" + "password@" + "host:5432/db",
            "Authorization: Bearer " + "abcdefgh12345678",
            "Cookie: " + "session=abcdefgh12345678",
            '"coo' + 'kie": "sess' + 'ion=abcdefgh1234"',
            "Set-Cookie: " + "session=abcdefgh1234",
            "token=" + "abcdefgh",
        ]
        for text in cases:
            with self.subTest(text=text):
                self.assertTrue(check_no_secrets.find_secrets(text))

    def test_ignores_benign_text(self) -> None:
        cases = [
            "disk-image-abcdefghijklmnopqrstuvwxyz",
            "https://github.com/example/repo",
            "The token check is documented here.",
        ]
        for text in cases:
            with self.subTest(text=text):
                self.assertFalse(check_no_secrets.find_secrets(text))


class RedactTests(unittest.TestCase):
    def test_redacts_secret_keys_of_any_type(self) -> None:
        data = {"token": ["abc"], "password": {"value": "hunter2"}, "ANTHROPIC_AUTH_TOKEN": "x"}
        result = export_settings.redact(data)
        r = export_settings.REDACTED
        self.assertEqual(
            result,
            {
                "token": r,
                "password": r,
                "ANTHROPIC_AUTH_TOKEN": r,
            },
        )
        camel = {"githubToken": "abc", "myApiKey": "xyz", "credentials": {"a": 1}}
        self.assertEqual(
            export_settings.redact(camel),
            {"githubToken": r, "myApiKey": r, "credentials": r},
        )

    def test_keeps_benign_keys_with_auth_substring(self) -> None:
        data = {"author": "Jane", "autoMode": {"environment": ["internal"]}}
        result = export_settings.redact(data)
        self.assertEqual(result, {"author": "Jane", "autoMode": {}})

    def test_strips_excluded_hooks_and_permissions(self) -> None:
        data = {
            "hooks": {
                "PreToolUse": [{"hooks": [{"command": "Use gc for GitCode repo"}, {"command": "keep-this"}]}],
                "SessionStart": [{"hooks": [{"command": "python deepseek-balance/session-check.py"}]}],
            },
            "permissions": {"allow": ["python *deepseek-balance*", "Bash(git:*)"]},
            "autoMode": {"allow": ["Bash(gc:*)", "Bash(git:*)"], "soft_deny": ["Bash(git push source:*)"]},
        }
        result = export_settings.strip_excluded(data)
        self.assertEqual(
            result,
            {
                "hooks": {"PreToolUse": [{"hooks": [{"command": "keep-this"}]}]},
                "permissions": {"allow": ["Bash(git:*)"]},
                "autoMode": {"allow": ["Bash(git:*)"], "soft_deny": ["Bash(git push source:*)"]},
            },
        )

    def test_redacts_home_path_and_secret_values(self) -> None:
        home = str(Path.home())
        data = {"command": f"python {home}\\.claude\\statusline.py", "note": "Bear" + "er abcdefgh12345678"}
        result = export_settings.redact(data)
        self.assertEqual(
            result,
            {
                "command": f"python {export_settings.HOME_REPLACEMENT}\\.claude\\statusline.py",
                "note": export_settings.REDACTED,
            },
        )


class ExportCliTests(unittest.TestCase):
    def test_writes_and_checks(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            source = root / "settings.json"
            output = root / "out.json"
            source.write_text(json.dumps({"env": {"ANTHROPIC_AUTH_TOKEN": "sk-" + "a" * 30}, "theme": "dark"}), encoding="utf-8")
            self.assertEqual(export_settings.main(["--input", str(source), "--output", str(output)]), 0)
            exported = json.loads(output.read_text(encoding="utf-8"))
            self.assertEqual(exported["env"]["ANTHROPIC_AUTH_TOKEN"], export_settings.REDACTED)
            self.assertEqual(exported["theme"], "dark")
            self.assertEqual(export_settings.main(["--input", str(source), "--output", str(output), "--check"]), 0)
            source.write_text(json.dumps({"theme": "light"}), encoding="utf-8")
            with self.assertRaises(SystemExit):
                export_settings.main(["--input", str(source), "--output", str(output), "--check"])

    def test_refuses_to_overwrite_input(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            source = Path(tmp) / "settings.json"
            source.write_text(json.dumps({"theme": "dark"}), encoding="utf-8")
            with self.assertRaises(SystemExit):
                export_settings.main(["--input", str(source), "--output", str(source)])


if __name__ == "__main__":
    unittest.main()
