# OpenCode

Global rules for OpenCode live in the repository root `AGENTS.md`. This directory holds
OpenCode-specific pieces: `plugins/` (TUI plugins auto-discovered from
`~/.config/opencode/plugins`).

## plugins/speed-status

Shows generation and prefill speed in the footer status bar: live estimate while a step
streams, exact tokens/s after it ends (`session.step.ended` carries the token counts).
Prefill speed is not available built-in; the plugin computes it from the step and
first-token event timestamps.

Install, from the repository root:

```sh
mkdir -p ~/.config/opencode/plugins
cp -r opencode/plugins/speed-status ~/.config/opencode/plugins/
```

Plugins hot-reload on save; the first load needs a TUI restart. Plugin failures surface
in `~/.local/share/opencode/log/opencode.log` and via `/plugins`.

## Config: tok/s under assistant messages

The built-in assistant-message footer shows output tok/s when enabled in
`~/.config/opencode/opencode.json(c)` (that file holds provider secrets and never enters
this repository):

```jsonc
{
  "session": {
    "tps": true
  }
}
```
