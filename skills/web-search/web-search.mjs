#!/usr/bin/env node
// Web search (Google, Bing, DuckDuckGo) and Google AI Mode through headless Chrome over CDP; no external packages.

import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Safari/537.36';

const USAGE = `Usage:
  node web-search.mjs search "<query>" [--engine auto|google|bing|ddg] [--limit 10] [--lang en] [--timeout 30]
  node web-search.mjs ai "<question>" [--lang en] [--timeout 120]`;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function fail(message) {
  throw new Error(message);
}

function parseArgs(argv) {
  if (argv.length === 0) fail(USAGE);
  const command = argv[0];
  if (command !== 'search' && command !== 'ai') fail(`unknown command "${command}"\n${USAGE}`);
  const opts = { engine: 'auto', limit: 10, lang: 'en', timeout: command === 'search' ? 30 : 120 };
  const words = [];
  for (let i = 1; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--engine' || arg === '--limit' || arg === '--lang' || arg === '--timeout') {
      const value = argv[++i];
      if (value === undefined) fail(`missing value for ${arg}`);
      if (arg === '--engine') {
        if (command !== 'search') fail('--engine is only supported for search');
        if (!['auto', 'google', 'bing', 'ddg'].includes(value)) fail('--engine must be auto, google, bing, or ddg');
        opts.engine = value;
      } else if (arg === '--limit') {
        const n = Number(value);
        if (!Number.isInteger(n) || n < 1 || n > 20) fail('--limit must be an integer from 1 to 20');
        opts.limit = n;
      } else if (arg === '--lang') {
        if (!/^[a-z]{2}(-[A-Za-z]{2})?$/.test(value)) fail('--lang must be a language code like en or ru');
        opts.lang = value;
      } else {
        const n = Number(value);
        if (!Number.isFinite(n) || n < 5 || n > 600) fail('--timeout must be 5..600 seconds');
        opts.timeout = n;
      }
    } else if (arg.startsWith('--')) {
      fail(`unknown option ${arg}\n${USAGE}`);
    } else {
      words.push(arg);
    }
  }
  const query = words.join(' ').trim();
  if (!query) fail(`missing ${command === 'search' ? 'query' : 'question'}\n${USAGE}`);
  return { command, query, opts };
}

function findChrome() {
  const candidates = [];
  if (process.env.CHROME_PATH) candidates.push(process.env.CHROME_PATH);
  if (process.platform === 'win32') {
    const pf = process.env.ProgramFiles || 'C:\\Program Files';
    const pf86 = process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)';
    const local = process.env.LOCALAPPDATA || '';
    candidates.push(
      path.join(pf, 'Google', 'Chrome', 'Application', 'chrome.exe'),
      path.join(pf86, 'Google', 'Chrome', 'Application', 'chrome.exe'),
      local && path.join(local, 'Google', 'Chrome', 'Application', 'chrome.exe'),
      path.join(pf, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
      path.join(pf86, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
    );
  } else if (process.platform === 'darwin') {
    candidates.push(
      '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
      '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
      '/Applications/Chromium.app/Contents/MacOS/Chromium',
    );
  } else {
    candidates.push('/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser', '/snap/bin/chromium');
  }
  const found = candidates.filter(Boolean).find((candidate) => fs.existsSync(candidate));
  if (!found) fail('Chrome or Edge not found; set CHROME_PATH to the browser executable');
  return found;
}

class Cdp {
  constructor(ws) {
    this.ws = ws;
    this.nextId = 1;
    this.pending = new Map();
    this.listeners = new Map();
    ws.addEventListener('message', (event) => {
      const msg = JSON.parse(event.data);
      if (msg.id !== undefined) {
        const entry = this.pending.get(msg.id);
        if (!entry) return;
        this.pending.delete(msg.id);
        if (msg.error) entry.reject(new Error(`${entry.method}: ${msg.error.message}`));
        else entry.resolve(msg.result);
        return;
      }
      const handlers = this.listeners.get(msg.method);
      if (handlers) for (const handler of [...handlers]) handler(msg.params, msg.sessionId);
    });
    ws.addEventListener('close', () => {
      for (const entry of this.pending.values()) entry.reject(new Error('browser connection closed'));
      this.pending.clear();
    });
  }

  send(method, params = {}, sessionId) {
    const id = this.nextId++;
    const msg = { id, method, params };
    if (sessionId) msg.sessionId = sessionId;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject, method });
      this.ws.send(JSON.stringify(msg));
    });
  }

  on(method, handler) {
    if (!this.listeners.has(method)) this.listeners.set(method, new Set());
    this.listeners.get(method).add(handler);
    return () => this.listeners.get(method)?.delete(handler);
  }

  close() {
    try {
      this.ws.close();
    } catch {}
  }
}

async function openBrowser() {
  const profileDir = fs.mkdtempSync(path.join(os.tmpdir(), 'google-skill-'));
  const proc = spawn(
    findChrome(),
    [
      '--headless=new',
      '--disable-gpu',
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-blink-features=AutomationControlled',
      `--user-agent=${USER_AGENT}`,
      '--window-size=1280,900',
      '--lang=en-US',
      `--user-data-dir=${profileDir}`,
      '--remote-debugging-port=0',
      'about:blank',
    ],
    { stdio: 'ignore', windowsHide: true },
  );
  try {
    const portFile = path.join(profileDir, 'DevToolsActivePort');
    const start = Date.now();
    let portInfo = null;
    while (Date.now() - start < 15000) {
      if (proc.exitCode !== null) fail(`browser exited with code ${proc.exitCode}`);
      if (fs.existsSync(portFile)) {
        const lines = fs.readFileSync(portFile, 'utf8').split(/\r?\n/);
        if (lines.length >= 2 && lines[0] && lines[1]) {
          portInfo = { port: lines[0], wsPath: lines[1] };
          break;
        }
      }
      await sleep(50);
    }
    if (!portInfo) fail('browser did not expose its DevTools port');
    const ws = new WebSocket(`ws://127.0.0.1:${portInfo.port}${portInfo.wsPath}`);
    await new Promise((resolve, reject) => {
      ws.addEventListener('open', resolve, { once: true });
      ws.addEventListener('error', () => reject(new Error('DevTools connection failed')), { once: true });
    });
    return { cdp: new Cdp(ws), proc, profileDir };
  } catch (err) {
    try {
      proc.kill();
    } catch {}
    await sleep(300);
    try {
      fs.rmSync(profileDir, { recursive: true, force: true });
    } catch {}
    throw err;
  }
}

async function closeBrowser({ cdp, proc, profileDir }) {
  try {
    await Promise.race([cdp.send('Browser.close'), sleep(1000)]);
  } catch {}
  cdp.close();
  try {
    if (proc.exitCode === null) proc.kill();
  } catch {}
  await Promise.race([new Promise((resolve) => proc.once('exit', resolve)), sleep(1500)]);
  for (let i = 0; i < 5; i++) {
    try {
      fs.rmSync(profileDir, { recursive: true, force: true });
      return;
    } catch {
      await sleep(200);
    }
  }
}

async function newTab(cdp) {
  const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
  await cdp.send('Page.enable', {}, sessionId);
  await cdp.send('Network.enable', {}, sessionId);
  return { targetId, sessionId };
}

async function setConsentCookies(cdp, sessionId) {
  await cdp.send('Network.setCookie', { name: 'CONSENT', value: 'YES+cb', domain: '.google.com', path: '/', secure: true }, sessionId);
  await cdp.send(
    'Network.setCookie',
    { name: 'SOCS', value: 'CAESEwgDEgk0ODE3Nzk3MjQaAmVuIAEaBgiA_LyaBg', domain: '.google.com', path: '/', secure: true },
    sessionId,
  );
}

async function evaluate(cdp, sessionId, expression) {
  const res = await cdp.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }, sessionId);
  if (res.exceptionDetails) {
    const detail = res.exceptionDetails.exception?.description || res.exceptionDetails.text || 'unknown error';
    fail(`page script failed: ${detail}`);
  }
  return res.result?.value;
}

function isGoogleRedirector(raw) {
  try {
    const u = new URL(raw);
    if (!/(^|\.)google\.[a-z.]+$/i.test(u.hostname)) return false;
    return u.pathname === '/goto' || u.pathname === '/url';
  } catch {
    return false;
  }
}

async function resolveOne(cdp, href, timeoutMs) {
  try {
    const u = new URL(href);
    if (u.pathname === '/url' && u.searchParams.get('q') && /^https?:\/\//i.test(u.searchParams.get('q'))) {
      return u.searchParams.get('q');
    }
  } catch {
    return href;
  }
  if (!isGoogleRedirector(href)) return href;
  const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
  let sessionId = null;
  try {
    ({ sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true }));
    await cdp.send('Network.enable', {}, sessionId);
    return await new Promise((resolve) => {
      let done = false;
      let timer = null;
      const finish = (value) => {
        if (done) return;
        done = true;
        off();
        clearTimeout(timer);
        resolve(value);
      };
      const off = cdp.on('Network.requestWillBeSent', (params, eventSessionId) => {
        if (eventSessionId !== sessionId || params.type !== 'Document') return;
        const url = params.request.url;
        if (url.startsWith('about:') || isGoogleRedirector(url) || url.startsWith('https://consent.google.com/')) return;
        if (url.startsWith('https://www.google.com/search')) return;
        finish(url);
      });
      timer = setTimeout(() => finish(null), timeoutMs);
      cdp.send('Page.navigate', { url: href }, sessionId).catch(() => finish(null));
    });
  } finally {
    try {
      await cdp.send('Target.closeTarget', { targetId });
    } catch {}
  }
}

async function resolveLinks(cdp, hrefs, timeoutMs = 6000) {
  const resolved = new Array(hrefs.length).fill(null);
  let consecutiveFailures = 0;
  for (let i = 0; i < hrefs.length; i++) {
    if (consecutiveFailures >= 3) {
      console.error('warning: stopping URL resolution after 3 consecutive failures');
      break;
    }
    let value = await resolveOne(cdp, hrefs[i], timeoutMs);
    if (!value) {
      await sleep(800);
      value = await resolveOne(cdp, hrefs[i], timeoutMs);
    }
    if (!value) {
      consecutiveFailures++;
      console.error(`warning: could not resolve result URL: ${hrefs[i]}`);
    } else {
      consecutiveFailures = 0;
      resolved[i] = value;
    }
    if (i < hrefs.length - 1) await sleep(150);
  }
  return resolved;
}

const SEARCH_PROBE = String.raw`(() => {
  const bodyText = document.body ? document.body.innerText : '';
  const url = location.href;
  const blocked = location.hostname === 'consent.google.com'
    || !!document.querySelector('form#captcha-form, form[action*="/sorry/"]');
  if (blocked) return { blocked: true, url };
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
    let snippet = '';
    const snippetEl = card.querySelector('.VwiC3b');
    if (snippetEl) snippet = (snippetEl.innerText || '').replace(/\s+/g, ' ').trim();
    if (!snippet) {
      snippet = cardText.split('\n').map((s) => s.trim()).filter(Boolean)
        .filter((s) => s !== title && s !== 'Web results' && !s.includes(' › ') && !s.startsWith('http') && !/^Sponsored\b/.test(s))
        .join(' ').replace(/\s+/g, ' ').slice(0, 400);
    }
    items.push({ title, href, snippet });
  }
  return { blocked: false, noResults, items, url };
})()`;

const BING_PROBE = String.raw`(() => {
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
          return new TextDecoder().decode(bytes);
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
  const noResults = items.length === 0 && /There are no results|no results/i.test(bodyText);
  return { blocked: false, noResults, items, url: location.href };
})()`;

const DDG_PROBE = String.raw`(() => {
  const bodyText = document.body ? document.body.innerText : '';
  const blocked = document.querySelectorAll('.result').length === 0
    && /bots use DuckDuckGo|complete the following challenge|Select all squares|captcha|unusual traffic/i.test(bodyText.slice(0, 800));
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
  const noResults = items.length === 0 && /No results found/i.test(bodyText);
  return { blocked: false, noResults, items, url: location.href };
})()`;

async function collectSearch(cdp, url, probe, opts, name, cookies) {
  const tab = await newTab(cdp);
  try {
    if (cookies) await setConsentCookies(cdp, tab.sessionId);
    await cdp.send('Page.navigate', { url }, tab.sessionId);
    const deadline = Date.now() + opts.timeout * 1000;
    let state = null;
    while (Date.now() < deadline) {
      await sleep(300);
      state = await evaluate(cdp, tab.sessionId, probe);
      if (state.blocked) fail(`${name} blocked the request (CAPTCHA/verification page)`);
      if (state.items.length > 0) {
        await sleep(500);
        state = await evaluate(cdp, tab.sessionId, probe);
        if (state.blocked) fail(`${name} blocked the request (CAPTCHA/verification page)`);
        if (state.items.length > 0) break;
      }
      if (state.noResults) break;
    }
    if (!state || state.blocked) fail(`${name} search failed`);
    if (state.items.length === 0 && !state.noResults) fail(`${name} search timed out after ${opts.timeout}s (${state.url})`);
    return state.items.slice(0, opts.limit);
  } finally {
    try {
      await cdp.send('Target.closeTarget', { targetId: tab.targetId });
    } catch {}
  }
}

async function googleSearch(cdp, query, opts) {
  const url = `https://www.google.com/search?q=${encodeURIComponent(query)}&hl=${encodeURIComponent(opts.lang)}&num=${opts.limit}`;
  const items = await collectSearch(cdp, url, SEARCH_PROBE, opts, 'Google', true);
  const resolved = await resolveLinks(cdp, items.map((item) => item.href));
  return {
    engine: 'google',
    query,
    results: items.map((item, i) => ({ title: item.title, url: resolved[i], snippet: item.snippet })),
  };
}

async function bingSearch(cdp, query, opts) {
  const url = `https://www.bing.com/search?q=${encodeURIComponent(query)}&count=${opts.limit}&setlang=${encodeURIComponent(opts.lang)}`;
  const items = await collectSearch(cdp, url, BING_PROBE, opts, 'Bing', false);
  return {
    engine: 'bing',
    query,
    results: items.map((item) => ({ title: item.title, url: item.href, snippet: item.snippet })),
  };
}

async function ddgSearch(cdp, query, opts) {
  const url = `https://html.duckduckgo.com/html/?q=${encodeURIComponent(query)}`;
  const items = await collectSearch(cdp, url, DDG_PROBE, opts, 'DuckDuckGo', false);
  return {
    engine: 'ddg',
    query,
    results: items.map((item) => ({ title: item.title, url: item.href, snippet: item.snippet })),
  };
}

const SEARCH_FUNCTIONS = { google: googleSearch, bing: bingSearch, ddg: ddgSearch };

async function runSearch(cdp, query, opts) {
  const engines = opts.engine === 'auto' ? ['google', 'bing', 'ddg'] : [opts.engine];
  const errors = [];
  for (const engine of engines) {
    try {
      const out = await SEARCH_FUNCTIONS[engine](cdp, query, opts);
      if (out.results.length > 0 || engines.length === 1) return out;
      errors.push(`${engine}: no results`);
    } catch (err) {
      if (engines.length === 1) throw err;
      errors.push(`${engine}: ${err.message}`);
    }
  }
  fail(`all search engines failed:\n${errors.join('\n')}`);
}

const AI_PROBE = String.raw`(() => {
  const bodyText = document.body ? document.body.innerText : '';
  const blocked = location.hostname === 'consent.google.com'
    || !!document.querySelector('form#captcha-form, form[action*="/sorry/"]');
  if (blocked) return { blocked: true };
  const h = [...document.querySelectorAll('h3')].find((e) => (e.textContent || '').includes('AI Mode reply'));
  if (!h) return { blocked: false, stage: 'no-reply', hint: bodyText.slice(-200) };
  const box = h.parentElement;
  const ans = box ? box.querySelector('.pWvJNd') : null;
  if (!ans) return { blocked: false, stage: 'no-answer' };
  const complete = ans.getAttribute('data-complete') === 'true'
    && !!document.querySelector('button[aria-label="Good response"]');
  return { blocked: false, stage: complete ? 'complete' : 'streaming', len: (ans.innerText || '').length };
})()`;

const AI_EXTRACT = String.raw`(() => {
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
})()`;

async function googleAi(cdp, question, opts) {
  const tab = await newTab(cdp);
  await setConsentCookies(cdp, tab.sessionId);
  const url = `https://www.google.com/search?q=${encodeURIComponent(question)}&udm=50&hl=${encodeURIComponent(opts.lang)}`;
  await cdp.send('Page.navigate', { url }, tab.sessionId);
  const deadline = Date.now() + opts.timeout * 1000;
  let stage = null;
  let hint = '';
  while (Date.now() < deadline) {
    await sleep(400);
    const state = await evaluate(cdp, tab.sessionId, AI_PROBE);
    if (state.blocked) fail('Google blocked the request (CAPTCHA or consent page)');
    stage = state.stage;
    if (state.hint) hint = state.hint;
    if (state.stage === 'complete') {
      await sleep(400);
      const check = await evaluate(cdp, tab.sessionId, AI_PROBE);
      if (check.blocked) fail('Google blocked the request (CAPTCHA or consent page)');
      if (check.stage === 'complete' && check.len === state.len) {
        const extracted = await evaluate(cdp, tab.sessionId, AI_EXTRACT);
        if (extracted.error) fail(extracted.error);
        if (!extracted.answer || !extracted.answer.trim()) fail('AI Mode returned an empty answer');
        const urls = await resolveLinks(cdp, extracted.sources.map((source) => source.href));
        return {
          question,
          answer: extracted.answer,
          sources: extracted.sources.map((source, i) => ({ title: source.title, url: urls[i] })),
        };
      }
    }
  }
  const tail = hint ? `; page text: ${hint.replace(/\s+/g, ' ').trim()}` : '';
  fail(`timed out waiting for AI Mode answer after ${opts.timeout}s (stage: ${stage})${tail}`);
}

async function main() {
  const argv = process.argv.slice(2);
  if (argv[0] === '--help' || argv[0] === '-h') {
    process.stdout.write(`${USAGE}\n`);
    return;
  }
  const { command, query, opts } = parseArgs(argv);
  if (typeof WebSocket !== 'function') fail('Node 22+ is required (built-in WebSocket is missing)');
  const browser = await openBrowser();
  try {
    const data = command === 'search' ? await runSearch(browser.cdp, query, opts) : await googleAi(browser.cdp, query, opts);
    process.stdout.write(`${JSON.stringify(data, null, 2)}\n`);
  } finally {
    await closeBrowser(browser);
  }
}

main().catch((err) => {
  console.error(`error: ${err.message}`);
  process.exitCode = 1;
});
