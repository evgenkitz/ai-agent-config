# Claude Code

Global rules for Claude Code live in the repository root `CLAUDE.md`. This directory
holds Claude Code-specific pieces: `settings.json` (exported from the live settings with
secrets and non-shared entries removed), `examples/`, `hooks/`, and `statusline/`.

## Install

From the repository root:

```sh
cp CLAUDE.md ~/.claude/CLAUDE.md
```

Status line, hooks and example settings live in the subdirectories; each has its own
README.
