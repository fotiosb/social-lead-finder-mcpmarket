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
  const old = { business: { name: 'Brightroof Solar', location: 'Phoenix' }, offerings: ['solar panel installation', 'home batteries'] };
  const p = pr.profileOf(old);
  assert.equal(p.description, 'Brightroof Solar: solar panel installation, home batteries');
  assert.deepEqual(p.offerings, ['solar panel installation', 'home batteries']);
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
  assert.doesNotMatch(sys, /works for the business|installer/i);
});

test('keyword ideas: quick ones from the description, without the keywords already chosen', () => {
  const ideas = pr.quickIdeas({ description: 'Online Spanish lessons with native tutors for busy adults', area: 'Austin, Texas', keywords: ['spanish lessons'] }).map((x) => x.keyword);
  assert.ok(!ideas.includes('spanish lessons'), 'already a keyword');
  assert.ok(ideas.includes('best spanish lessons'));
  assert.ok(ideas.includes('spanish lessons Austin'), 'the town, not "near me", when the area is known');
  assert.ok(!ideas.some((k) => /busy adults|native tutors$/.test(k) && /^best /.test(k)), 'who it is for is not the subject');
  assert.ok(ideas.length <= 15);
  const shoes = pr.quickIdeas({ description: 'Comfortable running shoes for everyday athletes', offerings: ['sports shoes'], keywords: ['"running shoes"'] }).map((x) => x.keyword);
  assert.ok(shoes.includes('sports shoes') && shoes.includes('best running shoes'));
  assert.ok(!shoes.some((k) => /near me/.test(k)), 'no "near me" when the user named no place and sells online');
  const plumber = pr.quickIdeas({ description: 'Local plumber for emergency repairs', keywords: ['plumber'] }).map((x) => x.keyword);
  assert.ok(plumber.includes('plumber near me'), 'a local service: "near me" fits');
  const sec = pr.quickIdeas({ description: 'A low-cost endpoint protection system and consultancy', offerings: ['Endpoint Protection', 'EPP', 'EDR'], keywords: ['Endpoint Protection', 'EPP', 'EDR', 'antivirus'] }).map((x) => x.keyword);
  assert.ok(!sec.some((k) => /(epp|edr)/i.test(k)), 'no variants of abbreviations ("best epp")');
  assert.ok(sec.includes('best endpoint protection') && !sec.some((k) => /near me/.test(k)));
  assert.equal(new Set(sec.map((k) => k.toLowerCase())).size, sec.length, 'never twice');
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
  assert.deepEqual(gr.groupQueries(['"running shoes"', 'sneakers', 'trail shoes', 'gym shoes'], 'Nairobi, Kenya'), ['running shoes nairobi', 'running shoes', 'trail shoes', 'gym shoes'], 'whole phrases first');
  assert.deepEqual(gr.groupQueries(['EPP', 'EDR', 'Endpoint Protection', 'antivirus'], '', 4, ['endpoint protection system']), ['endpoint protection', 'endpoint protection system', 'antivirus'], 'no bare abbreviations');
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

test('lead goal plan: searches not done yet first, then deeper; a wider date window once everything is searched', () => {
  const jobs = cb.jobsFor(['facebook', 'quora'], ['antivirus', 'EDR'], {}, { groups: 'https://www.facebook.com/groups/a/,https://www.facebook.com/groups/b/' });
  assert.deepEqual(jobs.filter((j) => j.p === 'facebook').map((j) => `${j.kw}@${j.group.slice(-2, -1)}`), ['antivirus@a', 'antivirus@b', 'EDR@a', 'EDR@b'], 'the groups take turns');
  // round 1 searched three of the six; the "no new post" limit moved on before the rest
  const key = (p, kw, g = '') => `${p}|${g}|${kw}`;
  let plan = cb.planAfter({ days: 30, jobs: {} }, [
    { key: key('facebook', 'antivirus', 'https://www.facebook.com/groups/a/'), p: 'facebook', kw: 'antivirus', fresh: 0, why: 'end' },
    { key: key('facebook', 'antivirus', 'https://www.facebook.com/groups/b/'), p: 'facebook', kw: 'antivirus', fresh: 0, why: 'idle' },
    { key: key('quora', 'antivirus'), p: 'quora', kw: 'antivirus', fresh: 4, why: 'idle' },
  ], 30);
  let q = cb.planQueue(jobs, plan);
  assert.deepEqual(q.pending.map((j) => `${j.p}:${j.kw}`), ['facebook:EDR', 'facebook:EDR', 'quora:EDR'], 'the searches not done yet come first');
  assert.deepEqual(q.deeper.map((j) => `${j.p}:${j.kw}`), ['quora:antivirus'], 'then, deeper, the one that found posts');
  plan = cb.planAfter(plan, q.pending.map((j) => ({ key: `${j.p}|${j.group || ''}|${j.kw}`, p: j.p, kw: j.kw, fresh: 0, why: 'end' })), 30);
  q = cb.planQueue(jobs, plan);
  assert.equal(q.pending.length, 0, 'everything searched in 30 days');
  assert.equal(cb.widerDays(30), 60); assert.equal(cb.widerDays(240), 365); assert.equal(cb.widerDays(365), null); assert.equal(cb.widerDays(7), 30);
  q = cb.planQueue(jobs, { ...plan, days: 60 });
  assert.equal(q.pending.length, 6, 'in the wider window every search is done again (older posts now count)');
  const rep = cb.keywordReport(plan, ['antivirus', 'EDR', 'new one'], ['facebook', 'quora']);
  assert.deepEqual(rep, ['  "antivirus": Facebook 0 (2 groups), Quora 4', '  "EDR": Facebook 0 (2 groups), Quora 0', '  "new one": Facebook not searched yet, Quora not searched yet']);
});

test('lead goal: the AI agent adds, moves and drops keywords, never twice', () => {
  assert.deepEqual(cb.changeKeywords(['Endpoint Protection', 'EPP', 'antivirus'], { add: ['cybersecurity consultant', '"antivirus"', 'Endpoint protection'], drop: ['epp'], first: ['ransomware protection'] }),
    ['ransomware protection', 'Endpoint Protection', 'antivirus', 'cybersecurity consultant']);
});

test('the end of a search or a round: what was really done, and what happens next', () => {
  const result = { total: 0, leads: [], lines: ['Facebook: 0 new posts from 3 of 22 searches (moved on after 10 minutes without a new post); 5 older than 30 days left out', 'Quora: 0 new posts from 3 of 11 searches (moved on after 10 minutes without a new post)'] };
  const goal = { target: 10, maxHours: 3, startedAt: '2026-11-26T10:56:00Z' };
  const s = cb.roundSummary({ result, review: 'agent', goal, round: 1, kept: 0 });
  assert.equal(s.title, 'Round 1 finished');
  assert.deepEqual(s.lead, ['Found 0 new posts and 0 possible leads in their comments.'], 'no "before the check" when there is nothing to check');
  assert.deepEqual(s.bullets, result.lines, 'one line per platform: posts, searches done, why it moved on');
  assert.match(s.next[0], /Nothing new to check this time \(0 of 10 leads kept so far\)/);
  assert.match(s.next[1], /adds keywords .* the next round starts on this page by itself/);
  assert.match(s.next[2], /at \{until\}/);
  assert.equal(s.until, '2026-11-26T13:56:00.000Z');
  const plain = cb.roundSummary({ result: { ...result, total: 4, leads: [{}] }, review: 'agent' });
  assert.equal(plain.title, 'Search finished');
  assert.match(plain.lead[0], /4 new posts and 1 possible lead in their comments, before your AI agent's check/);
  assert.match(plain.next[0], /checks them .* Then the Search results and Leads in comments pages open here/);
  assert.match(cb.roundSummary({ result, review: 'agent' }).next[0], /Nothing was found, so there is nothing to check/);
});

test("facebook groups: one card's name never ends up on another, spam is left out, the biggest come first", { skip: !exe }, async () => {
  // two groups in one box without their own card wrapper: each name comes from its own link
  const html = '<html><head><meta charset="utf-8"></head><body><div role="feed"><div>'
    + "<div><a href=\"/groups/33330374587/\">I CAN'T STAND SYMANTEC ENDPOINT PROTECTION</a><span>Public · 18 members</span></div>"
    + '<div><a href="/groups/bestrfidprotectionforcreditcards/">Best RFID protection for credit cards</a><span>Public · 2K members</span></div>'
    + '</div></div></body></html>';
  const cards = await inPage('https://www.facebook.com/search/groups/?q=endpoint%20protection', html, gr.facebookGroupCards);
  assert.deepEqual(cards.map((c) => [c.url.split('/')[4], c.name, c.meta]), [
    ['33330374587', "I CAN'T STAND SYMANTEC ENDPOINT PROTECTION", 'Public · 18 members'],
    ['bestrfidprotectionforcreditcards', 'Best RFID protection for credit cards', 'Public · 2K members']]);
  const terms = ['Endpoint Protection', 'EDR', 'antivirus', 'cybersecurity'];
  const g = (id, name, meta) => ({ url: `https://www.facebook.com/groups/${id}/`, name, meta });
  const ranked = gr.rankGroups([
    g('crack', 'Symantec Endpoint Protection Crack', 'Public · 9K members'),
    g('mortgage', 'FREE MORTGAGE & PROTECTION ADVICE', 'Public · 40K members'),
    g('ppt', 'Best PowerPoint Presentation & Templates Free Download', 'Public · 9.9K members · 9 posts a day'),
    g('guards', 'Superior hands security', 'Public · 742 members'),
    g('rfid', 'Best RFID protection for credit cards', 'Public · 2K members'),
    g('small', 'Endpoint protection fans', 'Public · 40 members'),
    g('cyber', 'Cybersecurity Professionals', 'Public · 120K members · 50+ posts a day'),
    g('edr', 'EDR and XDR practitioners', 'Public · 2.1K members · 2 posts a day'),
    g('epp', 'Endpoint Protection Admins', 'Public · 6K members · 4 posts a day'),
  ], { terms });
  assert.deepEqual(ranked.map((x) => x.url.split('/')[4]), ['cyber', 'epp', 'edr'], 'about the subject, big enough, busiest first; one common word ("protection", "security") is not enough');
  assert.deepEqual(gr.rankGroups([g('small', 'Endpoint protection fans', 'Public · 80 members'), g('tiny', 'Endpoint protection club', 'Public · 12 members')], { terms }).map((x) => x.name), ['Endpoint protection fans'], 'nothing bigger: a small one about the subject is better than none');
});

test("facebook groups: the AI agent's web finds are read back, and a group page gives its facts", { skip: !exe }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'groups-'));
  try {
    const f = path.join(dir, 'group-ideas.json');
    fs.writeFileSync(f, JSON.stringify({ requestId: 'r1', groups: [{ url: 'https://www.facebook.com/groups/cyberpros/?ref=share', name: 'Cyber Pros', why: 'big' }, { url: 'https://example.com/groups/x' }, 'https://m.facebook.com/groups/12345', { url: 'https://www.facebook.com/groups/feed/' }] }));
    assert.deepEqual(gr.readGroupIdeas(f, { requestId: 'r1' }).map((x) => x.url), ['https://www.facebook.com/groups/cyberpros/', 'https://www.facebook.com/groups/12345/']);
    assert.equal(gr.readGroupIdeas(f, { requestId: 'other' }), null);
    const b = gr.groupIdeasBrief({ profile: { description: 'Endpoint protection' }, keywords: ['EDR'], requestId: 'r1' });
    assert.match(b.instructions, /group-ideas\.json/); assert.match(b.instructions, /"requestId": "r1"/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  const page = '<html><head><meta charset="utf-8"><title>Cyber Pros | Facebook</title></head><body><h1>Cyber Pros</h1><div>Public group · 48K members</div><div role="button">Join group</div></body></html>';
  const info = await inPage('https://www.facebook.com/groups/cyberpros/', page, gr.facebookGroupPage);
  assert.deepEqual(info, { url: 'https://www.facebook.com/groups/cyberpros/', name: 'Cyber Pros', meta: 'Public · 48K members', join: true, member: false });
  assert.equal(gr.groupFacts(info.meta).members, 48000);
});

test('form: typed keywords become chips at the top, in the order typed, on a comma or leaving the box, never twice', { skip: !exe }, async () => {
  const form = await import(pathToFileURL(path.join(SCRIPTS, 'form.js')).href);
  const state = { phase: 'choose', platforms: [{ id: 'quora', name: 'Quora', loggedIn: true, risky: false, riskAccepted: true, source: 'browser', choice: 'search', note: '' }],
    keywords: ['antivirus', 'EDR'], selectedKeywords: ['antivirus', 'EDR'], days: 30, pace: 'normal', paces: cb.PACES, scrolls: 4, perPlatform: 25, idleMinutes: 10, comments: true,
    leadTarget: 0, maxHours: 3, limits: { perPlatformMax: 200, idleMax: 60, goalMax: 500, hoursMax: 24 }, groups: [], area: '', areaMode: 'first', areaSearch: false,
    profile: { name: '', description: 'A low-cost endpoint protection system and consultancy', leads: '', offerings: ['Endpoint Protection'] }, profileLimits: pr.LIMITS };
  const f = await form.startForm(state, { onAction() {} });
  const browser = await require('puppeteer-core').launch({ headless: true, executablePath: exe, defaultViewport: { width: 1000, height: 1400 } });
  try {
    const p = await browser.newPage(); const errors = []; p.on('pageerror', (e) => errors.push(e.message));
    await p.goto(f.url); await p.waitForSelector('#extra');
    const chips = () => p.$$eval('#kws .chip', (n) => n.map((x) => x.innerText.trim()));
    await p.click('#extra'); await p.keyboard.type('ransomware protection, best antivirus,');
    assert.deepEqual(await chips(), ['ransomware protection', 'best antivirus', 'antivirus', 'EDR'], 'a comma makes a chip, at the top, in the order typed');
    assert.equal(await p.$eval('#extra', (e) => e.value), '');
    await p.keyboard.type(' Antivirus, small business security');
    await p.click('h1');
    assert.deepEqual(await chips(), ['ransomware protection', 'best antivirus', 'Antivirus', 'small business security', 'EDR'], 'leaving the box makes the rest chips; "Antivirus" is not added twice');
    assert.deepEqual(errors, []);
  } finally { await browser.close(); await f.close(); }
});
