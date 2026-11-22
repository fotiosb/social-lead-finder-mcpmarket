// Reddit, LinkedIn, X, Instagram and TikTok: parsing, comment leads, platform choice,
// weekly sweeps, the live review server and platform-aware drafting.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { workspace, run, readQueue, SCRIPTS, BEAUTY } from './helpers.mjs';

const rank = await import(pathToFileURL(path.join(SCRIPTS, 'rank.js')).href);
const setup = await import(pathToFileURL(path.join(SCRIPTS, 'setup.js')).href);
const draft = await import(pathToFileURL(path.join(SCRIPTS, 'draft.js')).href);

async function ingested(extra = []) {
  const ws = workspace();
  await run('setup.js', ['init', ...BEAUTY, ...extra], { cwd: ws.dir });
  const r = await run('rank.js', ['ingest'], { cwd: ws.dir });
  assert.equal(r.status, 0, r.stderr);
  return ws;
}

test('platform lists agree across scripts', () => {
  assert.deepEqual(Object.keys(rank.PLATFORMS), setup.PLATFORMS);
  assert.deepEqual(setup.DEFAULT_CONFIG.platforms, setup.PLATFORMS);
  assert.equal(setup.DEFAULT_CONFIG.drafting, 'agent');
});

test('normaliseUrl: canonical hosts and no share params for the new platforms', () => {
  assert.equal(rank.normaliseUrl('https://old.reddit.com/r/Botox/comments/1x/t/?share_id=9'), 'https://www.reddit.com/r/Botox/comments/1x/t');
  assert.equal(rank.normaliseUrl('https://mobile.twitter.com/a/status/5?s=20&t=x'), 'https://x.com/a/status/5');
  assert.equal(rank.normaliseUrl('https://in.linkedin.com/posts/a_b-activity-1?utm_source=share'), 'https://www.linkedin.com/posts/a_b-activity-1');
  assert.equal(rank.normaliseUrl('https://instagram.com/reel/ABC123/?igsh=xyz'), 'https://www.instagram.com/reel/ABC123');
  assert.equal(rank.normaliseUrl('https://www.tiktok.com/@a/video/7?_r=1&u_code=z'), 'https://www.tiktok.com/@a/video/7');
});

test('unflatten turns dotted keys into objects and ignores prototype keys', () => {
  assert.deepEqual(rank.unflatten({ 'user.nickname': 'Tina', text: 'hi' }), { user: { nickname: 'Tina' }, text: 'hi' });
  const o = rank.unflatten({ '__proto__.polluted': 1, 'a.b': 2 });
  assert.equal({}.polluted, undefined);
  assert.deepEqual(o, { a: { b: 2 } });
});

test('keywordHits matches hashtags written as one word', () => {
  assert.deepEqual(rank.keywordHits('day 14 #lipfiller #fyp', ['lip filler']), ['lip filler']);
  assert.deepEqual(rank.keywordHits('#lipfillers before and after', ['lip filler']), ['lip filler']);
  assert.deepEqual(rank.keywordHits('lip balm', ['lip filler']), []);
});

test('normaliseRecord: Reddit link posts point at the discussion, with the subreddit as group', () => {
  const r = rank.normaliseRecord({ id: '1abc002', url: 'https://i.redd.it/x.jpg', title: 'Lip flip vs lip filler - which lasts longer?', selftext: '', author: 'sunny', subreddit: 'Botox', num_comments: 3, created_utc: 1792966880 }, 'reddit-x.json');
  assert.equal(r.platform, 'reddit');
  assert.equal(r.url, 'https://www.reddit.com/r/Botox/comments/1abc002');
  assert.equal(r.group, 'r/Botox');
  assert.equal(r.comments, 3);
  assert.match(r.id, /^rd_/);
});

test('ingest: every platform parsed; Instagram/TikTok leads come from comments', async () => {
  const ws = await ingested();
  try {
    const q = readQueue(ws.lf);
    const by = (p) => q.items.filter((i) => i.platform === p);
    for (const p of ['facebook', 'quora', 'reddit', 'linkedin', 'x', 'instagram', 'tiktok']) assert.ok(by(p).length, `${p} has leads`);

    const reddit = by('reddit');
    assert.ok(reddit.some((i) => i.url === 'https://www.reddit.com/r/Botox/comments/1abc002'), 'link post uses the permalink');
    assert.ok(!reddit.some((i) => /hiking/.test(i.text)), 'off-topic dropped');

    const li = by('linkedin');
    assert.equal(li.length, 1, 'company page post dropped');
    assert.equal(li[0].author, 'Jane K.');
    assert.equal(li[0].comments, 0);

    const x = by('x');
    assert.equal(x[0].author, 'mel');
    assert.equal(x[0].url, 'https://x.com/i/web/status/1900000000000000001');

    const tt = by('tiktok');
    assert.ok(tt.every((i) => i.kind === 'comment'), 'TikTok videos themselves are not leads');
    const tina = tt.find((i) => i.author === 'Tina');
    assert.ok(tina, JSON.stringify(tt));
    assert.equal(tina.url, 'https://www.tiktok.com/@lipdiary/video/7000000000000000001');
    assert.equal(tina.parentText, 'day 1 swelling vs day 14 #lipfiller #fyp');
    assert.ok(tina.reasons.includes('TikTok marks it as purchase intent'));
    assert.ok(tina.reasons.some((r) => /keywords: lip filler \(with the post\)/.test(r)));
    assert.ok(!tt.some((i) => i.author === 'lipdiary'), "creator's own reply dropped");
    const praise = q.items.find((i) => i.text === 'you look amazing');
    assert.ok(praise?.reasons.includes('shows interest'), 'praise shows interest, so it counts as a lead');

    const ig = by('instagram');
    assert.equal(ig.length, 1, JSON.stringify(ig.map((i) => [i.author, i.text])));
    assert.equal(ig[0].author, 'eleni.p');
    assert.equal(ig[0].url, 'https://www.instagram.com/reel/ABC123');
    assert.ok(ig[0].reasons.some((r) => /athens/i.test(r)));
    assert.ok(!q.items.some((i) => i.author === 'glowaestheticsclinic'), 'business handle (no spaces) excluded');

    // two comments on the same post are separate leads
    assert.equal(new Set(q.items.map((i) => i.id)).size, q.items.length);
  } finally { ws.cleanup(); }
});

test('setup init: platform choice, aliases, drafting mode and validation', async () => {
  const ws = workspace({ withRaw: false });
  try {
    let r = await run('setup.js', ['init', '--platforms', 'reddit, twitter,IG', '--drafting', 'llama'], { cwd: ws.dir });
    assert.equal(r.status, 0, r.stderr);
    let cfg = JSON.parse(fs.readFileSync(path.join(ws.lf, 'config.json'), 'utf8'));
    assert.deepEqual(cfg.platforms, ['reddit', 'x', 'instagram']);
    assert.equal(cfg.drafting, 'llama');
    assert.deepEqual(cfg.reply.examples, []);
    r = await run('setup.js', ['init', '--platforms', 'all'], { cwd: ws.dir });
    cfg = JSON.parse(fs.readFileSync(path.join(ws.lf, 'config.json'), 'utf8'));
    assert.equal(cfg.platforms.length, 7);
    r = await run('setup.js', ['init', '--platforms', 'myspace'], { cwd: ws.dir });
    assert.equal(r.status, 1);
    assert.match(r.stderr, /Unknown platform\(s\): myspace/);
    r = await run('setup.js', ['init', '--drafting', 'gpt'], { cwd: ws.dir });
    assert.equal(r.status, 1);
  } finally { ws.cleanup(); }
});

test('sweepPlan: browser for the safe platforms, web search for the risky ones, API when set up', () => {
  const now = Date.parse('2026-11-16T12:00:00Z');
  const cfg = { ...setup.DEFAULT_CONFIG, platforms: [...setup.PLATFORMS] };
  let plan = setup.sweepPlan(cfg, now - 8 * 86400000, now);
  assert.equal(plan.since, '2026-11-08');
  assert.equal(plan.days, 8);
  assert.deepEqual(plan.sources, { facebook: 'browser', quora: 'browser', reddit: 'browser', linkedin: 'web', x: 'web', instagram: 'web', tiktok: 'browser' });
  assert.match(plan.steps.find((s) => s.source === 'browser').run, /collect-browser\.js search --review-first --platforms facebook,quora,reddit,tiktok --days 8/);
  assert.deepEqual(plan.steps.find((s) => s.source === 'web').queries[0], { platform: 'linkedin', query: 'site:linkedin.com/posts "<keyword>" after:2026-11-08' });

  const moved = setup.applyInitOptions(structuredClone(setup.DEFAULT_CONFIG), { web: 'facebook,quora' });
  assert.equal(setup.sourcesFor(moved).facebook, 'web');
  assert.equal(setup.sourcesFor(moved).quora, 'web');
  assert.equal(setup.sourcesFor(moved).reddit, 'browser');
  assert.equal(setup.sourcesFor({ ...moved, sources: { ...moved.sources, api: 'scrapecreators' } }).facebook, 'web', 'web search when asked, even with a key');
  const back = setup.applyInitOptions(moved, { browser: 'facebook' });
  assert.equal(setup.sourcesFor(back).facebook, 'browser');
  assert.equal(setup.sourcesFor(back).quora, 'web');
  assert.ok(Object.values(setup.sourcesFor(setup.applyInitOptions(back, { source: 'browser' }))).includes('browser'));
  assert.equal(setup.sourcesFor(setup.applyInitOptions(back, { source: 'browser' })).quora, 'browser');
  assert.throws(() => setup.applyInitOptions({}, { web: 'myspace' }), /--web/);

  const opted = setup.applyInitOptions(structuredClone(setup.DEFAULT_CONFIG), { 'browser-ok': 'x,ig' });
  assert.equal(setup.sourcesFor(opted).x, 'browser');
  assert.equal(setup.sourcesFor(opted).instagram, 'browser');
  assert.equal(setup.sourcesFor(opted).linkedin, 'web');

  const api = setup.applyInitOptions(structuredClone(setup.DEFAULT_CONFIG), { api: 'scrapecreators' });
  plan = setup.sweepPlan(api, now - 3 * 86400000, now);
  assert.equal(plan.sources.quora, 'browser', 'the API has no Quora');
  assert.equal(plan.sources.linkedin, 'api');
  assert.match(plan.steps[0].run, /collect-api\.js search --platforms facebook,reddit,linkedin,x,instagram,tiktok --days 3/);

  const web = setup.applyInitOptions(structuredClone(setup.DEFAULT_CONFIG), { source: 'web' });
  assert.ok(Object.values(setup.sourcesFor(web)).every((v) => v === 'web'));
  assert.throws(() => setup.applyInitOptions({}, { 'browser-ok': 'myspace' }), /Unknown platform/);
  assert.throws(() => setup.applyInitOptions({}, { api: 'other' }), /--api/);
});

test('sweep: first run covers maxAgeDays, the next starts where the last one began; --fresh shows only new', async () => {
  const ws = workspace({ withRaw: false });
  try {
    await run('setup.js', ['init', ...BEAUTY, '--platforms', 'reddit,x'], { cwd: ws.dir });
    let r = await run('setup.js', ['sweep', '--json'], { cwd: ws.dir });
    assert.equal(r.status, 0, r.stderr);
    let out = JSON.parse(r.stdout);
    assert.deepEqual(out.sources, { reddit: 'browser', x: 'web' });
    assert.equal(out.since, new Date(Date.now() - 45 * 86400000).toISOString().slice(0, 10));
    const first = readQueue(ws.lf).sweep.startedAt;

    // pretend the first sweep was 7 days ago and found one question
    const q = readQueue(ws.lf);
    q.sweep.startedAt = new Date(Date.now() - 7 * 86400000).toISOString();
    q.items = [{ id: 'rd_old', platform: 'reddit', text: 'Old question about lip filler?', score: 9, status: 'new', drafts: [], firstSeen: q.sweep.startedAt }];
    fs.writeFileSync(path.join(ws.lf, 'questions.json'), JSON.stringify(q));
    r = await run('setup.js', ['sweep', '--json'], { cwd: ws.dir });
    out = JSON.parse(r.stdout);
    assert.equal(out.since, new Date(Date.now() - 8 * 86400000).toISOString().slice(0, 10), 'one day of overlap');
    assert.ok(first);

    fs.copyFileSync(path.join(process.cwd(), 'test', 'fixtures', 'raw', 'reddit-scrapecreators-lip-filler.json'), path.join(ws.lf, 'raw', 'reddit-new.json'));
    const fix = fs.readFileSync(path.join(ws.lf, 'raw', 'reddit-new.json'), 'utf8').replaceAll('__RECENT__', new Date().toISOString());
    fs.writeFileSync(path.join(ws.lf, 'raw', 'reddit-new.json'), fix);
    await run('rank.js', ['ingest'], { cwd: ws.dir });
    r = await run('review.js', ['list', '--fresh', '--json'], { cwd: ws.dir });
    const fresh = JSON.parse(r.stdout);
    assert.ok(fresh.length >= 1);
    assert.ok(!fresh.some((i) => i.id === 'rd_old'), 'last week\'s question is not in --fresh');
    r = await run('review.js', ['list', '--json'], { cwd: ws.dir });
    assert.ok(JSON.parse(r.stdout).some((i) => i.id === 'rd_old'));
  } finally { ws.cleanup(); }
});

test('posts: Instagram/TikTok posts to read comments from, skipping ones already read', async () => {
  const ws = workspace();
  try {
    await run('setup.js', ['init', ...BEAUTY], { cwd: ws.dir });
    const r = await run('setup.js', ['posts', '--json'], { cwd: ws.dir });
    assert.equal(r.status, 0, r.stderr);
    const posts = JSON.parse(r.stdout);
    const urls = posts.map((p) => p.url);
    assert.ok(!urls.includes('https://www.tiktok.com/@lipdiary/video/7000000000000000001'), 'comments already saved');
    assert.ok(!urls.includes('https://www.instagram.com/reel/ABC123'), 'comments already saved');
    assert.ok(!urls.some((u) => u.includes('glowaesthetics')), 'too few comments');
    assert.deepEqual(urls, ['https://www.tiktok.com/@morningskin/video/7000000000000000003']);
    assert.equal(posts[0].relevant, false);
  } finally { ws.cleanup(); }
});

/** Starts `review.js --serve` on a free port and resolves with its base URL. */
function startServer(cwd) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [path.join(SCRIPTS, 'review.js'), '--serve', '--port', '0'], { cwd });
    let out = '';
    child.stdout.on('data', (d) => { out += d; const m = out.match(/http:\/\/localhost:(\d+)/); if (m) resolve({ child, port: Number(m[1]) }); });
    child.on('exit', (c) => reject(new Error(`server exited ${c}: ${out}`)));
  });
}
const post = (port, body, headers = {}) => new Promise((resolve) => {
  const req = http.request({ host: '127.0.0.1', port, path: '/api/status', method: 'POST', headers: { 'content-type': 'application/json', ...headers } }, (res) => {
    let b = ''; res.on('data', (d) => { b += d; }); res.on('end', () => resolve({ status: res.statusCode, body: b }));
  });
  req.end(typeof body === 'string' ? body : JSON.stringify(body));
});

test('review --serve: marks are saved straight to the queue; foreign pages are refused', async () => {
  const ws = await ingested();
  const { child, port } = await startServer(ws.dir);
  try {
    const page = await (await fetch(`http://127.0.0.1:${port}/`)).text();
    assert.match(page, /const LIVE=true/);
    assert.match(page, /saved to the queue as you click/);
    const id = readQueue(ws.lf).items[0].id;

    let r = await post(port, { id, status: 'posted', finalText: 'My reply', at: '2026-11-16T10:00:00Z' });
    assert.equal(r.status, 200, r.body);
    const it = readQueue(ws.lf).items.find((i) => i.id === id);
    assert.equal(it.status, 'posted');
    assert.equal(it.finalText, 'My reply');
    assert.equal(it.postedByHumanAt, '2026-11-16T10:00:00Z');

    assert.equal((await post(port, { id, status: 'bogus' })).status, 400);
    assert.equal((await post(port, { id: 'nope', status: 'posted' })).status, 404);
    assert.equal((await post(port, { id, status: 'skipped' }, { origin: 'https://evil.example' })).status, 403);
    assert.equal((await post(port, { id, status: 'skipped' }, { host: 'evil.example' })).status, 403);
    assert.equal((await post(port, 'id=x', { 'content-type': 'application/x-www-form-urlencoded' })).status, 415);
    assert.equal(readQueue(ws.lf).items.find((i) => i.id === id).status, 'posted', 'refused requests changed nothing');
  } finally { await new Promise((r) => { child.once('exit', r); child.kill(); }); ws.cleanup(); }
});

test('review page: platform filter lists only platforms present, comments show their post', async () => {
  const ws = await ingested();
  try {
    await run('review.js', [], { cwd: ws.dir });
    const html = fs.readFileSync(path.join(ws.lf, 'review.html'), 'utf8');
    for (const label of ['Facebook', 'Quora', 'Reddit', 'LinkedIn', 'X', 'Instagram', 'TikTok']) assert.match(html, new RegExp(`<option value="[a-z]+">${label}</option>`));
    assert.match(html, /const LIVE=false/);
    const csv = fs.readFileSync(path.join(ws.lf, 'review.csv'), 'utf8');
    assert.match(csv, /,comment,/);
    assert.match(csv, /day 1 swelling vs day 14/);
  } finally { ws.cleanup(); }
});

test('drafting: platform notes, comment context, character limits, voice examples', () => {
  const item = { platform: 'tiktok', kind: 'comment', author: 'Tina', parentAuthor: 'lipdiary', parentText: 'day 1 swelling #lipfiller', text: 'how much did it cost?' };
  const u = draft.userPrompt(item, draft.ANGLES[0]);
  assert.match(u, /Comment by Tina on TikTok, under a post by @lipdiary/);
  assert.match(u, /The post: """day 1 swelling #lipfiller"""/);
  assert.match(u, /Platform note: TikTok reply under their comment/);
  const reddit = draft.userPrompt({ platform: 'reddit', group: 'r/Botox', text: 'Is it worth it?' }, draft.ANGLES[0]);
  assert.match(reddit, /Post on Reddit \(r\/Botox\)/);
  assert.match(reddit, /no promotion/);

  const s = { business: { name: 'Glow' }, reply: { maxWords: 150, allowLinks: false, disclosure: '' } };
  assert.deepEqual(draft.flagReply('x'.repeat(200), s, { platform: 'tiktok' }), ['too long for TikTok (200/150 characters)']);
  assert.deepEqual(draft.flagReply('y'.repeat(281), s, { platform: 'x' }), ['too long for X (Twitter) (281/280 characters)']);
  assert.deepEqual(draft.flagReply('y'.repeat(281), s, { platform: 'reddit' }), []);

  const sys = draft.systemPrompt({ business: { name: 'Glow' }, reply: { tone: 'warm', language: 'English', maxWords: 120, mentionBusiness: 'never', examples: ['We always start with a consultation.'] } });
  assert.match(sys, /Examples of how this business writes/);
  assert.match(sys, /We always start with a consultation\./);
  assert.match(sys, /Reddit, LinkedIn, X, Instagram and TikTok/);
});

test('agent drafting path: brief carries platform notes and post context; suggest --brief needs no Llama', async () => {
  const ws = await ingested();
  try {
    let r = await run('draft.js', ['brief', '--top', '50'], { cwd: ws.dir });
    assert.equal(r.status, 0, r.stderr);
    const brief = JSON.parse(r.stdout);
    const c = brief.items.find((i) => i.kind === 'comment' && i.platform === 'tiktok');
    assert.ok(c, 'TikTok comment in the brief');
    assert.match(c.platformNote, /140 characters/);
    assert.match(c.onPost, /#lipfiller/);
    assert.match(brief.instructions, /platformNote/);

    r = await run('draft.js', ['suggest', '--brief', '--base-url', 'http://127.0.0.1:9/v1'], { cwd: ws.dir });
    assert.equal(r.status, 0, r.stderr);
    const s = JSON.parse(r.stdout);
    assert.match(s.prompt, /KEYWORDS:/);
    assert.match(s.instructions, /setup\.js init --keywords/);
  } finally { ws.cleanup(); }
});

test('v1.2.1: Llama server must be local, and the page JSON escapes "<"', async () => {
  const { localOnly } = await import('../skill/social-lead-finder/scripts/draft.js');
  for (const ok of ['http://localhost:11434/v1', 'http://127.0.0.1:9/v1', 'http://192.168.1.20:1234/v1', 'http://10.0.0.5/v1', 'http://172.20.1.1/v1', 'http://gpu-box.local:11434/v1', 'http://[::1]:11434/v1']) {
    assert.equal(localOnly(ok), ok);
  }
  for (const bad of ['https://api.example.com/v1', 'http://8.8.8.8/v1', 'http://172.32.0.1/v1', 'http://localhost.evil.com/v1', 'ftp://localhost/v1', 'not a url']) {
    assert.throws(() => localOnly(bad), /llm\.baseUrl/);
  }
  const { safeJson } = await import('../skill/social-lead-finder/scripts/review.js');
  const s = safeJson({ t: '</script><b>\u2028x' });
  assert.ok(!s.includes('<'));
  assert.deepEqual(JSON.parse(s), { t: '</script><b>\u2028x' });
});
