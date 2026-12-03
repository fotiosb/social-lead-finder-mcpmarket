// Live test 16 fixes: posts and comments the user replied to in an earlier search marked so when they
// come back (and not counted for the lead goal), the reply kept in Reddit's box when the page swaps it,
// TikTok's text typed key by key with its Post button checked, a post asking for advice no longer taken
// for a how-to, Quora's dead date filter skipped, Facebook groups with only old posts left, no negative wait.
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
const review = await import(pathToFileURL(path.join(SCRIPTS, 'review.js')).href);
const desk = await import(pathToFileURL(path.join(SCRIPTS, 'desk.js')).href);
const coach = await import(pathToFileURL(path.join(SCRIPTS, 'llama-coach.js')).href);
const exe = ['C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome', '/usr/bin/chromium'].find((p) => fs.existsSync(p));
const src = fs.readFileSync(path.join(SCRIPTS, 'collect-browser.js'), 'utf8');

const inTemp = (fn) => {
  const dir = fs.mkdtempSync(path.join(process.env.TEMP || process.env.TMPDIR || '/tmp', 'lf16-'));
  const cwd = process.cwd(); process.chdir(dir);
  try { return fn(path.join(dir, 'leadfinder')); } finally { process.chdir(cwd); fs.rmSync(dir, { recursive: true, force: true }); }
};

// invented, in the style of the live-16 post that was taken for a how-to
test('a long post about the writer\'s own trouble that asks for advice is no how-to post', () => {
  const t = 'wifi slow only on my pc\n\nI have a prebuilt pc and my internet speed is terrible. The best I have seen is 25mbps while other devices in the house get near 150mbps on the same router. '
    + 'A cable is not an option because the router is two floors down. There is a mesh point in the next room that gets my phone to 60mbps easily.\n\n'
    + 'any advice on how to fix this? my wifi card is a few years old. people suggest switching to 5GHz but I could not find it in my settings while following youtube tutorials.';
  assert.equal(rank.looksLikeHowTo(t, 'reddit'), false);
  assert.equal(rank.postAsks(t, 'reddit'), true);
  // a real how-to stays one
  assert.equal(rank.looksLikeHowTo('Wi-Fi keeps dropping? Here is how to fix it. Try these 5 quick fixes: 1. restart the router 2. update the driver 3. forget the network and join again 4. turn off power saving 5. move closer. Share with your friends!', 'facebook'), true);
});

test('replied before: remembered for good, marked in a later search, not counted for the lead goal', () => inTemp((dir) => {
  review.rememberReplied({ kind: 'post', url: 'https://www.reddit.com/r/x/comments/1/usb_wifi/', text: 'USB wifi adapter for my PC?', platform: 'reddit', how: 'posted' }, { dir, now: '2026-12-02T10:00:00.000Z' });
  review.rememberReplied({ kind: 'comment', text: 'I need one but I live far from town', platform: 'tiktok', how: 'sent' }, { dir, now: '2026-12-02T11:00:00.000Z' });
  // put in the box again later: a reply marked posted stays posted
  review.rememberReplied({ kind: 'post', url: 'https://www.reddit.com/r/x/comments/1/usb_wifi/', text: 'USB wifi adapter for my PC?', platform: 'reddit', how: 'sent' }, { dir, now: '2026-12-02T12:00:00.000Z' });
  // a reply remembered for drafting before replied.json existed counts too
  fs.writeFileSync(path.join(dir, 'llama-memory.json'), JSON.stringify({ judged: [], replies: [{ key: coach.keyOf({ url: 'https://www.quora.com/Which-USB-adapter' }), post: 'Which USB adapter?', reply: 'r', platform: 'quora', at: '2026-11-29T10:00:00.000Z' }] }));
  const run = { at: '2026-12-03T10:00:00.000Z', posts: [
    { id: 'p1', platform: 'reddit', url: 'https://www.reddit.com/r/x/comments/1/usb_wifi', text: 'USB wifi adapter for my PC?', asks: true },
    { id: 'p2', platform: 'quora', url: 'https://www.quora.com/Which-USB-adapter', text: 'Which USB adapter?', asks: true },
    { id: 'p3', platform: 'reddit', url: 'https://www.reddit.com/r/x/comments/3/', text: 'Which Bluetooth dongle?', asks: true },
    { id: 'p4', platform: 'tiktok', url: 'https://www.tiktok.com/@shop/video/1', text: 'USB WiFi adapters in stock' }],
  leads: [{ id: 'c1', postId: 'p4', platform: 'tiktok', text: 'I need one but I live far from town' }, { id: 'c2', postId: 'p4', platform: 'tiktok', text: 'price pls' }] };
  const m = review.markReplied(run, dir);
  assert.deepEqual(m.posts.map((p) => p.replied || null), [{ at: '2026-12-02', how: 'posted' }, { at: '2026-11-29', how: 'posted' }, null, null]);
  assert.deepEqual(m.leads.map((l) => l.replied || null), [{ at: '2026-12-02', how: 'sent' }, null]);
  assert.equal(review.leadCount(m), 2, 'p3 and c2 only');
  // a reply made during this search is not "before"
  assert.equal(review.markReplied({ ...run, at: '2026-11-01T00:00:00.000Z' }, dir).posts[0].replied, undefined);
  const lines = []; review.runListing(m, (l) => lines.push(l));
  assert.match(lines.find((l) => /^\s+p1 /.test(l)), /YOU REPLIED BEFORE \(2026-12-02\): not counted as a new lead/);
  assert.match(lines.find((l) => /^\s+c1 /.test(l)), /YOU PUT A REPLY IN ITS BOX BEFORE \(2026-12-02; MAYBE POSTED\)/);
  // saveRun marks the run it saves (in leadfinder/ of the folder the script runs in)
  assert.equal(review.saveRun(run).posts[0].replied.how, 'posted');
  // the reply desk carries the mark
  assert.deepEqual(desk.deskItems(m).get('p1').replied, { at: '2026-12-02', how: 'posted' });
  assert.equal(desk.deskItems(m).get('c1').replied.how, 'sent');
}));

test('the reply desk remembers the user\'s replies: marked posted, or put in the reply box', () => {
  assert.match(src, /rememberReplied\(\{ kind: it\.kind, url: it\.url, text: it\.text, platform: it\.platform, how: 'posted' \}\)/);
  assert.match(src, /if \(r\?\.ok && !missed\) rememberReplied\(\{ kind: it\.kind, url: it\.url, text: it\.text, platform: it\.platform, how: 'sent' \}\)/);
});

test('reply box: the text must stay in it (Reddit swaps its box), TikTok typed key by key with its Post button checked', () => {
  assert.match(src, /const stays = async \(\) => \{ for \(const ms of \[900, 1400, 1800\]\)/);
  assert.match(src, /for \(let t = 0; !held && t < 2; t\+\+\)/);
  assert.match(src, /if \(KEYED\.has\(it\.platform\)\) await replyTab\.keyboard\.type\(line/);
  assert.ok(desk.KEYED.has('tiktok'));
  assert.match(src, /Post button has not turned on/);
});

test('TikTok\'s Post button: on, off or not known', { skip: !exe }, async () => {
  const browser = await require('puppeteer-core').launch({ headless: true, executablePath: exe });
  try {
    const p = await browser.newPage();
    await p.setContent('<div data-e2e="comment-input"><div contenteditable="true">Nice</div></div><div data-e2e="comment-post" aria-disabled="true" style="width:40px;height:20px">Post</div>');
    assert.equal(await p.evaluate(desk.postButtonReady, 'tiktok'), false);
    await p.evaluate(() => document.querySelector('[data-e2e="comment-post"]').setAttribute('aria-disabled', 'false'));
    assert.equal(await p.evaluate(desk.postButtonReady, 'tiktok'), true);
    assert.equal(await p.evaluate(desk.postButtonReady, 'reddit'), null);
    await p.setContent('<p>no button</p>');
    assert.equal(await p.evaluate(desk.postButtonReady, 'tiktok'), null);
  } finally { await browser.close(); }
});

test('reply desk page: a post replied to before is marked in the list and on the desk', { skip: !exe }, async () => {
  const run = { at: '2026-12-03T10:00:00.000Z', posts: [{ id: 'p1', platform: 'reddit', text: 'USB Wi-Fi adapter for my PC?', url: 'https://www.reddit.com/r/x/comments/1/', replied: { at: '2026-12-02', how: 'posted' } }], leads: [], lines: [], report: [] };
  const items = Object.fromEntries(desk.deskItems(run));
  const state = { run, items, desk: { selected: ['p1'], items: { p1: { text: 'x', drafts: [], status: 'todo', flags: [] } }, mode: 'manual', ai: 'agent' }, closed: false };
  const server = await desk.startDesk(() => ({ ...state, now: Date.now() }), async () => ({ ok: true }));
  const browser = await require('puppeteer-core').launch({ headless: true, executablePath: exe });
  try {
    const p = await browser.newPage();
    await p.goto(server.url('results'));
    await p.waitForSelector('.rb');
    assert.match(await p.$eval('.rb', (e) => e.innerText), /You replied to this before \(2026-12-02\)/);
    await p.goto(server.url('reply'));
    await p.waitForSelector('#editor .warn');
    assert.match(await p.$eval('#editor', (e) => e.innerText), /You replied to this before \(2026-12-02\)\. Check your earlier reply/);
  } finally { await browser.close(); await server.close(); }
});

test('Quora: a dead date filter is skipped after two empty searches; Facebook groups with only old posts are left; no negative wait', () => {
  assert.match(src, /plat\.datedDead >= 2 && !j\.anyTime && !j\.again && !isFeed\(j\)\) \{ j\.anyTime = true; j\.direct = true; \}/);
  assert.match(src, /if \(!j\.anyTime \|\| j\.direct\) plat\.searches\+\+/);
  assert.equal(cb.oldGroup({ searches: 3, posts: 0, old: 40 }), true);
  assert.equal(cb.oldGroup({ searches: 3, posts: 1, old: 40 }), false, 'a new post keeps it');
  assert.equal(cb.oldGroup({ searches: 2, posts: 0, old: 60 }), false, 'too few searches');
  assert.equal(cb.oldGroup({ searches: 5, posts: 0, old: 10 }), false, 'too few posts to tell');
  assert.match(src, /setTimeout\(r, Math\.max\(0, Number\(ms\) \|\| 0\)\)/);
});
