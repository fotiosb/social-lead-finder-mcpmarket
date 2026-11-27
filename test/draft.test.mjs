import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { workspace, run, readQueue, SCRIPTS, BEAUTY } from './helpers.mjs';

const draft = await import(pathToFileURL(path.join(SCRIPTS, 'draft.js')).href);

/** Minimal OpenAI-compatible server (the API shape Ollama and llama.cpp expose). */
function mockLlm(replyFor) {
  const calls = [];
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      calls.push({ method: req.method, url: req.url, auth: req.headers.authorization, body: body ? JSON.parse(body) : null });
      res.setHeader('content-type', 'application/json');
      if (req.url === '/v1/models') return res.end(JSON.stringify({ data: [{ id: 'llama3.1:8b' }, { id: 'llama3.2:3b' }] }));
      if (req.url === '/v1/chat/completions') {
        const content = replyFor(JSON.parse(body), calls.length);
        return res.end(JSON.stringify({ choices: [{ message: { role: 'assistant', content } }] }));
      }
      res.statusCode = 404; res.end('{}');
    });
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({ server, calls, url: `http://127.0.0.1:${server.address().port}/v1` })));
}

async function ingested() {
  const ws = workspace();
  await run('setup.js', ['init', ...BEAUTY], { cwd: ws.dir });
  await run('rank.js', ['ingest'], { cwd: ws.dir });
  return ws;
}

test('cleanReply strips preambles, quotes and special tokens', () => {
  assert.equal(draft.cleanReply("Here's a reply you could post:\n\nLip filler usually lasts 6-12 months.<|eot_id|>"), 'Lip filler usually lasts 6-12 months.');
  assert.equal(draft.cleanReply('"Quoted reply."'), 'Quoted reply.');
  assert.equal(draft.cleanReply('Answer: Short.'), 'Short.');
});

test('flagReply catches risky wording, links and undisclosed mentions', () => {
  const s = { business: { name: 'Glow Clinic' }, reply: { maxWords: 20, allowLinks: false, disclosure: 'Full disclosure: I work at {name}.' } };
  assert.deepEqual(draft.flagReply('Results are guaranteed and painless.', s), ['absolute claim - check wording']);
  assert.ok(draft.flagReply('See www.example.com', s).includes('contains a link'));
  assert.ok(draft.flagReply('Try Glow Clinic, they are great.', s).includes('mentions the business without disclosure'));
  assert.deepEqual(draft.flagReply('Try Glow Clinic. Full disclosure: I work at Glow Clinic.', s), []);
});

test('system prompt carries the safety rules and business policy', () => {
  const never = draft.systemPrompt({ business: { name: 'Glow Clinic' }, reply: { tone: 'warm', language: 'Greek', maxWords: 120, mentionBusiness: 'never', disclosure: '' } });
  assert.match(never, /Do not mention any business/);
  assert.match(never, /Write in Greek/);
  assert.match(never, /health, medicine, law, money.*qualified professional/);
  const soft = draft.systemPrompt({ business: { name: 'Glow Clinic' }, reply: { tone: 'warm', language: 'English', maxWords: 120, mentionBusiness: 'soft', disclosure: 'Full disclosure: I work at {name}.' } });
  assert.match(soft, /Full disclosure: I work at Glow Clinic\./);
});

test('run: drafts candidates via the LLM endpoint and saves them', async () => {
  const llm = await mockLlm((body, n) => `Here's a reply:\nCandidate ${n} for ${body.model}. Lip filler typically lasts 6 to 12 months; book a consultation with a licensed injector.`);
  const ws = await ingested();
  try {
    const r = await run('draft.js', ['run', '--top', '2', '--candidates', '2', '--base-url', llm.url, '--model', 'llama3.2:3b'], { cwd: ws.dir });
    assert.equal(r.status, 0, r.stderr + r.stdout);
    const q = readQueue(ws.lf);
    const drafted = q.items.filter((i) => i.drafts?.length);
    assert.equal(drafted.length, 2);
    for (const i of drafted) {
      assert.equal(i.status, 'drafted');
      assert.equal(i.drafts.length, 2);
      assert.ok(i.drafts.every((d) => d.model === 'llama3.2:3b' && !d.text.startsWith("Here's")));
    }
    const chats = llm.calls.filter((c) => c.url === '/v1/chat/completions');
    assert.equal(chats.length, 4);
    assert.equal(chats[0].auth, undefined, 'no API key is ever sent');
    assert.match(chats[0].body.messages[0].content, /Products or services: botox; lip filler; microneedling/);
    assert.match(chats[0].body.messages[0].content, /Good leads: people considering cosmetic injections/);
    assert.equal(chats[0].body.messages[0].role, 'system');
    assert.match(chats[0].body.messages[1].content, /Approach: answer the exact question first/);
    assert.match(chats[1].body.messages[1].content, /Approach: briefly acknowledge their situation/);

    // second run without --redo drafts the next questions, not the same ones
    await run('draft.js', ['run', '--top', '1', '--candidates', '1', '--base-url', llm.url, '--model', 'llama3.2:3b'], { cwd: ws.dir });
    assert.equal(readQueue(ws.lf).items.filter((i) => i.drafts?.length).length, 3);
  } finally { llm.server.close(); ws.cleanup(); }
});

test('run: unreachable or missing model exits 3 with a clear fix', async () => {
  const llm = await mockLlm(() => 'x');
  const ws = await ingested();
  try {
    let r = await run('draft.js', ['run', '--base-url', 'http://127.0.0.1:9/v1'], { cwd: ws.dir });
    assert.equal(r.status, 3);
    assert.match(r.stderr, /cannot reach/);
    assert.match(r.stderr, /ollama pull/);
    r = await run('draft.js', ['run', '--base-url', llm.url, '--model', 'llama-9000'], { cwd: ws.dir });
    assert.equal(r.status, 3);
    assert.match(r.stderr, /not available/);
    assert.match(r.stderr, /llama3\.1:8b, llama3\.2:3b/);
  } finally { llm.server.close(); ws.cleanup(); }
});

test('brief + save: host-agent drafting fallback', async () => {
  const ws = await ingested();
  try {
    let r = await run('draft.js', ['brief', '--top', '2'], { cwd: ws.dir });
    assert.equal(r.status, 0, r.stderr);
    const brief = JSON.parse(r.stdout);
    assert.equal(brief.items.length, 2);
    assert.match(brief.guidelines, /Never invent personal experiences/);
    const file = path.join(ws.dir, 'drafts.json');
    fs.writeFileSync(file, JSON.stringify([{ id: brief.items[0].id, drafts: ['First draft.', 'Second draft, 100% guaranteed.'] }, { id: 'nope', drafts: ['x'] }]));
    r = await run('draft.js', ['save', '--file', 'drafts.json'], { cwd: ws.dir });
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stderr, /unknown id nope/);
    const item = readQueue(ws.lf).items.find((i) => i.id === brief.items[0].id);
    assert.equal(item.drafts.length, 2);
    assert.equal(item.drafts[0].model, 'host-agent');
    assert.ok(item.drafts[1].flags.length > 0);
  } finally { ws.cleanup(); }
});

test('parseSuggestions reads both lists from typical model output', () => {
  const out = draft.parseSuggestions('Here you go!\n\n**KEYWORDS:**\n- Puppy biting\n- crate training.\n1. "dog trainer near me"\n\nQUESTIONS:\n* How do I stop my puppy biting?\n- Is crate training cruel?\n- How do I stop my puppy biting?');
  assert.deepEqual(out.keywords, ['puppy biting', 'crate training', 'dog trainer near me']);
  assert.deepEqual(out.questions, ['How do I stop my puppy biting?', 'Is crate training cruel?']);
});

test('suggest: asks the model about the configured niche and saves keywords', async () => {
  const llm = await mockLlm(() => 'KEYWORDS:\n- freelance taxes\n- expense tracking app\nQUESTIONS:\n- How much should a freelancer save for taxes?');
  const ws = workspace({ withRaw: false });
  try {
    await run('setup.js', ['init', '--offerings', 'bookkeeping for freelancers', '--lead', 'new freelancers', '--subject', 'freelance taxes'], { cwd: ws.dir });
    const r = await run('draft.js', ['suggest', '--save', '--base-url', llm.url], { cwd: ws.dir });
    assert.equal(r.status, 0, r.stderr + r.stdout);
    const prompt = llm.calls.find((c) => c.url === '/v1/chat/completions').body.messages[0].content;
    assert.match(prompt, /Products or services: bookkeeping for freelancers/);
    assert.match(prompt, /Good leads: new freelancers/);
    const cfg = JSON.parse(fs.readFileSync(path.join(ws.lf, 'config.json'), 'utf8'));
    assert.deepEqual(cfg.keywords, ['freelance taxes', 'expense tracking app']);
    const sug = JSON.parse(fs.readFileSync(path.join(ws.lf, 'suggestions.json'), 'utf8'));
    assert.deepEqual(sug.questions, ['How much should a freelancer save for taxes?']);
  } finally { llm.server.close(); ws.cleanup(); }
});
