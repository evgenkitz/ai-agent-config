---
name: web-search
description: Use when the user asks to search the web - Google (поиск в гугле), Bing, DuckDuckGo (ddg) - or to ask Google's AI Mode a question (спроси у Google AI / AI Mode). Uses the Obscura MCP browser tools. Generic searches fall back Google -> Bing -> DuckDuckGo.
---

# Web search and Google AI Mode

Requires the Obscura MCP server (`obscura`); follow `obscura.md` in this skill's
directory (in Claude Code the tools are `mcp__obscura__browser_navigate`,
`mcp__obscura__browser_evaluate`, ...). Run one query per session; do not run several in
parallel against a search engine.

## Engine choice

- An explicitly named engine runs alone: Google, Bing, DuckDuckGo (`ddg`).
- A generic search tries Google, then Bing, then DuckDuckGo HTML, and reports which
  engine answered.
- Yandex is not supported: it redirects to a browser-verification page.
- Google AI Mode is Google-only; if Google is blocked, report it (no fallback).

If an engine answers with a CAPTCHA/verification page, stop; do not retry in a loop.
Report the results with resolved URLs and snippets, or the AI answer and its sources.
