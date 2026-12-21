---
name: git-commit-powershell
description: Use when writing or reading git commit messages on Windows, especially from PowerShell - here-string trap with -m, use Bash with multiple -m, read the current message with git log -1 --format=%B.
---

# Git commit messages on Windows

## Writing a multiline message

- Do NOT put a PowerShell here-string on the same line as `-m` — it produces `@` artifacts in the message. `@'` must be on its own line.
- Use Bash with multiple `-m`:

```bash
git commit -m "subject" -m "body line 1" -m "trailer: value"
```

## Reading the current commit message

```bash
git log -1 --format=%B
```

Content rules for commit messages stay in the global rules.
