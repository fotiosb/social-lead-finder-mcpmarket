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
