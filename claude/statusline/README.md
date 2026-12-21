# Status line

Shows the working directory, the model, context-window fill and the session's
token spend: input, cache, miss and output.

## Install

```sh
cp statusline.py ~/.claude/statusline.py
```

Then wire it in `~/.claude/settings.json`:

```json
"statusLine": {
  "type": "command",
  "command": "python C:/Users/<you>/.claude/statusline.py"
}
```

## What it reads

Claude Code passes a JSON payload on stdin: `workspace.current_dir`,
`model.display_name`, `context_window.used_percentage`,
`context_window.total_input_tokens`, `context_window.context_window_size`,
`transcript_path`.

Token totals are not in the payload. They are summed from the session transcript
and the subagent transcripts beside it, and re-read only when one of them changed.
The cache lives in the system temp directory, under `claude-statusline`.
