# OpenCode

Global rules for OpenCode live in the repository root `AGENTS.md`. This directory holds
OpenCode-specific pieces: `plugins/` (TUI plugins auto-discovered from
`~/.config/opencode/plugins`).

## plugins/speed-status

Shows generation and prefill speed in the footer status bar. Two parts:

- Server part (`src/index.ts`) hooks `http.request`/`http.response`, tees the model stream
  and prefers llama-server's native `timings` (`prompt_per_second`, `predicted_per_second`,
  draft acceptance); it subtracts cached prompt tokens so prefill counts only processed
  tokens. Falls back to measuring the stream when no native timings are present.
- TUI part (`src/tui.tsx`) shows a live prefill timer while prefilling and a live estimate
  while a step streams, then exact tokens/s on completion. It prefers the server's exact
  timings (with draft acceptance) and falls back to values computed from the step and
  first-token event timestamps.

Prefill speed is not available built-in; the plugin computes it either way.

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
