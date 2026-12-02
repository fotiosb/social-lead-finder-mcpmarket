// The fixes after live test 9: keyword and group order, platform order, Quora's year, other
// sellers' posts, dates, the grouped report, area-agnostic replies, the form's new controls.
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
const draft = await import(pathToFileURL(path.join(SCRIPTS, 'draft.js')).href);
const desk = await import(pathToFileURL(path.join(SCRIPTS, 'desk.js')).href);
const la = await import(pathToFileURL(path.join(SCRIPTS, 'local-agent.js')).href);
const exe = ['C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome', '/usr/bin/chromium'].find((p) => fs.existsSync(p));
const G = (id) => `https://www.facebook.com/groups/${id}/`;

test('facebook: keywords and groups are mixed from the start, the first keywords still first', () => {
  const kws = ['wifi usb adapter', 'bluetooth usb adapter', 'usb wifi antenna'];
  // (each group's newest posts come first since live test 10: live10.test.mjs)
  const jobs = cb.jobsFor(['facebook'], kws, {}, { groups: [G('a'), G('b'), G('c'), G('d')].join(',') }).filter((j) => !j.feed);
  const first5 = jobs.slice(0, 5).map((j) => `${kws.indexOf(j.kw)}${j.group.slice(-2, -1)}`);
  assert.deepEqual(first5, ['0a', '0b', '1a', '0c', '1b'], 'no longer one keyword through every group before the next');
  assert.equal(jobs.length, 12, 'every keyword in every group, once');
  assert.equal(new Set(jobs.map((j) => `${j.kw}|${j.group}`)).size, 12);
  assert.ok(jobs.every((j) => !('d' in j) && !('k' in j)), 'no sorting keys left on the jobs');
});

test('platform order: the most results first, or the user\'s own order; saved yields break no ties wrongly', () => {
  const plats = ['facebook', 'quora', 'tiktok'];
  assert.deepEqual(cb.orderPlatforms(plats, { mode: 'yield', before: { tiktok: 2, facebook: 0, quora: 0 } }), ['tiktok', 'facebook', 'quora'], 'TikTok gave the leads last time: first');
  assert.deepEqual(cb.orderPlatforms(plats, { mode: 'yield', now: { quora: 3 }, before: { tiktok: 2 } }), ['quora', 'facebook', 'tiktok'], 'this search\'s results count first; a platform not searched last time is tried before one that gave little');
  assert.deepEqual(cb.orderPlatforms(plats, { mode: 'mine', order: ['quora', 'tiktok', 'facebook'], before: { facebook: 9 } }), ['quora', 'tiktok', 'facebook'], 'the user\'s order, whatever the yields');
  assert.deepEqual(cb.orderPlatforms(plats, { mode: 'yield', order: ['tiktok', 'quora', 'facebook'] }), ['tiktok', 'quora', 'facebook'], 'no yields yet: the user\'s order');
  assert.equal(cb.orderOf(['tiktok', 'nope'])[0], 'tiktok', 'the saved order first');
  assert.ok(!cb.orderOf(['nope']).includes('nope'), 'unknown platforms left out');
  assert.equal(cb.orderOf(['tiktok']).length, new Set(cb.orderOf(['tiktok'])).size, 'every platform once');
  const run = { posts: [{ platform: 'quora' }, { platform: 'quora' }], leads: [{ platform: 'tiktok' }] };
  assert.deepEqual(cb.runYield(run), { quora: 2, tiktok: 1 });
});

test('quora is searched over a year at least; the others over the chosen window', () => {
  assert.equal(cb.platformDays('quora', 30), 365);
  assert.equal(cb.platformDays('quora', 400), 400);
  assert.equal(cb.platformDays('tiktok', 30), 30);
  assert.match(cb.searchUrl('quora', 'usb wifi adapter', cb.platformDays('quora', 30)), /time=year/);
});

test('groups to find: 0 to 20, 0 means none, nonsense keeps the default', () => {
  assert.equal(cb.groupsOf(0), 0); assert.equal(cb.groupsOf('0'), 0);
  assert.equal(cb.groupsOf(7), 7); assert.equal(cb.groupsOf(99), 20);
  assert.equal(cb.groupsOf(undefined), 5); assert.equal(cb.groupsOf('x'), 5); assert.equal(cb.groupsOf(-3), 5);
});

test('quick ideas: no "selling …" keywords from the products', () => {
  assert.equal(pr.sellerless('selling Wi-Fi usb adapter'), 'Wi-Fi usb adapter');
  assert.equal(pr.sellerless('We sell latest Bluetooth version USB adapters'), 'latest Bluetooth version USB adapters');
  assert.equal(pr.sellerless('supplier of strong signal Wi-Fi USB adapters'), 'strong signal Wi-Fi USB adapters');
  assert.equal(pr.sellerless('used cars for sale'), 'used cars');
  assert.equal(pr.sellerless('coffee shop'), 'coffee shop', 'a shop people look for stays');
  const ideas = pr.quickIdeas({ description: 'Strong signal USB Wi-Fi adapters and latest Bluetooth version USB adapters', offerings: ['selling Wi-Fi usb adapter', 'selling Bluetooth USB adapter'] }).map((x) => x.keyword);
  assert.ok(ideas.length > 4);
  assert.ok(ideas.every((k) => !/\bsell/i.test(k)), ideas.join(' | '));
  assert.ok(ideas.includes('best wi-fi usb adapter'));
});

const RUN = () => ({
  posts: [{ id: 'p1', platform: 'tiktok', url: 'https://www.tiktok.com/@shop/video/1', text: 'USB Wi-Fi adapter 1300Mbps, order now', author: 'shop' },
    { id: 'p2', platform: 'quora', url: 'https://www.quora.com/Which-USB-WiFi-adapter', text: 'Which USB Wi-Fi adapter is best?' }],
  leads: [{ id: 'c1', postId: 'p1', platform: 'tiktok', text: 'How much? Do you deliver to Kampala?', postedAt: '1793720520' }, { id: 'c2', postId: 'p1', platform: 'tiktok', text: 'price?' }],
  dropped: { posts: [], leads: [] }, droppedItems: { posts: [], leads: [] }, lines: [],
});

test("another seller's post: --sellers drops the post and keeps its comment leads, marked; --drop takes them along", () => {
  const kept = review.dropFromRun(RUN(), [], { remember: false, sellers: ['p1'] });
  assert.deepEqual(kept.posts.map((p) => p.id), ['p2']);
  assert.deepEqual(kept.leads.map((l) => [l.id, l.onSeller]), [['c1', true], ['c2', true]]);
  assert.equal(kept.droppedItems.posts[0].why, 'seller');
  assert.equal(review.postOf(kept, 'p1').text, 'USB Wi-Fi adapter 1300Mbps, order now', 'the post is still found for its leads');
  const gone = review.dropFromRun(RUN(), ['p1'], { remember: false });
  assert.deepEqual(gone.leads, [], 'a post dropped as off-topic takes its leads with it');
  assert.equal(review.postOf(gone, 'p1'), null);
  const one = review.dropFromRun(RUN(), ['c2'], { remember: false, sellers: ['p1'] });
  assert.deepEqual(one.leads.map((l) => l.id), ['c1'], 'a lead dropped itself still goes');
  assert.throws(() => review.dropFromRun(RUN(), [], { remember: false, sellers: ['c1'] }), /post ids/);
  // the pages and the desk find the post and say where the reply goes
  const html = review.leadsHtml(kept);
  assert.match(html, /on another seller&#39;s post|on another seller's post/);
  assert.match(html, /the seller may delete it/);
  assert.match(html, /2026-11-03/, 'the epoch date is shown as a date');
  const items = desk.deskItems(kept);
  assert.equal(items.get('c1').onSeller, true);
  assert.equal(items.get('c1').parentText, 'USB Wi-Fi adapter 1300Mbps, order now');
  assert.match(draft.userPrompt({ ...items.get('c1'), kind: 'comment' }, 'Direct: answer'), /another seller's post/);
  // listing for the AI agent
  const out = []; review.runListing(kept, (l) => out.push(l));
  assert.ok(out.some((l) => /c1 on p1 .*on another seller's post/.test(l)), out.join('\n'));
});

test('dates: epoch seconds or milliseconds, as numbers or text, become YYYY-MM-DD', () => {
  assert.equal(review.dateOf('1793720520'), '2026-11-03');
  assert.equal(review.dateOf(1793720520000), '2026-11-03');
  assert.equal(review.dateOf('2026-11-20T10:00:00Z'), '2026-11-20');
  assert.equal(review.dateOf('3 days ago'), '3 days ago');
  assert.equal(review.dateOf(''), '');
});

test('the report: one group per round, one bullet per platform, the notes under it', () => {
  const g = review.reportGroups([
    'Facebook: 0 new posts from 5 of 198 searches (moved on after 10 minutes without a new post); 5 off-topic left out; 8 older than 30 days left out',
    'TikTok: comments read on 2 of 2 posts with replies: 15 comments, 2 potential leads',
    'Round 2: Quora: not searched (the time limit was reached)',
  ]);
  assert.deepEqual(g.map((x) => x.title), ['Round 1', 'Round 2']);
  assert.deepEqual(g[0].items[0], { head: 'Facebook', text: '0 new posts from 5 of 198 searches (moved on after 10 minutes without a new post)', notes: ['5 off-topic left out', '8 older than 30 days left out'] });
  assert.equal(g[0].items[1].head, 'TikTok comments');
  assert.equal(review.reportGroups(['Quora: 3 new posts'])[0].title, '', 'one round: no round heading');
  const html = review.reportHtml(['Facebook: 2 new posts; 1 off-topic left out']);
  assert.match(html, /<ul class="rl"><li><b>Facebook:<\/b> 2 new posts<ul><li>1 off-topic left out<\/li><\/ul><\/li><\/ul>/);
  const sum = cb.roundSummary({ result: { total: 0, leads: [], lines: ['Round 2: TikTok: 1 new post'], groupsFound: [{ url: G('wifi'), name: 'WiFi help', meta: 'Public · 12K members' }] }, review: 'agent' });
  assert.equal(sum.report[0].title, 'Round 2');
  assert.equal(sum.groups[0].name, 'WiFi help');
  assert.match(sum.groupsNote, /press Join yourself/);
  assert.match(sum.groupsNote, /asks questions before joining is left for you/);
});

test('area-agnostic: an area saved in an older setup is not used once the form has been used', () => {
  assert.equal(draft.searchArea({ business: { location: 'Leeds' }, lastSearch: { area: '' } }), '');
  assert.equal(draft.searchArea({ business: { location: 'Leeds' }, lastSearch: { area: 'Kampala, Uganda' } }), 'Kampala, Uganda');
  assert.equal(draft.searchArea({ business: { location: 'Leeds' } }), 'Leeds', 'without the form, the setup\'s own area');
  const s = { business: { description: 'USB Wi-Fi adapters', location: 'Leeds' }, offerings: [], reply: {}, area: '' };
  assert.doesNotMatch(draft.systemPrompt(s), /Leeds/);
  assert.match(draft.systemPrompt({ ...s, area: 'Kampala' }), /Area: Kampala/);
});

test("Llama: another seller's post with leads in its comments is a --sellers, not a drop", async () => {
  const posts = [{ id: 'p1', platform: 'tiktok', text: 'USB Wi-Fi adapter 1300Mbps, order now' }, { id: 'p2', platform: 'tiktok', text: 'Our new Bluetooth adapters are in stock' }];
  const leads = [{ id: 'c1', postId: 'p1', platform: 'tiktok', text: 'How much?' }];
  const ask = async (s, msgs) => {
    const ids = [...msgs[1].content.matchAll(/"id": "([pc]\d+)"|\bid[:=]\s*"?([pc]\d+)/g)].map((m) => m[1] || m[2]);
    const all = [...new Set(ids.length ? ids : ['p1', 'p2', 'c1'])];
    return JSON.stringify({ items: all.map((id) => (id.startsWith('p') ? { id, who: 'seller', about: 'this', asks: 'no' } : { id, who: 'customer', about: 'this', asks: 'yes' })) });
  };
  const r = await la.llamaReview({ llm: { model: 'm', baseUrl: 'http://127.0.0.1:1' } }, { context: 'USB Wi-Fi adapters', posts, leads, postsById: { p1: posts[0], p2: posts[1] } },
    { ask, log: null, memory: { decisions: [], replies: [] }, ready: async () => ({ ok: true }), briefCache: false });
  assert.deepEqual(r.sellers, ['p1'], 'its comments hold a lead: the post goes, the lead stays');
  assert.deepEqual(r.drop, ['p2']);
});

test('form: Remove all for keywords and products, a new subject unticks the old keywords and groups, groups to find, platform order', { skip: !exe }, async () => {
  const form = await import(pathToFileURL(path.join(SCRIPTS, 'form.js')).href);
  const submitted = [];
  const state = { phase: 'choose', platforms: [
    { id: 'facebook', name: 'Facebook', loggedIn: true, risky: false, riskAccepted: true, source: 'browser', choice: 'search', note: '' },
    { id: 'quora', name: 'Quora', loggedIn: true, risky: false, riskAccepted: true, source: 'browser', choice: 'search', note: '' },
    { id: 'tiktok', name: 'TikTok', loggedIn: true, risky: false, riskAccepted: true, source: 'browser', choice: 'search', note: '' }],
  keywords: ['endpoint protection', 'EDR'], selectedKeywords: ['endpoint protection', 'EDR'], days: 30, pace: 'normal', paces: cb.PACES, scrolls: 4, perPlatform: 25, idleMinutes: 10, comments: true,
  leadTarget: 0, maxHours: 3, limits: { perPlatformMax: 200, idleMax: 60, goalMax: 500, hoursMax: 24 }, groups: [G('PaloAltoTraps')], area: '', areaMode: 'first', areaSearch: false,
  groupsToFind: 5, orderMode: 'yield', platformOrder: cb.orderOf([]), platformYield: { tiktok: 2 },
  profile: { name: '', description: 'A low-cost endpoint protection system and consultancy', leads: '', offerings: ['Endpoint Protection'] }, profileLimits: pr.LIMITS };
  const f = await form.startForm(state, { onAction() {}, onSubmit(c) { submitted.push(c); return { ok: true }; } });
  const browser = await require('puppeteer-core').launch({ headless: true, executablePath: exe, defaultViewport: { width: 1000, height: 1400 } });
  try {
    const p = await browser.newPage(); const errors = []; p.on('pageerror', (e) => errors.push(e.message));
    await p.goto(f.url); await p.waitForSelector('#kws');
    const chips = () => p.$$eval('#kws .chip', (n) => n.map((x) => x.innerText.trim()));
    const center = (sel) => p.$eval(sel, (e) => e.scrollIntoView({ block: 'center' }));
    // a new subject: the old keywords and groups go out, Undo brings the keywords back
    await center('#pdesc');
    await p.$eval('#pdesc', (e) => { e.value = ''; });
    await p.click('#pdesc'); await p.keyboard.type('Strong signal USB Wi-Fi adapters and latest Bluetooth version USB adapters');
    await p.click('h1');
    assert.deepEqual(await chips(), [], 'old keywords taken out');
    assert.match(await p.$eval('#kwreset', (e) => e.textContent), /2 keywords of your last search were taken out/);
    assert.equal(await p.$eval('#groups', (e) => e.value), '', 'old groups taken out');
    await center('#kwundo'); await p.click('#kwundo');
    assert.deepEqual(await chips(), ['endpoint protection', 'EDR'], 'Undo brings them all back');
    // Remove all keywords, and products
    await center('#kwclear'); await p.click('#kwclear');
    assert.deepEqual(await chips(), []);
    await center('#offerclear'); await p.click('#offerclear');
    assert.equal(await p.$eval('#poffer', (e) => e.value), '');
    // the platform order: last time's yields shown; My order with up/down buttons
    assert.match(await p.$eval('#porder', (e) => e.innerText), /TikTok \(2 last time\)/);
    await p.click('input[name="ordermode"][value="mine"]');
    const order = () => p.$$eval('#porder li', (n) => n.map((x) => x.firstChild.textContent.trim()));
    const before = await order();
    await p.click(`#porder button[data-mv="1"][data-id="${before[0] === 'Facebook' ? 'facebook' : before[0].toLowerCase()}"]`);
    const after = await order();
    assert.deepEqual(after, [before[1], before[0], ...before.slice(2)]);
    // groups to find: a number box; Start sends it with the order
    await center('#extra'); await p.click('#extra'); await p.keyboard.type('usb wifi adapter,');
    await p.$eval('#gfind', (e) => { e.value = '3'; e.dispatchEvent(new Event('input', { bubbles: true })); });
    assert.match(await p.$eval('#sum', (e) => e.textContent), /finds 3 new public Facebook groups/);
    assert.equal(await p.$('#fbdisc'), null, 'no more "Find public groups" button: they are found when the search starts');
    await p.click('#start'); await new Promise((r) => setTimeout(r, 400));
    assert.equal(submitted.length, 1);
    assert.equal(submitted[0].groupsToFind, 3);
    assert.equal(submitted[0].orderMode, 'mine');
    assert.deepEqual(submitted[0].platformOrder.slice(0, 3), after.map((n) => n.toLowerCase()));
    assert.deepEqual(errors, []);
  } finally { await browser.close(); await f.close(); }
});
