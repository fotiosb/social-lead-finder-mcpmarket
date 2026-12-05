// The fixes after live test 11: Facebook's window on screen, a page left early still stays a while,
// Quora's search without a date range when the ranged one is empty, old Quora questions, the plan
// by each platform's own window, buy-and-sell and empty groups, seller words in saved keywords,
// TikTok adverts, Quora answers that are not buyers, the comments of sellers' posts read later,
// the platform order by results per minute, and the pages' wording.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { SCRIPTS } from './helpers.mjs';

const cb = await import(pathToFileURL(path.join(SCRIPTS, 'collect-browser.js')).href);
const review = await import(pathToFileURL(path.join(SCRIPTS, 'review.js')).href);
const rank = await import(pathToFileURL(path.join(SCRIPTS, 'rank.js')).href);
const groups = await import(pathToFileURL(path.join(SCRIPTS, 'groups.js')).href);
const pr = await import(pathToFileURL(path.join(SCRIPTS, 'profile.js')).href);
const desk = await import(pathToFileURL(path.join(SCRIPTS, 'desk.js')).href);
const G = (id) => `https://www.facebook.com/groups/${id}/`;
const DAY = 86400000;

test('facebook (and LinkedIn and X since live test 18) are searched with the window drawn (not minimized); every other platform minimized', () => {
  for (const p of ['facebook', 'linkedin', 'x']) assert.equal(cb.windowStateFor(p), 'restored');
  for (const p of ['quora', 'tiktok', 'reddit', 'instagram']) assert.equal(cb.windowStateFor(p), 'minimized');
  assert.match(cb.ON_SCREEN_NOTE, /not minimized/);
  assert.ok(cb.ON_SCREEN_RESTORES >= 1);
});

test('a results page left early still stays open about as long as a person takes to see it', () => {
  const n = cb.PACES.normal;
  for (let i = 0; i < 20; i++) {
    const ms = cb.stayMs(n);
    assert.ok(ms >= (n.load[0] + 2 * n.scroll[0] + n.read[0]) * 1000 && ms <= (n.load[1] + 2 * n.scroll[1] + n.read[1]) * 1000, String(ms));
  }
  assert.equal(cb.stayMs({ load: [0, 0], scroll: [0, 0], read: [0, 0] }), 0);
});

test('quora: the same words without the date range, after the ranged search found no results', () => {
  assert.match(cb.searchUrl('quora', 'usb wifi', 365), /type=question&time=year$/);
  assert.equal(cb.searchUrl('quora', 'usb wifi', 365, { anyTime: true }), 'https://www.quora.com/search?q=usb%20wifi&type=question');
});

test('quora: a question is old when all its answers are, or when it names a year long past and none is dated', () => {
  const now = Date.parse('2026-11-30T12:00:00Z');
  const q = { text: 'Which USB Wi-Fi adapter works on Windows 10 1903 (May 2019)?' };
  assert.equal(cb.quoraTooOld(q, [], 365, now), true, 'names 2019, no dated answers');
  assert.equal(cb.quoraTooOld(q, [{ postedAt: '2mo' }], 365, now), false, 'a recent answer: still active');
  assert.equal(cb.quoraTooOld({ text: 'Best USB Wi-Fi adapter?' }, [{ postedAt: '3y' }, { postedAt: 'Jan 5, 2021' }], 365, now), true);
  assert.equal(cb.quoraTooOld({ text: 'Best USB Wi-Fi adapter?' }, [], 365, now), false, 'nothing to go by: kept');
  assert.equal(cb.quoraTooOld({ text: 'Best adapter in 2025?' }, [], 365, now), false, 'last year is not long past');
});

test('lead goal plan: each platform by its own window, so Quora (always a year) is not searched again when the window widens', () => {
  const all = cb.jobsFor(['tiktok', 'quora'], ['usb wifi'], {}, {});
  const plan = cb.planAfter({ days: 30, jobs: {} }, all.map((j) => ({ key: `${j.p}||${j.kw}`, p: j.p, kw: j.kw, fresh: 1, why: 'end' })), 30);
  assert.equal(plan.jobs['quora||usb wifi'].days, 365);
  assert.equal(plan.jobs['tiktok||usb wifi'].days, 30);
  const q = cb.planQueue(all, { ...plan, days: 90 });
  assert.deepEqual(q.pending.map((j) => j.p), ['tiktok'], 'only TikTok is searched again in 90 days');
});

test('keyword report: words that got "no results at all" on a platform are marked, to shorten them there', () => {
  const plan = cb.planAfter({ days: 30, jobs: {} }, [
    { key: 'quora||looking for bluetooth usb adapter', p: 'quora', kw: 'looking for bluetooth usb adapter', fresh: 0, why: 'end', early: 'no results' },
    { key: 'quora||wifi adapter', p: 'quora', kw: 'wifi adapter', fresh: 0, why: 'end', early: 'nothing on-topic' },
  ], 30);
  const rep = cb.keywordReport(plan, ['looking for bluetooth usb adapter', 'wifi adapter'], ['quora']);
  assert.match(rep[0], /Quora 0 \(no results at all: try fewer, shorter words there\)/);
  assert.equal(rep[1], '  "wifi adapter": Quora 0');
  // the search without a date range found posts afterwards: not "no results"
  const again = cb.planAfter(plan, [{ key: 'quora||looking for bluetooth usb adapter', p: 'quora', kw: 'looking for bluetooth usb adapter', fresh: 2, why: 'end', anyTime: true }], 30);
  assert.doesNotMatch(cb.keywordReport(again, ['looking for bluetooth usb adapter'], ['quora'])[0], /no results/);
});

test('saved facebook groups: buy-and-sell ones (by name or address) and ones that gave nothing in many searches are taken out', () => {
  const list = [G('jblbluetoothspeakerbuyandsell'), G('123456789'), G('987654321'), G('pchelp'), G('555'), G('wifi-adapters-store')];
  const out = groups.staleGroups(list, {
    names: { [G('123456789')]: 'Bluetooth Headphones Factory', [G('pchelp')]: 'PC Help & Repair' },
    yields: { [G('987654321')]: { searches: groups.GROUP_DRY_SEARCHES, posts: 0 }, [G('pchelp')]: { searches: 30, posts: 0 }, [G('555')]: { searches: 3, posts: 0 } },
  });
  const why = Object.fromEntries(out.map((g) => [groups.groupSlug(g.url), g.why]));
  assert.deepEqual(why, { jblbluetoothspeakerbuyandsell: 'sale', 123456789: 'sale', 987654321: 'nothing', pchelp: 'nothing', 'wifi-adapters-store': 'sale' });
  assert.ok(!('555' in why), 'only a few searches so far: kept');
  // searches made while the tab was hidden don't count against a group
  const y = groups.groupYields({}, [{ p: 'facebook', group: G('a'), fresh: 0 }, { p: 'facebook', group: G('a'), fresh: 2 }, { p: 'facebook', group: G('a'), fresh: 0, hidden: true }, { p: 'quora', kw: 'x' }]);
  assert.deepEqual(y, { [G('a')]: { searches: 2, posts: 2 } });
});

test('saved keywords and products in a seller\'s words become the thing itself; the AI agent\'s too', () => {
  const r = pr.sellerlessList(['selling wi-fi usb adapter', 'best selling wi-fi usb adapter', 'best selling bluetooth usb adapter', 'usb wifi', 'top-selling usb wifi']);
  assert.deepEqual(r.list, ['wi-fi usb adapter', 'bluetooth usb adapter', 'usb wifi']);
  assert.deepEqual(r.changed, [['selling wi-fi usb adapter', 'wi-fi usb adapter'], ['best selling wi-fi usb adapter', ''], ['best selling bluetooth usb adapter', 'bluetooth usb adapter'], ['top-selling usb wifi', '']]);
  assert.deepEqual(pr.sellerlessList(['usb wifi', 'wifi dongle']).changed, [], 'nothing to change');
  assert.deepEqual(cb.changeKeywords(['usb wifi'], { add: ['selling bluetooth dongle', 'wifi antenna'] }), ['usb wifi', 'bluetooth dongle', 'wifi antenna']);
});

test('tiktok and instagram: a seller\'s caption that asks the viewer is not "asking"; a person asking still is', () => {
  for (const t of ['Struggling with WiFi on your desktop PC? This little gadget can help #tiktokmademebuyit', 'Need a compact WiFi adapter for your desktop PC? The TP-Link Nano is tiny',
    'Windows PC Bluetooth Suddenly Disappeared? Try This Quick Fix! #BluetoothFix', 'No Wifi on Your PC? Just Add This!', 'KUNG GUSTO MO ng wifi sa pc? Bilhan mo na',
    '¿Tu PC no vino con Wi-Fi? lo arreglas con esto', 'Paid partnership · which wifi adapter?', 'Best wifi adapter for pc? link in bio']) assert.equal(rank.postAsks(t, 'tiktok'), false, t);
  for (const t of ['anyone know a good wifi adapter for my pc?', 'Which USB wifi adapter works on linux?', 'Can you recommend a bluetooth dongle for pc?']) assert.equal(rank.postAsks(t, 'tiktok'), true, t);
  assert.equal(rank.postAsks('Need a compact WiFi adapter for your desktop PC? The TP-Link Nano is tiny', 'quora'), true, 'the caption rule is for short videos only');
});

test('quora answers: a lead only when the writer asks or has the same need; never advice or a seller\'s answer', () => {
  assert.equal(cb.quoraAnswerLead('Just buy any one of those USB WiFi adapters, they all work fine.'), false);
  assert.equal(cb.quoraAnswerLead('We offer the best long range adapters, contact us for prices.'), false);
  assert.equal(cb.quoraAnswerLead('Our store has a great range of adapters with free shipping.'), false);
  assert.equal(cb.quoraAnswerLead('I have the same problem with my desktop. Can anyone recommend an adapter that works?'), true);
  assert.equal(cb.quoraAnswerLead('Same problem here, my Bluetooth keeps dropping.'), true);
  const post = { text: 'Which USB Wi-Fi adapter for a desktop?' };
  const cfg = { keywords: ['usb wifi adapter'], offerings: ['usb wifi adapters'], minScore: 0 };
  assert.equal(cb.commentLeads('quora', post, [{ text: 'Just buy any one of those USB WiFi adapters, they are all fine.' }], cfg).length, 0);
});

test('the same comment text twice (a pasted answer, spam) is one lead', () => {
  const l = (t, u) => ({ platform: 'quora', post: { url: u }, comment: { text: t } });
  const out = cb.sameTextOnce([l('Use the TP-Link one, it works.', 'a'), l('Use the TP-Link one,  it works!', 'b'), l('Something else', 'b')]);
  assert.equal(out.length, 2);
});

test('comments: the busiest posts first, a round reads at most its share', () => {
  const posts = [{ url: 'a', comments: 3 }, { url: 'b', comments: 0 }, { url: 'c', comments: 78 }, { url: 'd', comments: null }, { url: 'e', comments: '1.2K' }];
  assert.deepEqual(cb.commentOrder(posts).map((p) => p.url), ['e', 'c', 'a', 'd']);
  assert.ok(cb.COMMENTS_PER_ROUND >= 5 && cb.COMMENT_RESERVE_MS >= 5 * 60000);
});

test('other sellers\' posts whose comments were not read: kept for the next round, even after --sellers; their buyers become leads then', () => {
  const found = { tiktok: [{ url: 'https://www.tiktok.com/@shop/video/1', text: 'No Wifi on Your PC? Just Add This!', comments: 40 }, { url: 'https://www.tiktok.com/@me/video/2', text: 'my pc wifi is slow, which adapter?', comments: 0 }] };
  const run1 = review.makeRun({ found, leads: [], withComments: true, commentsDone: [] }, { review: 'agent', goal: { target: 5, search: {} } });
  assert.equal(run1.posts[0].commentsUnread, true);
  assert.equal(run1.posts[0].asks, undefined, 'an advert does not ask');
  assert.equal(run1.posts[1].commentsUnread, undefined, 'no replies: nothing to read');
  const dropped = review.dropFromRun(run1, [], { sellers: ['p1'], remember: false });
  assert.deepEqual(review.unreadComments(dropped).map((p) => p.id), ['p1'], 'still to read, though dropped as a seller\'s post');
  // round 2 reads it: a buyer asking there is a lead on another seller's post; the mark goes
  const r2 = { found: {}, withComments: true, commentsDone: [found.tiktok[0].url], lines: [], jobs: [],
    leads: [{ platform: 'tiktok', post: { url: found.tiktok[0].url }, comment: { text: 'where can I buy this in Kampala?', author: 'kim', score: 6 } }] };
  const { run } = review.mergeRound(dropped, r2, 2);
  assert.equal(run.leads.length, 1);
  assert.equal(run.leads[0].postId, 'p1'); assert.equal(run.leads[0].onSeller, true);
  assert.deepEqual(review.unreadComments(run), [], 'read now');
  // the same text again in a later round is not a second lead
  const { run: run3 } = review.mergeRound(run, { ...r2, commentsDone: [] }, 3);
  assert.equal(run3.leads.length, 1);
});

test('platform order: by results per minute, and a platform that has not had its turn first', () => {
  const o = cb.orderPlatforms(['quora', 'tiktok', 'facebook'], { now: { quora: 8, tiktok: 30 }, minutes: { quora: 20, tiktok: 40 } });
  assert.deepEqual(o, ['facebook', 'tiktok', 'quora'], 'Facebook never searched; TikTok 0.75 a minute beats Quora 0.4');
  assert.deepEqual(cb.orderPlatforms(['quora', 'tiktok'], { now: { quora: 8, tiktok: 30 }, minutes: { quora: 5, tiktok: 60 } }), ['quora', 'tiktok']);
  assert.deepEqual(cb.addMinutes({ quora: 10 }, { quora: 5.5, tiktok: 2 }), { quora: 15.5, tiktok: 2 });
});

test('a wider date window says who chose it and why', () => {
  assert.equal(cb.widenReason({ g: { allowDays: 90, allowWhy: 'TikTok results are mostly 1-3 months old' }, allowed: 90 }), 'your AI agent chose it: TikTok results are mostly 1-3 months old');
  assert.match(cb.widenReason({ ask: { status: 'allowed', by: 'agent', why: 'few posts' } }), /^you allowed it, as your AI agent suggested: few posts$/);
  assert.match(cb.widenReason({ dry: true, days: 30 }), /only older ones/);
  assert.match(cb.widenReason({ days: 30 }), /had their pass in the last 30 days/);
  const s = cb.roundSummary({ result: { total: 1, leads: [], lines: [] }, review: 'agent', goal: { target: 10, startedAt: new Date().toISOString(), maxHours: 3 }, round: 2, widened: 90, widenWhy: 'your AI agent chose it: x' });
  assert.match(s.lead[0], /looked back 90 days, further than before \(your AI agent chose it: x\)/);
});

test('the end time is told in the computer\'s own time, with UTC', () => {
  const t = Date.parse('2026-11-30T07:39:00Z');
  assert.equal(cb.clockOf(t, 'Europe/Athens'), '09:39 on this computer (07:39 UTC)');
  assert.equal(cb.clockOf(t, 'UTC'), '07:39 UTC');
});

test('pages: how many of the new groups were searched so far; other sellers\' posts apart in "Left out"', () => {
  const gs = [{ url: G('a'), name: 'A', searched: 3 }, { url: G('b'), name: 'B', searched: 0 }];
  assert.equal(review.groupsHead(gs), 'New Facebook groups found this time (2; 1 searched so far, the rest in the next rounds or the next search)');
  assert.equal(review.groupSearchedLabel(gs[1]), 'not searched yet');
  const html = review.groupsFoundHtml(gs);
  assert.match(html, /searched \(3 searches\)/); assert.doesNotMatch(review.GROUPS_NOTE, /and searched too/);
  const run = review.makeRun({ found: {}, groupsFound: [{ url: G('a'), name: 'A' }], jobs: [{ p: 'facebook', group: G('a'), kw: 'x' }, { p: 'facebook', group: G('a'), kw: 'y', hidden: true }] });
  assert.equal(run.groupsFound[0].searched, 1, 'a search with the tab hidden does not count');
  const left = review.leftOutHtml([{ platform: 'tiktok', why: 'seller', text: 'ad' }, { platform: 'tiktok', why: 'agent', text: 'off' }, { platform: 'quora', why: 'agent', text: 'off2' }], 'agent');
  assert.match(left, /Left out: 3 posts \(TikTok 2, Quora 1\): 1 other seller&#39;s post, 2 not real leads/);
  assert.match(left, /Other sellers&#39; posts · 1/); assert.match(left, /Not real leads · 2/);
});

test('care: a post or comment about self-harm is marked; the desk never drafts a reply for it by itself', () => {
  assert.equal(rank.needsCare('pc bluetooth keeps disconnecting #imfinnakillmyself'), true);
  assert.equal(rank.needsCare('this adapter kills it, my wifi is killing me'), false);
  const run = review.makeRun({ found: { tiktok: [{ url: 'u1', text: 'bluetooth keeps dropping #imfinnakillmyself', comments: 0 }] } });
  assert.equal(run.posts[0].care, true);
  assert.equal(desk.deskItems(run).get('p1').care, true);
  const list = []; review.runListing(run, (l) => list.push(l));
  assert.ok(list.some((l) => /TAKE CARE: mentions self-harm/.test(l)));
  assert.match(rank.CARE_NOTE, /not answer it with a sales reply/i);
});
