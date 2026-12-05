// Live test 18: the form's fixed footer (its text, Cancel and Start) grew with the out-of-sight
// explanation and covered the bottom of the search options; the page now keeps its bottom clear of it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { SCRIPTS } from './helpers.mjs';

const require = createRequire(import.meta.url);
const cb = await import(pathToFileURL(path.join(SCRIPTS, 'collect-browser.js')).href);
const review = await import(pathToFileURL(path.join(SCRIPTS, 'review.js')).href);
const pr = await import(pathToFileURL(path.join(SCRIPTS, 'profile.js')).href);
const exe = ['C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome', '/usr/bin/chromium'].find((p) => fs.existsSync(p));
const G = (id) => `https://www.facebook.com/groups/${id}/`;

test('form: the bottom of the search options is never under the footer', { skip: !exe }, async () => {
  const form = await import(pathToFileURL(path.join(SCRIPTS, 'form.js')).href);
  const P = (id, name) => ({ id, name, loggedIn: true, risky: false, riskAccepted: true, source: 'browser', choice: 'search', note: '' });
  const state = { phase: 'choose', platforms: [P('facebook', 'Facebook'), P('reddit', 'Reddit'), P('quora', 'Quora'), P('tiktok', 'TikTok'), P('instagram', 'Instagram')],
    keywords: ['usb wifi'], selectedKeywords: ['usb wifi'], days: 30, pace: 'normal', paces: cb.PACES, scrolls: 4, perPlatform: 25, idleMinutes: 10, idleBy: cb.idleByOf({}),
    widen: 'ask', quoraAnswers: true, promoNote: review.PROMO_NOTE, comments: true,
    leadTarget: 10, maxHours: 3, limits: { perPlatformMax: 200, idleMax: 60, goalMax: 100, hoursMax: 24 }, groups: [G('pchelp')], area: '', areaMode: 'first', areaSearch: false,
    groupsToFind: 5, joinGroups: true, joinMax: 3, joinLimit: 5, toJoin: [],
    orderMode: 'yield', platformOrder: cb.orderOf([]), platformYield: {},
    profile: { name: '', description: 'Quality USB Wi-Fi adapters', leads: '', offerings: ['Wi-Fi usb adapter'] }, profileLimits: pr.LIMITS };
  const f = await form.startForm(state, { onAction() {}, onSubmit() { return { ok: true }; } });
  const browser = await require('puppeteer-core').launch({ headless: true, executablePath: exe });
  try {
    for (const vp of [{ width: 1000, height: 800 }, { width: 520, height: 700 }]) {
      const p = await browser.newPage(); await p.setViewport(vp);
      await p.goto(f.url); await p.waitForSelector('#start');
      await new Promise((r) => setTimeout(r, 300));
      const m = await p.evaluate(() => {
        window.scrollTo(0, document.documentElement.scrollHeight);
        const app = document.getElementById('app'); const last = [...app.querySelectorAll('*')].filter((e) => e.offsetParent && e.getBoundingClientRect().height)
          .reduce((a, e) => Math.max(a, e.getBoundingClientRect().bottom), 0);
        return { last, footTop: document.getElementById('foot').getBoundingClientRect().top, footH: document.getElementById('foot').offsetHeight };
      });
      assert.ok(m.footH > 0, 'the footer shows');
      assert.ok(m.last <= m.footTop, `${vp.width}px: the last option (bottom ${m.last}) is above the footer (top ${m.footTop})`);
      await p.close();
    }
  } finally { await browser.close(); await f.close(); }
});

// X (late 2026): no data-testid, no <time>; posts are <article>s in a link box, text in [lang], replies on
// the Reply button's label, the time inside the post id. LinkedIn (late 2026): no ids in the page; a card's
// key is paired with its post id in the page data; results scroll inside <main>; counts on the buttons.
test('X: the new page design is read (post, text, replies, time from the id; quoted posts skipped)', { skip: !exe }, async () => {
  const browser = await require('puppeteer-core').launch({ headless: true, executablePath: exe });
  try {
    const p = await browser.newPage();
    const id = '2126110299195588829';
    await p.setContent(`<html lang="en"><body><ul>
      <li><div role="link" data-href="/sampleuser/status/${id}"><article class="flex">
        <a href="/sampleuser">Sample User</a><span>Nov 27</span>
        <div lang="en">Any good USB wifi adapter for an old desktop? Mine keeps dropping.</div>
        <div role="link" data-href="/quoted/status/2125574256104783985"><article><a href="/quoted/status/2125574256104783985">q</a><div lang="en">a quoted post inside</div></article></div>
        <button aria-label="3 Replies. Reply">3</button><a href="/sampleuser/status/${id}/analytics" aria-label="1.2K views">1.2K</a>
      </article></div></li></ul></body></html>`);
    const out = await p.evaluate(cb.extractX);
    assert.equal(out.length, 1, 'the quoted post is not a post of its own');
    assert.equal(out[0].url, `https://x.com/sampleuser/status/${id}`);
    assert.match(out[0].text, /USB wifi adapter/);
    assert.equal(out[0].comments, '3');
    assert.equal(out[0].postedAt, '2026-11-27T00:26:11.204Z');
  } finally { await browser.close(); }
});

test('LinkedIn: card keys paired with post ids from the page data; links and times from the ids', () => {
  const html = String.raw`{"id":"TranslationState-nullKeyAAAAAAAAAAAAAAAAAAAAAAA"}}},"value":{"$case":"stringValue","stringValue":"Original"}},{"key":{"key":{"value":{"$case":"id","id":"reactionState-urn:li:activity:7534495050894827520"}}}`
    + String.raw`window.push('{\"id\":\"TranslationState-nullKeyBBBBBBBBBBBBBBBBBBBBBBB\"}}},\"value\":{},{\"id\":\"reactionState-urn:li:ugcPost:7534398646986117120\"')`;
  const ids = cb.linkedInIdsFromText(html);
  assert.deepEqual(ids.map((i) => i.liUrn), ['urn:li:activity:7534495050894827520', 'urn:li:ugcPost:7534398646986117120']);
  assert.equal(cb.linkedInTime('7534495050894827520'), '2026-12-04T05:53:24.282Z');
  const dom = [{ platform: 'linkedin', url: null, liKey: 'KeyBBBBBBBBBBBBBBBBBBBBBBB', text: 'x'.repeat(30), postedAt: '1h' },
    { platform: 'linkedin', url: null, liKey: 'KeyUnknownCCCCCCCCCCCCCCC', text: 'y'.repeat(30) }];
  const linked = cb.linkedInLinks(dom, ids);
  assert.equal(linked.length, 1, 'a card whose id has not come yet waits for the next read');
  assert.equal(linked[0].url, 'https://www.linkedin.com/feed/update/urn:li:ugcPost:7534398646986117120/');
  assert.equal(linked[0].liKey, undefined);
  assert.match(linked[0].postedAt, /^2026-12-03T/);
});

test('LinkedIn: the new cards and comments are read; results scroll inside <main>', { skip: !exe }, async () => {
  const src = fs.readFileSync(path.join(SCRIPTS, 'collect-browser.js'), 'utf8');
  assert.match(src, /if \(j\.p === 'linkedin'\) dom = linkedInLinks\(dom, cap\.items\)/);
  assert.equal((src.match(/querySelectorAll\('main, \[role="main"\]'\)/g) || []).length >= 2, true, 'scrolling and the end check both use the panel');
  const browser = await require('puppeteer-core').launch({ headless: true, executablePath: exe });
  try {
    const p = await browser.newPage();
    await p.setContent(`<main><div role="listitem" componentkey="update-card-focusKeyAAAAAAAAAAAAAAAAAAAAAAAFeedType_FLAGSHIP_SEARCH">
      <a aria-label="View Jane Sample’s profile" href="https://www.linkedin.com/in/janesample/">Jane Sample</a><p>2h • </p>
      <span data-testid="expandable-text-box">Can anyone recommend a reliable Bluetooth adapter for a desktop PC?</span>
      <button aria-label="Reaction button state: no reaction">29</button><button aria-label="Comment">32</button><button aria-label="Repost">1</button>
    </div>
    <div componentkey="replaceableComment_urn:li:comment:(activity:1,2)"><a aria-label="View Sam Example’s profile" href="/in/samexample/">Sam Example</a>
      <span data-testid="expandable-text-box">We sell exactly that, happy to help.</span></div></main>`);
    const posts = await p.evaluate(cb.extractLinkedIn);
    assert.equal(posts.length, 1);
    assert.equal(posts[0].liKey, 'KeyAAAAAAAAAAAAAAAAAAAAAAA');
    assert.equal(posts[0].author, 'Jane Sample');
    assert.equal(posts[0].comments, '32');
    assert.equal(posts[0].postedAt, '2h');
    const comments = await p.evaluate(cb.extractLinkedInComments);
    assert.equal(comments.length, 1);
    assert.equal(comments[0].author, 'Sam Example');
    assert.match(comments[0].text, /happy to help/);
  } finally { await browser.close(); }
});

test('one search is capped (results seen, minutes) and each platform file is saved after every search', () => {
  const src = fs.readFileSync(path.join(SCRIPTS, 'collect-browser.js'), 'utf8');
  assert.ok(cb.SEARCH_MAX_SEEN >= 100 && cb.SEARCH_MAX_SEEN <= 300);
  assert.ok(cb.SEARCH_MAX_MIN >= 5 && cb.SEARCH_MAX_MIN <= 20);
  assert.match(src, /if \(seenRaw\.size >= SEARCH_MAX_SEEN \|\| Date\.now\(\) - opened >= SEARCH_MAX_MIN \* 60000\) \{ j\.result\.early = SEARCH_CAP_SAID; return 'end'; \}/);
  assert.match(cb.earlySaid({ fresh: 3, early: cb.SEARCH_CAP_SAID }), /next keyword gets its turn/);
  assert.match(src, /markDone\(j\); if \(!j\.anyTime \|\| j\.direct\) plat\.searches\+\+;\n\s+saveP\(p\);/);
  assert.match(src, /if \(plats\[p\]\.savedFile\) \{ try \{ fs\.writeFileSync\(plats\[p\]\.savedFile/);
});

// Live test 18g: the window was minimized while LinkedIn loaded (a minimize still under way), it came
// up in front of the user at every check by the AI agent (a closed tab gave the form tab the focus),
// and a LinkedIn thread was both on Search results (the post) and on Leads in comments (its comment).
test('window: a minimize is waited for, the round ends minimized for the AI agent check, own tab changes are not the user', () => {
  const src = fs.readFileSync(path.join(SCRIPTS, 'collect-browser.js'), 'utf8');
  assert.ok(cb.WINDOW_SETTLE_MS >= 200 && cb.WINDOW_SETTLE_MS <= 1000);
  assert.match(src, /await sleep\(WINDOW_SETTLE_MS\);\n\s+const now = \(await s\.send\('Browser\.getWindowForTarget'\)\)\.bounds;\n\s+if \(now\.windowState === 'minimized'\) await set\(\{ windowState: 'normal' \}\);/);
  assert.match(src, /if \(\(await s\.send\('Browser\.getWindowForTarget'\)\)\.bounds\.windowState === 'minimized'\) break;/);
  assert.match(src, /for \(const k of \['bringToFront', 'close'\]\)/);
  assert.match(src, /bproto\.newPage = function/);
  assert.match(src, /async function closeOtherTabs\(browser, keep\) \{\n\s+windowWatch\.ownAt = Date\.now\(\);/);
  assert.match(src, /await closeOtherTabs\(browser, formTab\); \/\/ only the form tab stays while the AI agent checks\n\s+await awayForCheck\(formTab, state\.review, opts\);/);
  assert.match(src, /if \(!userStop && !cancelled\) await awayForCheck\(formTab, run\.review, opts\);/);
  assert.equal(typeof cb.awayForCheck, 'function');
});

test('desk: each thread is listed once, and a second reply in a thread is flagged and asked about', { skip: !exe }, async () => {
  const desk = await import(pathToFileURL(path.join(SCRIPTS, 'desk.js')).href);
  const run = { at: '2026-12-05T10:00:00.000Z', posts: [
      { id: 'p1', platform: 'linkedin', text: 'Project spotlight: due diligence walk (how is that for a bumper sticker)', url: 'https://www.linkedin.com/feed/update/urn:li:activity:1/' },
      { id: 'p2', platform: 'x', text: 'need a bumper sticker that says this', url: 'https://x.com/a/status/2', asks: true },
      { id: 'p3', platform: 'x', text: 'where can I get political stickers?', url: 'https://x.com/b/status/3', asks: true }],
    leads: [{ id: 'c1', postId: 'p1', platform: 'linkedin', author: 'Sam Example', text: 'Great bumper sticker, how much?' },
      { id: 'c2', postId: 'p3', platform: 'x', author: 'kim', text: 'same, where?', url: 'https://x.com/kim/status/4' }], lines: [], report: [] };
  const items = Object.fromEntries(desk.deskItems(run));
  const state = { run, items, closed: false, desk: { selected: ['p1', 'c1'], current: 'c1', mode: 'manual', ai: 'agent',
    items: { p1: { text: 'x', drafts: [], status: 'posted', flags: [] }, c1: { text: 'y', drafts: [], status: 'todo', flags: [] } } } };
  const server = await desk.startDesk(() => ({ ...state, now: Date.now() }), async () => ({ ok: true }));
  const browser = await require('puppeteer-core').launch({ headless: true, executablePath: exe });
  try {
    const p = await browser.newPage();
    await p.goto(server.url('results'));
    await p.waitForSelector('.item');
    const ids = await p.$$eval('input[data-id]', (l) => l.map((c) => c.dataset.id));
    assert.deepEqual(ids, ['p2', 'p3'], 'p1 (asks nothing, its lead is on Leads in comments) is not listed; p3 asks, so it stays');
    assert.match(await p.$eval('#app', (e) => e.innerText), /1 post whose comments hold leads is on the Leads in comments page/);
    assert.match(await p.$eval('nav', (e) => e.innerText), /Search results \(2\)/);
    await p.goto(server.url('leads'));
    await p.waitForSelector('[data-th="c1"]');
    await p.evaluate(() => document.querySelectorAll('details.post').forEach((d) => { d.open = true; }));
    assert.match(await p.$eval('[data-th="c1"]', (e) => (e.hidden ? '' : e.textContent)), /Same thread as the post \(p1\)/);
    await p.goto(server.url('reply'));
    await p.waitForSelector('#editor .thread');
    assert.match(await p.$eval('#editor .thread', (e) => e.innerText), /You already replied in this thread: the post \(p1\)/);
    assert.match(await p.$eval('#list', (e) => e.innerText), /same thread/);
    let asked = '';
    p.on('dialog', async (d) => { asked = d.message(); await d.dismiss(); });
    await p.click('#send');
    await new Promise((r) => setTimeout(r, 300));
    assert.match(asked, /You already replied in this thread/);
    assert.doesNotMatch(await p.$eval('#editor', (e) => e.innerText), /Opening LinkedIn/, 'nothing is sent after No');
  } finally { await browser.close(); await server.close(); }
});

test('reply desk: a reply in its box is watched until it is posted (X: "Your post was sent")', { skip: !exe }, async () => {
  const desk = await import(pathToFileURL(path.join(SCRIPTS, 'desk.js')).href);
  const src = fs.readFileSync(path.join(SCRIPTS, 'collect-browser.js'), 'utf8');
  assert.match(src, /if \(r\?\.ok && !missed && start\) watchPosted\(id, replyTab, start\);/);
  assert.match(src, /if \(replyTab && !replyTab\.isClosed\(\)\) await lastLook\(replyTab\);/);
  assert.ok(cb.POSTED_WATCH_MIN >= 10 && cb.POSTED_WATCH_MS <= 5000);
  const browser = await require('puppeteer-core').launch({ headless: true, executablePath: exe });
  try {
    const p = await browser.newPage();
    await p.setContent('<div data-testid="toast" role="alert"><span>Your post was sent.</span> <a href="#">View</a></div>');
    assert.equal(await p.evaluate(desk.postedToast), true);
    await p.setContent('<div role="alert">Something went wrong. Try again.</div>');
    assert.equal(await p.evaluate(desk.postedToast), false);
  } finally { await browser.close(); }
});

test('Facebook groups: with no area, groups named after a country or region rank below the rest', async () => {
  const groups = await import(pathToFileURL(path.join(SCRIPTS, 'groups.js')).href);
  assert.equal(groups.namesPlace('Bumper Stickers Malaysia'), true);
  assert.equal(groups.namesPlace('Pinoy Car Decals'), true);
  assert.equal(groups.namesPlace('Political Bumper Stickers'), false);
  assert.equal(groups.namesPlace('Thai Food Lovers', 'thai food recipes'), false, 'a place that is part of the subject');
  const card = (name, members, perDay) => ({ url: `https://www.facebook.com/groups/${name.replace(/\W+/g, '').toLowerCase()}/`, name, meta: `Public · ${members} members · ${perDay} posts a day`, privacy: 'public' });
  const cards = [card('Bumper Stickers Malaysia', '90K', '40'), card('Bumper Sticker Collectors', '8K', '5')];
  const ranked = groups.rankGroups(cards, { terms: ['bumper sticker'] });
  assert.equal(ranked[0].name, 'Bumper Sticker Collectors', JSON.stringify(ranked.map((r) => [r.name, r.score])));
});

test('LinkedIn comments: "Load more comments" is pressed a couple of times (it only shows more)', { skip: !exe }, async () => {
  assert.equal(cb.MORE_COMMENTS_CLICKS.linkedin, 2);
  const browser = await require('puppeteer-core').launch({ headless: true, executablePath: exe });
  try {
    const p = await browser.newPage();
    await p.setContent(`<main><div id="c">4 comments</div><button onclick="document.getElementById('c').textContent='8 comments';this.remove()">Load more comments</button>
      <button>Comment</button><button>Like</button></main>`);
    assert.equal(await p.evaluate(cb.clickMoreComments), true);
    assert.equal(await p.$eval('#c', (e) => e.textContent), '8 comments');
    assert.equal(await p.evaluate(cb.clickMoreComments), false, 'no more: nothing else is pressed');
  } finally { await browser.close(); }
});
