// The reply desk (desk.js + collect-browser.js runDesk), in a real headless browser: the search
// results and leads pages with checkboxes, the reply desk, the button that puts a reply into the
// platform's own reply box (never submitting it), the AI agent's drafts, and the local Llama
// (status, the one-time model download and drafting) against a stand-in Ollama server.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { ROOT, SCRIPTS, workspace } from './helpers.mjs';

const require = createRequire(path.join(ROOT, 'package.json'));
const exe = ['C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome', '/usr/bin/chromium'].find((p) => fs.existsSync(p));
const skipNoBrowser = { skip: !exe && 'no Chrome/Edge' };

const ws = workspace({ withRaw: false });
process.chdir(ws.dir);
process.on('exit', () => { process.chdir(ROOT); ws.cleanup(); });
const cb = await import(pathToFileURL(path.join(SCRIPTS, 'collect-browser.js')).href);
const desk = await import(pathToFileURL(path.join(SCRIPTS, 'desk.js')).href);
const draft = await import(pathToFileURL(path.join(SCRIPTS, 'draft.js')).href);

function serve(handler) {
  return new Promise((resolve) => {
    const server = http.createServer(handler);
    server.listen(0, '127.0.0.1', () => resolve({ port: server.address().port, close: () => new Promise((r) => { server.closeAllConnections?.(); server.close(() => r()); }) }));
  });
}

// a platform post page: the post's comment box, and a comment whose Reply button opens its own box
const POST_PAGE = `<!doctype html><html><body>
  <h1>Piano teacher recommendations in Leeds?</h1>
  <textarea aria-label="Add a comment" id="main"></textarea>
  <div class="c"><p>Can anyone recommend a piano teacher near Leeds? Ours moved away.</p>
    <button onclick="const t=document.createElement('textarea');t.id='under';t.setAttribute('aria-label','Write a reply');this.after(t);t.focus()">Reply</button></div>
  <button id="submit" onclick="document.body.dataset.sent='1'">Comment</button>
  </body></html>`;

function runOf(base) {
  return {
    at: '2026-11-20T10:00:00.000Z', lines: ['Reddit: 1 of 25 posts'], commentsRead: 1, dropped: { posts: [], leads: [] },
    posts: [{ id: 'p1', platform: 'reddit', url: `${base}/post`, text: 'Piano teacher recommendations in Leeds?', comments: 3, author: 'op', asks: true }],
    leads: [{ id: 'c1', postId: 'p1', platform: 'reddit', text: 'Can anyone recommend a piano teacher near Leeds? Ours moved away.', author: 'sam', score: 8, reasons: ['asks for a recommendation'] }],
  };
}

test('deskItems: posts and comment leads, with where each reply goes', () => {
  const items = desk.deskItems({ posts: [{ id: 'p1', platform: 'x', url: 'https://x.com/a/status/1', text: 'post' }],
    leads: [{ id: 'c1', postId: 'p1', platform: 'x', url: 'https://x.com/b/status/2', text: 'reply', author: 'b' }] });
  assert.equal(items.get('p1').replyUrl, 'https://x.com/a/status/1');
  assert.equal(items.get('c1').replyUrl, 'https://x.com/b/status/2', 'an X reply is answered on its own page');
  assert.equal(items.get('c1').parentText, 'post');
  assert.equal(desk.ACTION.quora.post, 'Answer on Quora');
});

test('mergeDrafts: the AI agent\'s drafts fill only selected items, first draft goes in the form', () => {
  const d = { selected: ['p1'], items: {} };
  const n = desk.mergeDrafts(d, [{ id: 'p1', drafts: ['First draft', 'Second'] }, { id: 'p9', drafts: ['not selected'] }]);
  assert.equal(n, 1);
  assert.equal(d.items.p1.text, 'First draft');
  assert.deepEqual(d.items.p1.drafts.map((x) => x.text), ['First draft', 'Second']);
  assert.throws(() => desk.mergeDrafts(d, { id: 'p1' }), /JSON array/);
});

test('reply desk: tick, write, the reply lands in the platform\'s own box (not sent), mark as posted, close', skipNoBrowser, async () => {
  const site = await serve((req, res) => { res.writeHead(200, { 'content-type': 'text/html' }); res.end(POST_PAGE); });
  const pp = require('puppeteer-core');
  const real = await pp.launch({ headless: true, executablePath: exe });
  // runDesk disconnects at the end; a launched browser is closed by the test instead
  const browser = new Proxy(real, { get: (t, k) => (k === 'disconnect' ? () => {} : typeof t[k] === 'function' ? t[k].bind(t) : t[k]) });
  const log = console.log; console.log = () => {};
  try {
    const form = await real.newPage();
    await form.setRequestInterception(true);
    form.on('request', (r) => r.respond({ status: 200, contentType: 'text/html', body: '<html><body>form</body></html>' }));
    await form.goto('http://127.0.0.1:9/?t=form');
    form.removeAllListeners('request'); await form.setRequestInterception(false); // its server has stopped, like after a search
    const work = await real.newPage();
    await work.setRequestInterception(true);
    work.on('request', (r) => r.respond({ status: 200, contentType: 'text/html', body: '<html><body>search</body></html>' }));
    await work.goto('https://www.reddit.com/search/?q=piano');

    const done = cb.runDesk({ browser, run: runOf(`http://127.0.0.1:${site.port}`), opts: {} });
    let tabs = [];
    for (let i = 0; i < 40 && tabs.length < 1; i++) { await new Promise((r) => setTimeout(r, 250)); tabs = (await real.pages()).filter((t) => desk.isDeskUrl(t.url())); }
    const urls = (await real.pages()).map((t) => t.url());
    assert.deepEqual(tabs.map((t) => desk.deskView(t.url())), ['results'], 'one desk tab (live 13: two showed the same page)');
    assert.ok(!urls.includes('http://127.0.0.1:9/?t=form'), 'the form tab (its page has stopped) becomes the Search results tab');
    assert.equal(urls.length, 1, 'one tab: Search results; the links at the top switch to Leads in comments');
    assert.ok(!urls.some((u) => u.includes('reddit.com')), 'the search tab closes');

    const results = tabs.find((t) => desk.deskView(t.url()) === 'results');
    await results.bringToFront();
    await results.waitForSelector('input[data-id="p1"]');
    assert.match(await results.$eval('.bar', (b) => b.innerText), /Llama 3\.1 8B[\s\S]*My own AI agent/);
    await results.click('input[data-all="p1"]'); // "Select all on Reddit"
    await new Promise((r) => setTimeout(r, 1200));
    const resultsUrl = results.url();
    await results.goto(resultsUrl.replace(/view=results/, 'view=leads').replace(/^([^?]*\?(?![^#]*view=).*)$/, '$1&view=leads'));
    await results.waitForSelector('details.post input[data-all="c1"]');
    await results.click('details.post input[data-all="c1"]'); // all leads under this post
    await new Promise((r) => setTimeout(r, 1200));
    await results.goto(resultsUrl);
    await results.waitForSelector('input[data-id="p1"]');
    await new Promise((r) => setTimeout(r, 800));
    assert.equal(await results.$eval('input[data-id="p1"]', (c) => c.checked), true);

    const base = new URL(results.url());
    const api = (body) => fetch(`${base.origin}/desk/action?t=${base.searchParams.get('t')}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }).then((r) => r.json());
    const state = () => fetch(`${base.origin}/desk/state?t=${base.searchParams.get('t')}`).then((r) => r.json());
    assert.deepEqual((await state()).desk.selected, ['p1', 'c1']);
    assert.equal((await api({ type: 'start', mode: 'manual' })).ok, true);
    await results.bringToFront();
    await results.goto(`${base.origin}/desk?t=${base.searchParams.get('t')}&view=reply`);
    await results.waitForSelector('#reply');
    assert.match(await results.$eval('#send', (b) => b.textContent), /Comment on Reddit/);

    let r = await api({ type: 'send', id: 'p1', text: 'Get three quotes.\nAsk to see past work.' });
    assert.match(r.html, /reply box in the next tab/, JSON.stringify(r));
    const post = (await real.pages()).find((t) => t.url().includes(`:${site.port}/post`));
    assert.equal(await post.$eval('#main', (t) => t.value), 'Get three quotes.\nAsk to see past work.');
    r = await api({ type: 'send', id: 'p1', text: 'Get three quotes.\nAsk to see past work.' });
    assert.equal(await post.$eval('#main', (t) => t.value), 'Get three quotes.\nAsk to see past work.', 'pressing twice does not add it twice');
    r = await api({ type: 'send', id: 'c1', text: 'Sorry to hear that. Check they are insured.' });
    assert.match(r.html, /reply box/);
    assert.equal(await post.$eval('#under', (t) => t.value), 'Sorry to hear that. Check they are insured.', 'goes under their comment');
    assert.equal(await post.evaluate(() => document.body.dataset.sent || null), null, 'never submitted');

    // the user posts c1 on the page (out of its box, onto the page): the desk sees it and marks it by itself (live test 18g)
    await post.evaluate(() => { const t = document.getElementById('under'); const p = document.createElement('p'); p.textContent = t.value; t.value = ''; document.body.appendChild(p); });
    let st = null;
    for (let i = 0; i < 30 && st !== 'posted'; i++) { await new Promise((res) => setTimeout(res, 300)); st = (await state()).desk.items.c1.status; }
    assert.equal(st, 'posted', 'seen on the page: marked posted without Mark as posted');
    await api({ type: 'mark', id: 'p1', status: 'posted' });
    await api({ type: 'finish' });
    assert.equal(await done, 'finished');
    const saved = JSON.parse(fs.readFileSync(desk.deskFile(), 'utf8'));
    assert.equal(saved.items.p1.status, 'posted');
    assert.equal(saved.items.c1.status, 'posted');
    assert.equal(saved.items.c1.seenPosted, true);
  } finally { console.log = log; await real.close(); await site.close(); }
});

test('reply desk, own AI agent: the desk stays open with a brief, and the drafts it saves fill the forms', skipNoBrowser, async () => {
  const site = await serve((req, res) => { res.writeHead(200, { 'content-type': 'text/html' }); res.end(POST_PAGE); });
  const pp = require('puppeteer-core');
  const real = await pp.launch({ headless: true, executablePath: exe });
  const browser = new Proxy(real, { get: (t, k) => (k === 'disconnect' ? () => {} : typeof t[k] === 'function' ? t[k].bind(t) : t[k]) });
  const log = console.log; const out = []; console.log = (...a) => out.push(a.join(' '));
  try {
    fs.rmSync(desk.deskFile(), { force: true }); fs.rmSync(desk.draftsFile(), { force: true });
    const run = runOf(`http://127.0.0.1:${site.port}`);
    const done = cb.runDesk({ browser, run, opts: {} });
    let tab;
    for (let i = 0; i < 40 && !tab; i++) { await new Promise((r) => setTimeout(r, 250)); tab = (await real.pages()).find((t) => desk.isDeskUrl(t.url())); }
    const base = new URL(tab.url()); const T = base.searchParams.get('t');
    const api = (body) => fetch(`${base.origin}/desk/action?t=${T}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }).then((r) => r.json());
    await api({ type: 'select', ids: ['p1', 'c1'], on: true });
    await api({ type: 'ai', ai: 'agent' });
    await api({ type: 'start', mode: 'agent' });
    assert.ok(out.some((l) => l.startsWith('\nDRAFTS NEEDED')), 'the agent is asked');
    const brief = JSON.parse(fs.readFileSync(desk.draftsNeededFile(), 'utf8'));
    assert.deepEqual(brief.items.map((i) => [i.id, i.kind]), [['p1', 'post'], ['c1', 'comment']]);
    assert.match(brief.guidelines, /Never invent/);
    assert.match(brief.instructions, /leadfinder\/drafts\.json/);
    assert.equal(JSON.parse(fs.readFileSync(path.join(ws.lf, 'config.json'), 'utf8')).replyAi, 'agent', 'the choice is remembered');
    // the pages keep working while the agent writes (they used to go dead)
    const st = await fetch(`${base.origin}/desk/state?t=${T}`).then((r) => r.json());
    assert.equal(st.desk.agentWaiting, true);
    const leads = await real.newPage(); await leads.goto(`${base.origin}/desk?t=${T}&view=leads`);
    await leads.waitForFunction(() => /Leads in comments/.test(document.body.innerText));
    const reply = await real.newPage(); await reply.goto(`${base.origin}/desk?t=${T}&view=reply`);
    await reply.waitForFunction(() => /writing the replies/.test(document.body.innerText));

    // an answer to another request is not taken; the right one fills the desk in by itself
    fs.writeFileSync(desk.draftsFile(), JSON.stringify({ requestId: 'nope', drafts: [{ id: 'p1', drafts: ['Wrong one.'] }] }));
    await new Promise((r) => setTimeout(r, 2600));
    fs.writeFileSync(desk.draftsFile(), JSON.stringify({ requestId: brief.requestId, drafts: [{ id: 'p1', drafts: ['Ask for three written quotes.', 'Check reviews first.'] }, { id: 'c1', drafts: ['Sorry to hear it; check they are insured.'] }] }));
    await reply.bringToFront();
    await reply.waitForFunction(() => document.querySelector('#reply')?.value === 'Ask for three written quotes.', { timeout: 15000 });
    assert.equal(await reply.$$eval('#drafts button', (b) => b.length), 2, 'both drafts can be picked');
    assert.ok(out.some((l) => /Drafts from your AI agent: 2 of 2 replies filled in/.test(l)), 'counts every reply that has drafts');
    assert.match(await reply.evaluate(() => document.body.innerText), /Answer, don.t advertise/);
    await api({ type: 'finish' });
    assert.equal(await done, 'finished');
    await leads.close(); await reply.close(); // the first desk's tabs (its server is gone)

    // with the desk closed, report --drafts still opens it on the drafts
    const file = path.join(ws.lf, 'agent-drafts.json');
    fs.writeFileSync(file, JSON.stringify([{ id: 'p1', drafts: ['Ask for three written quotes.'] }]));
    const again = cb.runDesk({ browser, run, opts: {}, draftsFile: file });
    let r2;
    for (let i = 0; i < 40 && !r2; i++) { await new Promise((r) => setTimeout(r, 250)); r2 = (await real.pages()).find((t) => desk.isDeskUrl(t.url()) && desk.deskView(t.url()) === 'reply' && new URL(t.url()).searchParams.get('t') !== T); }
    assert.ok(r2, 'the reply desk opens on the drafts');
    const b2 = new URL(r2.url());
    await fetch(`${b2.origin}/desk/action?t=${b2.searchParams.get('t')}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ type: 'finish' }) });
    assert.equal(await again, 'finished');
  } finally { console.log = log; await real.close(); await site.close(); }
});

test('local Llama: says what is missing, downloads the model only through Ollama, drafts replies', async () => {
  let pulled = null; let models = [];
  const ollama = await serve((req, res) => {
    let body = '';
    req.on('data', (d) => { body += d; });
    req.on('end', () => {
      if (req.url === '/v1/models') { res.writeHead(200, { 'content-type': 'application/json' }); return res.end(JSON.stringify({ data: models.map((id) => ({ id })) })); }
      if (req.url === '/api/pull') {
        pulled = JSON.parse(body).model; models = [pulled];
        res.writeHead(200, { 'content-type': 'application/x-ndjson' });
        res.write(JSON.stringify({ status: 'pulling manifest' }) + '\n');
        res.write(JSON.stringify({ status: 'downloading', total: 200, completed: 100 }) + '\n');
        return res.end(JSON.stringify({ status: 'success' }) + '\n');
      }
      if (req.url === '/v1/chat/completions') { res.writeHead(200, { 'content-type': 'application/json' }); return res.end(JSON.stringify({ choices: [{ message: { content: 'Here is a reply:\nGet three written quotes first.' } }] })); }
      res.writeHead(404); res.end();
    });
  });
  try {
    const s = draft.loadSettings({ 'base-url': `http://127.0.0.1:${ollama.port}/v1`, model: 'llama3.1:8b' });
    models = ['qwen2:7b'];
    assert.equal(models.length && (await draft.llamaStatus(s)).status, 'no-model');
    const seen = [];
    await draft.pullModel(s, (p) => seen.push(p));
    assert.equal(pulled, 'llama3.1:8b');
    assert.ok(seen.some((p) => p.pct === 50));
    assert.equal((await draft.llamaStatus(s)).status, 'ready');
    const drafts = await draft.draftWithLlama(s, { platform: 'reddit', kind: 'post', text: 'Piano teacher recommendations?' }, 2);
    assert.deepEqual(drafts.map((d) => d.text), ['Get three written quotes first.', 'Get three written quotes first.']);
    const off = draft.loadSettings({ 'base-url': 'http://127.0.0.1:9/v1' });
    assert.equal((await draft.llamaStatus(off)).status, 'not-running');
    assert.throws(() => draft.localOnly('https://api.example.com/v1'), /this computer or your local network/);
  } finally { await ollama.close(); }
});
