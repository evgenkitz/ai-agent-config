# Hooks

Standalone hook scripts go here. Hooks wired in `claude/settings.json` are those that
survive the export filter; machine- or platform-specific hooks stay only in the live
`~/.claude/settings.json`.

A hook reads the event payload on stdin and prints either nothing or a JSON object, for
example `{"continue": false, "stopReason": "..."}` or `{"systemMessage": "..."}`.
