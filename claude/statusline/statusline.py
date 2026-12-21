# Claude Code status line: working directory, model, context-window fill, and the session's token spend.
# The payload arrives on stdin; used_percentage is the figure /context reports, and it is absent
# before the first API response and right after /compact, so the bar is simply omitted there.
# Token totals are not in the payload: they are summed over the session transcript and the subagent
# transcripts beside it, re-read only when one of them changed, since the status line runs on every UI event.
import hashlib
import json
import os
import sys
import tempfile


def amount(value):
    if value >= 1000000:
        return f"{value / 1000000:.2f}M"
    if value >= 1000:
        return f"{value / 1000:.1f}k"
    return str(value)


def transcript_tokens(path):
    # Subagents keep their transcripts in a directory of their own, beside the session's, so a
    # session total misses them unless they are read too.
    sources = [path]
    session_dir = path[: -len(".jsonl")] if path.endswith(".jsonl") else path
    subagents = os.path.join(session_dir, "subagents")
    try:
        sources += [
            os.path.join(subagents, name) for name in sorted(os.listdir(subagents)) if name.endswith(".jsonl")
        ]
    except OSError:
        pass

    # Cached on the size and mtime of every source: the status line runs far more often than they
    # grow, and the totals only move when one of them was appended to.
    stamps = []
    for source in sources:
        try:
            stat = os.stat(source)
        except OSError:
            continue
        stamps.append(f"{os.path.basename(source)}:{stat.st_size}:{int(stat.st_mtime)}")
    if not stamps:
        return None
    stamp = "|".join(stamps)

    cache_dir = os.path.join(tempfile.gettempdir(), "claude-statusline")
    # Hashed with hashlib, not hash(): the built-in is salted per process, which would miss the cache every run.
    digest = hashlib.sha1(path.encode("utf-8")).hexdigest()[:16]
    cache_path = os.path.join(cache_dir, f"tokens-{digest}.json")
    try:
        with open(cache_path, encoding="utf-8") as handle:
            cache = json.load(handle)
        if cache.get("stamp") == stamp:
            return cache["totals"]
    except (OSError, ValueError, KeyError):
        pass

    # Keyed by source and message id: a streaming message is written as several entries, all
    # carrying the same final usage, so a plain sum would count it more than once.
    usage_by_message = {}
    for source in sources:
        try:
            handle = open(source, encoding="utf-8", errors="replace")
        except OSError:
            continue
        with handle:
            for line in handle:
                if '"usage"' not in line:
                    continue
                try:
                    entry = json.loads(line)
                except ValueError:
                    continue
                message = entry.get("message") or {}
                usage = message.get("usage")
                if usage:
                    usage_by_message[(source, message.get("id") or entry.get("uuid"))] = usage

    totals = {"missed": 0, "cached": 0, "output": 0}
    for usage in usage_by_message.values():
        totals["missed"] += usage.get("input_tokens", 0)
        totals["cached"] += usage.get("cache_read_input_tokens", 0) + usage.get("cache_creation_input_tokens", 0)
        totals["output"] += usage.get("output_tokens", 0)

    try:
        os.makedirs(cache_dir, exist_ok=True)
        with open(cache_path, "w", encoding="utf-8") as handle:
            json.dump({"stamp": stamp, "totals": totals}, handle)
    except OSError:
        pass
    return totals


try:
    payload = json.loads(sys.stdin.buffer.read().decode("utf-8", "replace"))
except ValueError:
    payload = {}

workspace = payload.get("workspace") or {}
cwd = workspace.get("current_dir") or payload.get("cwd") or ""
name = cwd.replace("\\", "/").rstrip("/").split("/")[-1] or cwd
model = (payload.get("model") or {}).get("display_name") or ""
context = payload.get("context_window") or {}

parts = [name, f"[{model}]"]
percent = context.get("used_percentage")
if isinstance(percent, (int, float)):
    percent = int(percent)
    bar = "▓" * (percent // 10) + "░" * (10 - percent // 10)
    # The divisor is 1000, the one /context uses: 786432 reads 786.4k there, not 768.0k.
    used = context.get("total_input_tokens", 0) / 1000
    size = context.get("context_window_size", 0) / 1000
    parts.append(f"{bar} {percent}% {used:.1f}k/{size:.1f}k")

transcript = payload.get("transcript_path")
tokens = transcript_tokens(transcript) if transcript else None
if tokens:
    parts.append(
        f"вход {amount(tokens['cached'] + tokens['missed'])}"
        f" (кэш {amount(tokens['cached'])}, промах {amount(tokens['missed'])})"
        f" выход {amount(tokens['output'])}"
    )

sys.stdout.buffer.write(" ".join(part for part in parts if part).encode("utf-8"))
