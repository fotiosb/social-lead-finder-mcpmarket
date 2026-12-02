// The fixes after live test 10: Facebook's speed and tactics (group feeds, early moves, better
// groups), minutes per platform, the date window with the user's OK, TikTok's comment button,
// Quora answers, adverts that "ask", the desk waiting for the AI agent, stale keywords and groups.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { SCRIPTS } from './helpers.mjs';

const require = createRequire(import.meta.url);
const cb = await import(pathToFileURL(path.join(SCRIPTS, 'collect-browser.js')).href);
const review = await import(pathToFileURL(path.join(SCRIPTS, 'review.js')).href);
const rank = await import(pathToFileURL(path.join(SCRIPTS, 'rank.js')).href);
const groups = await import(pathToFileURL(path.join(SCRIPTS, 'groups.js')).href);
const pr = await import(pathToFileURL(path.join(SCRIPTS, 'profile.js')).href);
const exe = ['C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome', '/usr/bin/chromium'].find((p) => fs.existsSync(p));
const G = (id) => `https://www.facebook.com/groups/${id}/`;

test('facebook: each group\'s newest posts last, after the keywords in each group', () => {
  const jobs = cb.jobsFor(['facebook', 'quora'], ['usb wifi', 'wifi dongle'], {}, { groups: [G('pchelp'), G('gamingpc')].join(',') });
  // live 14: the keyword searches in every group first, the groups' newest posts last
  const fb = jobs.filter((j) => j.p === 'facebook');
  assert.deepEqual([fb[0].feed, fb[0].group], [undefined, G('pchelp')]);
  assert.ok(fb.slice(-2).every((j) => j.feed) && fb.slice(0, -2).every((j) => !j.feed), fb.map((j) => `${j.kw}|${!!j.feed}`).join(' '));
  assert.equal(jobs.filter((j) => j.feed).length, 2, 'each group fed once');
  assert.equal(jobs.filter((j) => j.p === 'facebook' && !j.feed).length, 4);
  assert.equal(jobs.filter((j) => j.p === 'quora').length, 2, 'other platforms have no feed jobs');
  assert.equal(cb.searchUrl('facebook', cb.FEED_KW, 30, { group: G('pchelp'), feed: true }), 'https://www.facebook.com/groups/pchelp/?sorting_setting=CHRONOLOGICAL');
  assert.equal(cb.searchUrl('facebook', 'usb wifi', 30, { group: G('pchelp') }), 'https://www.facebook.com/groups/pchelp/search/?q=usb%20wifi');
  assert.equal(new Set(jobs.map((j) => `${j.p}|${j.group}|${j.kw}`)).size, jobs.length, 'each search once');
});

test('a search moves on early when scrolling can\'t help: no results, nothing on-topic, a feed past the window', () => {
  const st = {};
  assert.equal(cb.earlyEnd({ batch: 0, seen: 0, fresh: 0, added: 0, old: 0, bottom: true }, st), null, 'the first round may still be loading');
  assert.equal(cb.earlyEnd({ batch: 1, seen: 0, fresh: 0, added: 0, old: 0, bottom: true }, st), 'no results');
  const dry = {};
  for (let b = 0; b < cb.DRY_ROUNDS - 1; b++) assert.equal(cb.earlyEnd({ batch: b, seen: 9, fresh: 5, added: 0, old: 1, bottom: false }, dry), null);
  assert.equal(cb.earlyEnd({ batch: 3, seen: 15, fresh: 5, added: 0, old: 0, bottom: false }, dry), 'nothing on-topic');
  const known = {}; // results already found in earlier rounds (not fresh) do not count as dry
  for (let b = 0; b < 6; b++) assert.equal(cb.earlyEnd({ batch: b, seen: 9, fresh: 0, added: 0, old: 0, bottom: false }, known), null);
  const hit = { dry: 2 }; assert.equal(cb.earlyEnd({ batch: 2, seen: 9, fresh: 4, added: 1, old: 0, bottom: false }, hit), null); assert.equal(hit.dry, 0);
  const feed = {};
  assert.equal(cb.earlyEnd({ batch: 0, seen: 6, fresh: 6, added: 0, old: 6, bottom: false }, feed, { feed: true }), null);
  assert.equal(cb.earlyEnd({ batch: 1, seen: 12, fresh: 6, added: 0, old: 6, bottom: false }, feed, { feed: true }), 'older posts only');
  const feed2 = {};
  for (let b = 0; b < cb.FEED_DRY_ROUNDS - 1; b++) assert.equal(cb.earlyEnd({ batch: b, seen: 9, fresh: 5, added: 0, old: 0, bottom: false }, feed2, { feed: true }), null, 'a feed gets more rounds');
});

test('minutes without a new post: one number per platform, Facebook 20 unless set', () => {
  const by = cb.idleByOf({});
  assert.equal(by.facebook, 20); assert.equal(by.quora, 10); assert.equal(by.tiktok, 10);
  assert.deepEqual([cb.idleByOf({ facebook: 35, quora: 99 }).facebook, cb.idleByOf({ facebook: 35, quora: 99 }).quora], [35, 60], 'kept within 1 to 60');
  assert.equal(cb.idleByOf({}, 7).tiktok, 7, 'the old single number for the others');
});

test('date window: "ask me first" suggests instead of widening; "by itself" widens after a dry round; allowed widens; a year at most', () => {
  // TikTok: Quora always searches a year, so its window never widens (see live11)
  const all = [{ p: 'tiktok', kw: 'a', group: null }, { p: 'tiktok', kw: 'b', group: null }];
  const jobs = (fresh, old) => all.map((j) => ({ key: `tiktok||${j.kw}`, p: 'tiktok', kw: j.kw, fresh, old, why: 'end' }));
  let plan = cb.planAfter({ days: 30, jobs: {}, base: ['a', 'b'], baseDoneAt: null }, jobs(0, 4), 30);
  assert.deepEqual(plan.lastRound, { fresh: 0, old: 8 });
  const ask = cb.roundPlan({ all, plan, round: 2, keywords: ['a', 'b'], widen: 'ask' });
  assert.equal(ask.widened, null); assert.equal(ask.suggest, 60); assert.equal(ask.plan.days, 30);
  assert.equal(ask.exhausted, true, 'nothing left in 30 days: the round asks and waits');
  const auto = cb.roundPlan({ all, plan, round: 2, keywords: ['a', 'b'], widen: 'auto' });
  assert.equal(auto.widened, 60); assert.equal(auto.queue.length, 2);
  const ok = cb.roundPlan({ all, plan, round: 2, keywords: ['a', 'b'], widen: 'ask', allowed: 120 });
  assert.equal(ok.plan.days, 120); assert.equal(ok.queue.length, 2);
  assert.equal(cb.roundPlan({ all, plan, round: 2, widen: 'ask', allowed: 900 }).plan.days, 365);
  // a dry round with posts still to search: "by itself" widens anyway (the old rule never did)
  plan = cb.planAfter({ days: 30, jobs: {}, base: ['a', 'b', 'c'], baseDoneAt: null }, jobs(0, 3), 30);
  const more = [...all, { p: 'quora', kw: 'c', group: null }];
  assert.equal(cb.roundPlan({ all: more, plan, round: 2, keywords: ['a', 'b', 'c'], widen: 'auto' }).widened, 60);
  assert.equal(cb.roundPlan({ all: more, plan, round: 2, keywords: ['a', 'b', 'c'], widen: 'ask' }).queue.length, 1, 'ask: goes on in 30 days meanwhile');
  // the question: the AI agent's first; a "no" is not asked again for three rounds
  assert.equal(cb.widenQuestion({ daysAsk: { days: 120, by: 'agent', status: 'asked', why: 'x' } }, { suggest: 60, days: 30, round: 3 }).days, 120);
  assert.equal(cb.widenQuestion({ daysAsk: { days: 60, status: 'declined', round: 2 } }, { suggest: 60, days: 30, round: 3 }), null);
  assert.equal(cb.widenQuestion({ daysAsk: { days: 60, status: 'declined', round: 2 } }, { suggest: 60, days: 30, round: 5 }).days, 60);
  assert.match(cb.widenQuestion({}, { suggest: 60, dry: true, days: 30, round: 2 }).why, /only older ones/);
  assert.equal(cb.widenOf('auto'), 'auto'); assert.equal(cb.widenOf('nonsense'), 'ask');
});

test('the AI agent\'s --suggest-days: asks the user in "ask me first", widens next round in "by itself", never past a year', () => {
  const log = console.log; console.log = () => {};
  try {
    const run = (widen) => ({ posts: [], leads: [], goal: { target: 5, rounds: 2, plan: { days: 30 }, search: { widen } } });
    const a = cb.suggestDays(run('ask'), '120', 'Most posts found were older than a month');
    assert.deepEqual([a.goal.daysAsk.days, a.goal.daysAsk.status, a.goal.daysAsk.by, a.goal.allowDays], [120, 'asked', 'agent', undefined]);
    assert.equal(cb.suggestDays(run('auto'), '90').goal.allowDays, 90);
    assert.equal(cb.suggestDays(run('ask'), '400').goal.daysAsk, undefined, 'over a year: left out');
    assert.equal(cb.suggestDays(run('ask'), '20').goal.daysAsk, undefined, 'not wider: left out');
  } finally { console.log = log; }
});

test('quora answers: count only when wanted, and only answers to this question (not the related ones)', () => {
  const q = 'Is a USB WiFi adapter a reliable solution for connecting my PC to WiFi?';
  assert.equal(cb.quoraAnswerOf(q, 'Yes, if it has an external antenna.'), 'Yes, if it has an external antenna.');
  assert.equal(cb.quoraAnswerOf(q, 'Q: If I connect a USB antenna adapter to my router, will it spread WiFi coverage?\n\nUSB is an interface...'), null);
  assert.equal(cb.quoraAnswerOf(q, 'My laptop\'s wireless card died. Would a USB wireless adapter get me back online?\n\nYes, switch the internal one off.'), null);
  assert.equal(cb.quoraAnswerOf(q, `Q: ${q}\n\nIt can be, with the right one.`), 'It can be, with the right one.');
  assert.equal(cb.quoraAnswerOf(q, 'Reliable?\n\nMostly yes.'), 'Reliable?\n\nMostly yes.', 'a short question of its own stays');
  const post = { text: q };
  const answers = [{ text: 'Which USB wifi adapter do you recommend? I need one for my PC too.' }];
  const cfg = { keywords: ['usb wifi adapter'], offerings: [], minScore: 0 };
  assert.equal(cb.commentLeads('quora', post, answers, cfg).length, 1);
  assert.equal(cb.commentLeads('quora', post, answers, { ...cfg, lastSearch: { quoraAnswers: false } }).length, 0, 'the user turned them off');
  assert.equal(cb.commentLeads('tiktok', post, answers, { ...cfg, lastSearch: { quoraAnswers: false } }).length, 1, 'other platforms are not affected');
  assert.equal(cb.quoraAnswersCount({}), true);
});

test('posts: an advert does not "ask" (price, phone number, WhatsApp, in stock); a question does', () => {
  assert.equal(rank.postAsks('USB WiFi adapters for devices that don’t pick WiFi. Price 25k, call 0708748708'), false);
  assert.equal(rank.postAsks('Bluetooth 5.3 dongles in stock now, free delivery countrywide. DM me'), false);
  assert.equal(rank.postAsks('Interested? Price on request'), false);
  assert.equal(rank.postAsks('Which USB Wi-Fi adapter gets a signal through two walls?'), true);
  assert.equal(rank.postAsks('Anyone know a good bluetooth dongle for an old laptop'), true);
  assert.equal(rank.postAsks('How much is a usb wifi adapter these days?'), true);
});

test('lead goal: before the AI agent\'s check the count is of possible leads, never "reached"', () => {
  const run = { review: 'agent', posts: Array.from({ length: 12 }, (_, i) => ({ id: `p${i + 1}`, asks: true })), leads: [], goal: { target: 10, rounds: 3, startedAt: new Date().toISOString(), maxHours: 3 } };
  assert.match(review.goalStatus(run).text, /^Lead goal reached: 12 leads kept after your AI agent's check/);
  const t = review.goalStatus(run, Date.now(), { beforeCheck: true }).text;
  assert.match(t, /^Lead goal: 12 possible leads before your AI agent's check, goal 10/);
  assert.doesNotMatch(t, /reached/);
});

test('facebook groups: the AI\'s community searches first; no buy-and-sell or shop groups; a word out of a phrase does not let a group in', () => {
  const q = groups.groupQueries(['bluetooth usb adapter', 'selling wifi adapter'], '', 6, [], ['pc help', 'gaming pc']);
  assert.deepEqual(q.slice(0, 3), ['pc help', 'gaming pc', 'bluetooth usb adapter']);
  assert.ok(!q.includes('selling wifi adapter'), 'no search for selling');
  const cards = [
    { url: G('headsets'), name: 'Wireless Bluetooth headsets for Pc and cellphones', meta: 'Public · 314K members · 30+ posts a day' },
    { url: G('jblbuy'), name: 'JBL Bluetooth speaker BUY AND SELL', meta: 'Public · 333K members · 3 posts a day' },
    { url: G('factory'), name: 'Bluetooth Adapter Factory', meta: 'Public · 4.8K members · 20+ posts a day' },
    { url: G('pchelp'), name: 'PC Help & Tech Support', meta: 'Public · 120K members · 80+ posts a day' },
    { url: G('gaming'), name: 'Gaming PC builds', meta: 'Public · 90K members · 40+ posts a day' },
    { url: G('adapters'), name: 'USB Bluetooth adapter users', meta: 'Public · 2K members · 2 posts a day' },
  ];
  const got = groups.rankGroups(cards, { terms: ['pc help', 'gaming pc', 'bluetooth usb adapter'], max: 10 }).map((g) => g.url);
  assert.ok(got.includes(G('pchelp')) && got.includes(G('gaming')) && got.includes(G('adapters')));
  assert.ok(!got.includes(G('headsets')), '"bluetooth" alone, out of "bluetooth usb adapter", no longer lets a headphones group in');
  assert.ok(!got.includes(G('jblbuy')) && !got.includes(G('factory')), 'buy-and-sell and factory groups are left out');
  assert.equal(groups.SALE.test('Computer Help'), false);
});

test('facebook groups: the AI agent\'s searches are read for this request only', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'slf-gs-')); const f = path.join(dir, 'group-searches.json');
  fs.writeFileSync(f, JSON.stringify({ requestId: 'abc', searches: ['PC help', 'pc help', 'wifi adapters buy and sell', 'laptop problems', { search: 'gaming pc' }] }));
  assert.deepEqual(groups.readGroupSearches(f, { requestId: 'abc' }), ['pc help', 'laptop problems', 'gaming pc']);
  assert.equal(groups.readGroupSearches(f, { requestId: 'other' }), null);
  const b = groups.groupSearchesBrief({ profile: { description: 'USB Wi-Fi adapters' }, keywords: ['usb wifi'], requestId: 'abc' });
  assert.match(b.instructions, /group-searches\.json/); assert.equal(b.requestId, 'abc');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('stale groups and keywords: saved for another subject, they are taken out on the next form', () => {
  const now = 'Quality USB Wi-Fi adapters and USB Bluetooth adapters';
  assert.ok(cb.descAlike('A low-cost endpoint protection system and consultancy', now) < 1 / 3);
  assert.ok(cb.descAlike('USB Wi-Fi adapters and Bluetooth adapters, quality ones', now) >= 1 / 3);
  const gs = [G('PaloAltoTrapsExpertsbyAvnet'), G('best.privacy.tools'), G('522041671315634'), G('usbwifiadapters')];
  // groups saved before the subject was noted: the named ones that share nothing with today's subject
  assert.deepEqual(cb.groupsOffSubject(gs, { offerings: ['Wi-Fi usb adapter'] }, now), [G('PaloAltoTrapsExpertsbyAvnet'), G('best.privacy.tools')]);
  // saved with their subject: all of them when it was another one
  assert.deepEqual(cb.groupsOffSubject(gs, { facebookGroupsSubject: 'Endpoint protection for small offices' }, now), gs);
  assert.deepEqual(cb.groupsOffSubject(gs, { facebookGroupsSubject: now }, now), []);
});

test('reply desk: "N of M filled in" counts every reply that has drafts, whichever batch they came in', () => {
  const desk = { selected: ['p1', 'p2', 'c1', 'c2'], items: { p1: { drafts: [{ text: 'a' }] }, p2: { drafts: [], text: 'typed' }, c1: { drafts: [{ text: 'b' }] }, c2: { drafts: [] } } };
  assert.equal(cb.filledIn(desk), 3);
});

test('round log: the Done line names only the platforms that gave posts', async () => {
  // the line is printed by finishRun; here the rule itself
  const result = { searched: ['facebook', 'quora', 'tiktok'], found: { facebook: [], quora: [], tiktok: [{}, {}] } };
  const gave = result.searched.filter((p) => result.found?.[p]?.length);
  assert.deepEqual(gave, ['tiktok']);
  const src = fs.readFileSync(path.join(SCRIPTS, 'collect-browser.js'), 'utf8');
  assert.match(src, /\(searched: \$\{names\(result\.searched\)/);
  assert.doesNotMatch(src, /\$\{j\.result\.fresh\} posts\$\{/, 'no "1 posts" in the per-keyword line');
  assert.doesNotMatch(src, /await btn\.click\(\)/, 'no puppeteer click on TikTok\'s comment button (it hangs in a minimized window)');
});

test('form: minutes per platform (Facebook 20), the date window choice, Quora answers, the promotion note, stale keywords and groups', { skip: !exe }, async () => {
  const form = await import(pathToFileURL(path.join(SCRIPTS, 'form.js')).href);
  const submitted = [];
  const state = { phase: 'choose', platforms: [
    { id: 'facebook', name: 'Facebook', loggedIn: true, risky: false, riskAccepted: true, source: 'browser', choice: 'search', note: '' },
    { id: 'quora', name: 'Quora', loggedIn: true, risky: false, riskAccepted: true, source: 'browser', choice: 'search', note: '' },
    { id: 'tiktok', name: 'TikTok', loggedIn: true, risky: false, riskAccepted: true, source: 'browser', choice: 'search', note: '' }],
  keywords: ['usb wifi', 'endpoint protection'], selectedKeywords: ['usb wifi'], days: 30, pace: 'normal', paces: cb.PACES, scrolls: 4, perPlatform: 25, idleMinutes: 10, idleBy: cb.idleByOf({}),
  widen: 'ask', quoraAnswers: true, keywordsCleared: ['endpoint protection'], groupsCleared: [G('PaloAltoTraps')], promoNote: review.PROMO_NOTE, comments: true,
  leadTarget: 10, maxHours: 3, limits: { perPlatformMax: 200, idleMax: 60, goalMax: 100, hoursMax: 24 }, groups: [G('pchelp')], area: '', areaMode: 'first', areaSearch: false,
  groupsToFind: 5, orderMode: 'yield', platformOrder: cb.orderOf([]), platformYield: {},
  profile: { name: '', description: 'Quality USB Wi-Fi adapters and USB Bluetooth adapters', leads: '', offerings: ['Wi-Fi usb adapter'] }, profileLimits: pr.LIMITS };
  const f = await form.startForm(state, { onAction() {}, onSubmit(c) { submitted.push(c); return { ok: true }; } });
  const browser = await require('puppeteer-core').launch({ headless: true, executablePath: exe, defaultViewport: { width: 1000, height: 1400 } });
  try {
    const p = await browser.newPage(); const errors = []; p.on('pageerror', (e) => errors.push(e.message));
    await p.goto(f.url); await p.waitForSelector('#idles input');
    const body = () => p.evaluate(() => document.body.innerText);
    assert.match(await body(), /Answer, don't advertise: Never promote directly in your replies/);
    const idles = () => p.$$eval('#idles input', (n) => n.map((x) => [x.dataset.idle, x.value]));
    assert.deepEqual(await idles(), [['facebook', '20'], ['quora', '10'], ['tiktok', '10']]);
    // the keyword and group of the old subject were taken out, with Undo
    assert.match(await p.$eval('#kwreset', (e) => e.textContent), /1 keyword of that search was taken out/);
    assert.match(await p.$eval('#greset', (e) => e.textContent), /1 Facebook group was taken out of the list: 1 from a search about something else/);
    assert.equal(await p.$eval('#groups', (e) => e.value), G('pchelp'));
    // Quora answers: shown while Quora and comments are chosen
    assert.equal(await p.$eval('#quorabox', (e) => e.hidden), false);
    await p.$eval('input[name="c-quora"][value="skip"]', (e) => e.scrollIntoView({ block: 'center' }));
    await p.click('input[name="c-quora"][value="skip"]');
    assert.equal(await p.$eval('#quorabox', (e) => e.hidden), true);
    assert.deepEqual((await idles()).map((x) => x[0]), ['facebook', 'tiktok'], 'only the chosen platforms');
    await p.click('input[name="c-quora"][value="search"]');
    await p.$eval('#quoraans', (e) => e.scrollIntoView({ block: 'center' })); await p.click('#quoraans');
    // a bad number on one platform stops Start and says which
    await p.$eval('#idles input[data-idle="facebook"]', (e) => { e.value = '0'; e.dispatchEvent(new Event('input', { bubbles: true })); });
    assert.match(await p.$eval('#sum', (e) => e.textContent), /Minutes without a new result on Facebook/);
    await p.$eval('#idles input[data-idle="facebook"]', (e) => { e.value = '25'; e.dispatchEvent(new Event('input', { bubbles: true })); });
    assert.equal(await p.$('input[name="widen"][value="ask"]:checked') !== null, true, 'ask me first by default');
    await p.$eval('input[name="widen"][value="auto"]', (e) => e.scrollIntoView({ block: 'center' })); await p.click('input[name="widen"][value="auto"]');
    await p.click('#start'); await new Promise((r) => setTimeout(r, 400));
    assert.equal(submitted.length, 1);
    assert.deepEqual(submitted[0].idleBy, { facebook: 25, quora: 10, tiktok: 10 });
    assert.equal(submitted[0].widen, 'auto');
    assert.equal(submitted[0].quoraAnswers, false);
    assert.deepEqual(submitted[0].keywords, ['usb wifi'], 'the old subject\'s keyword stays out');
    assert.deepEqual(errors, []);
  } finally { await browser.close(); await f.close(); }
});

test('form, during a round: the question about a wider date window, with Yes and No', { skip: !exe }, async () => {
  const form = await import(pathToFileURL(path.join(SCRIPTS, 'form.js')).href);
  const actions = [];
  const state = { phase: 'search', platforms: [{ id: 'quora', name: 'Quora' }], review: 'agent', goal: { target: 10, kept: 2, round: 3, until: new Date(Date.now() + 3600e3).toISOString(), days: 30 },
    progress: { target: 0, idleMinutes: 10, current: null, platforms: { quora: { found: 0, status: 'searching', idle: 10, searches: 1, of: 4 } } }, wall: null, skipped: [], message: '', notice: null, paces: cb.PACES, limits: {},
    widen: { days: 120, why: 'most posts found were older than a month', by: 'agent', from: 30, nothingLeft: false } };
  const f = await form.startForm(state, { onAction(a) { actions.push(a.type); if (a.type === 'widen-yes') state.widen = null; } });
  const browser = await require('puppeteer-core').launch({ headless: true, executablePath: exe });
  try {
    const p = await browser.newPage();
    await p.goto(f.url); await p.waitForSelector('[data-a="widen-yes"]');
    assert.match(await p.evaluate(() => document.body.innerText), /Your AI suggests looking for posts from the last 120 days instead of 30: most posts found were older than a month/);
    assert.match(await p.evaluate(() => document.body.innerText), /Quora 10 min/);
    await p.$eval('[data-a="widen-yes"]', (b) => b.click()); // in the page: it redraws on every poll
    await p.waitForFunction(() => !document.querySelector('[data-a="widen-yes"]'));
    assert.deepEqual(actions, ['widen-yes']);
  } finally { await browser.close(); await f.close(); }
});
