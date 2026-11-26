// What the user promotes (the form's profile), keyword ideas, the Facebook group finder, and the
// reply box on the pages where it changed (Quora's "Answer · 2" and draft, TikTok's comment panel).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { ROOT, SCRIPTS } from './helpers.mjs';

const pr = await import(pathToFileURL(path.join(SCRIPTS, 'profile.js')).href);
const gr = await import(pathToFileURL(path.join(SCRIPTS, 'groups.js')).href);
const cb = await import(pathToFileURL(path.join(SCRIPTS, 'collect-browser.js')).href);
const desk = await import(pathToFileURL(path.join(SCRIPTS, 'desk.js')).href);
const draft = await import(pathToFileURL(path.join(SCRIPTS, 'draft.js')).href);
const require = createRequire(path.join(ROOT, 'package.json'));
const exe = ['C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome', '/usr/bin/chromium'].find((p) => fs.existsSync(p));

/** Loads `html` as if it came from `url`, then runs `fn(arg)` in that page (and `after` with the page). */
async function inPage(url, html, fn, arg, after) {
  const pp = require('puppeteer-core');
  const browser = await pp.launch({ headless: true, executablePath: exe });
  try {
    const page = await browser.newPage();
    await page.setRequestInterception(true);
    page.on('request', (r) => (r.isNavigationRequest() ? r.respond({ status: 200, contentType: 'text/html', body: html }) : r.abort()));
    await page.goto(url);
    const out = await page.evaluate(fn, arg);
    return after ? { out, after: await after(page) } : out;
  } finally { await browser.close(); }
}

test('profile: the form shows what is promoted, older settings filled in, and saves it back', () => {
  const old = { business: { name: 'Oakline Kitchens', location: 'Leeds' }, offerings: ['kitchen fitting', 'kitchen design'] };
  const p = pr.profileOf(old);
  assert.equal(p.description, 'Oakline Kitchens: kitchen fitting, kitchen design');
  assert.deepEqual(p.offerings, ['kitchen fitting', 'kitchen design']);
  assert.match(pr.checkProfile({ description: 'shoes' }).error, /Describe what you are promoting/);
  const ok = pr.checkProfile({ name: ' Stride ', description: 'Running shoes for everyday runners, sold online', leads: 'people asking which running shoes to buy', offerings: 'running shoes, trail shoes,' });
  assert.deepEqual(ok.profile.offerings, ['running shoes', 'trail shoes']);
  const cfg = pr.applyProfile({ business: { location: 'Leeds', website: 'x' }, keywords: ['a'] }, ok.profile);
  assert.deepEqual(cfg.business, { location: 'Leeds', website: 'x', name: 'Stride', description: 'Running shoes for everyday runners, sold online' });
  assert.equal(cfg.leadProfile, 'people asking which running shoes to buy');
  assert.deepEqual(cfg.offerings, ['running shoes', 'trail shoes']);
  const ctx = pr.reviewContext(cfg);
  assert.match(ctx, /^WHAT THE USER PROMOTES: Running shoes for everyday runners, sold online \(Stride\)/);
  assert.match(ctx, /GOOD LEADS: people asking which running shoes to buy/);
  assert.equal(pr.reviewContext({}), '');
});

test('profile: the drafts and the agent are told what is promoted, in words that fit anything', () => {
  const sys = draft.systemPrompt({ business: { name: 'Stride', description: 'Running shoes sold online' }, offerings: ['running shoes'], leadProfile: 'new runners',
    reply: { tone: 'warm', language: 'English', maxWords: 120, mentionBusiness: 'never', disclosure: '' } });
  assert.match(sys, /A person who promotes what is described below/);
  assert.match(sys, /What is promoted: Running shoes sold online/);
  assert.match(sys, /Products or services: running shoes/);
  assert.match(sys, /Good leads: new runners/);
  assert.doesNotMatch(sys, /works for the business|fitter/i);
});

test('keyword ideas: quick ones from the description, without the keywords already chosen', () => {
  const ideas = pr.quickIdeas({ description: 'Online Spanish lessons with native tutors for busy adults', area: 'Austin, Texas', keywords: ['spanish lessons'] }).map((x) => x.keyword);
  assert.ok(!ideas.includes('spanish lessons'), 'already a keyword');
  assert.ok(ideas.includes('best spanish lessons'));
  assert.ok(ideas.includes('spanish lessons Austin'), 'the town, not "near me", when the area is known');
  assert.ok(!ideas.some((k) => /busy adults|native tutors$/.test(k) && /^best /.test(k)), 'who it is for is not the subject');
  assert.ok(ideas.length <= 15);
  const shoes = pr.quickIdeas({ description: 'Comfortable running shoes for everyday athletes', offerings: ['sports shoes'], keywords: ['"running shoes"'] }).map((x) => x.keyword);
  assert.ok(shoes.includes('sports shoes') && shoes.includes('running shoes near me'));
  assert.ok(!shoes.includes('running shoes'), 'a chosen keyword in quotes counts as chosen');
});

test('keyword ideas: the brief for the AI agent, and its answer read back', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ideas-'));
  try {
    const b = pr.ideasBrief({ profile: { name: '', description: 'Dog grooming at home', leads: 'dog owners', offerings: ['dog grooming'] }, keywords: ['dog groomer'], area: 'Leeds', platforms: ['facebook'], requestId: 'ab12' });
    assert.equal(b.requestId, 'ab12');
    assert.match(b.instructions, /keyword-ideas\.json/);
    assert.match(b.instructions, /"requestId": "ab12"/);
    assert.equal(b.promoting, 'Dog grooming at home');
    const f = path.join(dir, 'keyword-ideas.json');
    fs.writeFileSync(f, JSON.stringify({ requestId: 'ab12', ideas: [{ keyword: '"mobile dog groomer"', why: 'what people call it' }, { keyword: 'Mobile dog groomer' }, 'dog grooming near me', { why: 'no keyword' }] }));
    assert.deepEqual(pr.readIdeas(f, { requestId: 'ab12' }), [{ keyword: 'mobile dog groomer', why: 'what people call it' }, { keyword: 'dog grooming near me', why: '' }]);
    assert.equal(pr.readIdeas(f, { requestId: 'zz99' }), null, 'an answer to an older request is not shown');
    assert.equal(pr.readIdeas(path.join(dir, 'none.json')), null);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('facebook groups: the facts on a card, the searches, and the public groups worth suggesting', () => {
  assert.deepEqual(gr.groupFacts('Public · 1.3M members · 90+ posts a day'), { privacy: 'public', members: 1300000, perDay: 90 });
  assert.deepEqual(gr.groupFacts('Private · 2,400 members · 14 posts a week'), { privacy: 'private', members: 2400, perDay: 2 });
  assert.deepEqual(gr.groupQueries(['"running shoes"', 'sneakers', 'trail shoes', 'gym shoes'], 'Nairobi, Kenya'), ['running shoes nairobi', 'running shoes', 'sneakers']);
  const cards = [
    { url: 'https://www.facebook.com/groups/1/', name: 'Running Shoes Kenya', meta: 'Public · 5K members · 10 posts a day' },
    { url: 'https://www.facebook.com/groups/2/', name: 'Runners Loving Running', meta: 'Public · 1.3M members · 90+ posts a day' },
    { url: 'https://www.facebook.com/groups/3/', name: 'Running shoes secret club', meta: 'Private · 9K members · 30 posts a day' },
    { url: 'https://www.facebook.com/groups/4/', name: 'Cat lovers', meta: 'Public · 2M members · 90+ posts a day' },
    { url: 'https://www.facebook.com/groups/5/', name: 'Shoe swap', meta: 'Public · 300 members', member: true },
    { url: 'https://www.facebook.com/groups/6/', name: 'Running shoes/rubber shoes/sandals buy and sell', meta: 'Public · 500 members · 2 posts a day' },
    { url: 'https://www.facebook.com/groups/7/', name: 'Nairobi community', meta: 'Public · 40K members · 50 posts a day' },
  ];
  const r = gr.rankGroups(cards, { terms: ['running shoes'], area: 'Nairobi' });
  const urls = r.map((g) => g.url.split('/')[4]);
  assert.ok(!urls.includes('3'), 'private: needs approval to read');
  assert.ok(!urls.includes('4'), 'not about it');
  assert.ok(!urls.includes('5'), 'already a member');
  assert.ok(urls.includes('7'), 'local community group');
  assert.ok(urls.indexOf('1') < urls.indexOf('6'), 'a busier group with the same words first');
  assert.equal(gr.rankGroups(cards, { terms: ['running shoes'], exclude: ['https://www.facebook.com/groups/1'] }).some((g) => g.url.endsWith('/1/')), false, 'suggested before');
  assert.ok(gr.rankGroups([...cards, ...cards.map((c) => ({ ...c, url: c.url.replace('/groups/', '/groups/9') }))], { terms: ['running', 'shoes'] }).length <= gr.GROUPS_PER_TURN);
});

test('facebook groups: the search results page read into cards', { skip: !exe }, async () => {
  const card = (id, name, meta, btn) => `<div role="article"><div><a href="/groups/${id}/"><span>${name}</span></a></div><div><span>${meta}</span></div><div role="button">${btn}</div></div>`;
  const html = `<html><head><meta charset="utf-8"></head><body><div role="feed">${card('1006030847970694', 'Trail and Running Shoes', 'Public · 49K members · 60+ posts a day', 'Join')}`
    + `${card('runnerslovingrunning', 'Runners Loving Running', 'Public · 1.3M members · 90+ posts a day', 'Join')}${card('mine', 'My own group', 'Public · 12 members', 'Visit')}`
    + '<a href="/groups/feed/">Your feed</a></div></body></html>';
  const cards = await inPage('https://www.facebook.com/search/groups/?q=running%20shoes', html, gr.facebookGroupCards);
  assert.deepEqual(cards.map((c) => [c.url, c.name, c.meta, c.join, c.member]), [
    ['https://www.facebook.com/groups/1006030847970694/', 'Trail and Running Shoes', 'Public · 49K members · 60+ posts a day', true, false],
    ['https://www.facebook.com/groups/runnerslovingrunning/', 'Runners Loving Running', 'Public · 1.3M members · 90+ posts a day', true, false],
    ['https://www.facebook.com/groups/mine/', 'My own group', 'Public · 12 members', false, true],
  ]);
});

test('reply box: Quora\'s "Answer · 2" button and its answer draft open the answer box', { skip: !exe }, async () => {
  const page = (label) => `<html><body><h1>Can running shoes be too soft?</h1><div role="button" tabindex="0" id="ans" onclick="var d=document.createElement('div');d.contentEditable='true';d.style.cssText='width:300px;height:80px';document.body.appendChild(d)">${label}</div>
    <div role="button" aria-label="Comment">c</div><input type="text" aria-label="Search Quora"></body></html>`;
  for (const label of ['Answer · 2', 'You have an answer draft. Click here to continue']) {
    const r = await inPage('https://www.quora.com/Can-running-shoes-be-too-soft', page(label), desk.findReplyBox, { kind: 'post', platform: 'quora', snippet: '', replyStart: 'Hi' });
    assert.deepEqual(r, { ok: true, how: 'post' }, label);
  }
  // under an answer, on the answer's own page: its "Add a comment" box is the reply under it
  const ans = '<html><body><div contenteditable="true" aria-label="Add a comment..." style="width:300px;height:40px"></div></body></html>';
  assert.deepEqual(await inPage('https://www.quora.com/Q/answer/Someone', ans, desk.findReplyBox, { kind: 'comment', platform: 'quora', snippet: 'not on this page', replyStart: 'Hi' }), { ok: true, how: 'comment' });
});

test('reply box: TikTok\'s comment box in the panel, and "Add a reply" under a comment', { skip: !exe }, async () => {
  const html = `<html><body><div data-e2e="comment-icon" role="button">4</div>
    <div class="panel"><div class="item"><span data-e2e="comment-username-1">kvo</span><p data-e2e="comment-level-1"><span>asic gel-nimbus 28</span></p>
      <p data-e2e="comment-reply-1" role="button" onclick="var b=document.createElement('div');b.setAttribute('data-e2e','comment-reply-input');var d=document.createElement('div');d.contentEditable='true';d.id='reply';d.style.cssText='width:200px;height:30px';b.appendChild(d);this.parentNode.appendChild(b);document.getElementById('main').focus()">Reply</p></div></div>
    <div data-e2e="comment-input"><div contenteditable="true" id="main" class="public-DraftEditor-content" style="width:300px;height:30px"></div></div></body></html>`;
  const url = 'https://www.tiktok.com/@a/video/1';
  const post = await inPage(url, html, desk.findReplyBox, { kind: 'post', platform: 'tiktok', snippet: '', replyStart: 'Hi' }, (p) => p.evaluate(() => document.activeElement.id));
  assert.deepEqual(post, { out: { ok: true, how: 'post' }, after: 'main' }, 'the panel box, without pressing the comments button again');
  const reply = await inPage(url, html, desk.findReplyBox, { kind: 'comment', platform: 'tiktok', snippet: 'asic gel-nimbus 28', replyStart: 'Hi' }, (p) => p.evaluate(() => document.activeElement.id));
  assert.deepEqual(reply, { out: { ok: true, how: 'comment' }, after: 'reply' }, 'the new reply box, even though the page focused its main box');
});

test('comments: a panel that opened with no comments is told apart from one that did not open', () => {
  assert.match(cb.emptyNote('tiktok', [{ post: {}, comments: [], empty: 'panel' }]), /the comments panel stayed empty/);
});
