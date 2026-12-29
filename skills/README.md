# Portable skills

Install into Claude Code:

```sh
mkdir -p ~/.claude/skills
cp -r skills/web-search ~/.claude/skills/
```

Into OpenCode:

```sh
mkdir -p ~/.config/opencode/skills
cp -r skills/web-search ~/.config/opencode/skills/
```

## web-search

Web search via Google, Bing and DuckDuckGo HTML, plus Google AI Mode. When the Obscura
MCP server is connected, the skill drives its `browser_*` tools (no Node, no Chrome);
otherwise it falls back to a self-contained headless Chrome script over CDP. Generic
searches fall back Google -> Bing -> DuckDuckGo; `ai` asks Google AI Mode and returns the
answer with sources; the script requires Node 22+ and Chrome or Edge.
