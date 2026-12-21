# Agent configuration (Claude Code + OpenCode)

Version-controlled global rules and approaches for Claude Code and OpenCode, plus the
shared pieces of each setup. Nothing project- or platform-specific lives here; secrets
are never stored here — API tokens stay in `~/.claude/settings.json`, the environment, or
the tool's own untracked config.

## Layout

| Path | What it is |
|---|---|
| `CLAUDE.md` | Claude Code global rules — exact copy of `~/.claude/CLAUDE.md` |
| `AGENTS.md` | Reserved for OpenCode rules (currently empty) |
| `skills/` | Portable skills (`git-commit-powershell`) |
| `claude/` | Claude Code-specific pieces: `statusline/`, `hooks/`, `examples/`, `settings.json` |
| `scripts/export_settings.py` | Exports `~/.claude/settings.json` to `claude/settings.json` with secrets and non-shared entries removed |
| `scripts/check_no_secrets.py` | Scans staged blobs, all tracked files, or given files for secret-like content |
| `scripts/git-hooks/pre-commit` | Secret scan on every commit; enable once per clone with `git config core.hooksPath scripts/git-hooks` |
| `scripts/tests/` | Unit tests for the scripts |
| `.github/workflows/check.yml` | CI runs the full secret scan and tests on push/PR |

## Edit global rules

`CLAUDE.md` and `AGENTS.md` are peer files, not generated copies. When you change a rule
for your agent, read the other file and port only what applies; agent-specific and
machine-specific parts stay in their own file — never blind-copy.

1. Edit `CLAUDE.md` (Claude Code) or `AGENTS.md` (OpenCode).
2. Copy `CLAUDE.md` to `~/.claude/CLAUDE.md` (see Install), commit and push.

## Install

From the repository root:

```sh
mkdir -p ~/.claude/skills
cp CLAUDE.md ~/.claude/CLAUDE.md
cp -r skills/git-commit-powershell ~/.claude/skills/
mkdir -p ~/.config/opencode/skills
cp -r skills/git-commit-powershell ~/.config/opencode/skills/
```

Wire `statusline` and hooks per the READMEs under `claude/`.

## Save settings without secrets

`~/.claude/settings.json` holds both configuration and secrets. Export the
non-secret parts into `claude/settings.json`:

```sh
python scripts/export_settings.py   # --check verifies the export is current
```

The exporter replaces values of secret-named keys (token/auth/secret/password/api-key)
and any value matching a secret pattern with `<redacted>`, replaces the home directory
path with `<you>`, withholds `autoMode.environment` (internal organization context), and
drops `deepseek-balance`/GitCode/`gc` hooks and permissions.
