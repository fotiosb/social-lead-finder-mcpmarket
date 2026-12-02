// The browser search loop (collect-browser.js runJobs) in a real headless browser, against
// sample Quora search pages served at the real address: it keeps scrolling until each platform
// has the posts wanted, stops when the results run out or nothing new turns up for the chosen
// minutes, drops off-topic posts, and saves counts as numbers.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { ROOT, SCRIPTS, workspace } from './helpers.mjs';

const require = createRequire(path.join(ROOT, 'package.json'));
const exe = ['C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome', '/usr/bin/chromium'].find((p) => fs.existsSync(p));
const skipNoBrowser = { skip: !exe && 'no Chrome/Edge' };

// the loop saves into ./leadfinder, so it runs inside a scratch workspace
const ws = workspace({ withRaw: false });
process.chdir(ws.dir);
process.on('exit', () => { process.chdir(ROOT); ws.cleanup(); });
const cb = await import(pathToFileURL(path.join(SCRIPTS, 'collect-browser.js')).href);
const FAST = { load: [0, 0], scroll: [0, 0], read: [0, 0], readChance: 0, between: [0, 0], platform: [0, 0] };

/** A Quora search page: `first` questions, `more` added on each scroll up to `max`, plus `off` off-topic ones. */
function searchPage({ first = 5, more = 0, max = first, off = 0, onTopic = true }) {
  return `<!doctype html><html><body style="margin:0"><div id="list"></div><script>
  const q = new URLSearchParams(location.search).get('q').replace(/\\W+/g, '-');
  const h = Math.abs([...q].reduce((a, c) => (a * 31 + c.charCodeAt(0)) | 0, 7)) % 997; // short: a long number reads as a phone number (an advert) // each search its own posts (the same text twice is one post)
  const list = document.getElementById('list'); let n = 0;
  function add(k) { for (let i = 0; i < k && n < ${max}; i++, n++) {
    const d = document.createElement('div'); d.style.height = '220px';
    d.innerHTML = '<a href="/' + (${onTopic} ? 'What-is-the-price-of-a-good-wifi-adapter-' : 'Is-the-wifi-on-trains-good-enough-') + q + '-' + n + '">'
      + (${onTopic} ? 'What is the price of a good wifi adapter in Leeds, case ' + h + '-' + n + '?' : 'Is the wifi on trains good enough for remote work, or do I need a phone adapter at any price, case ' + h + '-' + n + '?')
      + '</a><div>' + (n % 2 ? 'No answer yet' : '2 answers') + '</div>';
    list.append(d); } }
  for (let i = 0; i < ${off}; i++) { const d = document.createElement('div'); d.innerHTML = '<a href="/Will-cafes-pay-a-higher-price-for-the-wifi-' + q + i + '">Will cafes pay a higher price for the wifi now that every phone needs a travel adapter?</a><div>1 answer</div>'; list.append(d); }
  add(${first});
  addEventListener('scroll', () => { if (innerHeight + scrollY >= document.body.scrollHeight - 50) add(${more}); });
  </script></body></html>`;
}

/** A Quora question page with its answers: one asks for a recommendation, one is plain chatter. */
const QUESTION = `<!doctype html><html><body>
  <div class="q-box dom_annotate_question_answer_item_0"><a href="/profile/Sam-Lee">Sam Lee</a>
    <div class="spacing_log_answer_content">Can anyone recommend a wifi adapter for a desktop near Leeds? What price did you pay for yours?</div></div>
  <div class="q-box dom_annotate_question_answer_item_1"><a href="/profile/Jo-Park">Jo Park</a>
    <div class="spacing_log_answer_content">We painted our living room last spring and it looked lovely.</div></div>
  </body></html>`;

async function runWith(html, { target, idleMin = 10, keywords = ['wifi adapter price', 'usb wifi dongle'], withComments = false, known = null, pageFor = null, ui = null, deadline = 0 }) {
  const pp = require('puppeteer-core');
  const browser = await pp.launch({ headless: true, executablePath: exe, defaultViewport: { width: 1000, height: 700 } });
  try {
    const page = await browser.newPage();
    await page.setRequestInterception(true);
    const body = (u) => (/\/search\?/.test(u) ? (pageFor ? pageFor(u) : html) : new URL(u).pathname.length > 1 ? QUESTION : '<html><body>home</body></html>');
    page.on('request', (r) => (r.isNavigationRequest() ? r.respond({ status: 200, contentType: 'text/html', body: body(r.url()) }) : r.abort()));
    const jobs = keywords.map((kw) => ({ p: 'quora', kw, group: null }));
    const log = console.log; console.log = () => {};
    try {
      // headless: no window to minimize (a minimized headless page stops loading on scroll)
      return await cb.runJobs({ browser, page, jobs, days: 30, scrolls: 1, pace: FAST, opts: { 'no-minimize': true }, done: new Set(), sweepId: 'test', skipped: [], target, idleMin, terms: keywords,
        withComments, cfg: { keywords, offerings: ['usb wifi adapters'], minScore: 4 }, known, ui, deadline });
    } finally { console.log = log; }
  } finally { await browser.close(); }
}
const saved = (r) => JSON.parse(fs.readFileSync(r.saved[0], 'utf8')).items;

test('search loop: keeps scrolling until the platform has the posts wanted, then stops', skipNoBrowser, async () => {
  const r = await runWith(searchPage({ first: 4, more: 4, max: 60, off: 3 }), { target: 12 });
  const items = saved(r);
  assert.equal(items.length, 12, "exactly the number wanted, never more");
  assert.match(r.lines[0], /Quora: 12 of 12 posts from 2 of 2 searches; reached 12; 6 off-topic left out/);
  assert.ok(items.every((i) => /price of a good wifi adapter/i.test(i.text)), 'off-topic questions are not saved');
  assert.ok(items.some((i) => i.foundVia === 'usb wifi dongle') && items.some((i) => i.foundVia === 'wifi adapter price'), 'the keywords share the target');
  assert.ok(items.every((i) => typeof i.comments === 'number'), 'answer counts are numbers');
  assert.equal(r.found.quora.length, items.length, 'the posts are handed back for the results page');
  assert.deepEqual([...new Set(items.map((i) => i.comments))].sort(), [0, 2]);
});

test('search loop: stops a platform when its results run out', skipNoBrowser, async () => {
  const r = await runWith(searchPage({ first: 5 }), { target: 100 });
  assert.equal(saved(r).length, 10);
  assert.match(r.lines[0], /10 of 100 posts from 2 of 2 searches; all its searches done/);
});

test('search loop: stops a platform after the minutes without a new result, and MIN_DRY_SEARCHES searches without one', skipNoBrowser, async () => {
  const keywords = ['wifi adapter price', 'usb wifi dongle', 'wifi adapter for pc', 'usb wifi adapter', 'wifi dongle', 'long range wifi adapter', 'wifi 6 adapter', 'dual band wifi adapter', 'wifi adapter antenna'];
  const r = await runWith(searchPage({ first: 3, more: 3, max: 400, onTopic: false }), { target: 5, idleMin: 0.002, keywords });
  assert.equal(r.saved.length, 0, 'nothing on-topic, nothing saved');
  const m = r.lines[0].match(/0 of 5 posts from (\d+) of 9 searches; stopped: no new post for/);
  assert.ok(m, r.lines[0]);
  // live test 14: Reddit moved on after about 4 empty searches; now 6 at least
  assert.ok(Number(m[1]) >= cb.MIN_DRY_SEARCHES && Number(m[1]) < 9, r.lines[0]);
});

test('targetOf and idleOf keep the form numbers in range (idle at most 60 minutes)', () => {
  assert.equal(cb.targetOf('40'), 40);
  assert.equal(cb.targetOf(9999), cb.TARGET_MAX);
  assert.equal(cb.targetOf('x'), cb.TARGET_DEFAULT);
  assert.equal(cb.idleOf(90), 60);
  assert.equal(cb.idleOf(0), cb.IDLE_DEFAULT);
  assert.equal(cb.idleOf(5), 5);
  assert.ok(cb.estimateMinutes(2, 1, 4, cb.PACES.normal, 100) > cb.estimateMinutes(2, 1, 4, cb.PACES.normal, 10), 'more posts wanted, longer estimate');
});

test('comments: each post with answers is opened and the answers asking for the business are kept as leads', skipNoBrowser, async () => {
  const r = await runWith(searchPage({ first: 4 }), { target: 4, keywords: ['wifi adapter price'], withComments: true });
  assert.equal(r.found.quora.length, 4);
  assert.equal(r.commentsRead, 2, 'only the 2 posts with answers are opened');
  // the same answer text under both questions (as a copy-pasted Quora answer) is one lead, not two
  assert.equal(r.leads.length, 1, JSON.stringify(r.leads.map((l) => l.comment.text)));
  assert.ok(r.leads.every((l) => /recommend a wifi adapter/.test(l.comment.text) && l.comment.author === 'Sam Lee' && l.comment.score >= 4));
  const raw = JSON.parse(fs.readFileSync(r.saved.find((f) => /quora-comments-browser/.test(f)), 'utf8'));
  assert.equal(raw.posts.length, 2);
  assert.equal(raw.posts[0].response.comments.length, 2, 'all answers are saved; ranking scores them again');
  assert.ok(r.lines.some((l) => /comments read on 2 of 2 posts with replies: 4 comments, 1 potential lead\b/.test(l)), r.lines.join(' | '));
});


test('lead goal: the next round searches deeper, skipping every post already found, and its posts get the next ids', skipNoBrowser, async () => {
  const review = await import(pathToFileURL(path.join(SCRIPTS, 'review.js')).href);
  const html = searchPage({ first: 4, more: 4, max: 60 });
  const r1 = await runWith(html, { target: 6 });
  const run1 = review.dropFromRun(review.makeRun(r1, { review: 'agent', goal: { target: 3, maxHours: 2, search: {} } }), ['p6']);
  const known = new Set([...run1.posts, ...run1.droppedItems.posts].map((p) => p.url));
  assert.equal(known.size, 6);
  const r2 = await runWith(html, { target: 6, known });
  const urls2 = r2.found.quora.map((p) => p.url);
  assert.equal(urls2.length, 6);
  assert.ok(urls2.every((u) => !known.has(u)), 'nothing from round 1 comes back, kept or dropped');
  const { run, posts } = review.mergeRound(run1, r2, 2);
  assert.deepEqual(posts.map((p) => p.id), ['p7', 'p8', 'p9', 'p10', 'p11', 'p12'], 'ids continue after the dropped p6');
  assert.equal(run.goal.rounds, 2);
  assert.ok(run.lines.some((l) => /^Round 2: Quora: 6 of 6 posts/.test(l)));
});

test('lead goal: a round shows its progress on the form tab, searches in a new tab, adds what it finds to the run, and leaves only the form tab', skipNoBrowser, async () => {
  const review = await import(pathToFileURL(path.join(SCRIPTS, 'review.js')).href);
  const pp = require('puppeteer-core');
  const html = searchPage({ first: 4, more: 4, max: 12 });
  const r1 = await runWith(html, { target: 4, keywords: ['wifi adapter price'] });
  const run1 = review.makeRun(r1, { review: 'agent', goal: { target: 5, maxHours: 2,
    search: { platforms: ['quora'], keywords: ['wifi adapter price'], groups: [], days: 30, pace: 'normal', perPlatform: 3, idleMinutes: 5, scrolls: 1 } } });
  fs.writeFileSync(path.join(ws.lf, 'config.json'), JSON.stringify({ business: { name: 'Farsignal', location: 'Leeds' }, keywords: ['wifi adapter price', 'usb wifi dongle'], offerings: ['usb wifi adapters'], minScore: 4 }));
  const browser = await pp.launch({ headless: true, executablePath: exe, defaultViewport: { width: 1000, height: 700 } });
  const body = (u) => (/\/search\?/.test(u) ? html : new URL(u).pathname.length > 1 ? QUESTION : '<html><body>home</body></html>');
  // every tab the round opens gets the sample pages; the round's own form page is let through
  browser.on('targetcreated', async (t) => {
    const p = await t.page().catch(() => null);
    if (!p) return;
    await p.setRequestInterception(true).catch(() => {});
    p.on('request', (r) => (/^http:\/\/127\.0\.0\.1/.test(r.url()) ? r.continue() : r.isNavigationRequest() ? r.respond({ status: 200, contentType: 'text/html', body: body(r.url()) }) : r.abort()));
  });
  const formTab = (await browser.pages())[0];
  await formTab.goto('about:blank');
  const seen = [];
  const watch = setInterval(async () => { for (const t of await browser.pages()) if (/127\.0\.0\.1/.test(t.url())) seen.push(await t.evaluate(() => document.body.innerText).catch(() => '')); }, 300);
  const log = console.log; console.log = () => {};
  let out;
  try {
    // a round is slow on purpose (the pace); the test makes it quick
    out = await cb.goalRound(run1, { 'no-minimize': true }, { browser, pace: FAST });
    var tabsLeft = (await browser.pages()).length;
  } finally { console.log = log; clearInterval(watch); await browser.close(); }
  assert.equal(tabsLeft, 1, 'the search tab is closed: only the form tab is left');
  assert.ok(out.posts.length >= 6 && out.posts.length <= 8, `with a lead goal there is no number per platform: the new posts of the search (up to 12 less the 4 of round 1), not 3; got ${out.posts.length}`);
  assert.ok(out.posts.every((p) => !run1.posts.some((q) => q.url === p.url)), 'round 1 posts are skipped');
  assert.deepEqual(out.posts.slice(0, 3).map((p) => p.id), ['p5', 'p6', 'p7']);
  assert.equal(out.run.goal.plan.jobs['quora||wifi adapter price'].found, out.posts.length, 'the plan remembers what the search found');
  assert.ok(out.leads.length >= 1 && out.leads.every((l) => /^c\d+$/.test(l.id) && out.posts.some((p) => p.id === l.postId)), 'comment leads of the new posts, with ids');
  assert.equal(out.run.goal.rounds, 2);
  assert.ok(seen.some((t) => /Lead goal: 4 of 5 leads/.test(t)), 'the progress page shows the goal (the four questions found so far ask: they count)');
});

test('time limit: a search past its deadline stops and says why', skipNoBrowser, async () => {
  const r = await runWith(searchPage({ first: 5 }), { target: 10, deadline: Date.now() - 1000 });
  assert.equal(r.total, 0);
  assert.match(r.lines.join(' | '), /Quora: not searched \(the time limit was reached\)/);
});

test('verification check: once completed, the keywords that found nothing before it are searched again', skipNoBrowser, async () => {
  // the first keyword's results are hidden (the check had not been spotted yet); the second shows the check
  let n = 0; let cleared = false;
  const CHECK = '<html><head><title>Just a moment...</title></head><body>Verify you are human</body></html>';
  const pageFor = () => { n++; if (cleared) return searchPage({ first: 3 }); return n === 1 ? '<html><body>loading</body></html>' : CHECK; };
  const ui = { stopped: () => false, skipped: () => false, async wall(p, kind) { assert.equal(kind, 'check'); cleared = true; return 'retry'; } };
  const r = await runWith(null, { target: 20, keywords: ['wifi adapter price', 'usb wifi dongle'], pageFor, ui });
  const items = saved(r);
  assert.ok(items.some((i) => i.foundVia === 'wifi adapter price'), 'the first keyword was searched again after the check');
  assert.ok(items.some((i) => i.foundVia === 'usb wifi dongle'));
});

test('quora: a search with the date range that finds no results is done once more without it, and its questions count', skipNoBrowser, async () => {
  const empty = '<!doctype html><html><body><p>We couldn\'t find any results.</p></body></html>';
  const full = searchPage({ first: 3 });
  const seen = [];
  const r = await runWith(null, { target: 0, keywords: ['wifi adapter price'], idleMin: 5, pageFor: (u) => { seen.push(u); return /[?&]time=/.test(u) ? empty : full; } });
  assert.ok(seen.some((u) => /time=year/.test(u)) && seen.some((u) => !/time=/.test(u)), seen.join(' '));
  assert.equal(r.found.quora.length, 3, 'the questions from the search without the date range');
  assert.deepEqual(r.jobs.map((j) => [!!j.anyTime, j.fresh, j.early || null]), [[false, 0, 'no results'], [true, 3, null]]);
  assert.match(r.lines[0], /from 1 of 1 search/, 'the second try is not counted as another search');
});

test('time share: with a time limit, a platform that keeps finding posts moves on when its share is used, so the next platform is searched', skipNoBrowser, async () => {
  const pp = require('puppeteer-core');
  const browser = await pp.launch({ headless: true, executablePath: exe, defaultViewport: { width: 1000, height: 700 } });
  const lines = [];
  try {
    const page = await browser.newPage();
    await page.setRequestInterception(true);
    page.on('request', (r) => (r.isNavigationRequest() ? r.respond({ status: 200, contentType: 'text/html', body: /\/search\?/.test(r.url()) ? searchPage({ first: 3 }) : '<html><body>home</body></html>' }) : r.abort()));
    const kws = Array.from({ length: 40 }, (_, i) => `wifi adapter price ${i}`);
    const jobs = [...kws.map((kw) => ({ p: 'quora', kw, group: null })), { p: 'reddit', kw: 'wifi adapter price', group: null }];
    const SLOW = { ...FAST, between: [1, 1] }; // a second between searches: 40 of them take longer than Quora's share
    const log = console.log; console.log = (...a) => lines.push(a.join(' '));
    let r;
    try {
      r = await cb.runJobs({ browser, page, jobs, days: 30, scrolls: 1, pace: SLOW, opts: { 'no-minimize': true }, done: new Set(), sweepId: 'test', skipped: [], target: 0, idleMin: 10,
        terms: ['wifi adapter price'], withComments: false, cfg: { keywords: ['wifi adapter price'], minScore: 4 }, deadline: Date.now() + 24000, platformOrder: ['quora', 'reddit'] });
    } finally { console.log = log; }
    assert.ok(lines.some((l) => /its share of the time left: about \d+ minutes/.test(l)), 'the log says the share');
    assert.ok(r.lines.some((l) => /^Quora: .*moved on: its share of the time is used/.test(l)), r.lines.join(' | '));
    assert.ok(r.searched.includes('reddit'), 'the next platform got its turn');
  } finally { await browser.close(); }
});

test('Stop: the waits between searches end at once', async () => {
  cb.setHalted(true);
  const t = Date.now();
  try {
    await cb.runJobs({ browser: null, page: null, jobs: [{ p: 'quora', kw: 'x', group: null }, { p: 'reddit', kw: 'x', group: null }], days: 30, scrolls: 1,
      pace: { ...FAST, platform: [30, 30] }, opts: {}, done: null, sweepId: null, skipped: [], ui: { stopped: () => false, skipped: (p) => p === 'quora' }, target: 0 }).catch(() => {});
  } finally { cb.setHalted(false); }
  assert.ok(Date.now() - t < 5000, 'no 30-second wait between platforms');
});
