// The MCP Market collectors: browser choice, login checks, search links, page readers
// (run in a real headless browser against sample pages served at the real addresses),
// the platforms' own page data, the optional ScrapeCreators mapping, and ranking of it all.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { ROOT, SCRIPTS, workspace, run, readQueue, BEAUTY } from './helpers.mjs';

const cb = await import(pathToFileURL(path.join(SCRIPTS, 'collect-browser.js')).href);
const api = await import(pathToFileURL(path.join(SCRIPTS, 'collect-api.js')).href);
const require = createRequire(path.join(ROOT, 'package.json'));
const exe = ['C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome', '/usr/bin/chromium'].find((p) => fs.existsSync(p));

/** Loads `html` as if it came from `url`, then runs `fn` in that page. */
async function inPage(url, html, fn) {
  const pp = require('puppeteer-core');
  const browser = await pp.launch({ headless: true, executablePath: exe });
  try {
    const page = await browser.newPage();
    await page.setRequestInterception(true);
    page.on('request', (r) => (r.isNavigationRequest() ? r.respond({ status: 200, contentType: 'text/html', body: html }) : r.abort()));
    await page.goto(url);
    return await page.evaluate(fn);
  } finally { await browser.close(); }
}

// ------------------------------------------------------------ browser choice ----
test('browserKind: Windows ProgIds, macOS bundle ids and Linux desktop names', () => {
  assert.equal(cb.browserKind('ChromeHTML'), 'chrome');
  assert.equal(cb.browserKind('MSEdgeHTM'), 'edge');
  assert.equal(cb.browserKind('BraveHTML'), 'brave');
  assert.equal(cb.browserKind('FirefoxURL-308046B0AF4A39CB'), 'firefox');
  assert.equal(cb.browserKind('com.apple.safari'), 'safari');
  assert.equal(cb.browserKind('com.microsoft.edgemac'), 'edge');
  assert.equal(cb.browserKind('chromium-browser.desktop'), 'chromium');
  assert.equal(cb.browserKind('google-chrome.desktop'), 'chrome');
  assert.equal(cb.browserKind(''), null);
});

test('chooseBrowser: the default browser when it can be driven, else an installed Chromium browser, said plainly', () => {
  const have = (...paths) => (p) => paths.includes(p);
  const chromeWin = cb.browserPaths('chrome', 'win32')[1];
  const edgeWin = cb.browserPaths('edge', 'win32')[0];
  let r = cb.chooseBrowser({ defaultKind: 'edge', exists: have(chromeWin, edgeWin), platform: 'win32' });
  assert.equal(r.kind, 'edge');
  assert.match(r.note, /default browser, Edge, in a separate window/);
  r = cb.chooseBrowser({ defaultKind: 'firefox', exists: have(edgeWin), platform: 'win32' });
  assert.equal(r.kind, 'edge');
  assert.match(r.note, /Firefox\) can't be driven by this tool, so using Edge/);
  r = cb.chooseBrowser({ wanted: 'chrome', defaultKind: 'edge', exists: have(chromeWin, edgeWin), platform: 'win32' });
  assert.equal(r.exe, chromeWin);
  assert.throws(() => cb.chooseBrowser({ defaultKind: 'safari', exists: () => false, platform: 'darwin' }), /No Chrome, Edge/);
  assert.throws(() => cb.chooseBrowser({ wanted: 'netscape', exists: () => false }), /--browser must be/);
});

test('hasLogin: the platform session cookie, on its own domain, not expired', () => {
  const now = Date.now();
  const cookies = [
    { name: 'reddit_session', domain: '.reddit.com', value: 'abc', expires: now / 1000 + 3600 },
    { name: 'sessionid', domain: '.tiktok.com', value: 'x', expires: now / 1000 - 10 }, // expired
    { name: 'sessionid', domain: 'evil-instagram.com.example', value: 'x', expires: -1 },
    { name: 'li_at', domain: '.www.linkedin.com', value: 'x', expires: -1 },
  ];
  assert.equal(cb.hasLogin(cookies, 'reddit', now), true);
  assert.equal(cb.hasLogin(cookies, 'tiktok', now), false);
  assert.equal(cb.hasLogin(cookies, 'instagram', now), false);
  assert.equal(cb.hasLogin(cookies, 'linkedin', now), true);
  assert.equal(cb.hasLogin(cookies, 'x', now), false);
  assert.equal(cb.hasLogin(cookies, 'quora', now), false, 'no Quora login token');
  // Quora: its login token (m-lat); the visitor cookies every browser gets (m-b) do not count
  assert.equal(cb.hasLogin([{ name: 'm-b', domain: '.quora.com', value: 'v', expires: -1 }], 'quora', now), false);
  assert.equal(cb.hasLogin([{ name: 'm-lat', domain: '.quora.com', value: 'token', expires: now / 1000 + 3600 }], 'quora', now), true);
});

test('searchUrl: each platform, with its date filter', () => {
  const now = Date.parse('2026-11-16T12:00:00Z');
  assert.equal(cb.searchUrl('reddit', 'kitchen fitter', 7), 'https://www.reddit.com/search/?q=kitchen%20fitter&type=posts&sort=new&t=week');
  assert.equal(cb.searchUrl('quora', 'kitchen cost', 400), 'https://www.quora.com/search?q=kitchen%20cost&type=question');
  assert.equal(cb.searchUrl('facebook', 'fitter', 7, { group: 'https://www.facebook.com/groups/leedshomes/' }), 'https://www.facebook.com/groups/leedshomes/search/?q=fitter');
  assert.equal(cb.searchUrl('facebook', 'fitter'), 'https://www.facebook.com/search/posts/?q=fitter');
  assert.equal(cb.searchUrl('x', 'kitchen fitter', 8, { now }), 'https://x.com/search?q=kitchen%20fitter%20since%3A2026-11-08&src=typed_query&f=live');
  assert.equal(cb.searchUrl('instagram', 'KitchenRenovation'), 'https://www.instagram.com/explore/tags/kitchenrenovation/');
  assert.equal(cb.searchUrl('instagram', 'new kitchen'), 'https://www.instagram.com/explore/search/keyword/?q=new%20kitchen');
  assert.equal(cb.searchUrl('linkedin', 'office kitchen', 7), 'https://www.linkedin.com/search/results/content/?keywords=office%20kitchen&sortBy=%22date_posted%22&datePosted=%22past-week%22');
  assert.equal(cb.searchUrl('tiktok', 'kitchen renovation'), 'https://www.tiktok.com/search/video?q=kitchen%20renovation');
});

test('planPlatforms: X, Instagram and LinkedIn only with the user\'s OK', () => {
  const cfg = { platforms: ['reddit', 'x', 'linkedin'], sources: { browser: ['reddit'] } };
  assert.deepEqual(cb.planPlatforms(cfg), { platforms: ['reddit'], refused: [], skipped: [] });
  assert.deepEqual(cb.planPlatforms(cfg, { platforms: 'reddit,x' }), { platforms: ['reddit'], refused: ['x'], skipped: [] });
  assert.deepEqual(cb.planPlatforms(cfg, { platforms: 'reddit,x', 'accept-risk': true }), { platforms: ['reddit', 'x'], refused: [], skipped: [] });
  assert.deepEqual(cb.planPlatforms({ platforms: ['x'], sources: { browser: ['x'] } }), { platforms: ['x'], refused: [], skipped: [] });
});

test('planPlatforms: --skip leaves platforms out of one run', () => {
  const cfg = { platforms: ['facebook', 'quora', 'reddit', 'tiktok'] };
  assert.deepEqual(cb.planPlatforms(cfg, { skip: 'facebook,tiktok' }).platforms, ['quora', 'reddit']);
  assert.deepEqual(cb.planPlatforms(cfg, { skip: 'facebook' }).skipped, ['facebook']);
  assert.deepEqual(cb.planPlatforms(cfg, { platforms: 'reddit,facebook', skip: 'facebook' }).platforms, ['reddit']);
  assert.throws(() => cb.planPlatforms(cfg, { skip: 'myspace' }), /--skip/);
});

test('plan: --skip shows what is left out, before any window opens', async () => {
  const ws = workspace({ withRaw: false });
  try {
    await run('setup.js', ['init', ...BEAUTY, '--platforms', 'facebook,reddit'], { cwd: ws.dir });
    let r = await run('collect-browser.js', ['plan', '--skip', 'facebook'], { cwd: ws.dir });
    assert.match(r.stdout, /login is needed on: Reddit\./);
    assert.match(r.stdout, /Left out this time \(--skip\): Facebook/);
    r = await run('collect-browser.js', ['plan', '--skip', 'facebook,reddit'], { cwd: ws.dir });
    assert.match(r.stdout, /No platforms are set to use the browser/);
  } finally { ws.cleanup(); }
});

test('pace: a run is slow on purpose, and the estimate says so', () => {
  assert.ok(cb.estimateMinutes(8, 4, 4) >= 10, 'eight searches take ten minutes or more');
  assert.ok(cb.estimateMinutes(8, 4, 4, cb.PACES.slow) > cb.estimateMinutes(8, 4, 4));
  assert.ok(cb.estimateMinutes(8, 4, 4, cb.PACES.slowest) > cb.estimateMinutes(8, 4, 4, cb.PACES.slow), 'three speeds: normal, slower, slowest');
  assert.ok(cb.PACES.normal.between[0] >= 20, 'at least 20 s between searches');
});

test('mergeItems: page data and page text for the same post become one record', () => {
  const m = cb.mergeItems([
    { platform: 'x', url: 'https://x.com/a/status/1', text: 'short', comments: null },
    { platform: 'x', url: 'https://x.com/a/status/1', text: 'the longer text', comments: 3 },
    { platform: 'x', url: 'https://x.com/b/status/2', text: 'other' },
    { text: 'no url' },
  ]);
  assert.equal(m.length, 2);
  assert.deepEqual(m[0], { platform: 'x', url: 'https://x.com/a/status/1', text: 'the longer text', comments: 3 });
});

// -------------------------------------------------------- platforms' own data ----
const TIKTOK_SEARCH = { item_list: [
  { id: '7400000000000000001', desc: 'our kitchen before and after #kitchenrenovation', createTime: 1794700000, author: { uniqueId: 'homewithmaya', nickname: 'Maya' }, stats: { commentCount: 41, playCount: 120000 } },
  { id: '7400000000000000002', desc: 'no author' },
] };
const TIKTOK_COMMENTS = { comments: [{ cid: '1', text: 'how much did the whole kitchen cost??', create_time: 1794710000, user: { unique_id: 'dani_k', nickname: 'Dani' }, reply_comment_total: 0 }, { cid: '2', text: '' }], total: 2 };
const IG_TAG = { data: { top: { sections: [{ layout_content: { medias: [{ media: { code: 'Cx1AbCdEfG', taken_at: 1794600000, caption: { text: 'Shaker kitchen reveal' }, user: { username: 'oak_and_tile' }, comment_count: 18, play_count: null } }] } }] } } };
const IG_COMMENTS = { comments: [{ pk: '991', text: 'Which worktop is that and how long did fitting take?', created_at: 1794650000, user: { username: 'lena.r' }, child_comment_count: 1 }] };
const X_SEARCH = { data: { search_by_raw_query: { search_timeline: { timeline: { instructions: [{ entries: [{ content: { itemContent: { tweet_results: { result: {
  rest_id: '1857000000000000001', legacy: { full_text: 'is a handleless kitchen worth the extra cost?', created_at: 'Sat Nov 15 10:00:00 +0000 2026', reply_count: 0 },
  core: { user_results: { result: { core: { screen_name: 'jo_builds' } } } }, views: { count: '230' } } } } } }] }] } } } } };

test('page data readers: TikTok search and comments, Instagram media and comments, X search', () => {
  assert.deepEqual(cb.tiktokFromJson(TIKTOK_SEARCH), [{ platform: 'tiktok', url: 'https://www.tiktok.com/@homewithmaya/video/7400000000000000001',
    text: 'our kitchen before and after #kitchenrenovation', author: 'homewithmaya', comments: 41, views: 120000, postedAt: 1794700000 }]);
  assert.deepEqual(cb.tiktokCommentsFromJson(TIKTOK_COMMENTS), [{ id: '1', text: 'how much did the whole kitchen cost??', author: 'dani_k', postedAt: 1794710000, comments: 0 }]);
  const ig = cb.instagramFromJson(IG_TAG);
  assert.equal(ig.length, 1);
  assert.equal(ig[0].url, 'https://www.instagram.com/p/Cx1AbCdEfG/');
  assert.equal(ig[0].comments, 18);
  assert.equal(cb.instagramCommentsFromJson(IG_COMMENTS)[0].author, 'lena.r');
  assert.deepEqual(cb.tweetsFromJson(X_SEARCH), [{ platform: 'x', url: 'https://x.com/jo_builds/status/1857000000000000001', text: 'is a handleless kitchen worth the extra cost?',
    author: 'jo_builds', comments: 0, views: 230, postedAt: 'Sat Nov 15 10:00:00 +0000 2026' }]);
});

// ------------------------------------------------------------- page readers ----
const skipNoBrowser = { skip: !exe && 'no Chrome/Edge' };

test('extractReddit: one record per post card, subreddit, author, comments, time', skipNoBrowser, async () => {
  const html = `<html><body><main>
    <div class="card"><a href="/r/HomeImprovement/comments/abc123/first_kitchen_renovation/">First kitchen renovation - fit it myself or pay a fitter?</a>
      <a href="/user/handy_dan/">u/handy_dan</a><faceplate-timeago ts="2026-11-15T10:00:00.000Z">20 hr. ago</faceplate-timeago>
      <a href="/r/HomeImprovement/comments/abc123/first_kitchen_renovation/">3 comments</a></div>
    <div class="card"><a href="/r/DIYUK/comments/def456/kitchen_quotes/">Are kitchen quotes always this different?</a><span>12 comments</span></div>
    <a href="/r/DIYUK/">r/DIYUK</a></main></body></html>`;
  const items = await inPage('https://www.reddit.com/search/?q=kitchen', html, cb.extractReddit);
  assert.equal(items.length, 2, JSON.stringify(items));
  assert.deepEqual(items[0], { platform: 'reddit', url: 'https://www.reddit.com/r/HomeImprovement/comments/abc123/', text: 'First kitchen renovation - fit it myself or pay a fitter?',
    group: 'r/HomeImprovement', author: 'handy_dan', comments: '3', postedAt: '2026-11-15T10:00:00.000Z' });
  assert.equal(items[1].comments, '12');
});

test('extractX: tweets with text, author, replies, views and time', skipNoBrowser, async () => {
  const html = `<html><body>
    <article data-testid="tweet"><div data-testid="User-Name"><a href="/jo_builds">Jo</a></div>
      <a href="/jo_builds/status/1857000000000000001"><time datetime="2026-11-15T10:00:00.000Z">9h</time></a>
      <div data-testid="tweetText">is a handleless kitchen worth the extra cost?</div>
      <button data-testid="reply" aria-label="2 Replies. Reply"></button><a href="/jo_builds/status/1857000000000000001/analytics" aria-label="230 views"></a></article>
    <article><a href="/x/status/1">no text</a></article></body></html>`;
  const items = await inPage('https://x.com/search?q=kitchen', html, cb.extractX);
  assert.deepEqual(items, [{ platform: 'x', url: 'https://x.com/jo_builds/status/1857000000000000001', text: 'is a handleless kitchen worth the extra cost?',
    author: 'jo_builds', comments: '2', views: '230', postedAt: '2026-11-15T10:00:00.000Z' }]);
});

test('extractLinkedIn: posts by activity id, author, company link, comments, age', skipNoBrowser, async () => {
  const html = `<html><body>
    <div data-urn="urn:li:activity:7260000000000000001">
      <span class="update-components-actor__title"><span aria-hidden="true">Priya Shah</span></span>
      <a class="update-components-actor__meta-link" href="https://www.linkedin.com/in/priya-shah?mini=1">Priya</a>
      <span class="update-components-actor__sub-description">1d • Edited</span>
      <div class="update-components-text">Looking for recommendations: we are converting our office break room into a proper kitchen in Leeds.</div>
      <span>2 comments</span></div>
    <div data-urn="urn:li:activity:7260000000000000002"><div class="update-components-text">too short</div></div></body></html>`;
  const items = await inPage('https://www.linkedin.com/search/results/content/?keywords=kitchen', html, cb.extractLinkedIn);
  assert.deepEqual(items, [{ platform: 'linkedin', url: 'https://www.linkedin.com/feed/update/urn:li:activity:7260000000000000001/',
    text: 'Looking for recommendations: we are converting our office break room into a proper kitchen in Leeds.', author: 'Priya Shah',
    authorUrl: 'https://www.linkedin.com/in/priya-shah', comments: '2', postedAt: '1d' }]);
});

test('extractTikTok, extractInstagram and extractTikTokComments', skipNoBrowser, async () => {
  const tt = await inPage('https://www.tiktok.com/search/video?q=kitchen', `<html><body>
    <div data-e2e="search_video-item"><a href="https://www.tiktok.com/@homewithmaya/video/7400000000000000001"><img alt="kitchen reveal"></a>
      <div data-e2e="search-card-video-caption">our kitchen before and after #kitchenrenovation</div><strong data-e2e="video-views">120K</strong></div></body></html>`, cb.extractTikTok);
  assert.deepEqual(tt, [{ platform: 'tiktok', url: 'https://www.tiktok.com/@homewithmaya/video/7400000000000000001', text: 'our kitchen before and after #kitchenrenovation', author: 'homewithmaya', comments: null, views: '120K' }]);
  const ig = await inPage('https://www.instagram.com/explore/tags/kitchen/', `<html><body><a href="/p/Cx1AbCdEfG/"><img alt="Shaker kitchen reveal"></a><a href="/reel/Cy2/"><img alt="x"></a></body></html>`, cb.extractInstagram);
  assert.equal(ig.length, 2);
  assert.equal(ig[1].url, 'https://www.instagram.com/p/Cy2/');
  const tc = await inPage('https://www.tiktok.com/@homewithmaya/video/1', `<html><body><div><span data-e2e="comment-username-1">Dani</span><p data-e2e="comment-level-1">how much did the whole kitchen cost??</p></div></body></html>`, cb.extractTikTokComments);
  assert.deepEqual(tc, [{ id: 'Dani:how much did the whole kitchen cost??', text: 'how much did the whole kitchen cost??', author: 'Dani' }]);
});

test('comment readers: Reddit, Quora answers, Facebook and LinkedIn comments on a post page', skipNoBrowser, async () => {
  const rd = await inPage('https://www.reddit.com/r/DIYUK/comments/abc/kitchen/', `<html><body>
    <shreddit-comment thingid="t1_a" author="sam" depth="0"><div slot="comment"><p>Who fitted yours? Need a kitchen fitter in Leeds</p></div>
      <shreddit-comment thingid="t1_b" author="[deleted]" depth="1"><div slot="comment"><p>Try the council list</p></div></shreddit-comment></shreddit-comment>
    <shreddit-comment thingid="t1_c" author="x" depth="0"><div slot="comment"></div></shreddit-comment></body></html>`, cb.extractRedditComments);
  assert.deepEqual(rd.map((c) => [c.id, c.author, c.depth]), [['t1_a', 'sam', 0], ['t1_b', null, 1]]);
  assert.match(rd[0].text, /^Who fitted yours\?/);
  assert.ok(!rd[0].text.includes('council'), 'a reply is not part of its parent');
  const qa = await inPage('https://www.quora.com/How-much-is-a-new-kitchen', `<html><body>
    <div class="dom_annotate_question_answer_item_0"><a href="/profile/Sam-Lee">Sam Lee</a><a href="/How-much-is-a-new-kitchen/answer/Sam-Lee">Answered</a>
      <div class="spacing_log_answer_content">Around 8k for ours, does anyone know a fitter in York?</div><span>3 comments</span></div></body></html>`, cb.extractQuoraAnswers);
  assert.equal(qa.length, 1);
  assert.equal(qa[0].author, 'Sam Lee');
  assert.equal(qa[0].url, 'https://www.quora.com/How-much-is-a-new-kitchen/answer/Sam-Lee');
  assert.equal(qa[0].comments, '3');
  const fb = await inPage('https://www.facebook.com/groups/1/posts/2/', `<html><body>
    <div role="article" aria-label="Post"><div dir="auto">Our new kitchen</div>
      <div role="article" aria-label="Comment by Dani Ray 2 days ago"><div dir="auto">Who did your worktops? Looking for a fitter</div></div></div></body></html>`, cb.extractFacebookComments);
  assert.deepEqual(fb.map((c) => [c.author, c.text]), [['Dani Ray', 'Who did your worktops? Looking for a fitter']]);
  const li = await inPage('https://www.linkedin.com/feed/update/urn:li:activity:1/', `<html><body>
    <article class="comments-comment-entity" data-id="urn:li:comment:9"><span class="comments-comment-meta__description-title">Priya N</span>
      <div class="comments-comment-item__main-content">We need a kitchen fitter for our office canteen, any tips?</div></article></body></html>`, cb.extractLinkedInComments);
  assert.deepEqual(li.map((c) => [c.id, c.author]), [['urn:li:comment:9', 'Priya N']]);
});

test('pageWall: login pages and security checks are spotted, normal pages are not', skipNoBrowser, async () => {
  assert.equal(await inPage('https://www.instagram.com/accounts/login/?next=x', '<html><body>Log in</body></html>', cb.pageWall), 'login');
  assert.equal(await inPage('https://www.quora.com/', '<html><body><input type="password"></body></html>', cb.pageWall), 'login');
  assert.equal(await inPage('https://www.reddit.com/search/?q=x', '<html><head><title></title></head><body>You\'ve been blocked by network security.</body></html>', cb.pageWall), 'check');
  const many = Array.from({ length: 50 }, (_, i) => `<a href="/r/a/comments/${i}/">post ${i} about unusual activity</a>`).join('');
  assert.equal(await inPage('https://www.reddit.com/search/?q=x', `<html><head><title>Reddit</title></head><body>${many}</body></html>`, cb.pageWall), null);
  // a Cloudflare check box laid over a normal page full of links
  assert.equal(await inPage('https://www.quora.com/search?q=x', `<html><head><title>Quora</title></head><body>${many}<iframe src="https://challenges.cloudflare.com/cdn-cgi/challenge-platform/x" style="width:300px;height:65px"></iframe></body></html>`, cb.pageWall), 'check');
  assert.equal(await inPage('https://www.quora.com/search?q=x', `<html><head><title>Quora</title></head><body>${many}<iframe src="https://challenges.cloudflare.com/x" style="width:0;height:0"></iframe></body></html>`, cb.pageWall), null, 'a hidden one is not a check');
});

// ------------------------------------------------------------ ScrapeCreators ----
test('collect-api: requests and response mapping follow the ScrapeCreators docs', () => {
  assert.deepEqual(api.requestsFor('reddit', 'kitchen fitter', 7), [{ path: '/v1/reddit/search', params: { query: 'kitchen fitter', filter: 'posts', sort: 'new', timeframe: 'week' } }]);
  assert.equal(api.requestsFor('tiktok', 'x', 45)[0].params.date_posted, 'last-3-months');
  assert.equal(api.requestsFor('instagram', '#Kitchen Renovation', 3)[0].params.hashtag, 'kitchenrenovation');
  assert.deepEqual(api.requestsFor('facebook', 'x', 7, { groups: ['https://www.facebook.com/groups/leedshomes'] }), [{ path: '/v1/facebook/group/posts', params: { url: 'https://www.facebook.com/groups/leedshomes', sort_by: 'CHRONOLOGICAL' } }]);
  assert.deepEqual(api.requestsFor('quora', 'x'), []);

  const rd = api.mapResponse('reddit', { posts: [{ title: 'Kitchen fitter recommendations in Leeds?', selftext: 'Ours cancelled.', permalink: '/r/Leeds/comments/zz1/kitchen/', author: 'sam', subreddit: 'Leeds', num_comments: 1, created_utc: 1794700000 }] });
  assert.deepEqual(rd[0], { platform: 'reddit', url: 'https://www.reddit.com/r/Leeds/comments/zz1/kitchen/', text: 'Kitchen fitter recommendations in Leeds?\nOurs cancelled.', author: 'sam', group: 'r/Leeds', comments: 1, postedAt: 1794700000 });
  const tt = api.mapResponse('tiktok', { search_item_list: [{ aweme_info: { aweme_id: '74', desc: 'reveal', create_time: 1794700000, author: { unique_id: 'maya' }, statistics: { comment_count: 9, play_count: 100 } } }] });
  assert.equal(tt[0].url, 'https://www.tiktok.com/@maya/video/74');
  const x = api.mapResponse('x', { posts: [{ rest_id: '1', url: 'https://x.com/jo/status/1', legacy: { full_text: 'worth it?', reply_count: 0, created_at: 'Sat Nov 15 10:00:00 +0000 2026' }, views: { count: 5 } }] });
  assert.equal(x[0].author, 'jo');
  const li = api.mapResponse('linkedin', { posts: [{ url: 'https://www.linkedin.com/posts/acme_kitchen-activity-1', description: 'Anyone know a good kitchen fitter?', author: { name: 'Acme Ltd', url: 'https://www.linkedin.com/company/acme' }, commentCount: 0, datePublished: '2026-11-15T10:00:00Z' }] });
  assert.equal(li[0].authorUrl, 'https://www.linkedin.com/company/acme');
  const fb = api.mapResponse('facebook', { posts: [{ id: '1', url: 'https://www.facebook.com/groups/leedshomes/posts/1/', text: 'Can anyone recommend a kitchen fitter?', author: { name: 'Sam R.' }, commentCount: 1, publishTime: 1794700000 }] }, { group: 'https://www.facebook.com/groups/leedshomes' });
  assert.equal(fb[0].group, 'https://www.facebook.com/groups/leedshomes');
  assert.deepEqual(api.mapComments('instagram', { comments: [{ id: '5', text: 'price?', created_at: 1794700000, user: { username: 'lena' }, child_comment_count: 0 }] }), [{ id: '5', text: 'price?', author: 'lena', postedAt: 1794700000, comments: 0 }]);
});

test('collect-api: shows the credits and sends nothing without --confirm; needs the key to run', async () => {
  const ws = workspace({ withRaw: false });
  try {
    await run('setup.js', ['init', ...BEAUTY, '--platforms', 'reddit,quora,tiktok', '--api', 'scrapecreators', '--keywords', 'lip filler,botox'], { cwd: ws.dir });
    let r = await run('collect-api.js', ['search'], { cwd: ws.dir, env: { SCRAPECREATORS_API_KEY: '' } });
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /4 ScrapeCreators call\(s\), about 4 credit\(s\): reddit, tiktok/);
    assert.match(r.stdout, /Nothing was sent/);
    r = await run('collect-api.js', ['search', '--confirm'], { cwd: ws.dir, env: { SCRAPECREATORS_API_KEY: '' } });
    assert.equal(r.status, 1);
    assert.match(r.stderr, /Set the SCRAPECREATORS_API_KEY environment variable/);
  } finally { ws.cleanup(); }
});

// -------------------------------------------------------------- into ranking ----
test('browser, API and web-search results all rank, and comments count as leads', async () => {
  const ws = workspace({ withRaw: false });
  const raw = (f, v) => fs.writeFileSync(path.join(ws.lf, 'raw', f), JSON.stringify(v));
  const recent = new Date(Date.now() - 86400000).toISOString();
  try {
    await run('setup.js', ['init', ...BEAUTY, '--keywords', 'lip filler,botox', '--platforms', 'all'], { cwd: ws.dir });
    raw('reddit-browser-1.json', { source: 'collect-browser', platform: 'reddit', items: [{ platform: 'reddit', url: 'https://www.reddit.com/r/30PlusSkinCare/comments/q1/', text: 'Is lip filler worth it? Anyone recommend somewhere in Athens?', group: 'r/30PlusSkinCare', author: 'ana', comments: '2', postedAt: recent }] });
    raw('x-browser-1.json', { source: 'collect-browser', platform: 'x', items: [{ platform: 'x', url: 'https://x.com/eva/status/77', text: 'how much does botox cost for the first time?', author: 'eva', comments: 0, postedAt: recent }] });
    raw('tiktok-comments-browser-1.json', { commentsOf: { url: 'https://www.tiktok.com/@glowgirl/video/9', text: 'my lip filler journey #lipfiller', author: 'glowgirl' },
      response: { comments: [{ id: 'c1', text: 'where did you get your lip filler done and how much?', author: 'mila', postedAt: Math.floor(Date.now() / 1000) - 3600 }] } });
    raw('linkedin-web-1.json', { source: 'web-search', platform: 'linkedin', query: 'site:linkedin.com/posts "botox"', results: [{ url: 'https://www.linkedin.com/posts/nikos_botox-activity-1', title: 'Nikos on LinkedIn: Has anyone tried botox for migraines? Worth it?', snippet: 'Has anyone tried botox for migraines? Looking for advice.', date: recent }] });
    raw('instagram-scrapecreators-1.json', { source: 'scrapecreators', platform: 'instagram', items: [{ platform: 'instagram', url: 'https://www.instagram.com/p/Cx1/', text: 'lip filler before/after', author: 'clinic', comments: 30 }] });
    const r = await run('rank.js', ['ingest'], { cwd: ws.dir });
    assert.equal(r.status, 0, r.stderr);
    const q = readQueue(ws.lf).items;
    const by = (p) => q.filter((i) => i.platform === p);
    assert.equal(by('reddit')[0].group, 'r/30PlusSkinCare');
    assert.ok(by('reddit')[0].score >= 4, JSON.stringify(by('reddit')[0]));
    assert.ok(by('x')[0].score >= 4);
    const tc = by('tiktok').find((i) => i.kind === 'comment');
    assert.ok(tc && tc.score >= 4, JSON.stringify(by('tiktok')));
    assert.equal(tc.url, 'https://www.tiktok.com/@glowgirl/video/9');
    assert.ok(by('linkedin')[0], 'web-search results rank too');
    assert.ok(by('instagram').every((i) => i.score < 4), 'an Instagram post itself is not a lead');
  } finally { ws.cleanup(); }
});

test('search form: served on 127.0.0.1 with a one-time token, JSON-only actions', async () => {
  const { startForm } = await import(pathToFileURL(path.join(SCRIPTS, 'form.js')).href);
  const state = { phase: 'choose', platforms: [] };
  const got = [];
  const form = await startForm(state, { onSubmit: (c) => { got.push(c); return { ok: true }; }, onAction: (a) => { got.push(a); } });
  try {
    const u = new URL(form.url);
    assert.equal(u.hostname, '127.0.0.1');
    const token = u.searchParams.get('t');
    assert.ok(token.length >= 32);
    const base = `${u.origin}`;
    assert.equal((await fetch(`${base}/state`)).status, 403, 'no token');
    assert.equal((await fetch(`${base}/state?t=wrong`)).status, 403, 'wrong token');
    assert.deepEqual(await (await fetch(`${base}/state?t=${token}`)).json(), state);
    const page = await (await fetch(form.url)).text();
    assert.match(page, /Social Lead Finder/);
    assert.equal((await fetch(`${base}/submit?t=${token}`, { method: 'POST', body: 'choice=x', headers: { 'content-type': 'application/x-www-form-urlencoded' } })).status, 415, 'plain HTML forms from other sites are refused');
    assert.equal((await fetch(`${base}/submit?t=${token}`, { method: 'POST', body: '{}', headers: { 'content-type': 'application/json', origin: 'https://evil.example' } })).status, 403, 'other origins are refused');
    const r = await fetch(`${base}/submit?t=${token}`, { method: 'POST', body: JSON.stringify({ choice: { reddit: 'search' } }), headers: { 'content-type': 'application/json' } });
    assert.deepEqual(await r.json(), { ok: true });
    await fetch(`${base}/action?t=${token}`, { method: 'POST', body: JSON.stringify({ type: 'skip', platform: 'reddit' }), headers: { 'content-type': 'application/json' } });
    assert.deepEqual(got, [{ choice: { reddit: 'search' } }, { type: 'skip', platform: 'reddit' }]);
  } finally { await form.close(); }
});


test('commentLeads: only commenters who ask for something; rhetorical questions and advice are not leads', () => {
  const cfg = { keywords: ['kitchen fitter', 'new kitchen cost'], offerings: ['kitchen fitting'], intentPhrases: ['recommend', 'how much'], minScore: 4 };
  const post = { text: 'How much does a new kitchen installation cost in Leeds?', author: 'op' };
  const leads = cb.commentLeads('quora', post, [
    { text: 'Why are landlords viewed as hugely rich moneybags? Allow me to pose some different questions about rent.', author: 'a' },
    { text: 'Kitchen remodelling costs so much for the same reason wedding venues do.', author: 'b' },
    { text: 'How much did yours cost in the end?', author: 'c' },
    { text: 'We are planning ours too. Can anyone recommend a kitchen fitter in Leeds who does evenings? '.repeat(4), author: 'd' },
    { text: 'Long story about our holiday and the weather, but does anyone know a good hotel? '.repeat(6), author: 'e' },
  ], cfg);
  assert.deepEqual(leads.map((l) => l.author).sort(), ['c', 'd']);
});

test('facebookFromJson: posts from Facebook\'s page data (link, text, author, group, date), comments under them ignored', () => {
  const story = {
    post_id: '1470423121036052', creation_time: 1779991910,
    url: 'https://www.facebook.com/groups/188090519269325/permalink/1470423121036052/',
    actors: [{ name: 'Sam Lee' }], to: { __typename: 'Group', name: 'Leeds Home Owners' },
    comet_sections: { content: { story: { message: { text: 'Can anyone recommend a kitchen fitter in Leeds?' } } },
      feedback: { comments: { total_count: 4, edges: [{ node: { body: { text: 'x' }, comet_sections: { deep: { deeper: { message: { text: 'A comment under the post' } } } } } }] } } },
  };
  const lines = [JSON.stringify({ data: { serpResponse: { results: { edges: [{ node: { story } }] } } } }), JSON.stringify({ extensions: {} })].join('\n');
  const items = cb.facebookFromJson(cb.jsonOf(`for (;;);${lines}`));
  assert.equal(items.length, 1);
  assert.deepEqual(items[0], { platform: 'facebook', url: 'https://www.facebook.com/groups/188090519269325/posts/1470423121036052/', text: 'Can anyone recommend a kitchen fitter in Leeds?',
    author: 'Sam Lee', group: 'Leeds Home Owners', comments: 4, postedAt: new Date(1779991910 * 1000).toISOString() });
});

test('the form and the reply desk pages are valid JavaScript (a broken page shows "Loading..." forever)', async () => {
  const form = await import(pathToFileURL(path.join(SCRIPTS, 'form.js')).href);
  const desk = await import(pathToFileURL(path.join(SCRIPTS, 'desk.js')).href);
  const f = await form.startForm({ phase: 'checking' }, {});
  const d = await desk.startDesk(() => ({}), () => ({}));
  try {
    for (const url of [f.url, d.url('results')]) {
      const html = await (await fetch(url)).text();
      const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
      assert.ok(scripts.length, url);
      for (const js of scripts) assert.doesNotThrow(() => new Function(js), url);
    }
  } finally { await f.close(); await d.close(); }
});

test('firstChoice: the form remembers "Not this time" instead of falling back to web search', () => {
  const last = { platforms: ['tiktok'], notThisTime: ['reddit'] };
  assert.equal(cb.firstChoice('tiktok', { pre: last.platforms, last, source: 'browser' }), 'search');
  assert.equal(cb.firstChoice('reddit', { pre: last.platforms, last, source: 'web' }), 'skip', 'chosen "Not this time" last time');
  assert.equal(cb.firstChoice('x', { pre: last.platforms, last, source: 'web' }), 'web', 'never chosen on the form: its saved source');
  assert.equal(cb.firstChoice('reddit', { pre: [], last, source: 'web', fromCommand: true }), 'web', 'platforms named on the command start fresh');
  assert.equal(cb.firstChoice('instagram', { pre: ['instagram'], last: {}, source: 'browser' }), 'skip', 'a risky platform needs its risk accepted');
});

test('facebookGroupList: the groups the user belongs to, by name and link, without Facebook\'s own pages', async () => {
  const html = `<html><body>
    <a href="/groups/feed/">Your feed</a><a href="/groups/discover/">Discover</a><a href="/groups/joins/">Your groups</a>
    <a href="https://www.facebook.com/groups/leedshomeowners/">Leeds Home Owners</a>
    <a href="https://www.facebook.com/groups/leedshomeowners/">View group</a>
    <a href="/groups/123456789/"><span>Horsforth Community Noticeboard</span></a>
    <a href="/groups/123456789/posts/55/">a post</a>
  </body></html>`;
  const got = await inPage('https://www.facebook.com/groups/joins/', html, cb.facebookGroupList);
  assert.deepEqual(got, [
    { url: 'https://www.facebook.com/groups/leedshomeowners/', name: 'Leeds Home Owners' },
    { url: 'https://www.facebook.com/groups/123456789/', name: 'Horsforth Community Noticeboard' },
  ]);
});

test('withArea: each keyword is also searched with the first place of the area', () => {
  assert.deepEqual(cb.withArea(['kitchen fitter', 'kitchen fitter leeds'], 'Leeds, UK'), ['kitchen fitter', 'kitchen fitter leeds', 'kitchen fitter Leeds']);
  assert.deepEqual(cb.withArea(['sinks'], ''), ['sinks']);
});

test('quote marks: Facebook, TikTok and Instagram search the bare words; the log shows one pair', () => {
  assert.equal(cb.searchUrl('facebook', '"running shoes"'), 'https://www.facebook.com/search/posts/?q=running%20shoes');
  assert.equal(cb.searchUrl('tiktok', '"running shoes"'), 'https://www.tiktok.com/search/video?q=running%20shoes');
  assert.match(cb.searchUrl('quora', '"running shoes"'), /q=%22running%20shoes%22/, 'Quora keeps the exact phrase');
  assert.equal(cb.quoted('"running shoes"'), '"running shoes"');
  assert.equal(cb.quoted('sneakers'), '"sneakers"');
});

test('comments: posts with replies that showed none are named in the log, with the reason', () => {
  const p = { url: 'u' };
  assert.equal(cb.emptyNote('tiktok', [{ post: p, comments: [{ text: 'hi' }] }]), '');
  assert.match(cb.emptyNote('tiktok', [{ post: p, comments: [], empty: 'login' }, { post: p, comments: [], empty: 'login' }]), /2 posts with replies showed none \(TikTok asked to log in to see them; logging in to TikTok usually shows them\)/);
  assert.match(cb.emptyNote('tiktok', [{ post: p, comments: [], empty: 'button' }]), /1 post with replies showed none \(the comments panel did not open\)/);
  assert.equal(cb.PACE_NAMES.slowest, 'Slowest (Safest)');
});
