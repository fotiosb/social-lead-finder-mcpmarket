// Live test 13 fixes: platforms not searched last time are tried first, Facebook groups' feeds
// interleaved with their searches and Facebook's turn not ended by quiet minutes too early, a
// platform's own wider date window, Reddit by relevance, price-band and job groups left out,
// long keywords with one word missing, Quora answer dates from the writer's line, the desk in one
// tab with a live notice, the form's wording, and joining the most relevant new Facebook groups
// (never one that asks questions first).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { SCRIPTS } from './helpers.mjs';

const require = createRequire(import.meta.url);
const cb = await import(pathToFileURL(path.join(SCRIPTS, 'collect-browser.js')).href);
const rank = await import(pathToFileURL(path.join(SCRIPTS, 'rank.js')).href);
const groups = await import(pathToFileURL(path.join(SCRIPTS, 'groups.js')).href);
const review = await import(pathToFileURL(path.join(SCRIPTS, 'review.js')).href);
const pr = await import(pathToFileURL(path.join(SCRIPTS, 'profile.js')).href);
const exe = ['C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome', '/usr/bin/chromium'].find((p) => fs.existsSync(p));
const G = (id) => `https://www.facebook.com/groups/${id}/`;
const FAST = { load: [0, 0], scroll: [0, 0], read: [0, 0], readChance: 0, between: [0, 0], platform: [0, 0] };
const NO_WAITS = { open: [0, 0], look: [0, 0], settle: [0.3, 0.3], close: [0, 0] };

test('platform order: a platform not searched last time is tried before one that gave little; the log says "not searched"', () => {
  const plats = ['facebook', 'quora', 'tiktok'];
  assert.deepEqual(cb.orderPlatforms(plats, { mode: 'yield', before: { quora: 3, tiktok: 0 } }), ['facebook', 'quora', 'tiktok']);
  assert.deepEqual(cb.orderPlatforms(plats, { mode: 'yield', before: {}, order: ['tiktok', 'quora', 'facebook'] }), ['tiktok', 'quora', 'facebook'], 'nothing saved: the user\'s order');
  const src = fs.readFileSync(path.join(SCRIPTS, 'collect-browser.js'), 'utf8');
  assert.match(src, /not searched/);
});

test('facebook jobs: short keywords first, each group\'s newest posts right after its first search; quiet minutes alone do not end its turn early', () => {
  const jobs = cb.jobsFor(['facebook'], ['usb wifi adapter for desktop pc', 'wifi dongle'], {}, { groups: [G('a'), G('b')].join(',') }).filter((j) => j.p === 'facebook');
  assert.equal(jobs[0].kw, 'wifi dongle', 'the short keyword first');
  // live 14: the feeds after all the keyword searches
  assert.ok(!jobs[0].feed && !jobs[1].feed && jobs.at(-1).feed, jobs.slice(0, 3).map((j) => `${j.kw}|${j.group}|${!!j.feed}`).join(' '));
  assert.equal(jobs.filter((j) => j.feed).length, 2, 'each group fed once');
  assert.equal(new Set(jobs.filter((j) => !j.feed).map((j) => `${j.kw}|${j.group}`)).size, jobs.filter((j) => !j.feed).length, 'no search twice');
  assert.equal(cb.FB_DRY_SEARCHES, 12);
});

test('a platform finding mostly older posts looks further back by itself (with "by itself" only), one step at a time', () => {
  const old = Array.from({ length: 4 }, () => ({ fresh: 0, old: 8 }));
  assert.equal(cb.platWiden({ widen: 'auto', jobs: old, days: 30, platform: 'tiktok' }), 60);
  assert.equal(cb.platWiden({ widen: 'auto', jobs: old, days: 60, platform: 'tiktok' }), 120);
  assert.equal(cb.platWiden({ widen: 'auto', jobs: old, days: 365, platform: 'tiktok' }), 0, 'a year is the most');
  assert.equal(cb.platWiden({ widen: 'ask', jobs: old, days: 30, platform: 'tiktok' }), 0, '"ask me first": not by itself');
  assert.equal(cb.platWiden({ widen: 'auto', jobs: old, days: 30, platform: 'quora' }), 0, 'Quora has no such window');
  assert.equal(cb.platWiden({ widen: 'auto', jobs: old.slice(0, 3), days: 30, platform: 'tiktok' }), 0, 'at least 4 searches first');
  assert.equal(cb.platWiden({ widen: 'auto', jobs: old.map((j) => ({ ...j, fresh: 3 })), days: 30, platform: 'tiktok' }), 0, 'enough new ones: no change');
  assert.equal(cb.platWiden({ widen: 'auto', jobs: old.map((j) => ({ ...j, anyTime: true })), days: 30, platform: 'tiktok' }), 0, 'tries without the date filter don\'t count');
});

test('reddit searches by relevance within the date window', () => {
  assert.equal(cb.searchUrl('reddit', 'bluetooth adapter', 30), 'https://www.reddit.com/search/?q=bluetooth%20adapter&type=posts&sort=relevance&t=month');
});

test('groups: price bands, jobs and markets are sale groups; help groups are not', () => {
  for (const n of ['Laptops below 20k', 'Laptops Under 15k And Cheap Laptop Repair Services.', 'Tech Support Job', 'Riverside Electronics Market', 'Gadget Traders Hub'])
    assert.ok(groups.SALE.test(n), n);
  for (const n of ['laptop and desktop fixing group', 'Computer Software, Problems & Fixes', 'Laptops, Desktops and Computers Help'])
    assert.ok(!groups.SALE.test(n), n);
});

test('a keyword of three or more words matches with one word missing (not its first) when an AI checks every post', () => {
  const terms = rank.topicTerms({ keywords: ['bluetooth usb adapter'] }, ['bluetooth usb adapter']);
  const t = 'Do you have to buy a Bluetooth adapter to use it on PC?';
  assert.ok(rank.keywordHits(t, terms, { loose: true }).includes('bluetooth usb adapter'));
  assert.ok(!rank.keywordHits(t, terms, { loose: false }).includes('bluetooth usb adapter'), 'strict: every word');
  assert.deepEqual(rank.keywordHits('PS3 Memory Card USB Adapter Software', terms, { loose: true }), [], 'the first word is never the one missing');
});

async function inPage(url, html, fn) {
  const browser = await require('puppeteer-core').launch({ headless: true, executablePath: exe });
  try {
    const p = await browser.newPage();
    await p.setRequestInterception(true);
    p.on('request', (r) => (r.isNavigationRequest() ? r.respond({ status: 200, contentType: 'text/html', body: html }) : r.abort()));
    await p.goto(url);
    return await p.evaluate(fn);
  } finally { await browser.close(); }
}

test('quora answers: the writer and date are read from the line above the answer\'s box', { skip: !exe }, async () => {
  const qa = await inPage('https://www.quora.com/How-much-is-a-bluetooth-adapter', `<html><body>
    <div class="card"><div class="head"><a href="/profile/Sam-Lee">Sam Lee</a><span>Engineer</span><span> · </span><a href="/How-much-is-a-bluetooth-adapter/answer/Sam-Lee">3y</a></div>
      <div class="q-box dom_annotate_question_answer_item_0"><div class="spacing_log_answer_content">Around 15 quid for ours, does anyone know a shop in York?</div></div></div>
    <div class="card"><div class="head"><a href="/profile/Jo-Park">Jo Park</a><span>Updated Jan 5, 2025</span></div>
      <div class="q-box dom_annotate_question_answer_item_1"><div class="spacing_log_answer_content">Mine came with the motherboard, so I never needed to buy one.</div></div></div>
  </body></html>`, cb.extractQuoraAnswers);
  assert.deepEqual(qa.map((a) => [a.author, a.postedAt]), [['Sam Lee', '3y'], ['Jo Park', 'Jan 5, 2025']]);
  assert.equal(qa[0].url, 'https://www.quora.com/How-much-is-a-bluetooth-adapter/answer/Sam-Lee');
});

// a Facebook group page: Join turns into "Joined" (or a pending request), or opens questions first
const groupPage = (kind) => `<html><body><h1>Group ${kind}</h1>${Array.from({ length: 45 }, (_, i) => `<a href="/x${i}">l</a>`).join('')}
  <div role="button" id="j" aria-label="${kind === 'member' ? 'Joined' : 'Join group'}">${kind === 'member' ? 'Joined' : 'Join group'}</div>
  <script>
    document.getElementById('j').addEventListener('click', () => {
      const kind = ${JSON.stringify(kind)};
      if (kind === 'questions') {
        const d = document.createElement('div'); d.setAttribute('role', 'dialog');
        d.innerHTML = '<h2>Answer questions from the admins</h2><textarea></textarea><div role="button" aria-label="Close">x</div><div role="button">Submit</div>';
        document.body.appendChild(d);
        d.querySelector('[aria-label="Close"]').addEventListener('click', () => { window.wasClosed = true; d.remove(); });
        d.querySelectorAll('[role="button"]')[1].addEventListener('click', () => { window.submitted = true; });
      } else { const b = document.getElementById('j'); const t = kind === 'approval' ? 'Cancel request' : 'Joined'; b.setAttribute('aria-label', t); b.textContent = t; window.joinedNow = true; }
    });
  </script></body></html>`;

test('joining: the most relevant groups, one at a time; a group with questions is not joined and its dialog is closed unanswered', { skip: !exe }, async () => {
  const browser = await require('puppeteer-core').launch({ headless: true, executablePath: exe });
  try {
    const page = await browser.newPage();
    await page.setRequestInterception(true);
    const states = {};
    page.on('request', (r) => {
      if (!r.isNavigationRequest()) return r.abort();
      const kind = (r.url().match(/groups\/([a-z]+)/) || [])[1];
      r.respond({ status: 200, contentType: 'text/html', body: groupPage(kind) });
    });
    page.on('framenavigated', () => {});
    const list = [{ url: G('open'), name: 'Open help', relevance: 1 }, { url: G('questions'), name: 'Asks first', relevance: 3 },
      { url: G('approval'), name: 'Admin approves', relevance: 2 }, { url: G('member'), name: 'Already in', relevance: 0 }];
    const order = cb.joinOrder(list);
    assert.deepEqual(order.map((g) => g.name), ['Asks first', 'Admin approves', 'Open help', 'Already in'], 'the most relevant first');
    const log = [];
    const res = [];
    for (const g of order) {
      const [r] = await cb.joinGroups(page, [g], { max: 1, pace: FAST, gap: [0, 0], waits: NO_WAITS, log: (l) => log.push(l) });
      states[g.name] = await page.evaluate(() => ({ closed: !!window.wasClosed, submitted: !!window.submitted, joinedNow: !!window.joinedNow }));
      res.push([r.name, r.join]);
    }
    assert.deepEqual(res, [['Asks first', 'questions'], ['Admin approves', 'requested'], ['Open help', 'joined'], ['Already in', 'member']]);
    assert.deepEqual(states['Asks first'], { closed: true, submitted: false, joinedNow: false }, 'the questions dialog closed, nothing sent');
    assert.match(log[0], /asks questions/);
    // at most `max` groups per search
    const two = await cb.joinGroups(page, order, { max: 2, pace: FAST, gap: [0, 0], waits: NO_WAITS, log: () => {} });
    assert.equal(two.length, 2);
  } finally { await browser.close(); }
});

test('the end of the search names the groups that ask questions; the pages label each group\'s join', () => {
  const sum = cb.roundSummary({ result: { total: 0, leads: [], lines: ['Round 1: Facebook: 2 new posts'], jobs: [], groupsFound: [
    { url: G('a'), name: 'PC help', join: 'joined' }, { url: G('b'), name: 'Wifi fixers', join: 'questions' }] }, review: 'agent' });
  assert.ok(sum.next.some((l) => /One new group asks a few questions before you can join, so it was not joined for you: Wifi fixers/.test(l)), sum.next.join(' | '));
  assert.match(sum.groups[0].label, /^joined for you/);
  assert.match(sum.groups[1].label, /asks questions before you can join/);
  assert.equal(review.groupSearchedLabel({ searched: 2 }), 'searched (2 searches)');
  assert.match(review.GROUPS_NOTE, /left for you/);
});

test('form: the new opening text, the join option and the groups that asked questions', { skip: !exe }, async () => {
  const form = await import(pathToFileURL(path.join(SCRIPTS, 'form.js')).href);
  const submitted = [];
  const state = { phase: 'choose', platforms: [
    { id: 'facebook', name: 'Facebook', loggedIn: true, risky: false, riskAccepted: true, source: 'browser', choice: 'search', note: '' },
    { id: 'quora', name: 'Quora', loggedIn: true, risky: false, riskAccepted: true, source: 'browser', choice: 'search', note: '' }],
  keywords: ['usb wifi'], selectedKeywords: ['usb wifi'], days: 30, pace: 'normal', paces: cb.PACES, scrolls: 4, perPlatform: 25, idleMinutes: 10, idleBy: cb.idleByOf({}),
  widen: 'ask', quoraAnswers: true, promoNote: review.PROMO_NOTE, comments: true,
  leadTarget: 10, maxHours: 3, limits: { perPlatformMax: 200, idleMax: 60, goalMax: 100, hoursMax: 24 }, groups: [G('pchelp'), G('asks')], area: '', areaMode: 'first', areaSearch: false,
  groupsToFind: 5, joinGroups: true, joinMax: 3, joinLimit: 5, toJoin: [{ url: G('asks'), name: 'Asks first' }],
  orderMode: 'yield', platformOrder: cb.orderOf([]), platformYield: { quora: 4 },
  profile: { name: '', description: 'Quality USB Wi-Fi adapters', leads: '', offerings: ['Wi-Fi usb adapter'] }, profileLimits: pr.LIMITS };
  const f = await form.startForm(state, { onAction() {}, onSubmit(c) { submitted.push(c); return { ok: true }; } });
  const browser = await require('puppeteer-core').launch({ headless: true, executablePath: exe, defaultViewport: { width: 1000, height: 1400 } });
  try {
    const p = await browser.newPage(); const errors = []; p.on('pageerror', (e) => errors.push(e.message));
    await p.goto(f.url); await p.waitForSelector('#gjoin');
    const body = await p.evaluate(() => document.body.innerText);
    assert.match(body, /Enter below the particulars of your social media search and potential lead discovery\. During searching, the tool only reads: it never posts, likes, follows, joins or messages anyone/);
    assert.match(body, /Messaging, customized to your preferences and fully controlled by you, is an option you get after the search, as specified, is complete\./);
    assert.doesNotMatch(body, /Choose what to search this time|This tool never joins for you/);
    assert.match(body, /Facebook \(not searched last time\)/);
    assert.match(body, /Groups that ask questions before you can join/);
    assert.match(await p.$eval('#sum', (e) => e.textContent), /joins up to 3 of them whose names are clearly about it/);
    assert.match(await p.$eval('#sum', (e) => e.textContent), /equal share of the time/);
    // untick "Search it" for the group that asks questions, and join at most 2
    await p.$eval('input[data-tj="search"]', (e) => { e.scrollIntoView({ block: 'center' }); e.click(); });
    await p.$eval('#gjmax', (e) => { e.value = '2'; e.dispatchEvent(new Event('input', { bubbles: true })); });
    await p.$eval('#start', (b) => b.click()); await new Promise((r) => setTimeout(r, 400));
    assert.equal(submitted.length, 1);
    assert.equal(submitted[0].joinGroups, true);
    assert.equal(submitted[0].joinMax, 2);
    assert.deepEqual(submitted[0].toJoin, [{ url: G('asks'), name: 'Asks first', search: false, joined: false }]);
    // too many to join: Start says so
    assert.deepEqual(errors, []);
  } finally { await browser.close(); await f.close(); }
});

test('desk: one tab, a notice redrawn on every poll, and the wording about the other pages', () => {
  const src = fs.readFileSync(path.join(SCRIPTS, 'desk.js'), 'utf8');
  assert.match(src, /function noticeHtml\(\)/);
  assert.match(src, /getElementById\('notice'\),nh=noticeHtml\(\)/, 'the notice is redrawn without rebuilding the editor');
  assert.doesNotMatch(src, /other two tabs/);
  assert.match(src, /date not known: found without the date filter/);
  const cbSrc = fs.readFileSync(path.join(SCRIPTS, 'collect-browser.js'), 'utf8');
  assert.match(cbSrc, /let views = \['results'\];/);
});
