---
name: web-search
description: Use when the user asks to search the web - Google (поиск в гугле), Bing, DuckDuckGo (ddg) - or to ask Google's AI Mode a question (спроси у Google AI / AI Mode). Uses Obscura MCP browser tools when connected, otherwise a self-contained headless Chrome script. Generic searches fall back Google -> Bing -> DuckDuckGo.
---

# Web search and Google AI Mode

Run one query per command/session; do not run several in parallel against a search
engine.

## Engine choice

- An explicitly named engine runs alone: Google, Bing, DuckDuckGo (`ddg`).
- A generic search tries Google, then Bing, then DuckDuckGo HTML, and reports which
  engine answered.
- Yandex is not supported: it redirects to a browser-verification page.
- Google AI Mode is Google-only; if Google is blocked, report it (no fallback).

## Preferred: Obscura MCP

When the Obscura browser tools are available (in Claude Code: `mcp__obscura__browser_navigate`,
`mcp__obscura__browser_evaluate`, ...), follow `obscura.md` in this skill's directory. It
needs no Node and no Chrome. If an engine answers with a CAPTCHA/verification page, stop;
do not retry in a loop.

## Fallback: headless Chrome script

Without Obscura MCP, run (Node 22+ and Chrome or Edge):

```bash
node "$HOME/.claude/skills/web-search/web-search.mjs" search "<query>" [--engine auto|google|bing|ddg] [--limit 10] [--lang en] [--timeout 30]
node "$HOME/.claude/skills/web-search/web-search.mjs" ai "<question>" [--lang en] [--timeout 120]
```

- `search` returns `{"engine": "google|bing|ddg", "query": "...", "results": [{"title", "url", "snippet"}]}`.
- `ai` returns `{"question": "...", "answer": "...", "sources": [{"title", "url"}]}` — the
  AI Mode reply as Markdown-ish text plus its source links.
- `--engine auto` (default) falls back Google -> Bing -> DuckDuckGo; DDG may reject
  plain headless Chrome with a bot challenge, Bing works there without CAPTCHA.
- `url` is `null` when a Google redirect link could not be resolved (warning on stderr).
- Set `CHROME_PATH` if the browser is installed elsewhere. `--lang` sets the search
  language; AI Mode answers in the question's language.
