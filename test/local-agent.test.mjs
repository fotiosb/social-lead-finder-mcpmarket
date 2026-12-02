// The local Llama as the AI agent (--agent llama), the reading of what agents write, and the lead
// goal's round plan (which searches come next, when the date window gets wider).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { pathToFileURL } from 'node:url';
import { SCRIPTS } from './helpers.mjs';

const io = await import(pathToFileURL(path.join(SCRIPTS, 'agentio.js')).href);
const la = await import(pathToFileURL(path.join(SCRIPTS, 'local-agent.js')).href);
const cb = await import(pathToFileURL(path.join(SCRIPTS, 'collect-browser.js')).href);
const pr = await import(pathToFileURL(path.join(SCRIPTS, 'profile.js')).href);
const review = await import(pathToFileURL(path.join(SCRIPTS, 'review.js')).href);

test('agent answers: JSON in code fences, with chatter around it, curly quotes or trailing commas is read', () => {
  assert.deepEqual(io.parseAgentJson('```json\n{"items": [{"id": "p1", "lead": true},]}\n```'), { items: [{ id: 'p1', lead: true }] });
  assert.deepEqual(io.parseAgentJson('Sure! Here you go:\n{"add": ["a", "b"]}\nHope this helps.'), { add: ['a', 'b'] });
  assert.deepEqual(io.parseAgentJson('{“add”: [“a”]}'), { add: ['a'] });
  assert.deepEqual(io.parseAgentJson('[{"keyword": "x"}]'), [{ keyword: 'x' }]);
  assert.equal(io.parseAgentJson('no json here'), null);
  assert.equal(io.parseAgentJson(''), null);
});

test('agent files: another request\'s answer, or an older file without an id, is not taken for the new one', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agentio-'));
  try {
    const f = path.join(dir, 'keyword-ideas.json');
    fs.writeFileSync(f, '```json\n{"requestId": "r1", "ideas": ["best antivirus"]}\n```');
    assert.deepEqual(pr.readIdeas(f, { requestId: 'r1' }), [{ keyword: 'best antivirus', why: '' }]);
    assert.equal(pr.readIdeas(f, { requestId: 'r2' }), null, 'an answer to another request');
    fs.writeFileSync(f, '{"ideas": ["old idea"]}');
    const old = Date.now() - 60000; fs.utimesSync(f, old / 1000, old / 1000);
    assert.equal(pr.readIdeas(f, { requestId: 'r3', since: Date.now() }), null, 'an older file without an id');
    fs.writeFileSync(f, '{"ideas": ["new idea"]}');
    assert.deepEqual(pr.readIdeas(f, { requestId: 'r3', since: Date.now() - 1000 }).map((x) => x.keyword), ['new idea'], 'a new file without an id is the answer');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('"near me" only for a local business: software that runs locally is not one', () => {
  assert.equal(pr.localWords('Local plumber for emergency repairs'), true);
  assert.equal(pr.localWords('Dog walking in my area'), true);
  assert.equal(pr.localWords('An endpoint protection that runs locally, with local storage and local AI'), false);
  const sw = pr.quickIdeas({ description: 'Antivirus that runs locally with local storage', keywords: ['antivirus'] }).map((x) => x.keyword);
  assert.ok(!sw.some((k) => /near me/.test(k)), sw.join(' | '));
});

// --------------------------------------------------------------- the round plan
const G = (id) => `https://www.facebook.com/groups/${id}/`;
// (the groups' newest-posts jobs are tested in live10.test.mjs; these tests are about the keyword plan)
const jobs = (kws) => cb.jobsFor(['facebook', 'quora'], kws, {}, { groups: `${G('a')},${G('b')}` }).filter((j) => !j.feed);
const done = (plan, js, days, fresh = 0, why = 'end') => cb.planAfter(plan, js.map((j) => ({ key: `${j.p}|${j.group || ''}|${j.kw}`, p: j.p, kw: j.kw, group: j.group, fresh, why })), days);

test('round plan: the date window gets wider after one pass of the user\'s keywords and one more round with the AI agent\'s', () => {
  const user = ['antivirus', 'EDR'];
  // round 1 did all the user's searches at 30 days
  let plan = { ...done({ days: 30, jobs: {} }, jobs(user), 30), base: user, baseDoneAt: null };
  // the AI agent added two keywords: round 2 searches them, still at 30 days
  const kws = [...user, 'ransomware protection', 'malware removal help'];
  let r = cb.roundPlan({ all: jobs(kws), baseJobs: jobs(user), plan, round: 2, keywords: kws });
  assert.equal(r.widened, null);
  assert.equal(r.plan.days, 30);
  assert.equal(r.plan.baseDoneAt, 2, 'the user\'s pass was complete when round 2 started');
  assert.deepEqual([...new Set(r.pending.map((j) => j.kw))], ['ransomware protection', 'malware removal help']);
  // round 2 was cut short (the "no new post" limit): only one of the new searches was done
  plan = done(r.plan, r.pending.slice(0, 1), 30);
  // the agent adds more again; round 3 widens anyway (one pass + one more round), new ones first
  const more = [...kws, 'best edr for small business'];
  r = cb.roundPlan({ all: jobs(more), baseJobs: jobs(user), plan, round: 3, keywords: more });
  assert.equal(r.widened, 60);
  assert.equal(r.plan.days, 60);
  assert.deepEqual(r.plan.base, more, 'the next pass: every keyword at 60 days');
  assert.equal(r.plan.baseDoneAt, null);
  const order = [...new Set(r.pending.map((j) => j.kw))];
  assert.deepEqual(order, ['ransomware protection', 'malware removal help', 'best edr for small business', 'antivirus', 'EDR'],
    'never searched first (including the two places round 2 did not reach for "ransomware protection"), then the rest');
});

test('round plan: everything searched widens at once; a search whose last run found nothing is not searched deeper again; a year is the end', () => {
  const kws = ['antivirus'];
  const all = jobs(kws);
  let plan = { ...done({ days: 30, jobs: {} }, all, 30, 3, 'idle'), base: kws, baseDoneAt: null };
  let r = cb.roundPlan({ all, plan, round: 2, keywords: kws });
  assert.equal(r.widened, 60, 'nothing left in 30 days: wider at once');
  plan = done({ ...r.plan }, all, 60, 0, 'idle'); // they found nothing new at 60 days
  assert.equal(cb.planQueue(all, plan).deeper.length, 0, 'their last run found nothing: not deeper again');
  plan = done({ ...plan }, all.slice(0, 1), 60, 5, 'idle');
  assert.equal(cb.planQueue(all, plan).deeper.length, 1, 'the one that found posts goes deeper');
  r = cb.roundPlan({ all, plan: { ...done({ days: 365, jobs: {} }, all, 365), base: kws }, round: 9, keywords: kws });
  assert.equal(r.exhausted, true);
  assert.equal(r.widened, null);
});

test('keyword report: after the window widens, what each keyword found before is still shown', () => {
  const all = cb.jobsFor(['tiktok', 'quora'], ['antivirus', 'EDR'], {}, {});
  const plan = { ...done({ days: 30, jobs: {} }, all, 30, 2), days: 60 };
  // Quora always searches a year, so a wider window changes nothing there
  assert.deepEqual(cb.keywordReport(plan, ['antivirus'], ['tiktok', 'quora']), ['  "antivirus": TikTok 2 (in 30 days; not yet in 60), Quora 2']);
});

test('Search again: the goal starts over from the user\'s date window, every keyword as the first pass', () => {
  const run = review.restartGoal({ posts: [], leads: [], goal: { target: 5, rounds: 4, search: { days: 30, keywords: ['a', 'b'] }, plan: { days: 240, jobs: { x: {} } } } }, Date.parse('2026-11-27T10:00:00Z'));
  assert.deepEqual(run.goal.plan, { days: 30, jobs: {}, widened: [], base: ['a', 'b'], baseDoneAt: null });
});

test('the done page without the AI agent\'s check: the next round starts by itself', () => {
  const s = cb.roundSummary({ result: { total: 3, leads: [{}], lines: [] }, review: 'none', goal: { target: 10, maxHours: 2, startedAt: '2026-11-27T10:00:00Z' }, round: 1, kept: 0, total: 2 });
  assert.match(s.next[0], /Leads so far: 2 of 10\. While there are fewer, the next round starts on this page by itself/);
});

// --------------------------------------------------------------- the local Llama
const CONTEXT = 'WHAT THE USER PROMOTES: a low-cost endpoint protection system';

const tmpDir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'coach-'));
const BRIEF_ASK = /You describe fields/;

test('Llama check: who wrote it and what about; a customer about a nearby kind is dropped; unclear answers keep the item; asking marks follow "?"', async () => {
  const posts = [{ id: 'p1', platform: 'quora', text: 'Which antivirus is best for a small office?' }, { id: 'p2', platform: 'quora', text: 'Endpoint the movie review' },
    { id: 'p3', platform: 'facebook', text: 'Our new EDR is on sale, DM me', asks: true }, { id: 'p4', platform: 'facebook', text: 'Anyone used Bitdefender?' },
    { id: 'p5', platform: 'quora', text: 'Is antiviral medicine safe in pregnancy?' }, { id: 'p6', platform: 'quora', text: 'Finally set up EDR on all our laptops', asks: true }];
  const leads = [{ id: 'c1', platform: 'quora', postId: 'p1', text: 'Same question here, any cheap option?' }];
  const asked = []; const opts = [];
  const ask = async (s, messages, o) => {
    asked.push(messages[1].content); opts.push(o);
    if (BRIEF_ASK.test(messages[0].content)) return '{"field": "endpoint security software", "related": ["antivirus", "Bitdefender", "ransomware"]}';
    if (asked.filter((a) => /^Items:/m.test(a)).length === 1) {
      return '```json\n{"items": [{"id": "p1", "who": "customer", "about": "this", "asks": true}, {"id": "p2", "who": "other", "about": "other"}, {"id": "p3", "who": "seller", "about": "this", "asks": "no"},'
        + ' {"id": "p4", "who": "Customer", "about": "nearby", "asks": false}, {"id": "p5", "who": "customer", "about": "other"}, {"id": "c1", "who": "maybe"}, {"id": "p99", "who": "other", "about": "other"}]}\n```';
    }
    if (asked.filter((a) => /^Items:/m.test(a)).length === 3) return '{"items": [{"id": "p6", "who": "customer", "about": "this", "asks": false}]}';
    return '{"items": []}';
  };
  const dir = tmpDir();
  try {
    const r = await la.llamaReview({ llm: { model: 'm' } }, { context: CONTEXT, posts, leads, postsById: { p1: posts[0] } }, { ask, log: null, dir });
    assert.deepEqual(r, { drop: ['p2', 'p3', 'p4', 'p5'], sellers: [], asking: ['p1'], notAsking: ['p6'], unclear: 1 });
    const review = asked.filter((a) => /^Items:/m.test(a));
    assert.equal(review.length, 3, 'two batches (five, then two); the second asked again once for its unclear ones');
    assert.equal(asked.length, 4, 'the brief, then the check questions only: no second look');
    assert.match(review[0], /WHAT THE USER PROMOTES: a low-cost endpoint protection system/);
    assert.match(review[0], /The field: endpoint security software\. Also part of it: antivirus, Bitdefender, ransomware\./);
    assert.match(review[0], /Asking about another brand or provider still counts: they are choosing/);
    assert.match(review[0], /Examples from other businesses, judged the same way:\n- \(promoted: [^)]+\) "[^"]+" -> who (customer|seller|trade|other), about (this|nearby|other): /);
    assert.match(review[1], /\[c1\] quora comment: Same question here[\s\S]*a comment under this post: Which antivirus/);
    assert.ok(opts.filter(Boolean).every((o) => o.json === true), 'JSON mode for every question');
    assert.ok(fs.existsSync(path.join(dir, 'llama-brief.json')), 'the field brief is kept');
    // the next check reuses the brief: no new brief question
    asked.length = 0;
    await la.llamaReview({ llm: { model: 'm' } }, { context: CONTEXT, posts: [posts[0]] }, { ask: async (s, m) => { asked.push(m[0].content); return '{"items": [{"id": "p1", "who": "customer", "about": "this"}]}'; }, log: null, dir });
    assert.ok(!asked.some((a) => BRIEF_ASK.test(a)));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('Llama check: the user\'s own similar decisions go into the question as examples', async () => {
  const dir = tmpDir();
  try {
    const coach = await import(pathToFileURL(path.join(SCRIPTS, 'llama-coach.js')).href);
    coach.remember([
      { url: 'https://q.com/norton', text: 'Is Norton antivirus worth paying for?', platform: 'quora', lead: true, by: 'agent' },
      { url: 'https://q.com/flu', text: 'Are antiviral pills safe for flu?', platform: 'quora', lead: false, by: 'user' },
      { url: 'https://q.com/cake', text: 'Best chocolate cake recipe', platform: 'quora', lead: false, by: 'agent' },
    ], { dir });
    let prompt = '';
    const ask = async (s, m) => { if (/Items:/.test(m[1].content)) prompt = m[1].content; return '{"items": [{"id": "p1", "fit": 3}]}'; };
    await la.llamaReview({ llm: { model: 'm' } }, { context: CONTEXT, posts: [{ id: 'p1', platform: 'quora', text: 'Is McAfee antivirus worth it?', url: 'https://q.com/mcafee' }] }, { ask, log: null, dir });
    assert.match(prompt, /Earlier decisions for this user[\s\S]*"Is Norton antivirus worth paying for\?" -> a lead \(kept\)/);
    assert.doesNotMatch(prompt, /chocolate cake/, 'only similar ones');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('Llama check: the items go in batches small models can judge', async () => {
  const posts = Array.from({ length: 19 }, (_, i) => ({ id: `p${i + 1}`, platform: 'quora', text: `question ${i + 1}` }));
  for (const [plain, want] of [[false, [5, 5, 5, 4]], [true, [8, 8, 3]]]) {
    const sizes = [];
    const ask = async (s, m) => { const ids = [...m[1].content.matchAll(/^\[(p\d+)\]/gm)].map((x) => x[1]); if (ids.length) sizes.push(ids.length); return JSON.stringify({ items: ids.map((id) => ({ id, lead: true, fit: 2, asks: false })) }); };
    const dir = tmpDir();
    try {
      const r = await la.llamaReview({ llm: { model: 'm' } }, { context: CONTEXT, posts }, { ask, log: null, plain, dir });
      assert.deepEqual(sizes, want);
      assert.deepEqual(r.drop, []);
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  }
});

test('Llama keywords: new ones only, no "near me" for a business that is not local, the user\'s own never dropped', () => {
  const k = la.readKeywordStep('{"add": ["ransomware protection", "antivirus", "#cheap edr", "antivirus near me", "endpoint security for small business", "the best endpoint security for small offices"], "first": ["ransomware protection", "unknown"], "drop": ["EDR", "XDR"]}',
    { keywords: ['antivirus', 'EDR', 'XDR'], userKeywords: ['antivirus', 'EDR'], local: false });
  assert.deepEqual(k, { add: ['ransomware protection', 'cheap edr', 'endpoint security for small business'], first: ['ransomware protection'], drop: ['XDR'] });
  assert.deepEqual(la.readKeywordStep('{"add": ["plumber near me"]}', { keywords: ['plumber'], local: true }).add, ['plumber near me']);
  assert.match(la.keywordPrompt({ context: CONTEXT, report: ['  "antivirus": Quora 0'], keywords: ['antivirus'], kept: 1, target: 10, local: false }), /Do not add "near me" or any place/);
});

test('Llama keyword ideas for the form: read, cleaned, and never a keyword already chosen', async () => {
  const ask = async () => 'Here are ideas:\n{"ideas": [{"keyword": "best antivirus", "why": "people compare"}, {"keyword": "antivirus"}, "edr for small business", {"keyword": "antivirus near me"}]}';
  const ideas = await la.llamaIdeas({}, { promoting: 'endpoint protection', keywordsChosen: ['Antivirus'] }, { ask });
  assert.deepEqual(ideas, [{ keyword: 'best antivirus', why: 'people compare' }, { keyword: 'edr for small business', why: '' }]);
});

test('Llama as the agent: it checks what is waiting, answers with report options, and goes on until the pages open', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'llama-drive-'));
  const cwd = process.cwd();
  try {
    process.chdir(dir); fs.mkdirSync('leadfinder');
    review.saveRun({ at: 'x', posts: [{ id: 'p1', platform: 'quora', text: 'Which antivirus?' }, { id: 'p2', platform: 'quora', text: 'Movie' }], leads: [],
      goal: { target: 3, search: { platforms: ['quora'], keywords: ['antivirus'], userKeywords: ['antivirus'], days: 30 }, plan: { days: 30, jobs: {} } } });
    const calls = [];
    const next = async (o) => { calls.push(o); return calls.length === 1 ? { posts: [], leads: [], keywords: true } : null; };
    const out = await cb.llamaDrive({ posts: ['p1', 'p2'], leads: [], keywords: true }, { agent: 'llama' }, {
      ready: async () => ({ ok: true }),
      review: async (s, a) => ({ drop: a.posts.filter((p) => p.text === 'Movie').map((p) => p.id), asking: [], notAsking: [], unclear: 0 }),
      keywordStep: async (s, a) => { assert.ok(a.report.length && a.userKeywords[0] === 'antivirus'); return { add: ['best antivirus'], first: [], drop: [] }; },
      next,
    });
    assert.equal(out, null);
    assert.equal(calls[0].drop, 'p2');
    assert.equal(calls[0]['add-keywords'], 'best antivirus');
    assert.equal(calls[0].asking, undefined);
    assert.equal(calls[1].drop, undefined, 'the second step had nothing to check');
    const notReady = await cb.llamaDrive({ posts: ['p1'], leads: [] }, { agent: 'llama' }, { ready: async () => ({ ok: false, reason: 'cannot reach Ollama' }), next });
    assert.equal(notReady, null);
    assert.equal(calls.length, 2, 'not ready: nothing is run');
  } finally { process.chdir(cwd); fs.rmSync(dir, { recursive: true, force: true }); }
});

test('Llama over HTTP: an OpenAI-compatible server on this computer (like Ollama) answers the check, in JSON mode when it can', async () => {
  const seen = []; let refuseJson = false;
  const server = http.createServer((req, res) => {
    let body = ''; req.on('data', (d) => { body += d; });
    req.on('end', () => {
      if (req.url === '/v1/models') { res.end(JSON.stringify({ data: [{ id: 'llama3.1:8b' }] })); return; }
      const msg = JSON.parse(body); seen.push(msg);
      if (refuseJson && msg.response_format) { res.statusCode = 400; res.end('{"error": "response_format is not supported"}'); return; }
      const content = msg.messages[1].content;
      const ids = [...content.matchAll(/^\[(p\d+)\]/gm)].map((x) => x[1]);
      const answer = { items: ids.map((id) => ({ id, who: id === 'p2' ? 'seller' : 'customer', about: 'this', asks: false })) };
      res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(answer) } }] }));
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const dir = tmpDir();
  try {
    const s = { llm: { baseUrl: `http://127.0.0.1:${server.address().port}/v1`, model: 'llama3.1:8b', timeoutSec: 10 } };
    assert.equal((await la.llamaReady(s)).ok, true);
    const posts = [{ id: 'p1', platform: 'quora', text: 'a' }, { id: 'p2', platform: 'quora', text: 'b' }];
    let r = await la.llamaReview(s, { context: CONTEXT, posts }, { log: null, dir });
    assert.deepEqual(r.drop, ['p2']);
    const check = seen.find((m) => /Items:/.test(m.messages[1].content));
    assert.equal(check.model, 'llama3.1:8b');
    assert.equal(check.temperature, 0, 'a check wants steady answers');
    assert.deepEqual(check.response_format, { type: 'json_object' });
    // a server without JSON mode: asked again without it, and from then on
    refuseJson = true; seen.length = 0;
    const s2 = { llm: { ...s.llm, baseUrl: s.llm.baseUrl.replace('127.0.0.1', 'localhost') } };
    r = await la.llamaReview(s2, { context: CONTEXT, posts }, { log: null, dir });
    assert.deepEqual(r.drop, ['p2']);
    assert.equal(seen.filter((m) => m.response_format).length, 1, 'refused once, then never sent again');
    await assert.rejects(la.llamaReview({ llm: { baseUrl: 'https://api.example.com/v1', model: 'x', timeoutSec: 5 } }, { context: CONTEXT, posts: [{ id: 'p1', platform: 'quora', text: 'a' }] }, { log: null, dir }).then((x) => { if (x.unclear) throw new Error('not local'); }), /not local/, 'a server on the internet is refused: the item stays unchecked');
  } finally { server.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});

test('Llama ready: a server a run that just ended is stopping is looked at again, and started when it has gone', async () => {
  const server = http.createServer((req, res) => res.end(JSON.stringify({ data: [{ id: 'llama3.1:8b' }] })));
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const s = { llm: { baseUrl: `http://127.0.0.1:${server.address().port}/v1`, model: 'llama3.1:8b', timeoutSec: 5 } };
  let started = 0; let waited = 0;
  const st = await la.llamaReady(s, { adopt: async () => false, wait: async () => { waited++; server.closeAllConnections(); await new Promise((r) => server.close(r)); }, start: async () => { started++; return false; } });
  assert.equal(waited, 1);
  assert.equal(started, 1, 'gone after the second look: started again');
  assert.equal(st.ok, false);
  // a server that stays up (the user's own) is looked at again only once per run
  const own = http.createServer((req, res) => res.end(JSON.stringify({ data: [{ id: 'llama3.1:8b' }] })));
  await new Promise((r) => own.listen(0, '127.0.0.1', r));
  try {
    const s2 = { llm: { ...s.llm, baseUrl: `http://127.0.0.1:${own.address().port}/v1` } };
    waited = 0;
    const opts = { adopt: async () => false, wait: async () => { waited++; }, start: async () => { started++; return false; } };
    assert.equal((await la.llamaReady(s2, opts)).ok, true);
    assert.equal((await la.llamaReady(s2, opts)).ok, true);
    assert.equal(waited, 1);
  } finally { own.closeAllConnections(); own.close(); }
});

test('Llama check: a server that went away during the check is started again before asking again', async () => {
  let calls = 0; let readied = 0;
  const ask = async (s, messages) => {
    if (BRIEF_ASK.test(messages[0].content)) return '{"field": "endpoint security software", "related": []}';
    if (++calls === 1) { const e = new TypeError('fetch failed'); e.cause = { code: 'ECONNREFUSED' }; throw e; }
    return '{"items": [{"id": "p1", "who": "customer", "about": "this"}]}';
  };
  const dir = tmpDir();
  try {
    const r = await la.llamaReview({ llm: { model: 'm' } }, { context: CONTEXT, posts: [{ id: 'p1', platform: 'quora', text: 'Which antivirus?' }] }, { ask, log: null, dir, ready: async () => { readied++; return { ok: true }; } });
    assert.equal(readied, 1);
    assert.deepEqual(r, { drop: [], sellers: [], asking: ['p1'], notAsking: [], unclear: 0 });
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
