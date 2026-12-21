"""Export ~/.claude/settings.json into the repo with secret values redacted."""
from __future__ import annotations

import argparse
import json
import re
import sys
from pathlib import Path

from check_no_secrets import find_secrets

ROOT = Path(__file__).resolve().parent.parent
DEFAULT_INPUT = Path.home() / ".claude" / "settings.json"
DEFAULT_OUTPUT = ROOT / "claude" / "settings.json"
SECRET_KEY_RE = re.compile(
    r"(?i)(?:^|[_-])(auth|token|secret|password|passwd|credentials?|api[_-]?key|private[_-]?key)(?:$|[_-])"
)
CAMEL_BOUNDARY_RE = re.compile(r"(?<=[a-z0-9])(?=[A-Z])")


def is_secret_key(key: str) -> bool:
    return bool(SECRET_KEY_RE.search(CAMEL_BOUNDARY_RE.sub("_", key)))
WITHHELD_PATHS = {("autoMode", "environment")}
EXCLUDED_MARKERS = ("deepseek-balance", "GitCode", "Bash(gc:")
REDACTED = "<redacted>"
HOME_REPLACEMENT = "<you>"
HOME_FORMS = sorted({str(Path.home()), Path.home().as_posix()}, key=len, reverse=True)


def redact_text(value: str) -> str:
    if find_secrets(value):
        return REDACTED
    for home in HOME_FORMS:
        value = value.replace(home, HOME_REPLACEMENT)
    return REDACTED if find_secrets(value) else value


def has_excluded(value: object) -> bool:
    if isinstance(value, str):
        return any(marker in value for marker in EXCLUDED_MARKERS)
    if isinstance(value, dict):
        return any(has_excluded(key) or has_excluded(item) for key, item in value.items())
    if isinstance(value, list):
        return any(has_excluded(item) for item in value)
    return False


def filter_hooks(hooks: object) -> dict[str, list[object]]:
    if not isinstance(hooks, dict):
        raise SystemExit("hooks must be an object")
    cleaned: dict[str, list[object]] = {}
    for event, groups in hooks.items():
        if not isinstance(event, str) or not isinstance(groups, list):
            raise SystemExit(f"unexpected hooks shape for {event}")
        kept_groups: list[object] = []
        for group in groups:
            if not isinstance(group, dict) or not isinstance(group.get("hooks"), list):
                raise SystemExit(f"unexpected hook group for {event}")
            kept = [entry for entry in group["hooks"] if not has_excluded(entry)]
            if kept:
                kept_groups.append({**group, "hooks": kept})
        if kept_groups:
            cleaned[event] = kept_groups
    return cleaned


def strip_excluded(data: dict[str, object]) -> dict[str, object]:
    result = dict(data)
    if "hooks" in result:
        hooks = filter_hooks(result["hooks"])
        if hooks:
            result["hooks"] = hooks
        else:
            del result["hooks"]
    if "permissions" in result:
        permissions = result["permissions"]
        if not isinstance(permissions, dict):
            raise SystemExit("permissions must be an object")
        cleaned_permissions = dict(permissions)
        if "allow" in cleaned_permissions:
            allow = cleaned_permissions["allow"]
            if not isinstance(allow, list):
                raise SystemExit("permissions.allow must be an array")
            cleaned_permissions["allow"] = [item for item in allow if not has_excluded(item)]
        result["permissions"] = cleaned_permissions
    if "autoMode" in result:
        auto_mode = result["autoMode"]
        if not isinstance(auto_mode, dict):
            raise SystemExit("autoMode must be an object")
        cleaned_auto_mode = dict(auto_mode)
        for key in ("allow", "soft_deny"):
            if key in cleaned_auto_mode:
                items = cleaned_auto_mode[key]
                if not isinstance(items, list):
                    raise SystemExit(f"autoMode.{key} must be an array")
                cleaned_auto_mode[key] = [item for item in items if not has_excluded(item)]
        result["autoMode"] = cleaned_auto_mode
    return result


def redact(value: object, path: tuple[str, ...] = ()) -> object:
    if isinstance(value, dict):
        result: dict[str, object] = {}
        for key, item in value.items():
            if not isinstance(key, str):
                raise SystemExit(f"non-string key at {'.'.join(path)}")
            child_path = path + (key,)
            if child_path in WITHHELD_PATHS:
                continue
            if is_secret_key(key):
                result[key] = REDACTED
            else:
                result[key] = redact(item, child_path)
        return result
    if isinstance(value, list):
        return [redact(item, path) for item in value]
    if isinstance(value, str):
        return redact_text(value)
    if isinstance(value, (int, float, bool)) or value is None:
        return value
    raise SystemExit(f"unsupported JSON value at {'.'.join(path)}: {type(value).__name__}")


def write_atomic(output: Path, text: str) -> None:
    output.parent.mkdir(parents=True, exist_ok=True)
    tmp = output.with_name(output.name + ".tmp")
    try:
        tmp.write_text(text, encoding="utf-8", newline="\n")
        tmp.replace(output)
    finally:
        if tmp.exists():
            tmp.unlink()


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--input", type=Path, default=DEFAULT_INPUT)
    parser.add_argument("--output", type=Path, default=DEFAULT_OUTPUT)
    parser.add_argument("--check", action="store_true", help="verify the exported file is current instead of writing it")
    args = parser.parse_args(argv)
    if not args.input.is_file():
        raise SystemExit(f"input not found: {args.input}")
    if args.output.resolve() == args.input.resolve():
        raise SystemExit("refusing to overwrite the input settings file")
    try:
        data = json.loads(args.input.read_text(encoding="utf-8"))
    except json.JSONDecodeError as exc:
        raise SystemExit(f"invalid JSON in {args.input}: {exc}") from exc
    if not isinstance(data, dict):
        raise SystemExit(f"top-level JSON must be an object: {args.input}")
    text = json.dumps(redact(strip_excluded(data)), indent=2, ensure_ascii=False) + "\n"
    hits = find_secrets(text)
    if hits:
        details = ", ".join(f"line {lineno}: {kind}" for lineno, kind in hits)
        raise SystemExit(f"refusing to write {args.output}: secret-like content remains ({details})")
    if args.check:
        if not args.output.is_file():
            raise SystemExit(f"missing exported settings: {args.output}")
        if args.output.read_text(encoding="utf-8") != text:
            raise SystemExit(f"out of date: {args.output}; run scripts/export_settings.py")
        print("settings export up to date")
        return 0
    write_atomic(args.output, text)
    try:
        shown = args.output.relative_to(ROOT)
    except ValueError:
        shown = args.output
    print(f"wrote {shown}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
