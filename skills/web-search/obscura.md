# Web search via Obscura MCP

Tools used (Claude Code prefix `mcp__obscura__`): `browser_set_cookie`, `browser_navigate`,
`browser_wait_for_function`, `browser_evaluate`, `browser_tab_new`, `browser_tab_close`,
`browser_close`. One query per session; stop on CAPTCHA/verification, never retry in a loop.

Engine choice: an explicitly named engine runs alone; a generic search tries
Google -> Bing -> DuckDuckGo HTML and reports which engine answered. Yandex is not
usable: it redirects to a verification page (`showcaptchafast`). Google AI Mode is
Google-only.

Before the first Google navigation in the MCP session, set the consent cookies once:

```
browser_set_cookie {name: "CONSENT", value: "YES+cb", domain: ".google.com", path: "/", secure: true}
browser_set_cookie {name: "SOCS", value: "CAESEwgDEgk0ODE3Nzk3MjQaAmVuIAEaBgiA_LyaBg", domain: ".google.com", path: "/", secure: true}
```

## Google

1. `browser_navigate {url: "https://www.google.com/search?q=<encodeURIComponent(query)>&hl=en&num=10"}`
2. `browser_wait_for_function {function: "<wait fn>", timeout: 20000, pollIntervalMs: 250}`:

```js
(() => {
  if (location.hostname === 'consent.google.com') return true;
  if (document.querySelector('form#captcha-form, form[action*="/sorry/"]')) return true;
  const t = document.body ? document.body.innerText : '';
  if (/did not match any documents|No results found|ничего не найдено/i.test(t)) return true;
  return document.querySelectorAll('a h3').length > 0;
})()
```

3. `browser_evaluate {expression: "<extract fn>"}` — returns a JSON string:

```js
JSON.stringify((() => {
  const blocked = location.hostname === 'consent.google.com'
    || !!document.querySelector('form#captcha-form, form[action*="/sorry/"]');
  if (blocked) return { blocked: true, url: location.href };
  const bodyText = document.body ? document.body.innerText : '';
  const noResults = /did not match any documents|No results found|ничего не найдено/i.test(bodyText);
  const items = [];
  const seen = new Set();
  for (const a of document.querySelectorAll('a')) {
    const h3 = a.querySelector('h3');
    if (!h3 || seen.has(h3)) continue;
    const href = a.href || '';
    if (!href || href.includes('google.com/search') || href.includes('googleadservices') || href.includes('google.com/aclk')) continue;
    const card = a.closest('div.MjjYud') || a.closest('div[data-hveid]');
    if (!card) continue;
    const cardText = card.innerText || '';
    if (/^\s*Sponsored\b/m.test(cardText)) continue;
    const title = (h3.innerText || '').trim();
    if (!title) continue;
    seen.add(h3);
    const sn = card.querySelector('.VwiC3b');
    let snippet = sn ? (sn.innerText || '').replace(/\s+/g, ' ').trim() : '';
    if (!snippet) snippet = cardText.split('\n').map((s) => s.trim()).filter(Boolean)
      .filter((s) => s !== title && s !== 'Web results' && !s.includes(' › ') && !s.startsWith('http') && !/^Sponsored\b/.test(s))
      .join(' ').replace(/\s+/g, ' ').slice(0, 400);
    items.push({ title, href, snippet });
  }
  return { blocked: false, noResults, items };
})())
```

Resolve redirect links (`href` contains `google.com/goto` or `google.com/url`):
`browser_tab_new {}` opens a resolver tab; for each redirect link call
`browser_navigate {url: "<href>", waitUntil: "domcontentloaded"}` — its reply starts
`Navigated to <final-url>` (or call `browser_evaluate {expression: "location.href"}`) —
then `browser_tab_close {}` returns to the results tab. Direct `http(s)` links need no
resolution.

## Bing

1. `browser_navigate {url: "https://www.bing.com/search?q=<encodeURIComponent(query)>&count=10"}`
2. `browser_wait_for_function {function: "<wait fn>", timeout: 20000, pollIntervalMs: 250}`:

```js
(() => {
  const t = document.body ? document.body.innerText : '';
  if (/unusual traffic|verify you are human/i.test(t.slice(0, 500))) return true;
  return document.querySelectorAll('li.b_algo').length > 0;
})()
```

3. `browser_evaluate {expression: "<extract fn>"}` — use `textContent` (in Obscura
   `innerText` on Bing returns only the header) and decode `bing.com/ck/a?u=a1...` links:

```js
JSON.stringify((() => {
  const bodyText = document.body ? document.body.innerText : '';
  const blocked = !!document.querySelector('form#b_captcha, iframe[src*="captcha"]')
    || /unusual traffic|verify you are human/i.test(bodyText.slice(0, 500));
  if (blocked) return { blocked: true, url: location.href };
  const decode = (href) => {
    try {
      const u = new URL(href, location.href);
      if (u.hostname.endsWith('bing.com') && u.pathname === '/ck/a') {
        const p = u.searchParams.get('u');
        if (p && p.startsWith('a1')) {
          let b = p.slice(2).replace(/-/g, '+').replace(/_/g, '/');
          while (b.length % 4) b += '=';
          const bytes = Uint8Array.from(atob(b), (c) => c.charCodeAt(0));
          const target = new TextDecoder().decode(bytes);
          if (/^https?:\/\//i.test(target)) return target;
        }
      }
      return href;
    } catch { return href; }
  };
  const items = [];
  for (const li of document.querySelectorAll('li.b_algo')) {
    const h2 = li.querySelector('h2');
    const a = li.querySelector('h2 a');
    if (!a || !h2) continue;
    const title = (h2.textContent || '').replace(/\s+/g, ' ').trim();
    const href = decode(a.href || '');
    const sn = li.querySelector('.b_caption p, p');
    const snippet = sn ? (sn.textContent || '').replace(/\s+/g, ' ').trim() : '';
    if (title && href) items.push({ title, href, snippet });
  }
  return { blocked: false, items };
})())
```

## DuckDuckGo HTML

Use `html.duckduckgo.com` — the normal `duckduckgo.com` page does not render results in
Obscura.

1. `browser_navigate {url: "https://html.duckduckgo.com/html/?q=<encodeURIComponent(query)>"}`
2. `browser_wait_for_function {function: "<wait fn>", timeout: 20000, pollIntervalMs: 250}`:

```js
(() => {
  const t = document.body ? document.body.innerText : '';
  if (/bots use DuckDuckGo|complete the following challenge|Select all squares/i.test(t.slice(0, 800))) return true;
  return document.querySelectorAll('.result').length > 0;
})()
```

3. `browser_evaluate {expression: "<extract fn>"}` — links are decoded from the `uddg` param:

```js
JSON.stringify((() => {
  const bodyText = document.body ? document.body.innerText : '';
  const blocked = document.querySelectorAll('.result').length === 0
    && /bots use DuckDuckGo|complete the following challenge|Select all squares|captcha/i.test(bodyText.slice(0, 800));
  if (blocked) return { blocked: true, url: location.href };
  const items = [];
  for (const r of document.querySelectorAll('.result')) {
    const a = r.querySelector('.result__a');
    if (!a) continue;
    let href = a.href || '';
    try {
      const u = new URL(href, location.href);
      const target = u.searchParams.get('uddg');
      if (target) href = target;
    } catch {}
    const title = (a.textContent || '').replace(/\s+/g, ' ').trim();
    const sn = r.querySelector('.result__snippet');
    const snippet = sn ? (sn.textContent || '').replace(/\s+/g, ' ').trim() : '';
    if (title && href) items.push({ title, href, snippet });
  }
  return { blocked: false, items };
})())
```

## Ask Google AI (AI Mode)

1. `browser_navigate {url: "https://www.google.com/search?q=<encodeURIComponent(question)>&udm=50&hl=en"}`
2. Wait until the answer is complete (Good response button present), or blocked:

```js
(() => {
  if (location.hostname === 'consent.google.com') return true;
  if (document.querySelector('form#captcha-form, form[action*="/sorry/"]')) return true;
  const h = [...document.querySelectorAll('h3')].find((e) => (e.textContent || '').includes('AI Mode reply'));
  if (!h) return false;
  const box = h.parentElement;
  const ans = box && box.querySelector('.pWvJNd');
  return !!ans && ans.getAttribute('data-complete') === 'true'
    && !!document.querySelector('button[aria-label="Good response"]');
})()
```

as `browser_wait_for_function {function: "<above>", timeout: 120000, pollIntervalMs: 250}`.
3. `browser_evaluate {expression: "<below>"}` — returns a JSON string `{answer, sources}`:

```js
JSON.stringify((() => {
  const blocked = location.hostname === 'consent.google.com'
    || !!document.querySelector('form#captcha-form, form[action*="/sorry/"]');
  if (blocked) return { error: 'Google blocked the request (CAPTCHA or consent page)' };
  const h = [...document.querySelectorAll('h3')].find((e) => (e.textContent || '').includes('AI Mode reply'));
  if (!h) return { error: 'AI Mode reply not found' };
  const box = h.parentElement;
  const ans = box.querySelector('.pWvJNd');
  if (!ans) return { error: 'AI Mode answer body not found' };
  const out = [];
  const walk = (el) => {
    for (const node of el.childNodes) {
      if (node.nodeType === 3) {
        const t = node.textContent.replace(/[\u2060\u200b]/g, '');
        if (t.trim()) out.push(t.replace(/\s+/g, ' '));
        continue;
      }
      if (node.nodeType !== 1) continue;
      if (node.matches('script,style,.Wg1cdb,.fMjZBb,.DBd2Wb')) continue;
      const tag = node.tagName;
      if (tag === 'LI') out.push('\n- ');
      else if (/^H[1-6]$/.test(tag) || node.matches('.ZLzG0d')) out.push('\n\n### ');
      else if (tag === 'UL' || tag === 'OL') out.push('\n');
      else if (node.matches('.n6owBd, .AHmQrc')) out.push('\n\n');
      walk(node);
      if (tag === 'UL' || tag === 'OL') out.push('\n');
    }
  };
  walk(ans);
  const answer = out.join('')
    .replace(/\[Highlight (?:start|end)\]/g, '')
    .replace(/[ \t]+/g, ' ')
    .split('\n').map((line) => line.replace(/\s+$/, '')).filter((line) => !/^-\s*$/.test(line)).join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/\n+AI responses may include mistakes\.[^\n]*$/i, '')
    .trim();
  if (!answer) return { error: 'AI Mode returned an empty answer' };
  const sources = [];
  const seen = new Set();
  const srcBox = box.querySelector('.vA2SF') || ans;
  const skip = (u) => u.includes('support.google.com') || u.includes('policies.google.com')
    || u.includes('google.com/legal') || u.includes('accounts.google.com') || u.includes('google.com/search');
  for (const a of srcBox.querySelectorAll('a[href]')) {
    const href = a.href || '';
    if (!href || skip(href) || seen.has(href)) continue;
    const title = ((a.getAttribute('aria-label') || a.innerText || '') + '').replace(/\s+/g, ' ').trim();
    if (!title) continue;
    seen.add(href);
    sources.push({ title, href });
  }
  return { answer, sources };
})())
```

If `error` is present, report it and stop.
4. Resolve source redirect links the same way as Google search.
5. `browser_close {}` when done. Report the answer and its sources.
