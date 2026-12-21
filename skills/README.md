# Portable skills

Skills usable with Claude Code (and OpenCode where skills are supported). From the
repository root, install into Claude Code:

```sh
mkdir -p ~/.claude/skills
cp -r skills/git-commit-powershell ~/.claude/skills/
```

Into OpenCode:

```sh
mkdir -p ~/.config/opencode/skills
cp -r skills/git-commit-powershell ~/.config/opencode/skills/
```

## git-commit-powershell

Writing and reading git commit messages on Windows: the PowerShell here-string trap
with `-m`, using Bash with multiple `-m`, and reading the current message with
`git log -1 --format=%B`.
