// llama-coach.js: what the local Llama learns from the AI agent's and the user's decisions, the
// examples it is shown (RAG), its field brief, and the draft clean-ups.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { SCRIPTS, workspace, run } from './helpers.mjs';

const coach = await import(pathToFileURL(path.join(SCRIPTS, 'llama-coach.js')).href);
const draft = await import(pathToFileURL(path.join(SCRIPTS, 'draft.js')).href);
const review = await import(pathToFileURL(path.join(SCRIPTS, 'review.js')).href);
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'coach-'));

test('memory: the user\'s word beats the AI agent\'s; Llama is never learnt from; newest kept within the limit', () => {
  const dir = tmp();
  try {
    assert.equal(coach.remember([{ url: 'https://q.com/a', text: 'Is Norton worth it?', lead: false, by: 'agent' }], { dir, now: '2026-01-01' }), 1);
    assert.equal(coach.remember([{ url: 'https://q.com/a?ref=x', text: 'Is Norton worth it?', lead: true, by: 'user' }], { dir, now: '2026-01-02' }), 1, 'same post, link without its query');
    assert.equal(coach.remember([{ url: 'https://q.com/a', text: 'Is Norton worth it?', lead: false, by: 'agent' }], { dir, now: '2026-01-03' }), 0, 'the agent does not overrule the user');
    assert.equal(coach.remember([{ url: 'https://q.com/b', text: 'x', lead: false, by: 'llama' }, { text: '', lead: true, by: 'user' }], { dir }), 0);
    let m = coach.loadMemory(dir);
    assert.equal(m.judged.length, 1);
    assert.deepEqual([m.judged[0].lead, m.judged[0].by], [true, 'user']);
    coach.remember(Array.from({ length: coach.LIMITS.judged + 5 }, (_, i) => ({ text: `post ${i}`, lead: i % 2 === 0, by: 'agent' })), { dir, now: '2026-02-01' });
    m = coach.loadMemory(dir);
    assert.equal(m.judged.length, coach.LIMITS.judged);
    // posted replies: one per post, newest first
    coach.rememberReply({ url: 'https://q.com/a', post: 'Is Norton worth it?', reply: 'First', platform: 'quora' }, { dir });
    coach.rememberReply({ url: 'https://q.com/a', post: 'Is Norton worth it?', reply: 'Edited', platform: 'quora' }, { dir });
    assert.equal(coach.rememberReply({ post: 'p', reply: '  ' }, { dir }), false);
    m = coach.loadMemory(dir);
    assert.deepEqual(m.replies.map((r) => r.reply), ['Edited']);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('retrieval: the most similar kept and dropped decisions, never the post being judged', () => {
  const memory = { judged: [
    { key: 'k1', text: 'Is Norton antivirus trustworthy for a home PC?', lead: true, by: 'agent' },
    { key: 'k2', text: 'Which antivirus is best for a small office network?', lead: true, by: 'user' },
    { key: 'k3', text: 'Is antiviral medication safe in pregnancy?', lead: false, by: 'agent' },
    { key: 'k4', text: 'Best chocolate cake recipe for kids', lead: false, by: 'agent' },
    { key: coach.keyOf({ url: 'https://q.com/same' }), text: 'Do I need antivirus on Linux?', lead: true, by: 'agent' },
  ], replies: [] };
  const got = coach.similarDecisions(memory, [{ url: 'https://q.com/same', text: 'Do I need antivirus on Linux?' }, { text: 'Is McAfee antivirus trustworthy?' }]);
  const texts = got.map((g) => g.text);
  assert.ok(texts.includes('Is Norton antivirus trustworthy for a home PC?'));
  assert.ok(!texts.includes('Do I need antivirus on Linux?'), 'not the item itself');
  assert.ok(!texts.includes('Best chocolate cake recipe for kids'), 'nothing in common');
  assert.deepEqual(coach.tokens('The Companies are running!'), ['company', 'running']);
  assert.deepEqual(coach.similarDecisions({ judged: [] }, [{ text: 'x' }]), []);
  const reps = { replies: [{ post: 'Is Norton antivirus trustworthy?', reply: 'R1' }, { post: 'cake recipe', reply: 'R2' }] };
  assert.deepEqual(coach.similarReplies(reps, 'Is Avast antivirus trustworthy?').map((r) => r.reply), ['R1']);
});

test('case library: many kinds of business, every kind of answer, each with a reason', async () => {
  const { LIBRARY } = await import(pathToFileURL(path.join(SCRIPTS, 'llama-cases.js')).href);
  assert.ok(LIBRARY.length >= 150, `${LIBRARY.length} cases`);
  assert.ok(new Set(LIBRARY.map((c) => c.promoted)).size >= 40, 'many kinds of business');
  for (const c of LIBRARY) {
    assert.ok(['customer', 'seller', 'trade', 'other'].includes(c.who) && ['this', 'nearby', 'other'].includes(c.about) && c.text && c.why, JSON.stringify(c));
  }
  const kinds = new Set(LIBRARY.map((c) => (c.who === 'customer' ? `customer-${c.about}` : c.who)));
  for (const k of ['customer-this', 'customer-nearby', 'seller', 'trade', 'other']) assert.ok(kinds.has(k), k);
  const leads = LIBRARY.filter((c) => coach.isLead(c.who, c.about)).length;
  assert.ok(leads / LIBRARY.length > 0.3 && leads / LIBRARY.length < 0.6, `leads ${leads} of ${LIBRARY.length}`);
});

test('case retrieval: the closest cases by words, kind of post and business, every kind of answer shown', () => {
  assert.deepEqual(coach.cues('Fellow groomers, which clippers do you use?'), ['_q', '_trade']);
  assert.deepEqual(coach.cues('New stock in! 20% off, link in bio #deal'), ['_promo', '_tags']);
  assert.ok(coach.cues('We are hiring a Bluetooth firmware engineer').includes('_job'));
  const library = [
    { promoted: 'a laptop repair shop', text: 'My laptop fan is so loud. Can this be fixed?', who: 'customer', about: 'this', why: 'a problem it solves' },
    { promoted: 'a laptop repair shop', text: 'What laptop should I buy for university?', who: 'customer', about: 'nearby', why: 'buying, not repair' },
    { promoted: 'a laptop repair shop', text: 'Techs: best thermal paste for old laptops?', who: 'trade', about: 'this', why: 'shop talk' },
    { promoted: 'a bakery', text: 'Fresh croissants out of the oven, open till 4!', who: 'seller', about: 'this', why: 'own products' },
    { promoted: 'a bakery', text: 'Need a birthday cake for Saturday, any bakery?', who: 'customer', about: 'this', why: 'wants to buy' },
    { promoted: 'a hotel', text: 'Hotel California still slaps', who: 'other', about: 'other', why: 'another sense' },
  ];
  const ctx = 'What is promoted: USB Bluetooth adapters for laptops and PCs.';
  const ex = coach.libraryExamples([{ text: 'The Bluetooth in my laptop keeps dropping. Can this be fixed with a dongle?' }], { context: ctx, library });
  assert.equal(ex[0].text, library[0].text, 'closest first: same words, same kind of post, a similar business');
  const kinds = new Set(ex.map((c) => (c.who === 'customer' ? `customer-${c.about === 'this' ? 'this' : 'not'}` : c.who)));
  assert.deepEqual([...kinds].sort(), ['customer-not', 'customer-this', 'other', 'seller', 'trade'], 'every kind of answer');
  assert.ok(coach.libraryExamples([{ text: 'x' }], { library, max: 3 }).length <= 3);
  assert.deepEqual(coach.libraryExamples([], { library }), []);
});

test('coached prompts: the closest library cases, the user\'s decisions and the kinds that are only nearby', () => {
  const items = [{ id: 'p1', where: 'reddit post', text: 'My PC has no Bluetooth. Best USB dongle for AirPods?' }];
  const brief = { field: 'USB Bluetooth adapters', related: ['bluetooth dongle'], different: ['bluetooth speakers', 'wireless earbuds'] };
  const q = coach.coachedReviewPrompt('What is promoted: USB Bluetooth adapters.', items, { brief, examples: [{ text: 'Is the ASUS BT500 any good?', lead: true, by: 'user' }] });
  assert.match(q, /Related but different kinds \(about "nearby"\): bluetooth speakers, wireless earbuds/);
  assert.match(q, /Earlier decisions for this user[^]*ASUS BT500[^]*the user said so/);
  assert.match(q, /Examples from other businesses, judged the same way:\n- \(promoted: [^)]+\) "[^"]+" -> who \w+, about \w+: /);
  const fixed = coach.coachedReviewPrompt('ctx', items, { seeds: [{ promoted: 'a bakery', text: 'Cake for Saturday?', who: 'customer', about: 'this', why: 'wants to buy' }] });
  assert.equal((fixed.match(/\(promoted: /g) || []).length, 1, 'fixed cases instead of retrieval');
});

test('reading the coached answer: who and about (or a plain lead yes/no); anything else is unclear', () => {
  const r = coach.readCoached('{"items": [{"id": "p1", "who": "customer", "about": "this", "asks": "yes"}, {"id": "p2", "who": "seller", "about": "this"}, {"id": "p3", "who": "customer", "about": "nearby"},'
    + ' {"id": "p4", "lead": false}, {"id": "p5", "who": "buyer", "about": "this"}, {"id": "p6", "who": "customer", "about": "this"}]}', ['p1', 'p2', 'p3', 'p4', 'p5']);
  const got = Object.fromEntries([...r].map(([k, v]) => [k, [v.lead, v.asks]]));
  assert.deepEqual(got, { p1: [true, true], p2: [false, null], p3: [false, null], p4: [false, null], p5: [null, null] });
  assert.ok(coach.cues('which tent is this? looks great').includes('_same'));
});

test('field brief: made once per profile and model, cleaned; nothing usable means no brief', async () => {
  const dir = tmp();
  try {
    let n = 0;
    const ask = async () => { n++; return '{"field": "home cleaning", "related": ["cleaner", "deep clean", "end of tenancy clean", "a very long phrase that is not a search term at all"], "different": ["carpet shop", "Cleaner", "window fitting"]}'; };
    const s = { llm: { model: 'm1' } };
    const b = await coach.fieldBrief(s, 'ctx', { ask, dir });
    assert.deepEqual([b.field, b.related, b.different], ['home cleaning', ['cleaner', 'deep clean', 'end of tenancy clean'], ['carpet shop', 'window fitting']], 'a different kind already listed as related is left out');
    await coach.fieldBrief(s, 'ctx', { ask, dir });
    assert.equal(n, 1, 'kept');
    await coach.fieldBrief({ llm: { model: 'm2' } }, 'ctx', { ask, dir });
    assert.equal(n, 2, 'another model: asked again');
    assert.equal(await coach.fieldBrief(s, 'other', { ask: async () => 'no json', dir }), null);
    assert.equal(await coach.fieldBrief(s, 'other2', { ask: async () => { throw new Error('down'); }, dir }), null);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('drafts: no copied labels, no angle name in the question, voice examples, one "shorten it" pass', async () => {
  assert.equal(draft.cleanReply('A K7 antivirus can help. Direct answer: a good one reduces load.'), 'A K7 antivirus can help. A good one reduces load.');
  assert.equal(draft.cleanReply('**Direct answer:** yes, it works.'), 'Yes, it works.');
  assert.equal(draft.cleanReply('The short answer: yes.'), 'The short answer: yes.', 'ordinary wording stays');
  const q = draft.userPrompt({ platform: 'quora', kind: 'post', text: 'Is K7 good?' }, draft.ANGLES[0]);
  assert.match(q, /Approach: answer the exact question first/);
  assert.doesNotMatch(q, /Direct and practical/);
  assert.doesNotMatch(q, /direct answer/i);
  const s = draft.loadSettings();
  s.business = { name: 'X' }; s.reply = { ...s.reply, maxWords: 10 };
  const seen = [];
  const ask = async (st, m) => { seen.push(m); return seen.length === 1 ? Array(30).fill('word').join(' ') : 'Short and useful.'; };
  const out = await draft.llamaDraft(s, { platform: 'quora', kind: 'post', text: 'Is K7 good?' }, draft.ANGLES[0], { ask, voice: [{ post: 'Is Avast good?', reply: 'Depends on what you need.' }] });
  assert.deepEqual(out, { text: 'Short and useful.', flags: [] });
  assert.match(seen[0][0].content, /Replies they posted before to similar posts[\s\S]*To "Is Avast good\?" they wrote: """Depends on what you need\."""/);
  assert.match(seen[0][0].content, /Do not state features, prices, ratings or facts about a specific product/);
  assert.match(seen[1][1].content, /^Rewrite this reply\. Make it shorter: under 10 words\./);
  assert.match(seen[0][0].content, /Never give its features to another product or brand/);
  // a draft that names the business when it must not: one repair pass
  const s2 = draft.loadSettings();
  s2.business = { name: 'AegisAI' }; s2.reply = { ...s2.reply, mentionBusiness: 'never' };
  const seen2 = [];
  const ask2 = async (st, m) => { seen2.push(m); return seen2.length === 1 ? 'Defender is fine. For more, try AegisAI.' : 'Defender is fine for most home users.'; };
  const out2 = await draft.llamaDraft(s2, { platform: 'quora', kind: 'post', text: 'Do I need more than Defender?' }, draft.ANGLES[0], { ask: ask2 });
  assert.deepEqual(out2, { text: 'Defender is fine for most home users.', flags: [] });
  assert.match(seen2[1][1].content, /Do not name AegisAI or recommend it/);
  // a repair that is no better is not taken
  const ask3 = async () => 'Try AegisAI.';
  assert.deepEqual((await draft.llamaDraft(s2, { platform: 'quora', kind: 'post', text: 'x?' }, draft.ANGLES[0], { ask: ask3 })).flags, ['mentions the business without disclosure']);
});

test('learning: the AI agent\'s check and the user\'s restores teach the local Llama; Llama\'s own check does not', async () => {
  const ws = workspace({ withRaw: false });
  const cwd = process.cwd();
  const POST = { url: 'https://www.reddit.com/r/pcgaming/comments/abc/', text: 'Bluetooth adapter recommendations for a desktop?', comments: 4, author: 'op' };
  const RESULT = {
    found: { reddit: [POST, { url: 'https://www.reddit.com/r/x/comments/def/', text: 'Landlord asks about a new roof or boiler cost', comments: 0 }] },
    leads: [{ platform: 'reddit', post: POST, comment: { text: 'Can anyone recommend a USB Bluetooth adapter?', author: 'sam', score: 9, reasons: [] } }],
    lines: ['Reddit: 2 posts'], commentsRead: 1,
  };
  try {
    fs.writeFileSync(path.join(ws.lf, 'config.json'), JSON.stringify({ business: { name: 'BlueLink Gear', description: 'USB Bluetooth adapters' }, keywords: ['bluetooth adapter'] }));
    process.chdir(ws.dir);
    review.saveRun({ ...review.makeRun(RESULT, { review: 'agent' }), pending: { posts: ['p1', 'p2'], leads: ['c1'], keywords: false } });
    process.chdir(cwd);
    let r = await run('collect-browser.js', ['report', '--drop', 'p2', '--no-open'], { cwd: ws.dir });
    assert.equal(r.status, 0, r.stderr);
    const mem = () => JSON.parse(fs.readFileSync(path.join(ws.lf, 'llama-memory.json'), 'utf8')).judged;
    const by = (t) => mem().find((j) => j.text.startsWith(t));
    assert.deepEqual([by('Bluetooth adapter recommendations').lead, by('Bluetooth adapter recommendations').by], [true, 'agent']);
    assert.deepEqual([by('Landlord').lead, by('Landlord').by], [false, 'agent']);
    assert.deepEqual([by('Can anyone').lead, by('Can anyone').kind], [true, 'comment']);
    assert.ok(JSON.parse(fs.readFileSync(path.join(ws.lf, 'off-topic.json'), 'utf8')).posts.some((u) => /def/.test(u)), 'the AI agent\'s drop is remembered');
    // the user brings p2 back: now a lead in the user's word
    r = await run('collect-browser.js', ['report', '--restore', 'p2', '--no-open'], { cwd: ws.dir });
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual([by('Landlord').lead, by('Landlord').by], [true, 'user']);
    // a check by Llama itself teaches nothing
    process.chdir(ws.dir);
    review.saveRun({ ...review.makeRun({ ...RESULT, found: { reddit: [{ url: 'https://www.reddit.com/r/y/comments/ghi/', text: 'Brand new post', comments: 0 }] }, leads: [] }, { review: 'agent' }), pending: { posts: ['p1'], leads: [], keywords: false } });
    process.chdir(cwd);
    r = await run('collect-browser.js', ['report', '--drop', 'p1', '--no-open', '--agent', 'llama'], { cwd: ws.dir });
    assert.ok(!mem().some((j) => j.text === 'Brand new post'));
    const off = JSON.parse(fs.readFileSync(path.join(ws.lf, 'off-topic.json'), 'utf8'));
    assert.ok(!off.posts.some((u) => /ghi/.test(u)), 'Llama\'s drop is not hidden for good');
  } finally { process.chdir(cwd); ws.cleanup(); }
});

test('eval: right answers per model, leads kept and non-leads dropped are counted', async () => {
  const sets = [{ name: 'shop', profile: { business: { description: 'A shoe shop' } }, items: [{ text: 'Which running shoes?', lead: true }, { text: 'SALE shoes DM', lead: false }, { text: 'Best trainers?', lead: true }] }];
  const fakeReview = async (s, { posts }, o) => ({ drop: posts.filter((p) => /SALE|trainers/.test(p.text)).map((p) => p.id), asking: [], notAsking: [], unclear: 0, o });
  const res = await coach.evalSets(sets, { models: ['m'], log: null, deps: { draft: { loadSettings: (o) => ({ llm: { model: o.model } }), chat: null }, agent: { llamaReview: fakeReview }, profile: { reviewContext: () => 'ctx' } } });
  assert.deepEqual({ right: res[0].right, total: res[0].total, leadsKept: res[0].leadsKept, notLeadsDropped: res[0].notLeadsDropped }, { right: 2, total: 3, leadsKept: 0.5, notLeadsDropped: 1 });
});

test('eval: with --out, a stopped run started again skips the sets it already scored', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'slf-eval-'));
  try {
    const out = path.join(dir, 'scores.jsonl');
    const sets = ['a', 'b'].map((name) => ({ name, profile: {}, items: [{ text: `${name} which one?`, lead: true }, { text: `${name} SALE`, lead: false }] }));
    let calls = 0;
    const fakeReview = async (s, { posts }) => { calls++; return { drop: posts.filter((p) => /SALE/.test(p.text)).map((p) => p.id), asking: [], notAsking: [], unclear: 0 }; };
    const deps = { draft: { loadSettings: (o) => ({ llm: { model: o.model } }), chat: null }, agent: { llamaReview: fakeReview }, profile: { reviewContext: () => 'ctx' } };
    await coach.evalSets(sets.slice(0, 1), { models: ['m'], log: null, deps, out });
    const res = await coach.evalSets(sets, { models: ['m'], log: null, deps, out });
    assert.equal(calls, 2, 'set a was not checked again');
    assert.deepEqual([res[0].right, res[0].total, res[0].leadsKept, res[0].notLeadsDropped], [4, 4, 1, 1]);
    assert.equal(fs.readFileSync(out, 'utf8').trim().split('\n').length, 2);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
