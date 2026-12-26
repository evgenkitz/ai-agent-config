# Agent configuration (Claude Code + OpenCode)

Version-controlled global rules and approaches for Claude Code and OpenCode, plus the
shared pieces of each setup. Nothing project- or platform-specific lives here; secrets
are never stored here — API tokens stay in `~/.claude/settings.json`, the environment, or
the tool's own untracked config.

## Layout

| Path | What it is |
|---|---|
| `CLAUDE.md` | Claude Code global rules — exact copy of `~/.claude/CLAUDE.md` |
| `AGENTS.md` | OpenCode global rules |
| `skills/` | Portable skills (`git-commit-powershell`) |
| `claude/` | Claude Code-specific pieces: `statusline/`, `hooks/`, `examples/`, `settings.json` |
| `scripts/export_settings.py` | Exports `~/.claude/settings.json` to `claude/settings.json` with secrets and non-shared entries removed |
| `scripts/check_no_secrets.py` | Scans staged blobs, all tracked files, or given files for secret-like content |
| `scripts/git-hooks/pre-commit` | Secret scan on every commit; enable once per clone with `git config core.hooksPath scripts/git-hooks` |
| `scripts/tests/` | Unit tests for the scripts |
| `.github/workflows/check.yml` | CI runs the full secret scan and tests on push/PR |

## Edit global rules

`CLAUDE.md` (Claude Code) and `AGENTS.md` (OpenCode) are peer files, not generated copies.
Synchronization between them — and between the repo and each machine — is semantic, not
verbatim:

- Port a rule between the two files by meaning. Copy it verbatim only when there is no
  reason to change it; otherwise adapt the wording to the target harness.
- When you change a rule for one agent, read the other file and port only what applies.
- Machine- and project-specific parts stay in each machine's local rules and memory and
  never enter this repository; the repo holds only what is worth sharing across machines.
- Each harness's rules live in its own file: OpenCode in `AGENTS.md`, Claude Code in
  `CLAUDE.md`. A useful addition belongs in the file for the harness it applies to.

1. Edit `CLAUDE.md` (Claude Code) or `AGENTS.md` (OpenCode).
2. Apply the change to the live file, then commit and push. For Claude Code the live file is
   `~/.claude/CLAUDE.md`. For OpenCode the live file `~/.config/opencode/AGENTS.md` may carry
   machine-specific additions on top of the repo base — merge the change in, do not blindly
   overwrite the live file with the repo version.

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
