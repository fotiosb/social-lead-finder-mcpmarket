// Live test 15 fixes: tips, tutorials and shop adverts never count as new finds (and a group that
// gives only those is left), comments that only talk about the topic are no leads, Reddit's comments
// read in its old design (with the window minimized), Quora's undated questions read first, the
// reply desk grey while the AI drafts with a progress bar, and Facebook groups joined at Facebook's
// turn (never a window brought up just to join), the ones that ask questions listed at the end.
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
const desk = await import(pathToFileURL(path.join(SCRIPTS, 'desk.js')).href);
const exe = ['C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome', '/usr/bin/chromium'].find((p) => fs.existsSync(p));
const src = fs.readFileSync(path.join(SCRIPTS, 'collect-browser.js'), 'utf8');

// invented posts in the style of what live test 15 found in Facebook "help" groups and on TikTok
test('tips, tutorial series, "secret commands" and shop adverts: nobody asks in them', () => {
  for (const t of ['Slow Wi-Fi? Find the real cause. PC tutorial series: part 12/40. #windows #techtips #wifi',
    'Did you know your laptop has a secret command that resets the network in seconds? Save this post!',
    'Dual-band USB Wi-Fi adapter in stock now, best price in town. Call/WhatsApp to order',
    'BIG PROMOTION this week: mini USB Wi-Fi key with antenna, 150 Mbps'])
    assert.equal(rank.nobodyAsks(t, 'facebook'), true, t);
  for (const t of ['My PC won\'t connect to Wi-Fi. I have tried everything, any ideas? Should I just buy a USB adapter?',
    'Is there a single wifi adapter that just works?', 'Is this adapter available at the big store in town or only online? I need one for my PC',
    'Which USB Wi-Fi adapter gets a signal through two walls? I followed a tutorial but no luck'])
    assert.equal(rank.nobodyAsks(t, 'facebook'), false, t);
  assert.equal(rank.postAsks('Slow Wi-Fi? Find the real cause. PC tutorial series: part 12/40. #windows #techtips', 'facebook'), false, 'a tip opening with a question is not asking');
});

test('search: tips and adverts are no new finds, and a group giving only those is left for the rest of the search', () => {
  assert.equal(cb.junkGroup({ posts: 6, junk: 6 }), true);
  assert.equal(cb.junkGroup({ posts: 6, junk: 5 }), false, 'one real post keeps it');
  assert.equal(cb.junkGroup({ posts: 3, junk: 3 }), false, 'too few to tell');
  // the scroll loop and the dry count go by the posts where someone may ask
  assert.match(src, /added: useful/);
  assert.match(src, /if \(useful\) plat\.lastNew = Date\.now\(\)/);
  // remembered across searches: the next form takes such a group out of the list
  const y = groups.groupYields({}, [{ p: 'facebook', group: 'g1', fresh: 7, junk: 7 }, { p: 'facebook', group: 'g2', fresh: 7, junk: 2 }]);
  assert.deepEqual(y.g1, { searches: 1, posts: 7, junk: 7 });
  const stale = groups.staleGroups(['g1', 'g2'], { yields: y });
  assert.deepEqual(stale.map((g) => [g.url, g.why]), [['g1', 'tips']]);
});

test('comment leads: the commenter must want something; talk about the topic is no lead', () => {
  const cfg = { keywords: ['usb wifi adapter', 'wifi dongle'], offerings: ['USB Wi-Fi adapter'], minScore: 0 };
  const post = { text: 'USB wifi adapter for my new PC?' };
  const said = (t) => cb.commentLeads('reddit', post, [{ text: t, author: 'someone' }], cfg).length > 0;
  assert.equal(said('The whole point of the wifi dongle is to not use your router at all, your setup is just weird.'), false, 'an argument');
  assert.equal(said('I really like this USB wifi adapter with four antennas, it has an extension lead so you can put it high up on the desk.'), false, 'a long recommendation');
  assert.equal(said('Not that expensive? I\u2019m gonna get a better adapter then.'), true, 'means to buy');
  assert.equal(said('I need one but I live far from town'), true);
  assert.equal(said('price pls'), true);
});

test('quora: the answers of questions with no known date are read first (their dates tell an old question)', () => {
  const order = cb.commentOrder([{ url: 'a', comments: 9 }, { url: 'b', comments: 1, anyDate: true }, { url: 'c', comments: 4 }, { url: 'd', comments: 0, anyDate: true }]);
  assert.deepEqual(order.map((x) => x.url), ['b', 'a', 'c']);
});

test('reddit: comments read from its old design, which works with the window minimized', { skip: !exe }, async () => {
  assert.equal(cb.oldRedditUrl('https://www.reddit.com/r/linuxmint/comments/abc/usb_wifi/'), 'https://old.reddit.com/r/linuxmint/comments/abc/usb_wifi/');
  assert.equal(cb.oldRedditUrl('https://example.com/x'), null);
  const page = `<html><body><div id="siteTable"><div class="thing link"><div class="expando"><div class="usertext-body"><div class="md"><p>I bought a PC and it has no Wi-Fi. Which USB adapter?</p></div></div></div></div></div>
    <div class="commentarea"><div class="sitetable nestedlisting">
      <div class="thing comment" data-author="amy" data-fullname="t1_a1"><div class="entry"><time datetime="2026-11-30T10:00:00+00:00">2 days ago</time><div class="usertext-body"><div class="md"><p>Get one with an external antenna.</p></div></div></div>
        <div class="child"><div class="sitetable listing"><div class="thing comment" data-author="ben" data-fullname="t1_b2"><div class="entry"><time datetime="2026-12-01T10:00:00+00:00">1 day ago</time><div class="usertext-body"><div class="md"><p>Which one do you use?</p></div></div></div></div></div></div></div>
      <div class="thing comment" data-author="[deleted]" data-fullname="t1_c3"><div class="entry"><div class="usertext-body"><div class="md"><p>gone</p></div></div></div></div>
    </div></div></body></html>`;
  const browser = await require('puppeteer-core').launch({ headless: true, executablePath: exe });
  try {
    const p = await browser.newPage();
    await p.setContent(page);
    const c = await p.evaluate(cb.extractOldRedditComments);
    assert.deepEqual(c.map((x) => [x.author, x.text, x.depth]), [['amy', 'Get one with an external antenna.', 0], ['ben', 'Which one do you use?', 1], [null, 'gone', 0]]);
    assert.equal(c[0].id, 't1_a1');
    assert.equal(c[1].postedAt, '2026-12-01T10:00:00+00:00');
    assert.match(await p.evaluate(cb.oldRedditPostBody), /no Wi-Fi\. Which USB adapter\?/);
  } finally { await browser.close(); }
});

test('window: never brought up just to join groups; a minimized window is not brought back for Reddit', () => {
  // joining happens in the platform step hook, at Facebook's turn (the window on screen for it already)
  assert.match(src, /async beforePlatform\(p, page\)/);
  assert.match(src, /if \(ui\?\.beforePlatform\) await ui\.beforePlatform\(p, page\)/);
  assert.doesNotMatch(src, /await windowFor\(work, 'facebook', opts\); \/\/ Facebook shows its buttons/);
  assert.match(src, /onScreen && ON_SCREEN\.has\(p\) && !windowHeld\(\) && await tabHidden\(page\)/);
  // TikTok's comments are read minimized on purpose: a hidden tab is no reason given there
  assert.match(src, /onScreen && await tabHidden\(page\) \? 'hidden'/);
});

test('reply desk: drafting progress estimate, and the brief fields kept out of the saved desk', () => {
  assert.equal(cb.agentDraftMs(2), 120000);
  assert.ok(cb.agentDraftMs(1) >= 60000);
  const dir = fs.mkdtempSync(path.join(process.env.TEMP || process.env.TMPDIR || '/tmp', 'lf15-'));
  const cwd = process.cwd(); process.chdir(dir);
  try {
    desk.saveDesk({ selected: ['p1'], items: {}, agentIds: ['p1'], progress: { by: 'agent', total: 1 }, agentWaiting: true });
    const saved = JSON.parse(fs.readFileSync(path.join(dir, 'leadfinder', 'reply-desk.json'), 'utf8'));
    assert.equal('progress' in saved, false); assert.equal('agentIds' in saved, false);
  } finally { process.chdir(cwd); fs.rmSync(dir, { recursive: true, force: true }); }
});

test('reply desk page: the boxes stay grey while the AI drafts, with a progress bar under the notice; groups to join at the end', { skip: !exe }, async () => {
  const run = { posts: [{ id: 'p1', platform: 'reddit', text: 'USB Wi-Fi adapter for my PC?', url: 'https://www.reddit.com/r/x/comments/1/' }], leads: [], lines: [], report: [],
    toJoin: [{ url: 'https://www.facebook.com/groups/123/', name: 'PC Help Corner' }] };
  const items = { p1: { id: 'p1', kind: 'post', platform: 'reddit', text: run.posts[0].text, url: run.posts[0].url } };
  const state = { run, items, desk: { selected: ['p1'], items: { p1: { text: '', drafts: [], status: 'todo', flags: [] } }, mode: 'agent', ai: 'agent', agentWaiting: true, agentIds: ['p1'],
    progress: { by: 'agent', total: 1, done: 0, startedAt: Date.now() - 30000, estimateMs: 90000 } }, closed: false };
  const server = await desk.startDesk(() => ({ ...state, now: Date.now() }), async () => ({ ok: true }));
  const browser = await require('puppeteer-core').launch({ headless: true, executablePath: exe });
  try {
    const p = await browser.newPage();
    await p.goto(server.url('reply'));
    await p.waitForSelector('#reply');
    assert.equal(await p.$eval('#reply', (t) => t.disabled), true, 'the reply box is grey');
    assert.equal(await p.$eval('#send', (b) => b.disabled), true);
    const bar = await p.$eval('#notice', (n) => ({ bar: !!n.querySelector('.prog'), text: n.innerText }));
    assert.equal(bar.bar, true);
    assert.match(bar.text, /0:3\d passed/);
    assert.match(bar.text, /about 1 min left|less than a minute left/);
    // the drafts arrive: the box opens by itself
    state.desk = { ...state.desk, agentWaiting: false, agentIds: [], progress: null, items: { p1: { text: 'Look for an external antenna.', drafts: [{ text: 'Look for an external antenna.', angle: 'Draft 1' }], status: 'todo', flags: [] } } };
    await p.waitForFunction(() => !document.getElementById('reply').disabled, { timeout: 5000 });
    assert.equal(await p.$eval('#reply', (t) => t.value), 'Look for an external antenna.');
    assert.equal(await p.$('.prog'), null);
    // the results page lists the groups that ask questions, with one button to open them all
    await p.goto(server.url('results'));
    await p.waitForSelector('.tojoin');
    assert.match(await p.$eval('.tojoin', (d) => d.innerText), /PC Help Corner[\s\S]*Open it to join/);
  } finally { await browser.close(); await server.close(); }
});
